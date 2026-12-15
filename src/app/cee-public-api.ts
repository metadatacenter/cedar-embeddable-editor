/**
 * The contract an embedding page programs against.
 *
 * Everything here is deliberately self-contained: no imports, and no reference to
 * a type declared elsewhere in CEE. That is not tidiness — it is what lets
 * `tsc --emitDeclarationOnly` turn this one file into the `.d.ts` the npm package
 * ships, without dragging in paths that exist only inside this repository.
 *
 * Configuration is set-once: the first assignment stands, and a later one is reported
 * and ignored. So is the instance, and so is the template once an instance is loaded
 * against it. That replaces three behaviours which had no answer — a second `config`
 * that patched some keys and replaced others, a read-only mode that could be turned on
 * and not off, and three artifact inputs with no stated precedence.
 *
 * A template with no instance behind it may be replaced, because the question set-once
 * exists to refuse is what becomes of the answers someone has been typing. Where there
 * are none, a host may drive a live view of a template that is itself changing. `eventHandler` is deliberately outside it and may be
 * replaced, for the reasons given where it is declared.
 *
 * Types only, with no runtime values, and that is a constraint rather than a
 * style. The shipped bundle is an IIFE that registers a custom element and exports
 * nothing at all, so a `const` declared here would satisfy a host's compiler and
 * then be `undefined` at runtime. Publishing key names as constants has to wait for
 * the package to export anything.
 *
 * `cee-public-api.spec.ts` checks this file against the implementation: every key
 * the editor component reads must appear on `CeeConfig` and vice versa, so the
 * contract cannot drift from the code by being edited in only one place.
 */

/** A configuration key for `<cedar-embeddable-editor>`, as a type. */
export type CeeConfigKey = keyof CeeConfig;

/**
 * Shared configuration keys accepted by both `<cedar-embeddable-editor>` and `<cedar-embeddable-field>`.
 *
 * Every key is optional and an omitted key takes its default, because
 * configuration is applied once and never merged with a previous assignment.
 */
export interface CeeCommonConfig {
  /** Embedding with a host-provided heading, in either read-only or editable mode. Hides CEE's identity header or CEF's field header; keeps descriptions and controls. */
  previewMode?: boolean;

  /** Keep empty trial fields quiet without changing validity or nonempty-value errors. */
  suppressEmptyFieldErrors?: boolean;

  /**
   * Renders the form or field without editing controls.
   *
   * The only way in or out of read-only mode. CEE offered the user a toggle of its
   * own, which wrote to the same state the widgets read, so a form embedded as a
   * viewer could be made editable from inside it.
   */
  readOnlyMode?: boolean;

  /**
   * Whether a template author's rich text renders verbatim.
   *
   * Defaults to false, which sanitizes. Set true only if template authors are as
   * trusted as your own application code — see the README's embedding-security
   * section.
   */
  trustTemplateRichText?: boolean;

  /**
   * Base for controlled-term search. Must be an `http(s)` URL or root/dot-relative path
   * without credentials, a query, or a fragment; a missing trailing slash is normalized.
   *
   * Identifies the CEDAR terminology server, and nothing below it: the search
   * path hangs off this and is CEE's own. Unset or empty, controlled fields offer no
   * terms, and CEE says so once.
   */
  terminologyBaseUrl?: string;

  /**
   * Base for every external authority lookup. Must be an `http(s)` URL or root/dot-relative path
   * without credentials, a query, or a fragment; a missing trailing slash is normalized.
   *
   * Identifies the CEDAR bridge server, and nothing below it: the fourteen
   * endpoints behind the seven authority fields hang off this and are CEE's own,
   * so a deployment moves all of them by moving this, or none of them.
   *
   * Unset or empty, authority fields offer no terms and resolve no identifiers, and CEE
   * says so once.
   */
  bridgeBaseUrl?: string;

  defaultLanguage?: string;
  fallbackLanguage?: string;

  /**
   * Base path or URL for external interface language maps (`<prefix><lang>.json`).
   * Must be an `http(s)` URL or root/dot-relative path without credentials, a query, or a
   * fragment; a missing trailing slash is normalized. Unset or empty, CEE uses bundled maps.
   */
  languageMapPathPrefix?: string;
}

/**
 * The configuration `<cedar-embeddable-editor>` accepts.
 *
 * Every key is optional and an omitted key takes its default, because
 * configuration is applied once and never merged with a previous assignment.
 */
export interface CeeConfig extends CeeCommonConfig {
  showTemplateDescription?: boolean;

  /** Wrap complete field names with their required markers in editable or read-only mode. Defaults to false; retains the identity header. */
  wrapFieldNames?: boolean;

