import { JsonSourcePolicy } from 'cedar-model-typescript-library';
import { componentsAlong } from '../../util/component-location';
import { describeValidationProblem } from '../../validation/validation-message';
import {
  Component,
  ChangeDetectorRef,
  NgZone,
  Optional,
  ElementRef,
  Input,
  OnDestroy,
  OnInit,
  ViewEncapsulation,
  ChangeDetectionStrategy,
} from '@angular/core';
import { ControlledFieldDataService } from '../../service/controlled-field-data.service';
import { ContextualSuggestionService } from '../../service/contextual-suggestion.service';
import { ResourceDescriptionService } from '../../service/resource-description.service';
import { MessageHandlerService } from '../../service/message-handler.service';
import {
  CeeChangeDetail,
  CeeDataQualityReport,
  CeeEventHandler,
  CeeJsonObject,
  CeeLocation,
  CeeRevealOptions,
  CeeSaveSnapshot,
  CeeRecoveryDraft,
  CeeTemplateAndInstance,
} from '../../../../cee-public-api';
import { HandlerContext, InstanceMutation } from '../../util/handler-context';
import { InstanceSerializer } from '../../util/instance-serializer';
import { captureInstanceSave } from '../../util/instance-save-snapshot';
import { ActiveComponentRegistryService } from '../../service/active-component-registry.service';
import { TranslateLoader, TranslateService, provideTranslateService } from '@ngx-translate/core';
import { DataContext } from '../../util/data-context';
import { HttpClient } from '@angular/common/http';
import { GlobalSettingsContextService } from '../../service/global-settings-context.service';
import { ExternalAuthorityLookupService } from '../../service/external-authority-lookup.service';
import { UserPreferencesService } from '../../service/user-preferences.service';
import { FallbackTranslateLoaderFactory } from '../../util/fallback-translate-loader-factory';
import * as fallbackMapEN from '../../../../../assets/i18n-cee/en.json';
import * as fallbackMapHU from '../../../../../assets/i18n-cee/hu.json';
import { Overlay, OverlayContainer, OverlayPositionBuilder } from '@angular/cdk/overlay';
import { CedarOverlayContainer } from '../../service/cedar-overlay-container.service';
import { CedarLiveRegion } from '../../service/cedar-live-region.service';
import { AriaDescriber, LIVE_ANNOUNCER_ELEMENT_TOKEN, LiveAnnouncer } from '@angular/cdk/a11y';
import { CedarAriaDescriber } from '../../service/cedar-aria-describer.service';
import { CeeConfig } from '../../util/config-reader';
import { Template, TemplateInstance } from 'cedar-model-typescript-library';
import { CedarTemplate } from '../../models/template/cedar-template.model';
import { RenderSchedulerService } from '../../service/render-scheduler.service';
import { TemplateTrustService } from '../../service/template-trust.service';
import { ArtifactInputCoordinator } from '../../util/artifact-input-coordinator';
import { CEE_CONFIG_SCHEMA } from '../../util/config-validation';
import { WrapperConfigCoordinator } from '../../util/wrapper-config-coordinator';
import { FieldRevealService } from '../../service/field-reveal.service';
import { uiLanguageOf } from '../../a11y/language-tag';
import { deepClone } from '../../util/deep-value';
import { ShadowRootStyles } from '../../directives/shadow-root-styles.directive';
import { DataQualityReport } from '../../models/data-quality-report.model';

interface CachedQualityReport {
  translationVersion: number;
  templateRepresentation: unknown;
  formatted: CeeDataQualityReport;
  serialized: string;
}

interface SerializedMetadataCache {
  dataContext: DataContext;
  instance: TemplateInstance | null;
  template: Template | null;
  instanceRevision: number;
  hostJson?: object;
  comparableJson?: object;
  comparableJsonString?: string;
  hostYaml?: string;
}

const translateVersions = new WeakMap<TranslateService, { version: number }>();
const formattedQualityReportCache = new WeakMap<TranslateService, WeakMap<DataQualityReport, CachedQualityReport>>();

