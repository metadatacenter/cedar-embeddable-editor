import { Injectable, NgZone, OnDestroy, Optional } from '@angular/core';

/** Two-phase DOM measurement task: `read` runs across all dirty owners before any `write`. */
export interface LayoutMeasurementTask<T = unknown> {
  read(): T | undefined;
  write(measurement: T): void;
}

/**
 * Coordinates `ResizeObserver` and post-CD geometry checks across fields and headers using one
 * shared `ResizeObserver`, one `fonts.ready` wait per font-loading window, and a strict
 * read-then-write batch so N components trigger at most one browser layout instead of N
 * interleaved reflows.
 */
@Injectable({ providedIn: 'root' })
export class LayoutMeasurementBatcher implements OnDestroy {
  private static fallbackInstance: LayoutMeasurementBatcher | null = null;

  /** Shared fallback for unit tests that construct components manually outside Angular DI. */
  static resolve(
    batcher: LayoutMeasurementBatcher | null | undefined,
    ngZone: NgZone | null = null,
  ): LayoutMeasurementBatcher {
    if (batcher) return batcher;
    return (LayoutMeasurementBatcher.fallbackInstance ??= new LayoutMeasurementBatcher(ngZone));
  }

  private sharedObserver: ResizeObserver | null = null;
  private readonly ownerTargets = new Map<object, readonly Element[]>();
  private readonly ownerTasks = new Map<object, LayoutMeasurementTask>();
  private readonly targetOwners = new Map<Element, Set<object>>();
  private readonly pendingFrameTasks = new Map<object, LayoutMeasurementTask>();
  private readonly fontsOwners = new Map<Document, Map<object, LayoutMeasurementTask>>();
  /**
   * The `fonts.ready` promise each document's flush waits on. A document that starts loading
   * fonts again replaces its promise, so a wait is tracked per promise rather than per document.
   */
  private readonly fontsWaits = new WeakMap<Document, Promise<unknown>>();
  private rafId: number | null = null;

  constructor(@Optional() private readonly ngZone: NgZone | null = null) {}

  /**
   * Register or update observed elements for `owner`.
   *
   * Returns `true` when the observed target list changed. When `ResizeObserver` is supported and
   * targets are attached, initial observation delivers a measurement before the next paint without
   * forcing a synchronous layout during Angular change detection.
   */
  observe(
    owner: object,
    targets: readonly Element[],
    task: LayoutMeasurementTask,
    options?: { fontsReadyDoc?: Document | null },
  ): boolean {
    const previous = this.ownerTargets.get(owner);
    const doc = options?.fontsReadyDoc ?? null;
    if (previous && arraysEqual(previous, targets)) {
      this.ownerTasks.set(owner, task);
      this.updateFontOwner(doc, owner, task);
      return false;
    }

    if (previous) {
      for (const el of previous) {
        this.detachTarget(owner, el);
      }
    }

    if (targets.length === 0) {
      this.ownerTargets.delete(owner);
      this.ownerTasks.delete(owner);
      this.pendingFrameTasks.delete(owner);
      this.removeFontOwner(owner);
      return previous !== undefined && previous.length > 0;
    }

    this.ownerTasks.set(owner, task);
    const ownedTargets = [...targets];
    this.ownerTargets.set(owner, ownedTargets);
    if (typeof ResizeObserver === 'undefined') {
      this.updateFontOwner(doc, owner, task);
      this.flushTask(task);
      return true;
    }

    const observer = this.ensureObserver();
    let needsInitialMeasure = false;
    for (const el of ownedTargets) {
      let owners = this.targetOwners.get(el);
      if (!owners) {
        owners = new Set();
        this.targetOwners.set(el, owners);
        observer.observe(el);
      } else {
        needsInitialMeasure = true;
      }
      owners.add(owner);
    }

    this.updateFontOwner(doc, owner, task);
    if (needsInitialMeasure) {
      this.schedule(owner, task);
    }
    return true;
  }

  /**
   * Queue a batched `read` -> `write` pass on the next animation frame outside Angular's zone.
   */
  schedule(owner: object, task: LayoutMeasurementTask): void {
    if (typeof requestAnimationFrame === 'undefined') {
      this.flushTask(task);
      return;
    }
    this.pendingFrameTasks.set(owner, task);
    if (this.rafId !== null) {
      return;
    }
    const enqueue = () => {
      this.rafId = requestAnimationFrame(() => {
        this.rafId = null;
        if (this.pendingFrameTasks.size === 0) {
          return;
        }
        const batch = Array.from(this.pendingFrameTasks.entries());
        this.pendingFrameTasks.clear();
        this.flushPairs(batch, false);
      });
    };
    if (this.ngZone) {
      this.ngZone.runOutsideAngular(enqueue);
    } else {
      enqueue();
    }
  }