  /**
   * Offers a menu that saves CEE's views of the artifact as files — the instance
   * as JSON-LD, standard and compact YAML, and RDF (Turtle and N-Quads), the
   * template as JSON Schema plus standard and compact YAML, and the data quality report.
   *
   * Off by default, so an embedded form offers nothing of the sort unless a host
   * asks. Nothing is rendered under the form either way.
   */
  showDownloadMenu?: boolean;

  /**
   * Offers the Expand All and Collapse All buttons above the form.
   *
   * On by default, which is how CEE has always rendered. A host with its own view
   * of the same artifact beside the form — a designer previewing the template it
   * is editing, say — can turn them off so the two are not offered contradictory
   * controls over one thing.
   *
   * The buttons act on the form's own sections and nothing else, so turning them
   * off removes a control rather than fixing the sections open or shut: each
   * still opens and closes on its own header.
   */
  showExpandCollapseAll?: boolean;

  /**
   * Optional in-memory contextual suggestion rules or local provider for empty
   * controlled-term fields.
   *
   * Omitted by default, preserving complete legacy behavior with zero extra work
   * or terminology requests. When supplied, CEE shows at most three verified,
   * explained suggestions inside the existing autocomplete on empty focus, reading
   * only already-populated coded IRIs from declared sibling fields in the same
   * repeated parent occurrence.
   */
  contextualSuggestions?: CeeContextualSuggestionsConfig;
}

/** Exact template/revision and optional target-field constraint digest binding for contextual rules. */
export interface CeeContextualTemplateBinding {
  /** Exact template `@id` (`schema:isBasedOn`). */
  readonly templateId: string;
  /** Exact template revision (`pav:version`). Omit only when binding by `bindingDigest`. */
  readonly templateVersion?: string;
  /** Optional SHA-256 hex digest of the template, target field identity, and controlled constraints. */
  readonly bindingDigest?: string;
}

/** Governance metadata for a contextual suggestion rule set or provider output. */
export interface CeeContextualModelMetadata {
  readonly modelId: string;
  readonly modelVersion: string;
  /** Only `'approved'` models take effect; all other statuses fail closed. */
  readonly status: 'approved' | 'draft' | 'shadow' | 'revoked';
  /** Optional model-level minimum cohort support floor (clamped to at least 5). */
  readonly minSupport?: number;
}

/** One candidate controlled term returned by a contextual rule or local provider. */
export interface CeeContextualSuggestionCandidate {
  /** Exact candidate term IRI. Membership and display label come strictly from field/terminology evidence. */
  readonly iri: string;
  /** Optional candidate-level cohort support for threshold gating; never displayed in the UI. */
  readonly support?: number;
  /** Optional deterministic ranking score (higher ranks earlier; ties break by exact IRI). */
  readonly score?: number;
  /** Optional short plain-text explanation screened for privacy, counts, URLs, and markup. */
  readonly reason?: string;
}

/** One exact coded sibling predicate in a contextual suggestion rule. */
export interface CeeContextualContextPredicate {
  /** Sibling controlled-field path within the same enclosing container (never the target field). */
  readonly path: readonly string[];
  /** Exact coded IRI (`@id`) held by that sibling field. */
  readonly iri: string;
}

/** An approved in-memory contextual suggestion rule evaluated by CEE's built-in reference provider. */
export interface CeeContextualSuggestionRule {
  readonly id: string;
  readonly binding: CeeContextualTemplateBinding;
  readonly model: CeeContextualModelMetadata;
  /** Exact target controlled-field path from the template root. */
  readonly targetPath: readonly string[];
  /** Optional exact target field `@id` IRI. */
  readonly targetFieldId?: string;
  /** Declared sibling predictor paths within the same parent container (never `targetPath`). */
  readonly allowedContextPaths: readonly (readonly string[])[];
  /** Non-empty coded sibling predicates (all must match in the same repeated parent occurrence). */
  readonly when: readonly CeeContextualContextPredicate[];
  /** Cohort support count for internal threshold gating (>= 5); never displayed in the UI. */
  readonly support: number;
  /** Ranked candidate IRIs (at most three verified options are displayed). */
  readonly candidates: readonly CeeContextualSuggestionCandidate[];
}

/** One unambiguous coded sibling value passed to a local suggestion provider. */
export interface CeeContextualContextValue {
  readonly path: readonly string[];
  readonly fieldId: string | null;
  readonly iri: string;
}

/** Privacy-preserving coded query passed to a host-supplied local suggestion provider. */
export interface CeeContextualSuggestionQuery {
  readonly templateId: string;
  readonly templateVersion: string | null;
  readonly targetPath: readonly string[];
  readonly targetFieldId: string | null;
  readonly targetBindingDigest: string;
  /** Already-populated single coded IRIs from declared sibling fields in the same parent occurrence. */
  readonly context: readonly CeeContextualContextValue[];
}