function getTranslationVersion(translateService: TranslateService): number {
  let state = translateVersions.get(translateService);
  if (!state) {
    state = { version: 0 };
    translateVersions.set(translateService, state);
    const bump = (): void => {
      state!.version++;
    };
    translateService.onLangChange?.subscribe?.(bump);
    translateService.onTranslationChange?.subscribe?.(bump);
    translateService.onFallbackLangChange?.subscribe?.(bump);
  }
  return state.version;
}

function cloneFormattedQualityReport(report: CeeDataQualityReport): CeeDataQualityReport {
  if (report.problems.length === 0 && (report.semanticChecks?.length ?? 0) === 0) {
    return {
      ...report,
      problems: [],
      semanticChecks: [],
    };
  }
  return JsonSourcePolicy.clone(report);
}

/** Valid empty report returned before a form is loaded or after a rejected instance. */
export function emptyDataQualityReport(): CeeDataQualityReport {
  return {
    requiredFieldValueCount: 0,
    nonNullRequiredFieldValueCount: 0,
    problems: [],
    semanticChecks: [],
    valid: false,
    isValid: false,
    structurallyValid: false,
    canSave: false,
  };
}

function getFormattedQualityReportEntry(
  context: DataContext,
  translateService: TranslateService,
): CachedQualityReport | null {
  const report = context.dataQualityReport;
  if (!report) return null;

  let reportCache = formattedQualityReportCache.get(translateService);
  if (!reportCache) {
    reportCache = new WeakMap<DataQualityReport, CachedQualityReport>();
    formattedQualityReportCache.set(translateService, reportCache);
  }

  const translationVersion = report.problems.length > 0 ? getTranslationVersion(translateService) : 0;
  const cached = reportCache.get(report);
  if (
    cached &&
    cached.translationVersion === translationVersion &&
    cached.templateRepresentation === context.templateRepresentation
  ) {
    return cached;
  }

  const valid = report.isValid === true;
  const serialized = JsonSourcePolicy.stringify({
    ...report,
    valid,
    isValid: valid,
    problems: report.problems.map((problem) => {
      const component = componentsAlong(context.templateRepresentation, problem.path)?.at(-1);
      const description = describeValidationProblem(problem, component);
      return { ...problem, displayMessage: translateService.instant(description.key, description.params) };
    }),
  });
  const formatted = JsonSourcePolicy.parse(serialized) as unknown as CeeDataQualityReport;

  const entry: CachedQualityReport = {
    translationVersion,
    templateRepresentation: context.templateRepresentation,
    formatted,
    serialized,
  };
  reportCache.set(report, entry);
  return entry;
}

/** Snapshot and localize a DataContext's quality report for host consumption. */
export function formatQualityReport(context: DataContext, translateService: TranslateService): CeeDataQualityReport {
  const entry = getFormattedQualityReportEntry(context, translateService);
  return entry ? cloneFormattedQualityReport(entry.formatted) : emptyDataQualityReport();
}

