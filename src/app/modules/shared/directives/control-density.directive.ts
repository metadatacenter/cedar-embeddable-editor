import { Directive, ElementRef, OnDestroy, OnInit, inject } from '@angular/core';
import { CdkTextareaAutosize } from '@angular/cdk/text-field';

/**
 * Marks the growing box that holds a read-only line of text. A long value wraps in it, and a short
 * one keeps the one row of the line it replaces.
 */
export const LINE_VALUE_CLASS = 'cee-line-value';

/**
 * Apply the shared density to autosizing textareas through CDK's public API.
 *
 * A paragraph starts at the density's rows. A line value states no rows, so it starts at one. Both
 * are measured again when the density changes, since that changes the line they are set in.
 */
@Directive({ selector: 'textarea[cdkTextareaAutosize]', standalone: true })
export class ControlDensityDirective implements OnInit, OnDestroy {
  private readonly element = inject<ElementRef<HTMLTextAreaElement>>(ElementRef).nativeElement;
  private readonly autosize = inject(CdkTextareaAutosize);
  private observer?: MutationObserver;
  private sizeObserver?: ResizeObserver;
  ngOnInit(): void {
    const root = this.element.getRootNode();
    const host = root instanceof ShadowRoot ? root.host : null;
    const lineValue = this.element.classList.contains(LINE_VALUE_CLASS);
    const applyMinRows = () => {
      if (!lineValue) {
        const rows = Number(getComputedStyle(this.element).getPropertyValue('--_cedar-textarea-rows').trim());
        this.autosize.minRows = rows > 0 ? rows : 6;
      }
    };
    const apply = () => {
      applyMinRows();
      this.autosize.resizeToFitContent(true);
    };
    if (host) {
      this.observer = new MutationObserver(apply);
      this.observer.observe(host, { attributes: true, attributeFilter: ['density', 'style'] });
    }
    // Hosts can build the editor under display:none while loading saved metadata.
    // CDK cannot measure there, and revealing the host does not trigger change detection.
    // Measure when the box gains width, and when a container changes its available width.
    // Ignore height-only notifications caused by the autosize operation itself.
    // Wait until initial ResizeObserver notification confirms initial width: when already
    // visible on mount (width > 0), CdkTextareaAutosize.ngAfterViewInit already measured once
    // with `minRows` applied here; only re-measure if revealed from 0 width or resized later.
    if (typeof ResizeObserver !== 'undefined') {
      applyMinRows();
      let width: number | null = null;
      this.sizeObserver = new ResizeObserver(([entry]) => {
        const next = entry.contentRect.width;
        if (next === width) return;
        const wasNull = width === null;
        width = next;
        if (wasNull && next > 0) return;
        if (width > 0) {
          this.sizeObserver?.unobserve(this.element);
          apply();
          requestAnimationFrame(() => this.sizeObserver?.observe(this.element));
        }
      });
      this.sizeObserver.observe(this.element);
    } else {
      apply();
    }
  }
  ngOnDestroy(): void {
    this.observer?.disconnect();
    this.sizeObserver?.disconnect();
    this.sizeObserver = undefined;
  }
}
