import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ElementRef,
  Input,
  OnDestroy,
  OnInit,
  Optional,
  ViewEncapsulation,
} from '@angular/core';
import { Overlay, OverlayContainer, OverlayPositionBuilder } from '@angular/cdk/overlay';
import { AriaDescriber, LIVE_ANNOUNCER_ELEMENT_TOKEN, LiveAnnouncer } from '@angular/cdk/a11y';
import { HttpClient } from '@angular/common/http';
import { TranslateLoader, TranslateService, provideTranslateService } from '@ngx-translate/core';
import { JsonSourcePolicy, type JsonNode } from 'cedar-model-typescript-library';

import * as fallbackMapEN from '../../../../../assets/i18n-cee/en.json';
import * as fallbackMapHU from '../../../../../assets/i18n-cee/hu.json';
import type {
  CedarEmbeddableFieldChangeDetail,
  CedarEmbeddableFieldConfig,
  CedarEmbeddableFieldEventHandler,
  CedarEmbeddableFieldValue,
  CeeDataQualityReport,
  CeeJsonObject,
} from '../../../../cee-public-api';
import {
  emptyDataQualityReport,
  formatQualityReport,
} from '../cedar-embeddable-metadata-editor-wrapper/cedar-embeddable-metadata-editor-wrapper.component';
import { CedarComponent } from '../../models/component/cedar-component.model';
import { FieldComponent } from '../../models/component/field-component.model';
import { MultiFieldComponent } from '../../models/field/multi-field-component.model';
import { CedarAriaDescriber } from '../../service/cedar-aria-describer.service';
import { CedarOverlayContainer } from '../../service/cedar-overlay-container.service';
import { CedarLiveRegion } from '../../service/cedar-live-region.service';
import { ActiveComponentRegistryService } from '../../service/active-component-registry.service';
import { ControlledFieldDataService } from '../../service/controlled-field-data.service';
import { ResourceDescriptionService } from '../../service/resource-description.service';
import { ExternalAuthorityLookupService } from '../../service/external-authority-lookup.service';
import { GlobalSettingsContextService } from '../../service/global-settings-context.service';
import { MessageHandlerService } from '../../service/message-handler.service';
import { PageBreakPaginatorService } from '../../service/page-break-paginator.service';
import { RenderSchedulerService } from '../../service/render-scheduler.service';
import { TemplateTrustService } from '../../service/template-trust.service';
import { UserPreferencesService } from '../../service/user-preferences.service';
import { CEE_CONFIG_KEY, CeeConfig, configFlag, configInputPurpose } from '../../util/config-reader';
import { DataContext } from '../../util/data-context';
import { FallbackTranslateLoaderFactory } from '../../util/fallback-translate-loader-factory';
import { HandlerContext } from '../../util/handler-context';
import { CEF_CONFIG_SCHEMA } from '../../util/config-validation';
import { WidgetConfigCoordinator } from '../../util/widget-config-coordinator';
import { WrapperConfigCoordinator } from '../../util/wrapper-config-coordinator';
import { uiLanguageOf } from '../../a11y/language-tag';
import { isCedarFieldValue, readFieldValue, sameFieldValue, writeFieldValue } from '../../util/cedar-field-value';
import { templateForField } from '../../util/single-field-template';
import { decideComponentRender } from '../cedar-component-renderer/component-render-decision';
import { ShadowRootStyles } from '../../directives/shadow-root-styles.directive';

/** One field, parsed and ready to render. */
interface FieldRuntime {
  readonly dataContext: DataContext;
  readonly handlerContext: HandlerContext;
  /** What the widget draws, which may be a static block. */
  readonly component: CedarComponent;
  /** The same component where it holds a value, and null where it is a static block. */
  readonly valueComponent: FieldComponent | null;
  /** Whether the field was built as required, which the host's configuration says. */
  readonly required: boolean;
}