  /**
   * Stop observing and cancel any pending measurements for `owner`.
   */
  unobserve(owner: object): void {
    const previous = this.ownerTargets.get(owner);
    if (previous) {
      for (const el of previous) {
        this.detachTarget(owner, el);
      }
      this.ownerTargets.delete(owner);
    }
    this.ownerTasks.delete(owner);
    this.pendingFrameTasks.delete(owner);
    this.removeFontOwner(owner);
  }

  ngOnDestroy(): void {
    if (this.rafId !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.sharedObserver?.disconnect();
    this.sharedObserver = null;
    this.ownerTargets.clear();
    this.ownerTasks.clear();
    this.targetOwners.clear();
    this.pendingFrameTasks.clear();
    this.fontsOwners.clear();
  }

  private ensureObserver(): ResizeObserver {
    if (!this.sharedObserver) {
      const create = () =>
        new ResizeObserver((entries) => {
          const batch: Array<[object, LayoutMeasurementTask]> = [];
          const seen = new Set<object>();
          for (const entry of entries) {
            const owners = this.targetOwners.get(entry.target);
            if (!owners) continue;
            for (const owner of owners) {
              if (seen.has(owner)) continue;
              seen.add(owner);
              this.pendingFrameTasks.delete(owner);
              const task = this.ownerTasks.get(owner);
              if (task) {
                batch.push([owner, task]);
              }
            }
          }
          if (batch.length > 0) {
            this.flushPairs(batch, true);
          }
        });
      this.sharedObserver = this.ngZone ? this.ngZone.runOutsideAngular(create) : create();
    }
    return this.sharedObserver;
  }

  private detachTarget(owner: object, target: Element): void {
    const owners = this.targetOwners.get(target);
    if (!owners) return;
    owners.delete(owner);
    if (owners.size === 0) {
      this.targetOwners.delete(target);
      this.sharedObserver?.unobserve(target);
    }
  }

  private updateFontOwner(doc: Document | null, owner: object, task: LayoutMeasurementTask): void {
    this.removeFontOwner(owner, doc ?? undefined);
    if (doc) {
      this.registerFontsReady(doc, owner, task);
    }
  }

  private registerFontsReady(doc: Document, owner: object, task: LayoutMeasurementTask): void {
    if (!doc.fonts?.ready) {
      return;
    }
    // Once a document's fonts have settled, only a new loading window can change a measurement.
    if (this.fontsWaits.has(doc) && doc.fonts.status !== 'loading') {
      return;
    }
    let owners = this.fontsOwners.get(doc);
    if (!owners) {
      owners = new Map();
      this.fontsOwners.set(doc, owners);
    }
    owners.set(owner, task);
    this.awaitFonts(doc);
  }

  /** Flush the document's font owners when its current `fonts.ready` promise resolves. */
  private awaitFonts(doc: Document): void {
    const ready = doc.fonts.ready;
    if (this.fontsWaits.get(doc) === ready) {
      return;
    }
    this.fontsWaits.set(doc, ready);
    const attach = () => {
      void ready.then(() => {
        const registered = this.fontsOwners.get(doc);
        // Fonts that began loading after this promise was read have a promise of their own. The
        // owners stay registered for it, so they are measured again when those fonts arrive.
        const loadingAgain = doc.fonts.status === 'loading' && doc.fonts.ready !== ready;
        if (loadingAgain) {
          this.awaitFonts(doc);
        } else {
          this.fontsOwners.delete(doc);
        }
        if (!registered || registered.size === 0) {
          return;
        }
        this.flushPairs(Array.from(registered.entries()), true);
      });
    };
    if (this.ngZone) {
      this.ngZone.runOutsideAngular(attach);
    } else {
      attach();
    }
  }

  private removeFontOwner(owner: object, keepDoc?: Document): void {
    for (const [doc, owners] of this.fontsOwners.entries()) {
      if (doc === keepDoc) continue;
      owners.delete(owner);
      if (owners.size === 0) {
        this.fontsOwners.delete(doc);
      }
    }
  }

  private flushTask<T>(task: LayoutMeasurementTask<T>): void {
    try {
      const result = task.read();
      if (result !== undefined) {
        task.write(result);
      }
    } catch {
      // Fault isolation: one owner's DOM measurement error must not abort others.
    }
  }

  private flushPairs(batch: Array<[object, LayoutMeasurementTask]>, requireObserved: boolean): void {
    const writes: Array<[object, LayoutMeasurementTask, unknown]> = [];
    for (const [owner, task] of batch) {
      if (requireObserved && !this.ownerTasks.has(owner)) {
        continue;
      }
      try {
        const measurement = task.read();
        if (measurement !== undefined) {
          writes.push([owner, task, measurement]);
        }
      } catch {
        // Isolate read failures across sibling owners.
      }
    }
    for (const [owner, task, measurement] of writes) {
      if (requireObserved && !this.ownerTasks.has(owner)) {
        continue;
      }
      try {
        task.write(measurement);
      } catch {
        // Isolate write failures across sibling owners.
      }
    }
  }
}

function arraysEqual<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}
