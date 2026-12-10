import { LayoutMeasurementTask } from '../service/layout-measurement-batcher';

const PAGER_CONTROLS_SELECTOR = 'mat-chip-option, button';

/** Shared scratch Range avoids allocating a Range per label span inside layout measurement batches. */
let scratchRange: Range | null = null;

function getScratchRange(doc: Document): Range {
  if (!scratchRange || scratchRange.startContainer?.ownerDocument !== doc) {
    scratchRange = doc.createRange();
  }
  return scratchRange;
}

export interface StackedPagerOptions {
  className?: string;
  textSelector?: string;
  skipWhenEmpty?: boolean;
}

/**
 * Compute whether `pager` controls collide with inline text inside `heading`.
 * Returns `undefined` when the container has zero width (hidden) or lacks visible controls
 * (when `skipWhenEmpty` is true).
 */
export function createStackedPagerTask(
  targetClassHost: HTMLElement,
  boundsElement: HTMLElement,
  heading: Element,
  pager: Element,
  options: StackedPagerOptions = {},
): LayoutMeasurementTask<boolean> {
  const className = options.className ?? 'stacked-editable-pager';
  const textSelector = options.textSelector ?? '.title-label, .required-slot, .multi-instance-range';
  const skipWhenEmpty = options.skipWhenEmpty ?? false;

  return {
    read(): boolean | undefined {
      if (boundsElement.getBoundingClientRect().width === 0) {
        return undefined;
      }
      const controlElements = pager.querySelectorAll(PAGER_CONTROLS_SELECTOR);
      let firstControl = Number.POSITIVE_INFINITY;
      for (let i = 0; i < controlElements.length; i++) {
        const box = controlElements[i].getBoundingClientRect();
        if (box.width > 0 && box.left < firstControl) {
          firstControl = box.left;
        }
      }
      if (!Number.isFinite(firstControl)) {
        return skipWhenEmpty ? undefined : false;
      }
      const doc = heading.ownerDocument;
      const range = getScratchRange(doc);
      const labels = heading.querySelectorAll(textSelector);
      try {
        for (let i = 0; i < labels.length; i++) {
          range.selectNodeContents(labels[i]);
          const rects = range.getClientRects();
          for (let j = 0; j < rects.length; j++) {
            if (rects[j].right + 8 > firstControl) {
              return true;
            }
          }
        }
        return false;
      } finally {
        // Release references to measured DOM nodes so detached trees are not retained.
        range.setStart(doc, 0);
        range.collapse(true);
      }
    },
    write(stacked: boolean): void {
      if (targetClassHost.classList.contains(className) !== stacked) {
        targetClassHost.classList.toggle(className, stacked);
      }
    },
  };
}