/** Result returned by a host-supplied local suggestion provider. */
export interface CeeContextualSuggestionResult {
  readonly model: CeeContextualModelMetadata;
  readonly binding: CeeContextualTemplateBinding;
  readonly targetPath: readonly string[];
  readonly targetFieldId?: string;
  /** Subset of supplied `query.context` sibling paths that produced the suggestions. */
  readonly matchedContextPaths: readonly (readonly string[])[];
  /** Cohort support count for internal threshold gating (>= 5); never displayed in the UI. */
  readonly support: number;
  readonly candidates: readonly CeeContextualSuggestionCandidate[];
}

/** Host-supplied in-memory local suggestion provider receiving only narrow coded context. */
export type CeeContextualSuggestionProvider = (
  query: CeeContextualSuggestionQuery,
  signal: AbortSignal,
) => CeeContextualSuggestionResult | null | undefined | Promise<CeeContextualSuggestionResult | null | undefined>;

/** Declared scope restricting which templates, target fields, and sibling paths a local provider may read. */
export interface CeeContextualProviderScope {
  readonly binding: CeeContextualTemplateBinding;
  readonly targetPath: readonly string[];
  readonly targetFieldId?: string;
  readonly allowedContextPaths: readonly (readonly string[])[];
}

/** Host configuration for optional in-memory contextual suggestions on empty controlled fields. */
export interface CeeContextualSuggestionsConfig {
  /** Approved in-memory rules evaluated by CEE's built-in reference provider. Mutually exclusive with `provider`. */
  readonly rules?: readonly CeeContextualSuggestionRule[];
  /** Optional host-supplied local in-memory provider. Requires `scopes`; mutually exclusive with `rules`. */
  readonly provider?: CeeContextualSuggestionProvider;
  /** Declared bindings and allowed sibling paths for `provider`. */
  readonly scopes?: readonly CeeContextualProviderScope[];
  /** Maximum displayed contextual suggestions (clamped to 1..3; defaults to 3). */
  readonly maxSuggestions?: number;
  /** Minimum cohort support required before suggesting (clamped to >= 5; defaults to 5). */
  readonly minSupport?: number;
  /** Time budget in ms for local provider and candidate verification (clamped to 100..5000; defaults to 1500). */
  readonly timeoutMs?: number;
  /** Maximum concurrent exact candidate verifications per editor (clamped to 1..3; defaults to 2). */
  readonly maxConcurrentVerifications?: number;
}

/** Supported values of the host `density` HTML attribute on CEE and CEF. */
export type CeeDensity = 'compact' | 'authoring' | 'comfortable';

/** Exact numeric atoms returned by the model library's raw-source readers. Use its JSON writer for serialization. */
export interface CeeExactNumber {
  readonly cedarExactDecimal: true;
  toString(): string;
  toJSON(): unknown;
}

/** A JSON-serialisable value, as it appears in a CEDAR artifact. */
export type CeeJsonValue = string | number | CeeExactNumber | boolean | null | CeeJsonObject | CeeJsonValue[];

export interface CeeJsonObject {
  [key: string]: CeeJsonValue;
}

/** Opaque JSON recovery state, including unfinished controls; never submit it as an artifact. */
export interface CeeRecoveryDraft {
  format: 'cedar-cee-draft';
  version: 2;
  /** Opaque exact-JSON payload serialized via JsonSourcePolicy; safe for JSON.stringify and Web Storage. */
  state: string;
  /** Whether the draft holds unfinished or invalid field input beyond `currentMetadata`. */
  hasUnfinishedDrafts: boolean;
}

/** A submitted form and an occurrence-safe acknowledgement of its repository identities. */
export interface CeeSaveSnapshot {
  readonly metadata: CeeJsonObject;
  readonly needsElementIds: boolean;
  /**
   * Supply the full stored instance from the exact revision acknowledged by the write.
   * Copies only element identifiers into surviving submitted occurrences, preserving later
   * edits and reordering. Returns the submitted metadata with those IDs for a dirty baseline.
   * Throws without changing the form if the snapshot or identities cannot be reconciled.
   * One successful acknowledgement per snapshot; no change event or form remount.
   */
  readonly acknowledge: (stored: CeeJsonObject) => CeeJsonObject;
}

/** A template and an instance of it, supplied together. */
export interface CeeTemplateAndInstance {
  templateObject: CeeJsonObject;
  instanceObject: CeeJsonObject;
}

