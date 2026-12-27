import {
  AfterViewChecked,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  ElementRef,
  Input,
  OnChanges,
  OnDestroy,
  OnInit,
  Optional,
  SimpleChanges,
  ViewEncapsulation,
} from '@angular/core';
import { CedarComponent } from '../../models/component/cedar-component.model';
import { ElementComponent } from '../../models/component/element-component.model';
import { MultiElementComponent } from '../../models/element/multi-element-component.model';
import { FieldComponent } from '../../models/component/field-component.model';
import { MultiFieldComponent } from '../../models/field/multi-field-component.model';
import { HandlerContext } from '../../util/handler-context';
import { PageBreakPaginatorService } from '../../service/page-break-paginator.service';
import { ComponentRenderDecision, decideComponentRender } from './component-render-decision';
import { specHeaderFactsOf } from '../../util/field-spec';
import { FieldRevealService, RevealTarget } from '../../service/field-reveal.service';
import { ShortenedName } from '../cedar-component-header/cedar-component-header.component';
import { LayoutMeasurementBatcher } from '../../service/layout-measurement-batcher';
import { createStackedPagerTask } from '../../util/pager-layout';

@Component({
  selector: 'app-cedar-component-renderer',
  templateUrl: './cedar-component-renderer.component.html',
  styleUrls: ['./cedar-component-renderer.component.scss'],
  encapsulation: ViewEncapsulation.Emulated,
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: false,
})
export class CedarComponentRendererComponent implements OnInit, OnChanges, AfterViewChecked, OnDestroy, RevealTarget {
  renderDecision: ComponentRenderDecision | null = null;
  panelOpenState = false;
  /** An element's name while its header shortens it, which the header then shows in a tooltip. */
  shortenedName: ShortenedName | null = null;
  private shown: CedarComponent | null = null;
  private observedPanel: HTMLElement | null = null;
  private cachedHeading: Element | null = null;
  private cachedPanelBody: Element | null = null;
  private cachedPager: HTMLElement | null = null;
  private pagerLayoutTargets: Element[] = [];
  private pagerObserved = false;
  private scopeUnsubscribe: (() => void) | null = null;

  /*
   * Both optional, and null by default, because a renderer is also built by hand to
   * test its decisions, where nothing is on a page to reveal.
   */
  constructor(
    @Optional() private readonly elementRef: ElementRef<HTMLElement> | null = null,
    @Optional() private readonly reveal: FieldRevealService | null = null,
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
    if (this.handlerContext?.subscribeScope && this.cdr && this.shown) {
      this.scopeUnsubscribe = this.handlerContext.subscribeScope(this.shown.path, () => this.cdr?.markForCheck());
    }
  }

  get host(): HTMLElement | null {
    return this.elementRef?.nativeElement ?? null;
  }
  @Input({ required: true }) handlerContext!: HandlerContext;
  @Input({ required: true }) pageBreakPaginatorService!: PageBreakPaginatorService;
  private _allExpanded = false;
  @Input()
  get allExpanded(): boolean {
    return this._allExpanded;
  }

  set allExpanded(allExpanded: boolean) {
    this.panelOpenState = allExpanded;
    this._allExpanded = allExpanded;
  }

  /** Monotonic counter from the toolbar Expand All / Collapse All buttons so repeated clicks still apply after manual toggles. */
  @Input() expandRevision = 0;
  @Input({ required: true }) set componentToRender(componentToRender: CedarComponent) {
    this.renderDecision = decideComponentRender(componentToRender);
    if (this.shown !== null) {
      this.reveal?.unregisterTarget(this.shown, this);
    }
    this.shown = componentToRender;
    this.reveal?.registerTarget(componentToRender, this);
    this.resubscribeScope();
  }

  ngOnDestroy(): void {
    if (this.pagerObserved) {
      LayoutMeasurementBatcher.resolve(this.layoutBatcher).unobserve(this);
      this.pagerObserved = false;
    }
    if (this.shown !== null) {
      this.reveal?.unregisterTarget(this.shown, this);
    }
  }

  ngAfterViewChecked(): void {
    if (this.renderDecision?.kind !== 'element') {
      if (this.observedPanel !== null || this.pagerObserved) {
        this.observedPanel = null;
        this.cachedHeading = null;
        this.cachedPanelBody = null;
        this.cachedPager = null;
        this.unobservePagerLayout();
      }
      return;
    }
    const panel =
      this.observedPanel && this.observedPanel.isConnected
        ? this.observedPanel
        : (this.host?.querySelector<HTMLElement>(':scope > mat-accordion > mat-expansion-panel') ?? null);
    if (panel !== this.observedPanel) {
      this.observedPanel = panel;
      this.cachedHeading = null;
      this.cachedPanelBody = null;
      this.cachedPager = null;
    }
    this.observeElementPagerLayout(panel);
  }

  private unobservePagerLayout(): void {
    if (this.pagerObserved) {
      LayoutMeasurementBatcher.resolve(this.layoutBatcher).unobserve(this);
      this.pagerObserved = false;
    }
    this.pagerLayoutTargets = [];
  }

