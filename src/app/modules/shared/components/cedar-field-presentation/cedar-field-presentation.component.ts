import { componentsAlong, occurrencesOnScreen } from '../../util/component-location';
import {
  AfterViewChecked,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Input,
  OnDestroy,
  Optional,
} from '@angular/core';
import { CedarComponent } from '../../models/component/cedar-component.model';
import { HandlerContext } from '../../util/handler-context';
import { decideFieldWidget, FieldWidgetDecision } from '../cedar-component-renderer/component-render-decision';
import { fieldTypeIcon } from '../../util/field-type-icon';
import { DescriptionLink, FIELD_CONTROLS } from '../../a11y/message-links';
import { FieldComponent } from '../../models/component/field-component.model';
import { StaticFieldComponent } from '../../models/static/static-field-component.model';
import { FieldSeverity } from '../../a11y/field-severity';

/**
 * Where a field's description is in the page: the visually hidden text in its header while editing,
 * or the paragraph read-only rendering draws below the header. At most one of the two is drawn.
 */
const DESCRIPTION_TEXT =
  ':scope > app-cedar-component-header .cee-description, ' +
  ':scope > .child-component-content > app-cedar-field-spec .cee-field-spec-description';

/** The shared field label, description and value/specification, in CEE and read-only CEF. */
@Component({
  selector: '[cedarFieldPresentation]',
  templateUrl: './cedar-field-presentation.component.html',
  styleUrls: ['./cedar-field-presentation.component.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
  // The messages its widget draws mark a warning by what this field shows, not by a field around it.
  providers: [{ provide: FieldSeverity, useExisting: CedarFieldPresentationComponent }],
})
export class CedarFieldPresentationComponent implements AfterViewChecked, OnDestroy, FieldSeverity {
  private readonly description = new DescriptionLink();
  private pagerLayoutObserver: ResizeObserver | null = null;
  private pagerLayoutTargets: Element[] = [];
  @Input({ required: true }) handlerContext!: HandlerContext;
  @Input() showContent = true;
  @Input() showHeader = true;
  @Input() showFieldType = false;
  component!: CedarComponent;
  decision: FieldWidgetDecision = { kind: 'none' };

  // Optional, so a spec can build the component without a view.
  constructor(@Optional() private readonly elementRef: ElementRef<HTMLElement> | null = null) {}

  @Input({ required: true }) set componentToRender(component: CedarComponent) {
    this.component = component;
    this.decision = decideFieldWidget(component);
  }

  /** The component, where it can state its description as a paragraph below its header, or null. */
  get describedBelow(): FieldComponent | StaticFieldComponent | null {
    const decision = this.decision;
    return decision.kind === 'field' ||
      (decision.kind === 'static' && decision.renderer !== 'image' && decision.renderer !== 'youtube')
      ? decision.component
      : null;
  }

  /**
   * Whether the description is drawn as that paragraph, which only read-only rendering does. The
   * header then leaves out its visually hidden copy, which a screen reader would read as well.
   */
  get descriptionDrawn(): boolean {
    return this.showContent && this.describedBelow !== null && this.handlerContext.readOnlyMode;
  }

  /**
   * Tie the description to the widget's controls, beside whatever else describes them.
   *
   * Read after each render, because a widget draws a different control as its value or its mode
   * changes, and a control drawn afresh carries none of the ids its predecessor did.
   */
  ngAfterViewChecked(): void {
    const host = this.elementRef?.nativeElement;
    const text = host?.querySelector(DESCRIPTION_TEXT);
    const widget = host?.querySelector(':scope > .child-component-content > app-cedar-field-widget');
    this.description.set(text?.id || null, widget ? [...widget.querySelectorAll(FIELD_CONTROLS)] : []);
    if (
      this.observePagerLayout(host) ||
      (this.pagerLayoutTargets.length === 0 && host?.classList.contains('stacked-editable-pager'))
    ) {
      this.updatePagerPlacement();
    }
  }

  /**
   * Measure again when the heading or the pager row changes size. The host is not observed: the
   * stacking class changes its height, and an observed box that its own observer's callback resizes
   * is a ResizeObserver loop. The heading spans the host's width, so a width change still arrives.
   * The targets follow the rendered nodes, which a later render can replace.
   */
  private observePagerLayout(host: HTMLElement | undefined): boolean {
    if (!host || typeof ResizeObserver === 'undefined') return false;
    const targets = host.querySelector(':scope > app-cedar-multi-pager')
      ? [...host.querySelectorAll(':scope > app-cedar-component-header, :scope > app-cedar-multi-pager > div')]
      : [];
    const unchanged =
      targets.length === this.pagerLayoutTargets.length &&
      targets.every((target, index) => target === this.pagerLayoutTargets[index]);
    if (unchanged) return false;
    this.pagerLayoutObserver?.disconnect();
    this.pagerLayoutTargets = targets;
    if (targets.length === 0) {
      this.pagerLayoutObserver = null;
      return true;
    }
    this.pagerLayoutObserver ??= new ResizeObserver(() => this.updatePagerPlacement());
    for (const target of targets) this.pagerLayoutObserver.observe(target);
    return true;
  }

  /** Keep the ordinary shared row, but use the narrow layout when its actual contents collide. */
  private updatePagerPlacement(): void {
    const host = this.elementRef?.nativeElement;
    if (!host) return;
    const pager = host.querySelector(':scope > app-cedar-multi-pager .pager-container');
    const heading = host.querySelector(':scope > app-cedar-component-header');
    if (!pager || !heading) {
      // Removing an absent token still writes an existing class attribute. A view
      // check must not schedule another observer/change-detection turn when settled.
      if (host.classList.contains('stacked-editable-pager')) {
        host.classList.remove('stacked-editable-pager');
      }
      return;
    }
    // Hidden hosts have no geometry yet; the observer measures them when revealed.
    if (host.getBoundingClientRect().width === 0) return;
    const controls = [...pager.querySelectorAll('mat-chip-option, button')]
      .map((control) => control.getBoundingClientRect())
      .filter((box) => box.width > 0);
    const firstControl = Math.min(...controls.map((box) => box.left));
    const texts = [...heading.querySelectorAll('.title-label, .required-slot, .multi-instance-range')].flatMap(
      (label) => {
        const range = document.createRange();
        range.selectNodeContents(label);
        return [...range.getClientRects()];
      },
    );
    host.classList.toggle(
      'stacked-editable-pager',
      texts.some((box) => box.right + 8 > firstControl),
    );
  }

  ngOnDestroy(): void {
    this.pagerLayoutObserver?.disconnect();
    this.description.clear();
  }

  get inputType(): string | null {
    return this.decision.kind === 'none' ? null : this.decision.component.basicInfo.inputType;
  }

  get warningOnly(): boolean {
    const context = this.handlerContext;
    if (context.readOnlyMode) return false;
    const chain = componentsAlong(context.dataContext.templateRepresentation, this.component.path) ?? [];
    const current = occurrencesOnScreen(chain, context.multiInstanceObjectService);
    const above = occurrencesOnScreen(chain.slice(0, -1), context.multiInstanceObjectService);
    const same = <T>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((v, i) => v === b[i]);
    const problems = (context.dataContext.dataQualityReport?.problems ?? []).filter(
      (p) =>
        same(p.path, this.component.path) &&
        same(
          p.occurrences,
          p.code === 'required' || p.code === 'minItems' || p.code === 'maxItems' || p.code === 'templateConstraint'
            ? above
            : current,
        ),
    );
    return problems.some((p) => p.severity === 'warning') && !problems.some((p) => p.severity === 'error');
  }

  readonly typeIcon = fieldTypeIcon;
}