/** One thing wrong with the instance, as the data quality report sees it. */
export interface CeeValidationProblem {
  /** Shared rule category and instance save decision. Optional for older producers. */
  category?: 'structural' | 'constraint' | 'completeness' | 'verification';
  blocksSave?: boolean;
  /** Structural defects are errors; value constraints and incomplete verification are warnings. */
  severity: 'warning' | 'error';
  /** Machine-readable code, e.g. `numberType` or `temporalGranularity`. */
  code: string;
  /** Path to the offending value, outermost first. */
  path: string[];
  /** Exact RFC 6901 location, including atom properties, when available. */
  location?: string;
  /**
   * The entry taken at each repeating field or element along `path`, outermost first.
   *
   * A path names one place per entry of everything above it that repeats, and this
   * says which entry holds the problem. A problem about a whole list, such as
   * `minItems`, names the entries above the list and none of its own; a `required`
   * problem names the containing elements whose requirement is unfilled. Pass the problem to
   * `reveal` to take the user to it.
   */
  occurrences: number[];
  /** The field's property name, which is the last path segment. */
  field: string;
  /** The field's declared `_ui.inputType`, or null where it declares none. */
  inputType: string | null;
  /** Technical diagnostic, retained in English for troubleshooting. */
  message: string;
  /** Localized user-facing explanation. `message` retains the technical diagnostic. */
  displayMessage?: string;
  /** The value that failed, when there is one. */
  value?: unknown;
}

/**
 * A place on the form: a field or element, in particular entries of what repeats.
 *
 * A `CeeValidationProblem` is one, so a host can pass a problem straight to `reveal`.
 */
export interface CeeLocation {
  /** Component path from the template root, as a problem's `path` gives it. */
  path: string[];
  /**
   * The entry to show at each repeating field or element along `path`, outermost first.
   *
   * Optional, and may be shorter than the repeating components along the path: those
   * it does not reach stay on the entry they show.
   */
  occurrences?: number[];
}

/** What a host may ask of `reveal` beyond showing the field. */
export interface CeeRevealOptions {
  /**
   * Whether to move keyboard focus to the field's control. Defaults to true. A host
   * keeping focus in its own controls, such as a designer showing the field it has
   * selected, passes false.
   */
  focus?: boolean;
}

/** One semantic membership or existence check outcome in a validation report. */
export interface CeeSemanticCheck {
  path: string[];
  occurrences: number[];
  iri: string;
  status: 'passed' | 'failed' | 'notChecked' | 'unavailable';
  code: string;
  message: string;
}

/**
 * What CEE thinks of the instance currently in the form.
 *
 * Read through `dataQualityReport`. The report contains validation facts and
 * counts, without CEE's internal model or working views.
 */
export interface CeeDataQualityReport {
  /** Separate structural/save facts from overall answer quality. */
  structurallyValid?: boolean;
  canSave?: boolean;
  semanticChecks?: CeeSemanticCheck[];
  /** Worker validation is unresolved; isValid remains false until it settles. */
  pendingValidation?: boolean;
  /**
   * How many required fields the template declares.
   *
   * One per declaration, whatever its cardinality — a required field repeated
   * five times counts once, as does a required field inside an element repeated
   * five times.
   */
  requiredFieldValueCount: number;
  /**
   * How many of those the instance fills.
   *
   * A required field needs at least one value in every existing containing element.
   * This is unaffected by which occurrence the form is showing.
   */
  nonNullRequiredFieldValueCount: number;
  /**
   * Validation problems.
   *
   * Includes a located `required` warning for each containing element with an
   * unanswered requirement. The two counters count declarations, not occurrences.
   */
  problems: CeeValidationProblem[];
  /** True when required answers, local constraints and applicable semantic checks all pass. */
  valid: boolean;
  /** Compatibility alias of `valid`. */
  isValid: boolean;
}

/** The model operation that produced a host-visible instance change. */
export type CeeChangeOperation = 'valueChanged' | 'multiInstanceAdded' | 'multiInstanceCopied' | 'multiInstanceDeleted';

/**
 * Detail carried by CEE's `metadataChange` event (and its deprecated `change` alias).
 *
 * This describes a change to the serialized instance, not traffic from a DOM
 * control. Paging, focus, blur and a write which leaves the instance identical
 * therefore produce no event.
 */
export interface CeeChangeDetail {
  /** What changed. */
  operation: CeeChangeOperation;
  /** Template path of the changed field or multi-instance component. */
  path: string[];
  /** The value supplied to the model operation. */
  value: unknown;
  /** Current validity after the operation. */
  validity: boolean;
  /** Current validation report after the operation. */
  dataQualityReport: CeeDataQualityReport;
  /** Current instance title, where the envelope carries one. */
  title: string | null;
  /** Current instance description, where the envelope carries one. */
  description: string | null;
  /** Backward-compatible name carried by the three multi-instance operations. */
  message?: 'multiInstanceAdded' | 'multiInstanceCopied' | 'multiInstanceDeleted';
}

