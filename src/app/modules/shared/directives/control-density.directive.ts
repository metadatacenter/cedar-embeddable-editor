import { Directive, DoCheck, ElementRef, OnDestroy, OnInit, inject } from '@angular/core';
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
export class ControlDensityDirective implements OnInit, DoCheck, OnDestroy {
  private readonly element = inject<ElementRef<HTMLTextAreaElement>>(ElementRef).nativeElement;
  private readonly autosize = inject(CdkTextareaAutosize);
  private observer?: MutationObserver;
  private sizeObserver?: ResizeObserver;
  private attached = false;

  ngOnInit(): void {
    this.syncAttachment();
  }

  ngDoCheck(): void {
    this.syncAttachment();
  }

  private syncAttachment(): void {
    if (!this.autosize.enabled) {
      if (this.attached) {
        this.disconnectObservers();
      }
      return;
    }
    if (this.attached) {
      return;
    }
    this.attached = true;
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
      if (!this.autosize.enabled) return;
      applyMinRows();
      this.autosize.resizeToFitContent(true);
    };
    if (host) {
      this.observer = new MutationObserver(apply);
      this.observer.observe(host, { attributes: true, attributeFilter: ['density', 'style'] });
    }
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

  private disconnectObservers(): void {
    this.attached = false;
    this.observer?.disconnect();
    this.observer = undefined;
    this.sizeObserver?.disconnect();
    this.sizeObserver = undefined;
  }

  ngOnDestroy(): void {
    this.disconnectObservers();
  }
}