@Component({
  selector: 'app-cedar-embeddable-metadata-editor-wrapper',
  templateUrl: './cedar-embeddable-metadata-editor-wrapper.component.html',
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
    ContextualSuggestionService,
    ResourceDescriptionService,
    ExternalAuthorityLookupService,
    FieldRevealService,
    GlobalSettingsContextService,
    MessageHandlerService,
    RenderSchedulerService,
    TemplateTrustService,
    UserPreferencesService,
    // Each editor gets its own translation service, so two on one page keep separate
    // languages and separate maps. The service is the root of an isolated subtree:
    // it has no parent to inherit from, which is what stops one editor's language
    // from reaching the other.
    // A standalone editor's configured language must not change sibling editors or fields.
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
export class CedarEmbeddableMetadataEditorWrapperComponent implements OnInit, OnDestroy {
  private initialized = false;
  private readonly artifacts: ArtifactInputCoordinator;
  private readonly configuration: WrapperConfigCoordinator;
  private lastPublishedState = '';
  private serializedCache: SerializedMetadataCache | null = null;
  artifactRevision = 0;

  // Constructor-assigned, so no `= null` placeholder: unlike the editor's, which
  // arrive through @Input setters and really can be unset, these two exist from
  // the moment the wrapper does.
  dataContext: DataContext;
  handlerContext: HandlerContext;

  constructor(
    private readonly wrapper: ElementRef<HTMLElement>,
    private controlledFieldDataService: ControlledFieldDataService,
    private messageHandlerService: MessageHandlerService,
    private activeComponentRegistry: ActiveComponentRegistryService,
    private translateService: TranslateService,
    private translateLoader: TranslateLoader,
    private globalSettingsContextService: GlobalSettingsContextService,
    private fieldReveal: FieldRevealService,
    @Optional() private readonly validationView: ChangeDetectorRef | null = null,
    @Optional() private readonly zone: NgZone | null = null,
    @Optional() private readonly resourceDescriptions: ResourceDescriptionService | null = null,
    @Optional() private readonly contextualSuggestions: ContextualSuggestionService | null = null,
  ) {
    this.artifacts = new ArtifactInputCoordinator(this.messageHandlerService);
    this.configuration = new WrapperConfigCoordinator(
      this.controlledFieldDataService,
      this.messageHandlerService,
      this.translateService,
      this.translateLoader,
      this.globalSettingsContextService,
      CEE_CONFIG_SCHEMA,
    );
    this.dataContext = this.artifacts.state.dataContext;
    this.handlerContext = this.artifacts.state.handlerContext;
  }

  get innerConfig(): CeeConfig | null {
    return this.configuration.config;
  }

  /** The language of CEE's own text, marked on the root so that a screen reader speaks it as such. */
  get uiLanguage(): string | null {
    return uiLanguageOf(this.translateService, this.globalSettingsContextService);
  }

  get templateJson(): CeeJsonObject | null {
    return this.artifacts.state.templateJson;
  }

  get instanceJson(): CeeJsonObject | null {
    return this.artifacts.state.instanceJson;
  }

  get templateAndInstanceJson(): CeeTemplateAndInstance | null {
    return this.artifacts.state.templateAndInstanceJson;
  }

  /** DOM control events are implementation traffic; model mutations publish the host contract. */
  suppressNativeChange(event: Event): void {
    event.stopPropagation();
  }

  ngOnInit(): void {
    this.initialized = true;
    this.doInitialize();
  }

  /**
   * Take the user to a field or element, and resolve whether it could be shown.
   *
   * Exposed as a read-only prototype method on `<cedar-embeddable-editor>` in `custom-element.ts`.
   */
  get reveal(): (location: CeeLocation, options?: CeeRevealOptions) => Promise<boolean> {
    return this.revealLocation;
  }

  private readonly revealLocation = (location: CeeLocation, options: CeeRevealOptions = {}): Promise<boolean> => {
    if (!this.editorDataReady()) {
      return Promise.resolve(false);
    }
    return this.fieldReveal.reveal(this.handlerContext, location, options);
  };

  /**
   * The instance, as CEDAR JSON.
   *
   * Written by the CEDAR Model TypeScript Library rather than by CEE. The tree
   * CEE keeps while the form is open is its own working copy — the widgets
   * mutate it in place — but what leaves here is a CEDAR artifact, and what one
   * of those looks like is the model's business.
   *
   * The JSON writer refuses an instance that names no template, which is all an
   * unsaved template gives it. A host reading a property is not owed an exception
   * for that, so the getter answers the empty object it answers for a rejected
   * instance.
   */
  get currentMetadata(): object {
    if (this.artifacts.instanceInputRejected) return {};
    return JsonSourcePolicy.clone(this.getHostJsonInternal()) as object;
  }

  private ensureSerializedCache(): SerializedMetadataCache {
    const dataContext = this.handlerContext.dataContext;
    const instance = dataContext.instanceFullData;
    const template = this.parsedTemplate();
    const instanceRevision = dataContext.instanceRevision;
    if (
      this.serializedCache !== null &&
      this.serializedCache.dataContext === dataContext &&
      this.serializedCache.instance === instance &&
      this.serializedCache.template === template &&
      this.serializedCache.instanceRevision === instanceRevision
    ) {
      return this.serializedCache;
    }
    this.serializedCache = { dataContext, instance, template, instanceRevision };
    return this.serializedCache;
  }

  private getHostJsonInternal(): object {
    if (this.artifacts.instanceInputRejected) return {};
    const entry = this.ensureSerializedCache();
    if (entry.hostJson === undefined) {
      if (InstanceSerializer.namesTemplate(entry.instance)) {
        entry.hostJson = entry.comparableJson ?? InstanceSerializer.toHostJson(entry.instance, entry.template);
        entry.comparableJson = entry.hostJson;
      } else {
        entry.hostJson = {};
      }
    }
    return entry.hostJson;
  }

  private getComparableJsonString(): string {
    if (this.artifacts.instanceInputRejected) return '{}';
    const entry = this.ensureSerializedCache();
    if (entry.comparableJson === undefined) {
      entry.comparableJson = InstanceSerializer.toComparableJson(entry.instance, entry.template);
      if (InstanceSerializer.namesTemplate(entry.instance)) {
        entry.hostJson = entry.comparableJson;
      }
    }
    if (entry.comparableJsonString === undefined) {
      entry.comparableJsonString = JsonSourcePolicy.stringify(entry.comparableJson);
    }
    return entry.comparableJsonString;
  }

  get captureSave(): () => CeeSaveSnapshot | null {
    return this.captureSaveSnapshot;
  }

  /**
   * Null while no readable form is loaded, and while the instance names no
   * template, since no metadata can be written for one.
   */
  readonly captureDraft = (): CeeRecoveryDraft | null => {
    if (!this.editorDataReady()) return null;
    const template = this.artifacts.state.templateJson ?? this.artifacts.state.templateAndInstanceJson?.templateObject;
    const instance = this.dataContext.instanceFullData;
    const root = instance?.dataContainer;
    if (!template || !root || !InstanceSerializer.namesTemplate(instance)) return null;
    const drafts = this.handlerContext.validation.captureDrafts(root);
    return {
      format: 'cedar-cee-draft',
      version: 2,
      state: JsonSourcePolicy.stringify({
        template,
        metadata: this.getHostJsonInternal() as CeeJsonObject,
        drafts,
      }),
      hasUnfinishedDrafts: drafts.length > 0,
    };
  };

  readonly restoreDraft = (draft: CeeRecoveryDraft): void => {
    const restore = (): void => {
      this.artifacts.acceptRecovery(draft);
      this.installArtifactState();
      this.validationView?.markForCheck();
    };
    if (this.zone) {
      this.zone.run(restore);
    } else {
      restore();
    }
  };

  /**
   * Null while no readable form is loaded, and while the instance names no
   * template, since no repository stores an instance that names none.
   */
  private readonly captureSaveSnapshot = (): CeeSaveSnapshot | null => {
    if (!this.editorDataReady()) return null;
    const context = this.handlerContext.dataContext;
    const root = context.instanceFullData?.dataContainer;
    if (!root || !InstanceSerializer.namesTemplate(context.instanceFullData)) return null;
    return captureInstanceSave(
      this.currentMetadata as CeeJsonObject,
      root,
      () => this.handlerContext.dataContext.instanceFullData?.dataContainer ?? null,
      () => {
        context.invalidateDerivedViews();
        this.lastPublishedState = this.validationStateKey();
      },
    );
  };

  /**
   * The same instance, as CEDAR YAML.
   *
   * Free, once the instance is a model rather than a pile of JSON: a different
   * writer, not a different code path.
   */
  get currentMetadataYaml(): string {
    if (this.artifacts.instanceInputRejected) return '';
    const entry = this.ensureSerializedCache();
    if (entry.hostYaml === undefined) {
      entry.hostYaml = InstanceSerializer.toHostYaml(entry.instance, entry.template);
    }
    return entry.hostYaml;
  }

  /**
   * The template as the library parsed it, for completing an instance on the way
   * out. Null before a template has been set, which the serializer allows for.
   */
  private parsedTemplate(): Template | null {
    const representation = this.handlerContext?.dataContext?.templateRepresentation;
    return representation instanceof CedarTemplate ? representation.parsed : null;
  }

  /**
   * The template to render.
   *
   * Either order works with `instanceObject`: the editor is not built until a
   * template is present, so an instance supplied first waits rather than arriving
   * early. Assignable more than once while no instance has been supplied, which is
   * what lets a host show a live view of a template that is itself being edited.
   */
  @Input() set templateObject(template: CeeJsonObject | null) {
    if (template === null || !this.artifacts.acceptTemplate(template)) {
      return;
    }
    this.installArtifactState();
  }

  /** An existing instance to load. Takes one assignment. */
  @Input() set instanceObject(instance: CeeJsonObject | null) {
    if (instance === null || !this.artifacts.acceptInstance(instance)) {
      return;
    }
    this.installArtifactState();
  }

  /** Both at once. Spends the template claim and the instance claim together. */
  @Input() set templateAndInstanceObject(templateAndInstance: CeeTemplateAndInstance | null) {
    if (templateAndInstance === null || !this.artifacts.acceptCombined(templateAndInstance)) {
      return;
    }
    this.installArtifactState();
  }

  private installArtifactState(): void {
    const state = this.artifacts.state;
    this.resourceDescriptions?.cancelPending();
    this.contextualSuggestions?.resetArtifact();
    this.activeComponentRegistry.clear();
    this.fieldReveal.clear?.();
    this.dataContext = state.dataContext;
    this.handlerContext = state.handlerContext;
    this.handlerContext.setMutationListener((mutation) => this.publishMutation(mutation));
    const current = this.handlerContext;
    current.setValidationListener(() => {
      if (this.handlerContext !== current) return;
      const report = this.dataQualityReport;
      this.lastPublishedState = this.validationStateKey();
      this.validationView?.markForCheck();
      this.wrapper.nativeElement.dispatchEvent(
        new CustomEvent<CeeDataQualityReport>('validationChange', {
          detail: report,
          bubbles: false,
          composed: false,
        }),
      );
    });
    this.artifactRevision = state.revision;
    this.doInitialize();
    this.lastPublishedState = this.validationStateKey();
  }

  private validationStateKey(serializedReport?: string): string {
    const reportJson = serializedReport ?? this.serializedQualityReport();
    return `[${this.getComparableJsonString()},${reportJson}]`;
  }

  private serializedQualityReport(): string {
    if (!this.artifacts.instanceInputRejected) {
      this.handlerContext.validation.refreshSemantic();
    }
    const entry = getFormattedQualityReportEntry(this.handlerContext.dataContext, this.translateService);
    return entry ? entry.serialized : JsonSourcePolicy.stringify(emptyDataQualityReport());
  }

  /** Publish changes to either serialized metadata or its quality report, including unfinished edits. */
  private publishMutation(mutation: InstanceMutation): void {
    if (!this.artifacts.instanceInputRejected) {
      this.handlerContext.validation.refreshSemantic();
    }
    const entry = getFormattedQualityReportEntry(this.handlerContext.dataContext, this.translateService);
    const key = this.validationStateKey(
      entry ? entry.serialized : JsonSourcePolicy.stringify(emptyDataQualityReport()),
    );
    if (key === this.lastPublishedState) {
      return;
    }
    this.lastPublishedState = key;
    const report = entry ? cloneFormattedQualityReport(entry.formatted) : emptyDataQualityReport();

    const instance = this.handlerContext.dataContext.instanceFullData;
    const multiOperation = mutation.operation === 'valueChanged' ? undefined : mutation.operation;
    // Every exit gets a copy of its own. The value can be a widget's own state, such as a
    // multi-select's rollback list, and a host that edits its payload must not change that state
    // or what another listener receives.
    const detail: CeeChangeDetail = {
      operation: mutation.operation,
      path: [...mutation.path],
      value: deepClone(mutation.value),
      validity: report.isValid === true,
      dataQualityReport: report,
      title: instance?.schema_name ?? null,
      description: instance?.schema_description ?? null,
      ...(multiOperation === undefined ? {} : { message: multiOperation }),
    };

    if (mutation.operation === 'valueChanged') {
      this.messageHandlerService.valueChanged(detail.path, deepClone(mutation.value));
    }
    const compatDetail: CeeChangeDetail = {
      ...detail,
      path: [...detail.path],
      value: deepClone(mutation.value),
      dataQualityReport: cloneFormattedQualityReport(detail.dataQualityReport as CeeDataQualityReport),
    };
    this.wrapper.nativeElement.dispatchEvent(
      new CustomEvent<CeeChangeDetail>('metadataChange', { detail, bubbles: false, composed: false }),
    );
    this.wrapper.nativeElement.dispatchEvent(
      new CustomEvent<CeeChangeDetail>('change', { detail: compatDetail, bubbles: false, composed: false }),
    );
  }

  /**
   * Returns a snapshot copy so a host holding one is unaffected when the next keystroke
   * rebuilds the report. The report carries only contract fields (no component tree or
   * internal working views), so cloning it on every mutation stays cheap.
   */
  get dataQualityReport(): CeeDataQualityReport {
    if (!this.artifacts.instanceInputRejected) {
      this.handlerContext.validation.refreshSemantic();
      return formatQualityReport(this.handlerContext.dataContext, this.translateService);
    }
    return emptyDataQualityReport();
  }

  ngOnDestroy(): void {
    this.resourceDescriptions?.dispose();
    this.contextualSuggestions?.dispose();
    this.handlerContext.validation.dispose();
    this.activeComponentRegistry.clear();
  }

  /**
   * The configuration, which takes one assignment and keeps it.
   *
   * A host wanting different settings creates a new element. That replaces two
   * behaviours no host could reason about: an omitted key kept whatever the
   * previous configuration installed, for the terminology endpoint, the IRI
   * prefix and both languages among others, while `outputSerialization` reset
   * instead — so what a missing key meant depended on which key it was.
   */
  @Input() set config(value: CeeConfig | null) {
    if (value === null || !this.configuration.accept(value)) {
      return;
    }
    this.doInitialize();
  }

  @Input() set eventHandler(value: CeeEventHandler | null) {
    this.messageHandlerService.injectEventHandler(value);
  }

  /**
   * Apply the configuration, once there is a reason to.
   *
   * Called from three places, because three things can be the last to arrive: the
   * component's own `ngOnInit`, a `config` assignment, and a template. Whichever
   * completes the picture does the work, and the guard below is what keeps the
   * others from doing it early or twice.
   *
   * "A reason to" means a host has said something — a configuration — or there is
   * an editor about to be rendered that needs the defaults installed. Neither yet,
   * and there is nothing to apply: settling on defaults at `ngOnInit` would install
   * a language a `config` arriving a moment later immediately replaces.
   *
   * A template followed by a `config` does run this twice, and has to: the editor
   * is rendered with the defaults and then reconfigured. That is visible only as a
   * second call to the translation service, and the settings a late config carries
   * reach already-built widgets through services they subscribe to.
   */
  private doInitialize(): void {
    if (!this.initialized || (!this.configuration.hasConfiguration && !this.editorDataReady())) {
      return;
    }
    this.configuration.apply(this.handlerContext);
    this.resourceDescriptions?.syncContext();
    this.contextualSuggestions?.syncContext();
  }

  /**
   * Whether there is something to render, which is a question about the artifact.
   *
   * A template. Configuration was required too, so an element assigned a template
   * and nothing else stayed blank for good: both getters answered empty — `{}` and
   * `''` — with no error, no warning and nothing in the console to connect the
   * blank frame to a key the host had not set. Since every key is optional and
   * documents a default, a host with nothing to say had no way to say it.
   */
  editorDataReady(): boolean {
    return !this.artifacts.instanceInputRejected && this.dataContext.templateRepresentation !== null;
  }
}