/**
 * The callbacks CEE will invoke on the host.
 *
 * Supplied through the `eventHandler` input. Every member is optional, and a
 * handler is called only if it has a matching method — so `{ error }` on its own
 * is a valid handler and will not be bothered with traces.
 *
 * `trace`, `error`, `valueChanged`, and `ready` are emitted by
 * `MessageHandlerService`. `message` remains declared for compatibility but is
 * not emitted; structured instance changes use the DOM `metadataChange` event above.
 */
export interface CeeEventHandler {
  /** A diagnostic. `value` is the object it concerns, where there is one. */
  trace?: (label: string, value: object | null) => void;
  /** A failure worth surfacing — a template problem, a discarded value. */
  error?: (label: string, value: object | null) => void;
  /** Called after a field mutation actually changes the serialized instance. */
  valueChanged?: (path: string[], value: unknown) => void;
  /**
   * @deprecated Never emitted. Listen for the structured DOM `metadataChange` event;
   * this compatibility member will be removed in the next major release.
   */
  message?: (message: string) => void;
  /** Called once, after this element's first successful form render. */
  ready?: () => void;
}

/** Host callbacks accepted by `<cedar-embeddable-field>` (`valueChange` DOM event replaces `valueChanged`). */
export type CedarEmbeddableFieldEventHandler = Pick<CeeEventHandler, 'trace' | 'error' | 'ready'>;

/**
 * The custom element, as a host sees it.
 *
 * Registered as `cedar-embeddable-editor`. Configuration takes one assignment, as does
 * the instance, and so does the template once an instance is loaded against it; a second
 * is reported through the event handler and ignored, and the first accepted value stands.
 * A template with no instance behind it may be replaced. An unreadable instance is reported
 * and does not spend its assignment, so the host may correct it. An artifact is a
 * template and optionally an instance, so `templateAndInstanceObject` supplies
 * between them what the two separate inputs do and cannot be combined with either.
 *
 * `eventHandler` is the exception, and deliberately: it may be replaced.
 */