/**
 * The `cedar-embeddable-field` element: one field's control, and a value in and out
 * of it.
 *
 * The editor's own wrapper is the sibling of this one, and the two differ in what they
 * are handed rather than in what they draw. That one takes a template and renders a
 * form of the widgets; this one takes a field and renders one of them. Both reach the
 * widget through `CedarFieldWidgetComponent`, so a control behaves the same in a form
 * and on its own, and neither can drift from the other by being changed alone.
 *
 * The provider block is the editor wrapper's, and has to be: the widgets read their
 * services from the component that encloses them, and the two that matter most here
 * are scoped rather than global on purpose. `CedarOverlayContainer` puts an
 * autocomplete panel or a datepicker inside this element's shadow root, which is what
 * keeps it styled and inside the boundary; the translation service is a subtree of its
 * own, so two of these on one page can be in two languages.
 *
 * A field is wrapped in a synthetic one-field template before anything is built from
 * it. `single-field-template.ts` says why, and what that wrapping deliberately leaves
 * out.
 */
@Component({
  selector: 'app-cedar-embeddable-field-wrapper',
  templateUrl: './cedar-embeddable-field-wrapper.component.html',
  encapsulation: ViewEncapsulation.ShadowDom,
  hostDirectives: [ShadowRootStyles],
  providers: [
    { provide: AriaDescriber, useClass: CedarAriaDescriber },
    { provide: OverlayContainer, useClass: CedarOverlayContainer },
    CedarLiveRegion,
    {
      provide: LIVE_ANNOUNCER_ELEMENT_TOKEN,
      useFactory: (region: CedarLiveRegion) => region.element,
      deps: [CedarLiveRegion],
    },
    LiveAnnouncer,
    OverlayPositionBuilder,
    Overlay,
    ActiveComponentRegistryService,
    ControlledFieldDataService,
    ResourceDescriptionService,
    ExternalAuthorityLookupService,
    GlobalSettingsContextService,
    MessageHandlerService,
    RenderSchedulerService,
    TemplateTrustService,
    UserPreferencesService,
    // Each embedded field owns its language. A child service forwards use() to its parent,
    // changing sibling fields and broadcasting another refresh to every existing summary.
    ...provideTranslateService({
      loader: {
        provide: TranslateLoader,
        useFactory: (
          http: HttpClient,
          messageHandlerService: MessageHandlerService,
          globalSettingsContextService: GlobalSettingsContextService,
        ) =>
          FallbackTranslateLoaderFactory(http, messageHandlerService, globalSettingsContextService, {
            en: fallbackMapEN,
            hu: fallbackMapHU,
          }),
        deps: [HttpClient, MessageHandlerService, GlobalSettingsContextService],
      },
    }),
  ],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class CedarEmbeddableFieldWrapperComponent implements OnInit, OnDestroy {
  /** The context the template binds to, replaced whole whenever a field is accepted. */
  dataContext: DataContext = new DataContext();
  handlerContext: HandlerContext;
  pageBreakPaginatorService: PageBreakPaginatorService;
  renderedComponent: CedarComponent | null = null;
  showHeader = true;
  /** Whether the field states its type, which only a host that hides the header and lacks the type asks for. */
  showFieldType = false;

  private initialized = false;
  private installing = false;
  private pendingReady = false;
  private readonly configuration: WrapperConfigCoordinator;
  private readonly widgetConfig: WidgetConfigCoordinator;
  private runtime: FieldRuntime | null = null;
  /** A copy of the field the runtime was built from, kept to rebuild it under a later configuration. */
  private fieldSource: CeeJsonObject | null = null;
  /**
   * The value a host assigned, kept because it can arrive before the field does and
   * has to survive the field being replaced.
   */
  private assignedValue: CedarEmbeddableFieldValue | null = null;
  private lastPublished: CedarEmbeddableFieldChangeDetail = {
    value: { kind: 'none' },
    valid: false,
    structurallyValid: false,
    pendingValidation: false,
    semanticChecks: [],
    problems: [],
  };
  /** Raised while a host's own assignment is being written, so it is not echoed back. */
  private applyingAssignedValue = false;

  constructor(
    private readonly host: ElementRef<HTMLElement>,
    private readonly changeDetector: ChangeDetectorRef,
    private readonly activeComponentRegistry: ActiveComponentRegistryService,
    private readonly controlledFieldDataService: ControlledFieldDataService,
    private readonly externalAuthorityLookupService: ExternalAuthorityLookupService,
    private readonly globalSettingsContextService: GlobalSettingsContextService,
    private readonly messageHandlerService: MessageHandlerService,
    private readonly renderScheduler: RenderSchedulerService,
    private readonly templateTrustService: TemplateTrustService,
    private readonly translateService: TranslateService,
    private readonly translateLoader: TranslateLoader,
    private readonly userPreferencesService: UserPreferencesService,
    @Optional() private readonly resourceDescriptions: ResourceDescriptionService | null = null,
  ) {
    this.handlerContext = new HandlerContext(this.dataContext, this.messageHandlerService);
    this.pageBreakPaginatorService = new PageBreakPaginatorService(
      this.activeComponentRegistry,
      this.handlerContext,
      this.renderScheduler,
    );
    this.configuration = new WrapperConfigCoordinator(
      this.controlledFieldDataService,
      this.messageHandlerService,
      this.translateService,
      this.translateLoader,
      this.globalSettingsContextService,
      CEF_CONFIG_SCHEMA,
    );
    this.widgetConfig = new WidgetConfigCoordinator(
      this.externalAuthorityLookupService,
      this.templateTrustService,
      this.userPreferencesService,
    );
  }

  ngOnInit(): void {
    this.initialized = true;
    this.applyConfiguration();
  }

  /** The language of CEE's own text, marked on the root so that a screen reader speaks it as such. */
  get uiLanguage(): string | null {
    return uiLanguageOf(this.translateService, this.globalSettingsContextService);
  }

  ngOnDestroy(): void {
    this.pendingReady = false;
    this.resourceDescriptions?.dispose();
    this.runtime?.handlerContext.validation.dispose();
    if (this.handlerContext !== this.runtime?.handlerContext) {
      this.handlerContext.validation.dispose();
    }
    this.activeComponentRegistry.clear();
  }

  /** DOM control events are implementation traffic; `valueChange` publishes the contract. */
  suppressNativeChange(event: Event): void {
    event.stopPropagation();
  }

  /**
   * The field to render.
   *
   * Rejected as a whole or not at all: the field is parsed and its widget resolved
   * before anything replaces what is on screen, so an unreadable artifact leaves the
   * previous field standing rather than blanking the element.
   */
  @Input() set fieldObject(field: CeeJsonObject | null) {
    if (field === null) {
      return;
    }
    const runtime = this.buildRuntime(field);
    if (runtime !== null) {
      this.fieldSource = JsonSourcePolicy.clone(field);
      this.install(runtime);
    }
  }

  /** What the field should hold. See the public API for what a mismatched kind does. */
  @Input() set value(value: CedarEmbeddableFieldValue | null) {
    if (value === null) {
      return;
    }
    let candidate: unknown;
    try {
      candidate = structuredClone(value);
    } catch {
      this.messageHandlerService.error('cedar-embeddable-field: "value" ignored: expected a plain field value.');
      return;
    }
    if (!isCedarFieldValue(candidate)) {
      this.messageHandlerService.error('cedar-embeddable-field: "value" ignored: malformed field value.');
      return;
    }
    if (this.runtime === null || this.applyValue(candidate)) {
      this.assignedValue = candidate;
    }
  }

  /**
   * Configuration, which takes one assignment.
   *
   * Whether the field is required is built into the template that holds it, so a configuration
   * that arrives after the field and says otherwise rebuilds the field. A value the host assigned
   * survives that, as it survives a new field.
   */
  @Input() set config(value: CedarEmbeddableFieldConfig | null) {
    if (value === null || !this.configuration.accept(value as CeeConfig)) {
      return;
    }
    if (this.runtime !== null && this.fieldSource !== null && this.required() !== this.runtime.required) {
      const runtime = this.buildRuntime(this.fieldSource);
      if (runtime !== null) {
        this.install(runtime);
        return;
      }
    }
    this.applyConfiguration();
  }

  @Input() set eventHandler(value: CedarEmbeddableFieldEventHandler | null) {
    this.messageHandlerService.injectEventHandler(value);
  }

  /** What the field holds. */
  get currentValue(): CedarEmbeddableFieldValue {
    const runtime = this.runtime;
    return runtime === null || runtime.valueComponent === null
      ? { kind: 'none' }
      : readFieldValue(runtime.valueComponent, runtime.handlerContext);
  }

  /** Whether what it holds satisfies the field's own constraints. */
  get currentValueValid(): boolean {
    this.runtime?.handlerContext.validation.refreshSemantic();
    return this.runtime?.dataContext.dataQualityReport?.isValid === true;
  }

  /** Full validation report for the field, matching `<cedar-embeddable-editor>`. */
  get dataQualityReport(): CeeDataQualityReport {
    if (this.runtime === null) {
      return emptyDataQualityReport();
    }
    this.runtime.handlerContext.validation.refreshSemantic();
    return formatQualityReport(this.runtime.dataContext, this.translateService);
  }

  /** True while asynchronous validation checks are unresolved. */
  get pendingValidation(): boolean {
    return this.runtime?.dataContext.dataQualityReport?.pendingValidation === true;
  }

  /**
   * Parse a field into everything needed to render it, or report why it cannot be.
   *
   * A field CEE has no widget for is named here rather than drawn as a blank: the
   * widget answers `none` for anything it cannot route, because a form walking a
   * template and an element handed one artifact are owed different messages, and this
   * is the one that owes the host a sentence about the artifact it just supplied.
   */
  private buildRuntime(field: CeeJsonObject): FieldRuntime | null {
    const required = this.required();
    let dataContext: DataContext;
    let handlerContext: HandlerContext | null = null;
    try {
      const template = templateForField(field as JsonNode, required);
      dataContext = new DataContext();
      handlerContext = new HandlerContext(dataContext, this.messageHandlerService);
      dataContext.setInputTemplate(template.source, handlerContext, null, template.parser);
    } catch (error) {
      handlerContext?.validation.dispose();
      const detail = error instanceof Error ? error.message : String(error);
      this.messageHandlerService.error(
        `cedar-embeddable-field: "fieldObject" rejected because it is not a readable CEDAR field: ${detail}`,
      );
      return null;
    }

    const children = dataContext.templateRepresentation?.children ?? [];
    const component = children[0];
    if (component === undefined) {
      handlerContext.validation.dispose();
      this.messageHandlerService.error(
        'cedar-embeddable-field: "fieldObject" rejected because it yielded no field to render.',
      );
      return null;
    }

    // The wrapper needs a predicate in its context for validation. A standalone
    // field has no parent-supplied property to display in its title row.
    component.propertyIri = null;
    const decision = decideComponentRender(component);
    if (decision.kind === 'field') {
      return { dataContext, handlerContext, component, valueComponent: decision.component, required };
    }
    if (decision.kind === 'static') {
      return { dataContext, handlerContext, component, valueComponent: null, required };
    }
    handlerContext.validation.dispose();
    this.messageHandlerService.error(
      `cedar-embeddable-field: "fieldObject" rejected. ${
        decision.kind === 'unsupported' ? decision.reason : 'It is not a field.'
      }`,
    );
    return null;
  }

  /** A standalone page break has a description but no value control in either mode. */
  get isPageBreak(): boolean {
    if (this.renderedComponent === null) return false;
    const decision = decideComponentRender(this.renderedComponent);
    return decision.kind === 'static' && decision.renderer === 'page-break';
  }

  /** Value fields in editable CEF mount inside presentation (without header) so FieldSeverity and inline problems apply. */
  get isValueField(): boolean {
    return this.runtime?.valueComponent !== null;
  }

  /** Multi-page value component (such as an attribute-value field) that needs an occurrence pager while editable. */
  get multiPageValueComponent(): MultiFieldComponent | null {
    const component = this.runtime?.valueComponent;
    return component instanceof MultiFieldComponent && component.isMultiPage() ? component : null;
  }

  /** Hide an editable multi-page field's empty control until an occurrence exists, matching CEE. */
  get shouldRenderContent(): boolean {
    if (this.handlerContext.readOnlyMode) {
      return true;
    }
    const paged = this.multiPageValueComponent;
    if (paged === null) {
      return true;
    }
    return (
      (this.handlerContext.multiInstanceObjectService.getMultiInstanceInfoForComponent(paged)?.currentCount ?? 0) > 0
    );
  }

  private install(runtime: FieldRuntime): void {
    this.resourceDescriptions?.cancelPending();
    this.activeComponentRegistry.clear();
    this.runtime?.handlerContext.validation.dispose();
    this.runtime = runtime;
    this.dataContext = runtime.dataContext;
    this.handlerContext = runtime.handlerContext;
    this.pageBreakPaginatorService = new PageBreakPaginatorService(
      this.activeComponentRegistry,
      runtime.handlerContext,
      this.renderScheduler,
    );
    this.renderedComponent = runtime.component;
    this.handlerContext.setMutationListener(() => {
      this.redraw();
      this.publishValue();
    });
    const current = this.handlerContext;
    current.setValidationListener(() => {
      if (this.handlerContext !== current) return;
      this.redraw();
      this.publishValue();
      this.host.nativeElement.dispatchEvent(
        new CustomEvent<CeeDataQualityReport>('validationChange', {
          detail: this.dataQualityReport,
          bubbles: false,
          composed: false,
        }),
      );
    });
    /*
     * The baseline is what the field starts out holding, which for a field declaring
     * its own default is that default. Left at nothing, the first thing to touch the
     * instance would announce the default as though somebody had just chosen it.
     */
    this.lastPublished = this.valueState();
    this.installing = true;
    try {
      this.redraw();
      this.applyConfiguration();
      if (this.assignedValue !== null && !this.applyValue(this.assignedValue)) {
        // A pending value (or one for the previous field) that does not fit is
        // discarded, so a later compatible field cannot resurrect a rejection.
        this.assignedValue = null;
      }
    } finally {
      this.installing = false;
    }
    this.scheduleWidgetSync();
  }

  /**
   * Tell Angular the view is out of date, because a host assignment is not a binding.
   *
   * A property set on the element goes through `@angular/elements`, which marks the
   * view itself; a property set on this component directly — which is what a test does,
   * and what any other host of the component would do — marks nothing, and under
   * zoneless change detection nothing then refreshes. Saying it here covers both,
   * rather than making correctness depend on which of the two paths was taken.
   */
  private redraw(): void {
    this.changeDetector.markForCheck();
  }

  /**
   * Apply the host's configuration, once there is something for it to reach.
   *
   * Two coordinators, because configuration lands in two places: the widget settings
   * go to the services widgets read from, and the rest — the terminology endpoint,
   * the languages, read-only on the handler context — is what the editor's wrapper
   * applies and is applied the same way here.
   */
  private applyConfiguration(): void {
    if (!this.initialized || (!this.configuration.hasConfiguration && this.runtime === null)) {
      return;
    }
    const config = this.configuration.config ?? {};
    this.configuration.apply(this.handlerContext);
    this.resourceDescriptions?.syncContext();
    this.showHeader = !configFlag(config, CEE_CONFIG_KEY.previewMode, false);
    this.showFieldType = !this.showHeader && configFlag(config, CEE_CONFIG_KEY.showFieldType, false);
    this.widgetConfig.apply(config, this.handlerContext.readOnlyMode);
    this.userPreferencesService.setFieldInputPurpose(configInputPurpose(config, CEE_CONFIG_KEY.inputPurpose));
    this.redraw();
    if (!this.installing && this.runtime !== null) {
      this.scheduleWidgetSync(false);
    }
  }

  /** Whether the host places the field as required, which its configuration says. */
  private required(): boolean {
    return configFlag(this.configuration.config ?? {}, CEE_CONFIG_KEY.required, false);
  }

  /**
   * Put the host's value into the field.
   *
   * Read-only rendering turns on what the value says: with a value in it the field
   * shows the value, and with none it states what it will accept instead. That is the
   * same distinction the editor draws between an instance and a bare template, and it
   * is `instanceSupplied` in both places.
   */
  private applyValue(value: CedarEmbeddableFieldValue): boolean {
    const runtime = this.runtime;
    if (runtime === null) {
      return false;
    }
    if (runtime.valueComponent === null) {
      if (value.kind !== 'none') {
        this.messageHandlerService.error('cedar-embeddable-field: "value" ignored, because a static field holds none.');
      }
      return value.kind === 'none';
    }

    this.applyingAssignedValue = true;
    try {
      const refusal = writeFieldValue(value, runtime.valueComponent, runtime.handlerContext);
      if (refusal !== null) {
        this.messageHandlerService.error(`cedar-embeddable-field: ${refusal}`);
        return false;
      }
    } finally {
      this.applyingAssignedValue = false;
    }
    runtime.handlerContext.instanceSupplied = value.kind !== 'none';
    this.lastPublished = this.valueState();
    this.redraw();
    this.scheduleWidgetSync();
    return true;
  }

  /** Push the model into the live widget once Angular has built it. */
  private scheduleWidgetSync(notifyReady = true): void {
    const runtime = this.runtime;
    if (runtime === null) {
      return;
    }
    if (notifyReady) {
      this.pendingReady = true;
    }
    void this.renderScheduler
      .schedule(() => {
        this.activeComponentRegistry.updateViewToModel(runtime.component, runtime.handlerContext);
        this.lastPublished = this.valueState();
      })
      .then((rendered) => {
        if (rendered && this.pendingReady) {
          this.pendingReady = false;
          this.messageHandlerService.ready();
        }
      })
      .catch((error) => {
        const detail = error instanceof Error ? error.message : String(error);
        this.messageHandlerService.error(`cedar-embeddable-field: the field could not be rendered: ${detail}`);
      });
  }

  private valueState(): CedarEmbeddableFieldChangeDetail {
    const report = this.dataQualityReport;
    return {
      value: this.currentValue,
      valid: report.valid,
      structurallyValid: report.structurallyValid === true,
      pendingValidation: report.pendingValidation === true,
      semanticChecks: report.semanticChecks ?? [],
      problems: report.problems,
    };
  }

  /**
   * Announce a change to the value or whether it satisfies the field constraints.
   *
   * A host's own assignment is not announced back to it, and neither is a mutation
   * that leaves both value and validity where they were — focus, a paged occurrence, a keystroke that
   * replaces a character with itself.
   */
  private publishValue(): void {
    if (this.applyingAssignedValue) {
      return;
    }
    const detail = this.valueState();
    if (
      sameFieldValue(detail.value, this.lastPublished.value) &&
      detail.valid === this.lastPublished.valid &&
      detail.pendingValidation === this.lastPublished.pendingValidation &&
      detail.structurallyValid === this.lastPublished.structurallyValid &&
      JsonSourcePolicy.stringify(detail.semanticChecks) ===
        JsonSourcePolicy.stringify(this.lastPublished.semanticChecks) &&
      JsonSourcePolicy.stringify(detail.problems) === JsonSourcePolicy.stringify(this.lastPublished.problems)
    ) {
      return;
    }
    this.lastPublished = JsonSourcePolicy.clone(detail);
    this.host.nativeElement.dispatchEvent(
      new CustomEvent<CedarEmbeddableFieldChangeDetail>('valueChange', { detail, bubbles: false, composed: false }),
    );
  }
}
