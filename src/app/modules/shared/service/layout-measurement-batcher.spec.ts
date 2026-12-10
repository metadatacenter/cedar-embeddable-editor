// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LayoutMeasurementBatcher } from './layout-measurement-batcher';

class FakeResizeObserver {
  static lastInstance: FakeResizeObserver | null = null;
  readonly observed = new Set<Element>();
  constructor(private readonly cb: ResizeObserverCallback) {
    FakeResizeObserver.lastInstance = this;
  }
  observe(el: Element): void {
    this.observed.add(el);
  }
  unobserve(el: Element): void {
    this.observed.delete(el);
  }
  disconnect(): void {
    this.observed.clear();
  }
  trigger(targets: Element[]): void {
    const entries = targets.map((target) => ({ target }) as ResizeObserverEntry);
    this.cb(entries, this as unknown as ResizeObserver);
  }
}

describe('LayoutMeasurementBatcher', () => {
  const origResizeObserver = globalThis.ResizeObserver;

  afterEach(() => {
    globalThis.ResizeObserver = origResizeObserver;
    FakeResizeObserver.lastInstance = null;
  });

  it('batches all reads before all writes across owners sharing one ResizeObserver', () => {
    globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;
    const batcher = new LayoutMeasurementBatcher();
    const order: string[] = [];
    const owner1 = {};
    const owner2 = {};
    const el1 = document.createElement('div');
    const el2 = document.createElement('div');

    expect(
      batcher.observe(owner1, [el1], {
        read: () => {
          order.push('r1');
          return 'w1';
        },
        write: (v) => order.push(String(v)),
      }),
    ).toBe(true);
    expect(
      batcher.observe(owner2, [el2], {
        read: () => {
          order.push('r2');
          return 'w2';
        },
        write: (v) => order.push(String(v)),
      }),
    ).toBe(true);
    FakeResizeObserver.lastInstance?.trigger([el1, el2]);
    expect(order).toEqual(['r1', 'r2', 'w1', 'w2']);

    // Repeated identical targets return false.
    expect(
      batcher.observe(owner1, [el1], {
        read: () => 'x',
        write: () => {},
      }),
    ).toBe(false);

    batcher.unobserve(owner1);
    expect(FakeResizeObserver.lastInstance?.observed.has(el1)).toBe(false);
    expect(FakeResizeObserver.lastInstance?.observed.has(el2)).toBe(true);
    batcher.ngOnDestroy();
  });

  it('runs a scheduled rAF batch outside Angular zone and avoids double execution when ResizeObserver fires first', () => {
    globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;
    const runOutsideAngular = vi.fn((fn: () => void) => fn());
    const batcher = new LayoutMeasurementBatcher({ runOutsideAngular } as never);
    const owner = {};
    const el = document.createElement('div');
    let reads = 0;
    const task = {
      read: () => ++reads,
      write: () => {},
    };

    batcher.observe(owner, [el], task);
    batcher.schedule(owner, task);
    expect(runOutsideAngular).toHaveBeenCalledTimes(2);

    // ResizeObserver flushes and clears the pending rAF entry for the same owner.
    FakeResizeObserver.lastInstance?.trigger([el]);
    expect(reads).toBe(1);
    batcher.ngOnDestroy();
  });

  it('updates fontsReady tasks on equal-target re-observe, isolates faults, and schedules shared targets', async () => {
    globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;
    const batcher = new LayoutMeasurementBatcher();
    const el = document.createElement('div');
    let resolveFonts!: () => void;
    const fontsReady = new Promise<void>((resolve) => {
      resolveFonts = resolve;
    });
    const fakeDoc = { fonts: { ready: fontsReady, status: 'loading' } } as unknown as Document;

    const log: string[] = [];
    const owner1 = {};
    const owner2 = {};
    batcher.observe(
      owner1,
      [el],
      {
        read: () => 'v1',
        write: (v) => log.push(`o1:${v}`),
      },
      { fontsReadyDoc: fakeDoc },
    );
    batcher.observe(
      owner1,
      [el],
      {
        read: () => {
          throw new Error('boom');
        },
        write: () => log.push('should-not-run'),
      },
      { fontsReadyDoc: fakeDoc },
    );
    batcher.observe(
      owner2,
      [el],
      {
        read: () => 'ok',
        write: (v) => log.push(`o2:${v}`),
      },
      { fontsReadyDoc: fakeDoc },
    );

    resolveFonts();
    await Promise.resolve();
    await Promise.resolve();
    expect(log).toEqual(['o2:ok']);

    batcher.observe(owner1, [], { read: () => 'empty', write: () => {} });
    batcher.unobserve(owner2);
    batcher.ngOnDestroy();
  });
});