export interface CedarEmbeddableEditorElement extends HTMLElement {
  /** Validity changed after asynchronous checks; the instance itself did not change. */
  addEventListener(
    type: 'validationChange',
    listener: ((this: CedarEmbeddableEditorElement, event: CustomEvent<CeeDataQualityReport>) => unknown) | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener(
    type: 'validationChange',
    listener: ((this: CedarEmbeddableEditorElement, event: CustomEvent<CeeDataQualityReport>) => unknown) | null,
    options?: boolean | EventListenerOptions,
  ): void;

  /** Typed host mutation event (non-bubbling, non-composed). */
  addEventListener(
    type: 'metadataChange',
    listener: ((this: CedarEmbeddableEditorElement, event: CustomEvent<CeeChangeDetail>) => unknown) | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  /**
   * @deprecated Listen for `metadataChange` instead; `change` collides with native form events.
   * Dispatched non-bubbling and non-composed alongside `metadataChange` for compatibility.
   */
  addEventListener(
    type: 'change',
    listener: ((this: CedarEmbeddableEditorElement, event: CustomEvent<CeeChangeDetail>) => unknown) | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  addEventListener<K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (this: HTMLElement, event: HTMLElementEventMap[K]) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void;
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): void;

  /** Typed counterpart to the specialized `metadataChange` listener overload. */
  removeEventListener(
    type: 'metadataChange',
    listener: ((this: CedarEmbeddableEditorElement, event: CustomEvent<CeeChangeDetail>) => unknown) | null,
    options?: boolean | EventListenerOptions,
  ): void;
  /** @deprecated Counterpart to the deprecated `change` listener overload. */
  removeEventListener(
    type: 'change',
    listener: ((this: CedarEmbeddableEditorElement, event: CustomEvent<CeeChangeDetail>) => unknown) | null,
    options?: boolean | EventListenerOptions,
  ): void;
  removeEventListener<K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (this: HTMLElement, event: HTMLElementEventMap[K]) => unknown,
    options?: boolean | EventListenerOptions,
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions,
  ): void;

  /** Configuration. Assign once, before or after the artifact. Write-only once connected; `null` is ignored. */
  get config(): CeeConfig;
  set config(value: CeeConfig | null);

  /**
   * The template to render, as a parsed CEDAR artifact. Write-only once connected; `null` is ignored.
   *
   * An artifact, not a model, for the reason given at `cedar-embeddable-field`'s
   * `fieldObject`: the element and its host hold separate copies of the model library,
   * and CEE reads a template through class identity.
   *
   * Assignable more than once while no instance has been supplied: each one replaces the
   * form, building a fresh context. When the new template keeps the previous one's `@id`,
   * so that it is an edit of it, the new form keeps as much of what the reader entered as
   * it will take without showing an error, and drops the rest silently. Each pager stays
   * on the entry the reader was looking at. A template with another `@id` starts the
   * reader on an empty form. Once an instance is loaded the
   * template is fixed, and a further assignment is reported and ignored — the answers in
   * front of a person were recorded against the template that would be taken away.
   */
  get templateObject(): CeeJsonObject;
  set templateObject(value: CeeJsonObject | null);

  /**
   * An existing instance to load into the form. Write-only once connected; `null` is ignored.
   *
   * Independent of `templateObject`, and either may be assigned first: the form is
   * not built until a template is present, so an instance supplied ahead of one
   * waits rather than loading against nothing.
   */
  get instanceObject(): CeeJsonObject;
  set instanceObject(value: CeeJsonObject | null);

  /** Both at once, as `{ templateObject, instanceObject }`. Write-only once connected; `null` is ignored. */
  get templateAndInstanceObject(): CeeTemplateAndInstance;
  set templateAndInstanceObject(value: CeeTemplateAndInstance | null);

  /**
   * Host callbacks, which may be replaced or cleared with `null`: the last one assigned receives.
   *
   * Set-once protects the inputs that decide what the editor *is*, because the same
   * assignments in a different order used to give a different editor. A handler
   * decides nothing about the form, so nothing here needs an order to reason about,
   * and sealing it would answer a host's second assignment by reporting the refusal
   * *to the handler being replaced*. Replacing a callback slot is also what the DOM
   * does everywhere else.
   *
   * Assign it before the configuration and the artifact if the diagnostics from those
   * matter. A handler hears what CEE emits after it arrives, and CEE has already
   * reported on a configuration by the time a handler assigned later is installed.
   * Replacing one is traced, so a page whose messages stop arriving can see why.
   */
  get eventHandler(): CeeEventHandler | null;
  set eventHandler(value: CeeEventHandler | null);

  /**
   * The instance as CEDAR JSON. Read-only.
   *
   * An empty object while the editor holds no artifact. An input it refuses because it is not a
   * readable CEDAR artifact leaves it holding none, so a host that assigns a template on its own, or a
   * template and instance together through `templateAndInstanceObject`, reads an empty object straight
   * after the assignment as a refusal. An instance assigned on its own is held while it waits for a
   * template, so a template refused after it leaves this holding the instance. The refusal's reason
   * goes to the event handler's `error`.
   *
   * It is also an empty object while the instance names no template, as one from an unsaved template
   * does, since no JSON can be written for it. The form is shown all the same, so a host that reads an
   * empty object as a refusal assigns only a template that has an identifier.
   */
  readonly currentMetadata: CeeJsonObject;

  /**
   * Capture immediately before saving. Null while no readable form is loaded, and while the instance
   * names no template, as one from an unsaved template does, since no repository stores it.
   */
  readonly captureSave: () => CeeSaveSnapshot | null;

  /**
   * Captures accepted values and unfinished input, independently of validity. Null while no readable
   * form is loaded, and while the instance names no template, since no metadata can be written for it.
   */
  readonly captureDraft: () => CeeRecoveryDraft | null;
  /** Restore into a fresh, connected element; throws without changing the form if incompatible or malformed. */
  readonly restoreDraft: (draft: CeeRecoveryDraft) => void;

  /**
   * The instance as CEDAR YAML. Read-only. The empty string when no YAML can be written: while the
   * instance input is rejected, or while the instance names no template or has no name, as one from
   * an unsaved template does.
   */
  readonly currentMetadataYaml: string;

  /** What CEE thinks of the instance. Read-only. */
  readonly dataQualityReport: CeeDataQualityReport;

  /**
   * Take the user to a field or element, and resolve whether it could be shown.
   *
   * Turns to the field's page, moves each repeating field or element above it to the
   * named entry, opens the panels around it, scrolls it into view and focuses its
   * control. A field the user is taken to also states an unanswered requirement, which
   * a field nobody has reached keeps quiet.
   *
   * Resolves false, having changed nothing, for a path the template does not declare,
   * a hidden field, or an entry that does not exist. A repeating element with no
   * entries stops the reveal at the element, since nothing inside it is on the form.
   * Available once the element is in the document and has a template.
   */
  readonly reveal: (location: CeeLocation, options?: CeeRevealOptions) => Promise<boolean>;
}

/**
 * What one field holds, in the terms its own type is written in.
 *
 * The six shapes a CEDAR field value comes in, kept apart rather than flattened to
 * text: a number is a number, a term is an IRI with a label beside it, a checkbox
 * group holds a set, and an attribute-value field holds named slots. A host writing
 * one of these back into an artifact needs the distinction, and collapsing it here
 * only means the host parses its own input again — which is the fault the CEDAR
 * Embeddable Designer's single `defaultValue: string` has.
 *
 * `none` is an unfilled field. It is also what a numeric field reports while it holds
 * something that is not yet a number, `-` on the way to `-3.5`; `valid` on the change
 * detail separates that from empty.
 */
export type CedarEmbeddableFieldValue =
  | { kind: 'none' }
  /** Text, paragraph, email, phone, a radio choice, a single-choice list. */
  | { kind: 'literal'; value: string }
  /** A numeric field. Exact decimal strings preserve values a JavaScript number would round. */
  | { kind: 'number'; value: number | string }
  /** A date or time, as the ISO literal its granularity calls for. */
  | { kind: 'temporal'; value: string }
  /** A controlled term or an external authority record; a link, whose label is null. */
  | { kind: 'iri'; iri: string; label: string | null }
  /** A checkbox group or a multi-select list. */
  | { kind: 'literals'; values: string[] }
  /** An attribute-value field, whose slots are named by whoever fills them in. */
  | { kind: 'attributes'; values: Readonly<Record<string, string | null>> };

/** Detail carried by the `cedar-embeddable-field` element's `valueChange` event. */
export interface CedarEmbeddableFieldChangeDetail {
  /** Local structure and saveability, separate from overall constraint validity. */
  structurallyValid: boolean;
  /** Applicable semantic membership/existence check outcomes (empty when none apply). */
  semanticChecks: CeeSemanticCheck[];
  /** Validation problems with localized `displayMessage` (empty when valid). */
  problems: CeeValidationProblem[];
  /** True while bounded pattern checks are unresolved; `valid` stays false until settled. */
  pendingValidation: boolean;
  /** What the field now holds. */
  value: CedarEmbeddableFieldValue;
  /** Whether it satisfies the constraints the field declares. */
  valid: boolean;
}

/** A configuration key for `<cedar-embeddable-field>`, as a type. */
export type CedarEmbeddableFieldConfigKey = keyof CedarEmbeddableFieldConfig;

/**
 * The configuration `<cedar-embeddable-field>` accepts.
 *
 * Shared deployment and widget settings plus the two field-specific presentation/placement
 * keys (`showFieldType` and `required`). Form-level editor keys (`showTemplateDescription`,
 * `wrapFieldNames`, `showDownloadMenu`, `showExpandCollapseAll`) belong only to `CeeConfig`.
 */
export interface CedarEmbeddableFieldConfig extends CeeCommonConfig {
  /**
   * For a read-only CEF preview whose host heading does not name the field's type. The hidden header
   * carried the icon that names it, so CEF states the type above the description instead, with that
   * icon. A host whose own heading already shows the type leaves this unset.
   */
  showFieldType?: boolean;

