import { componentsAlong, occurrencesOnScreen } from '../../util/component-location';
import {
  AfterViewChecked,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  ElementRef,
  Input,
  OnDestroy,
  OnInit,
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
import { LayoutMeasurementBatcher } from '../../service/layout-measurement-batcher';
import { createStackedPagerTask } from '../../util/pager-layout';
import { problemsForPath } from '../../util/problem-index';

const DESCRIPTION_TEXT =
  ':scope > app-cedar-component-header .cee-description, ' +
  ':scope > .child-component-content > app-cedar-field-spec .cee-field-spec-description';

/** The shared field label, description and value/specification, in CEE and read-only CEF. */
@Component({
  selector: '[cedarFieldPresentation]',
  templateUrl: './cedar-field-presentation.component.html',
  styleUrls: ['./cedar-field-presentation.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: false,
  // The messages its widget draws mark a warning by what this field shows, not by a field around it.
  providers: [{ provide: FieldSeverity, useExisting: CedarFieldPresentationComponent }],
})
export class CedarFieldPresentationComponent implements OnInit, AfterViewChecked, OnDestroy, FieldSeverity {
  private readonly description = new DescriptionLink();
  private descriptionLinked = false;
  private cachedDescEl: Element | null = null;
  private cachedWidgetEl: Element | null = null;
  private cachedControls: Element[] = [];
  private cachedDescDrawn: boolean | null = null;
  private cachedReadOnly: boolean | null = null;
  private cachedMultiPagerEl: Element | null = null;
  private cachedPagerContainer: Element | null = null;
  private pagerLayoutTargets: Element[] = [];
  private pagerObserved = false;
  private scopeUnsubscribe: (() => void) | null = null;
  @Input({ required: true }) handlerContext!: HandlerContext;
  @Input() showContent = true;
  @Input() showHeader = true;
  @Input() showFieldType = false;
  // The Designer uses the standalone field to edit defaults. A constraint violation blocks that edit.
  @Input() standaloneField = false;
  component!: CedarComponent;
  decision: FieldWidgetDecision = { kind: 'none' };

  // Optional, so a spec can build the component without a view.
  constructor(
    @Optional() private readonly elementRef: ElementRef<HTMLElement> | null = null,
    @Optional() private readonly layoutBatcher: LayoutMeasurementBatcher | null = null,
    @Optional() private readonly cdr: ChangeDetectorRef | null = null,
    @Optional() private readonly destroyRef: DestroyRef | null = null,
  ) {}

  ngOnInit(): void {
    this.resubscribeScope();
    this.destroyRef?.onDestroy(() => {
      this.scopeUnsubscribe?.();
      this.scopeUnsubscribe = null;
    });
  }

  private resubscribeScope(): void {
    this.scopeUnsubscribe?.();
    this.scopeUnsubscribe = null;
    if (this.handlerContext?.subscribeScope && this.cdr && this.component) {
      this.scopeUnsubscribe = this.handlerContext.subscribeScope(this.component.path, () => this.cdr?.markForCheck());
    }
  }

  @Input({ required: true }) set componentToRender(component: CedarComponent) {
    this.component = component;
    this.decision = decideFieldWidget(component);
    this.cachedDescEl = null;
    this.cachedWidgetEl = null;
    this.cachedControls = [];
    this.cachedMultiPagerEl = null;
    this.cachedPagerContainer = null;
    this.cachedDescDrawn = null;
    this.resubscribeScope();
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
   * Whether the description is drawn visibly below the header (by `app-cedar-field-spec` in
   * read-only mode, or inside `<mat-card-content>` for static image and YouTube blocks). The
   * header then leaves out its visually hidden copy, which a screen reader would read as well.
   */
  get descriptionDrawn(): boolean {
    if (!this.showContent) return false;
    if (
      this.decision.kind === 'static' &&
      (this.decision.renderer === 'image' || this.decision.renderer === 'youtube')
    ) {
      return true;
    }
    return this.handlerContext.readOnlyMode && this.describedBelow !== null;
  }

  /**
   * Tie the description to the widget's controls, beside whatever else describes them.
   *
   * Read after each render, because a widget draws a different control as its value or its mode
   * changes, and a control drawn afresh carries none of the ids its predecessor did.
   */
  ngAfterViewChecked(): void {
    const host = this.elementRef?.nativeElement;
    this.syncDescriptionLink(host);
    const hasTargets = this.observePagerLayout(host);
    if (!hasTargets && host?.classList.contains('stacked-editable-pager')) {
      host.classList.remove('stacked-editable-pager');
    }
  }

  private syncDescriptionLink(host: HTMLElement | undefined): void {
    if (!host || !this.component?.labelInfo?.description) {
      if (this.descriptionLinked) {
        this.description.clear();
        this.descriptionLinked = false;
      }
      this.cachedDescEl = null;
      this.cachedControls = [];
      return;
    }
    const readOnly = this.handlerContext?.readOnlyMode ?? false;
    const descDrawn = this.descriptionDrawn;
    const widget =
      this.cachedWidgetEl && this.cachedWidgetEl.isConnected
        ? this.cachedWidgetEl
        : host.querySelector(':scope > .child-component-content > app-cedar-field-widget');
    this.cachedWidgetEl = widget;
    const controls = widget ? [...widget.querySelectorAll(FIELD_CONTROLS)] : [];
    if (
      this.descriptionLinked &&
      this.cachedDescDrawn === descDrawn &&
      this.cachedReadOnly === readOnly &&
      this.cachedDescEl?.isConnected &&
      controls.length === this.cachedControls.length &&
      controls.every((el, idx) => el === this.cachedControls[idx])
    ) {
      return;
    }
    this.cachedDescDrawn = descDrawn;
    this.cachedReadOnly = readOnly;
    const text =
      this.cachedDescEl && this.cachedDescEl.isConnected ? this.cachedDescEl : host.querySelector(DESCRIPTION_TEXT);
    this.cachedDescEl = text;
    const textId = text?.id || null;
    if (textId === null) {
      if (this.descriptionLinked) {
        this.description.clear();
        this.descriptionLinked = false;
      }
      this.cachedControls = [];
      return;
    }
    this.cachedControls = controls;
    this.description.set(textId, controls);
    this.descriptionLinked = true;
  }

  /**
   * Measure again when the heading or the pager row changes size. The host is not observed: the
   * stacking class changes its height, and an observed box that its own observer's callback resizes
   * is a ResizeObserver loop. The heading spans the host's width, so a width change still arrives.
   * The targets follow the rendered nodes, which a later render can replace.
   */
  private observePagerLayout(host: HTMLElement | undefined): boolean {
    if (!host || typeof ResizeObserver === 'undefined' || this.handlerContext?.readOnlyMode) {
      if (this.pagerObserved) {
        LayoutMeasurementBatcher.resolve(this.layoutBatcher).unobserve(this);
        this.pagerObserved = false;
      }
      this.pagerLayoutTargets = [];
      this.cachedPagerContainer = null;
      return false;
    }
    if (
      this.pagerObserved &&
      this.pagerLayoutTargets.length > 0 &&
      this.pagerLayoutTargets.every((el) => el.isConnected) &&
      this.cachedPagerContainer?.isConnected &&
      this.cachedPagerContainer.classList.contains('pager-container')
    ) {
      return true;
    }
    const pagerHost =
      this.cachedMultiPagerEl && this.cachedMultiPagerEl.isConnected
        ? this.cachedMultiPagerEl
        : host.querySelector(':scope > app-cedar-multi-pager');
    this.cachedMultiPagerEl = pagerHost;
    const targets = pagerHost
      ? [...host.querySelectorAll(':scope > app-cedar-component-header, :scope > app-cedar-multi-pager > div')]
      : [];
    const heading = host.querySelector(':scope > app-cedar-component-header');
    const pagerContainer = pagerHost?.querySelector('.pager-container') ?? null;
    if (targets.length === 0 || !heading || !pagerContainer) {
      if (this.pagerObserved) {
        LayoutMeasurementBatcher.resolve(this.layoutBatcher).unobserve(this);
        this.pagerObserved = false;
      }
      this.pagerLayoutTargets = [];
      this.cachedPagerContainer = null;
      return false;
    }
    if (
      this.pagerObserved &&
      pagerContainer === this.cachedPagerContainer &&
      targets.length === this.pagerLayoutTargets.length &&
      targets.every((t, i) => t === this.pagerLayoutTargets[i])
    ) {
      return true;
    }
    this.pagerLayoutTargets = targets;
    this.cachedPagerContainer = pagerContainer;
    this.pagerObserved = true;
    LayoutMeasurementBatcher.resolve(this.layoutBatcher).observe(
      this,
      targets,
      createStackedPagerTask(host, host, heading, pagerContainer),
    );
    return true;
  }

  ngOnDestroy(): void {
    if (this.pagerObserved) {
      LayoutMeasurementBatcher.resolve(this.layoutBatcher).unobserve(this);
      this.pagerObserved = false;
    }
    if (this.descriptionLinked) {
      this.description.clear();
      this.descriptionLinked = false;
    }
  }

  get inputType(): string | null {
    return this.decision.kind === 'none' ? null : this.decision.component.basicInfo.inputType;
  }

  get warningOnly(): boolean {
    const context = this.handlerContext;
    if (context.readOnlyMode || this.standaloneField) return false;
    const rawProblems = problemsForPath(context.dataContext.dataQualityReport, this.component.path);
    if (rawProblems.length === 0) return false;
    const chain = componentsAlong(context.dataContext.templateRepresentation, this.component.path) ?? [];
    const current = occurrencesOnScreen(chain, context.multiInstanceObjectService);
    const above = occurrencesOnScreen(chain.slice(0, -1), context.multiInstanceObjectService);
    const same = <T>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((v, i) => v === b[i]);
    const problems = rawProblems.filter((p) =>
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