  /**
   * Measure again when the heading or the pager's chips or actions change size. The panel is not
   * observed: the stacking class changes its height, and an observed box that its own observer's
   * callback resizes is a ResizeObserver loop. The heading spans the panel's width, so a width change
   * still arrives, and the chips and actions report paging and added or removed occurrences. The
   * targets follow the rendered nodes, which a later render can replace.
   */
  private observeElementPagerLayout(panel: HTMLElement | null): void {
    if (!panel || typeof ResizeObserver === 'undefined') {
      if (this.pagerObserved) this.unobservePagerLayout();
      return;
    }
    if (!this.cachedHeading || !this.cachedHeading.isConnected) {
      this.cachedHeading = panel.querySelector(':scope > mat-expansion-panel-header');
    }
    if (!this.cachedPanelBody || !this.cachedPanelBody.isConnected) {
      this.cachedPanelBody = panel.querySelector('.mat-expansion-panel-body');
    }
    if (!this.cachedPager || !this.cachedPager.isConnected) {
      this.cachedPager = this.cachedPanelBody?.querySelector<HTMLElement>(':scope > app-cedar-multi-pager') ?? null;
    }
    const heading = this.cachedHeading;
    const pager = this.cachedPager;
    if (!heading || !pager) {
      if (this.pagerObserved) this.unobservePagerLayout();
      return;
    }
    const targets: Element[] = [
      heading,
      ...pager.querySelectorAll(':scope > div > .pager-chips, :scope > div > .pager-actions'),
    ];
    if (
      this.pagerObserved &&
      targets.length === this.pagerLayoutTargets.length &&
      targets.every((t, i) => t === this.pagerLayoutTargets[i])
    ) {
      return;
    }
    this.pagerLayoutTargets = targets;
    this.pagerObserved = true;
    LayoutMeasurementBatcher.resolve(this.layoutBatcher).observe(
      this,
      targets,
      createStackedPagerTask(pager, panel, heading, pager, {
        className: 'stacked-element-pager',
        textSelector: '.title-label, .multi-instance-range',
        skipWhenEmpty: true,
      }),
    );
  }

  /** Expand the element's panel, so a reveal can reach what it holds. */
  open(): void {
    this.panelOpenState = true;
    this.cdr?.markForCheck();
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['expandRevision'] && !changes['expandRevision'].firstChange) {
      this.panelOpenState = this._allExpanded;
    }
    if (changes['componentToRender'] && this.renderDecision?.kind === 'unsupported') {
      this.handlerContext.messageHandlerService.error(this.renderDecision.reason);
    }
  }

  shouldRenderContentOfIterable(iterableComponent: ElementComponent): boolean {
    if (iterableComponent instanceof MultiElementComponent) {
      if (!this.handlerContext.multiInstanceObjectService.hasMultiInstances(iterableComponent)) {
        return false;
      }
    }
    return true;
  }

  /**
   * Whether to draw the occurrence pager for a repeating field.
   *
   * It exists to move between occurrences, so it earns its place when there are occurrences to move
   * between. Reading a template on its own there are none: every occurrence the bounds imply is
   * empty and identical, and the chips sit on the field's title row where they collide with the
   * specification. An instance keeps its pager — that is how a reader reaches occurrence two.
   */
  shouldRenderOccurrencePager(): boolean {
    return !this.handlerContext.statesSpecification;
  }

  /**
   * Whether the occurrence chips can share a read-only field's title row.
   *
   * The earlier read-only placement always made a second row because some fields put terse facts
   * beside their name. Most fields put that specification in their control instead, leaving the
   * title row empty on the right; those can keep the chips beside the name without covering
   * anything. Editable placement and narrow-width stacking remain unchanged.
   */
  shouldInlineReadOnlyPager(nonIterableComponent: FieldComponent): boolean {
    return (
      this.handlerContext.readOnlyMode &&
      nonIterableComponent instanceof MultiFieldComponent &&
      this.shouldRenderOccurrencePager() &&
      (this.handlerContext.multiInstanceObjectService.getMultiInstanceInfoForComponent(nonIterableComponent)
        ?.currentCount ?? 0) > 1 &&
      specHeaderFactsOf(nonIterableComponent).length === 0
    );
  }

  shouldRenderContentOfNonIterable(nonIterableComponent: FieldComponent): boolean {
    if (nonIterableComponent instanceof MultiFieldComponent) {
      if (
        nonIterableComponent.isMultiPage() &&
        !this.handlerContext.multiInstanceObjectService.hasMultiInstances(nonIterableComponent)
      ) {
        // Editing, an unoccupied repeating field is its add control and nothing else, which is right:
        // there is no occurrence to show until someone adds one. Read-only still draws the empty
        // field, whether the host supplied an instance or only a template: an optional field omitted
        // by an instance remains part of the form a reader is inspecting. Rendering the widget does
        // not create an occurrence; it only keeps the field's empty visual affordance present.
        return this.handlerContext.readOnlyMode;
      }
    }
    return true;
  }
}