  /**
   * Whether the field is required where the host places it.
   *
   * A field written on its own is not required, because only a template or an element requires the
   * field it places. A host placing the field in a form of its own says so here. CEF then marks the
   * field as CEE marks a required one, and reports an empty value as missing unless
   * `suppressEmptyFieldErrors` is set.
   */
  required?: boolean;
}

/**
 * One field's control, as a host sees it.
 *
 * Registered as `cedar-embeddable-field`. Editable, it renders the same bare value
 * control as CEE, for a host that supplies its own surrounding form.
 *
 * Read-only, it owns the complete field presentation shared with CEE: label, type,
 * description and applicable constraints, choices, sources and defaults. A supplied
 * value remains visible and cannot be edited. Static content is also described;
 * a standalone page break has a label and type but does not create pagination.
 *
 * Cardinality and requirement belong to a field's placement in a template, and a field
 * written on its own states neither, so the value this element acquires is single. A
 * host that places the field as required says so with the `required` configuration
 * key. Like the rest of the configuration it takes one assignment, so a change of
 * requirement takes a new element. An artifact that states a requirement or a
 * recommendation itself is refused, as both CEDAR model libraries refuse one.
 */
export interface CedarEmbeddableFieldElement extends HTMLElement {
  /** Validity changed after asynchronous checks; the value itself may not have changed. */
  addEventListener(
    type: 'validationChange',
    listener: ((this: CedarEmbeddableFieldElement, event: CustomEvent<CeeDataQualityReport>) => unknown) | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener(
    type: 'validationChange',
    listener: ((this: CedarEmbeddableFieldElement, event: CustomEvent<CeeDataQualityReport>) => unknown) | null,
    options?: boolean | EventListenerOptions,
  ): void;

  /** Typed value event (non-bubbling, non-composed); inherited overloads handle every other DOM event. */
  addEventListener(
    type: 'valueChange',
    listener:
      ((this: CedarEmbeddableFieldElement, event: CustomEvent<CedarEmbeddableFieldChangeDetail>) => unknown) | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  addEventListener<K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (this: HTMLElement, event: HTMLElementEventMap[K]) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void;
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): void;

  removeEventListener(
    type: 'valueChange',
    listener:
      ((this: CedarEmbeddableFieldElement, event: CustomEvent<CedarEmbeddableFieldChangeDetail>) => unknown) | null,
    options?: boolean | EventListenerOptions,
  ): void;
  removeEventListener<K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (this: HTMLElement, event: HTMLElementEventMap[K]) => unknown,
    options?: boolean | EventListenerOptions,
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions,
  ): void;

