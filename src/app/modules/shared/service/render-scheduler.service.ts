import { afterNextRender, AfterRenderRef, Injectable, Injector, OnDestroy } from '@angular/core';

interface PendingRender {
  generation: number;
  ref: AfterRenderRef;
  resolve: (ran: boolean) => void;
}

/**
 * The one place CEE waits for Angular to turn state into live widgets.
 *
 * A new transition supersedes the previous one. This matters when several host
 * inputs arrive in one turn, or when a user pages faster than Angular renders:
 * only the newest state may be pushed through the live-component registry.
 */
@Injectable()
export class RenderSchedulerService implements OnDestroy {
  private generation = 0;
  private readonly pending = new Map<string, PendingRender>();
  private destroyed = false;

  constructor(private readonly injector: Injector) {}

  /**
   * Run `task` after Angular's next completed render; resolve false if superseded
   * by a newer task in the same `lane` or cancelled wholesale.
   */
  schedule(task: () => void, lane = 'default'): Promise<boolean> {
    if (this.destroyed) {
      return Promise.resolve(false);
    }

    this.cancelLane(lane);
    const generation = ++this.generation;

    return new Promise<boolean>((resolve, reject) => {
      const pending: PendingRender = {
        generation,
        ref: afterNextRender(
          () => {
            if (this.destroyed || this.pending.get(lane) !== pending) {
              resolve(false);
              return;
            }
            this.pending.delete(lane);
            try {
              task();
              resolve(true);
            } catch (error) {
              reject(error);
            }
          },
          { injector: this.injector },
        ),
        resolve,
      };
      this.pending.set(lane, pending);
    });
  }

  /** Invalidate work queued against an older component tree. */
  cancel(): void {
    ++this.generation;
    for (const lane of [...this.pending.keys()]) {
      this.cancelLane(lane);
    }
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.cancel();
  }

  private cancelLane(lane: string): void {
    const pending = this.pending.get(lane);
    if (pending === undefined) {
      return;
    }
    this.pending.delete(lane);
    pending.ref.destroy();
    pending.resolve(false);
  }
}
