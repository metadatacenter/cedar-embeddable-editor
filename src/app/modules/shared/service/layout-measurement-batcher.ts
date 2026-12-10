import { Injectable, NgZone, OnDestroy, Optional } from '@angular/core';

/** Two-phase DOM measurement task: `read` runs across all dirty owners before any `write`. */
export interface LayoutMeasurementTask<T = unknown> {
  read(): T | undefined;
  write(measurement: T): void;
}

/**
 * Coordinates `ResizeObserver` and post-CD geometry checks across fields and headers using one
 * shared `ResizeObserver`, one `document.fonts.ready` listener, and a strict read-then-write
 * batch so N components trigger at most one browser layout instead of N interleaved reflows.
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
  private readonly observedFontsDocs = new WeakSet<Document>();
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
    this.ownerTasks.set(owner, task);
    if (previous && arraysEqual(previous, targets)) {
      return false;
    }

    if (previous) {
      for (const el of previous) {
        this.detachTarget(owner, el);
      }
    }

    if (targets.length === 0) {
      this.ownerTargets.delete(owner);
      this.pendingFrameTasks.delete(owner);
      this.removeFontOwner(owner);
      return previous !== undefined && previous.length > 0;
    }

    this.ownerTargets.set(owner, targets);
    if (typeof ResizeObserver === 'undefined') {
      this.flushTask(task);
      return true;
    }

    const observer = this.ensureObserver();
    for (const el of targets) {
      let owners = this.targetOwners.get(el);
      if (!owners) {
        owners = new Set();
        this.targetOwners.set(el, owners);
        observer.observe(el);
      }
      owners.add(owner);
    }

    const doc = options?.fontsReadyDoc;
    if (doc) {
      this.registerFontsReady(doc, owner, task);
    }
    return true;
  }

  /**
   * Queue a batched `read` -> `write` pass on the next animation frame outside Angular's zone.
   */
  schedule(owner: object, task: LayoutMeasurementTask): void {
    this.ownerTasks.set(owner, task);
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
        this.flushPairs(batch);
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
      this.sharedObserver = new ResizeObserver((entries) => {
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
          this.flushPairs(batch);
        }
      });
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

  private registerFontsReady(doc: Document, owner: object, task: LayoutMeasurementTask): void {
    let owners = this.fontsOwners.get(doc);
    if (!owners) {
      owners = new Map();
      this.fontsOwners.set(doc, owners);
    }
    owners.set(owner, task);
    if (this.observedFontsDocs.has(doc) || !doc.fonts?.ready) {
      return;
    }
    this.observedFontsDocs.add(doc);
    void doc.fonts.ready.then(() => {
      const registered = this.fontsOwners.get(doc);
      if (!registered || registered.size === 0) {
        return;
      }
      this.flushPairs(Array.from(registered.entries()));
    });
  }

  private removeFontOwner(owner: object): void {
    for (const owners of this.fontsOwners.values()) {
      owners.delete(owner);
    }
  }

  private flushTask<T>(task: LayoutMeasurementTask<T>): void {
    const result = task.read();
    if (result !== undefined) {
      task.write(result);
    }
  }

  private flushPairs(batch: Array<[object, LayoutMeasurementTask]>): void {
    const writes: Array<[LayoutMeasurementTask, unknown]> = [];
    for (const [, task] of batch) {
      const measurement = task.read();
      if (measurement !== undefined) {
        writes.push([task, measurement]);
      }
    }
    for (const [task, measurement] of writes) {
      task.write(measurement);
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