  /**
   * Configuration. Takes one assignment, as the editor's does. Write-only once connected; `null` is ignored.
   *
   * The endpoints and the languages are facts about the deployment rather than about
   * the field, and read-only is what this element *is* rather than a state it moves
   * through: a host wanting the other mode creates the other element.
   */
  get config(): CedarEmbeddableFieldConfig;
  set config(value: CedarEmbeddableFieldConfig | null);

  /**
   * The field to render, as a parsed CEDAR field artifact. Write-only once connected; `null` is ignored.
   *
   * An artifact, not a model. A host holding a `TemplateField` from the CEDAR Model
   * TypeScript Library — a designer building one is the likely case — writes it out and
   * assigns the result, rather than assigning the object.
   *
   * That is a constraint rather than a preference, and it is worth stating because the
   * object would appear to work. Passing it costs nothing, but the element's copy of the
   * model library is inside this bundle and the host's is inside its own, so the two hold
   * different classes. CEE decides what a field is by identity — `field.cedarFieldType
   * === CedarFieldType.TEXT`, and `instanceof` in three dozen other places — and every
   * one of those comparisons is false for an instance built elsewhere. Nothing throws;
   * the field falls through to a default rendering. A serialization also survives the two
   * packages pinning different library versions, which class shapes do not.
   *
   * Assignable as often as a host likes, and each assignment builds the widget afresh.
   * Set-once protects answers somebody has been typing, and there are none here: the
   * field being designed changes type under its author's hand, and a designer that had
   * to discard and rebuild an element for each change would pay a bootstrap for it.
   *
   * A field declaring its own default value starts out holding it, so a host can hand
   * back what it read and see what it wrote.
   */
  get fieldObject(): CeeJsonObject;
  set fieldObject(value: CeeJsonObject | null);

  /**
   * What the field should hold, replacing whatever it holds now. Write-only once connected; `null` is ignored.
   *
   * A value whose kind the field cannot take is reported through the event handler and
   * ignored, rather than being coerced into the nearest thing that would fit. An
   * attribute-value field takes none: its slots are named by the control that creates
   * them. A value assigned before the field is checked when the field arrives.
   * Accepted assignments survive compatible field replacements; incompatible ones
   * are discarded and cannot reappear after a later replacement.
   */
  get value(): CedarEmbeddableFieldValue;
  set value(value: CedarEmbeddableFieldValue | null);

  /** Host callbacks, which may be replaced or cleared with `null`: the last one assigned receives. */
  get eventHandler(): CedarEmbeddableFieldEventHandler | null;
  set eventHandler(value: CedarEmbeddableFieldEventHandler | null);

  /** What the field holds. Read-only. */
  readonly currentValue: CedarEmbeddableFieldValue;

  /** Whether what it holds satisfies the field's constraints. Read-only. */
  readonly currentValueValid: boolean;

  /** Full validation report for the field, matching `<cedar-embeddable-editor>`. Read-only. */
  readonly dataQualityReport: CeeDataQualityReport;

  /** True while asynchronous validation checks are unresolved. Read-only. */
  readonly pendingValidation: boolean;
}

declare global {
  interface Window {
    /** Promise for the page-wide CEE Angular bootstrap that claimed registration. */
    cedarEmbeddableEditorBootstrap?: Promise<unknown>;
    /** Version of the CEE bundle that won the page-wide bootstrap slot. */
    cedarEmbeddableEditorVersion?: string;
  }

  interface HTMLElementTagNameMap {
    'cedar-embeddable-editor': CedarEmbeddableEditorElement;
    'cedar-embeddable-field': CedarEmbeddableFieldElement;
  }
}
