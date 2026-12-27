import { getStrictJsonWriters } from '../util/cedar-writers-cache';
import {
  AbstractChildDeploymentInfo,
  AbstractContainerArtifact,
  AbstractDynamicChildDeploymentInfo,
  CedarArtifactType,
  CedarFieldType,
  CedarReaders,
  CheckboxField,
  ComparisonError,
  ControlledTermField,
  EmailField,
  PhoneNumberField,
  LinkField,
  ExtOrcidField,
  ExtRorField,
  ExtPfasField,
  ExtRridField,
  ExtPubmedField,
  ExtNihGrantIdField,
  ExtDoiField,
  JsonNode,
  ChildDeploymentInfo,
  MultipleChoiceListField,
  BooleanField,
  DurationField,
  NumericField,
  RadioField,
  SingleChoiceListField,
  StaticImageField,
  StaticRichTextField,
  StaticYoutubeField,
  Template,
  TemplateElement,
  TemplateField,
  TemporalField,
  TextArea,
  TextField,
} from 'cedar-model-typescript-library';
import { CedarComponent } from '../models/component/cedar-component.model';
import { MultiElementComponent } from '../models/element/multi-element-component.model';
import { CedarTemplate } from '../models/template/cedar-template.model';
import { MultiFieldComponent } from '../models/field/multi-field-component.model';
import { SingleFieldComponent } from '../models/field/single-field-component.model';
import { SingleElementComponent } from '../models/element/single-element-component.model';
import { ElementComponent } from '../models/component/element-component.model';
import { FieldComponent } from '../models/component/field-component.model';
import { ChoiceOption } from '../models/info/choice-option.model';
import { StaticFieldComponent } from '../models/static/static-field-component.model';
import { AbstractElementComponent } from '../models/element/abstract-element-component.model';
import { InputType } from '../models/input-type.model';
import { LabelInfo } from '../models/info/label-info.model';
import { HandlerContext } from '../util/handler-context';
import { TemplateParser } from './template-parser';
import { withoutCheckedDefaults, restoreDeclaredDefaults } from './editable-template-defaults';
import { MultiComponent } from '../models/component/multi-component.model';

/**
 * The reader's code for an `_ui.order` entry with no matching property. It is
 * the one blueprint finding that costs the user something they can see.
 */
const ORPHAN_ORDER_ENTRY = 'jtr07';

/**
 * Which kind of field the model says this is.
 *
 * The library models a field's constraints on a per-kind interface —
 * `NumericField.valueConstraints` is a `ValueConstraintsNumericField`, and the
 * base `ValueConstraints` every `TemplateField` declares is empty — so reading a
 * bound means first establishing which kind is in hand. These do that against
 * `cedarFieldType`, which is the same discriminant the reader itself branches on
 * when it decides which constraint object to build. A guard rather than a cast:
 * the check is real, and it is the one the model already trusts.
 *
 * Literal and IRI defaults also have typed constraints, including email, phone,
 * link and external-authority fields.
 */
const isTextField = (field: TemplateField): field is TextField => field.cedarFieldType === CedarFieldType.TEXT;

const isTextArea = (field: TemplateField): field is TextArea => field.cedarFieldType === CedarFieldType.TEXTAREA;

const isLiteralDefaultField = (field: TemplateField): field is EmailField | PhoneNumberField =>
  field.cedarFieldType === CedarFieldType.EMAIL || field.cedarFieldType === CedarFieldType.PHONE_NUMBER;

type IriDefaultField =
  | LinkField
  | ExtOrcidField
  | ExtRorField
  | ExtPfasField
  | ExtRridField
  | ExtPubmedField
  | ExtNihGrantIdField
  | ExtDoiField;

const isIriDefaultField = (field: TemplateField): field is IriDefaultField =>
  [
    CedarFieldType.LINK,
    CedarFieldType.EXT_ORCID,
    CedarFieldType.EXT_ROR,
    CedarFieldType.EXT_PFAS,
    CedarFieldType.EXT_RRID,
    CedarFieldType.EXT_PUBMED,
    CedarFieldType.EXT_NIH_GRANT_ID,
    CedarFieldType.EXT_DOI,
  ].includes(field.cedarFieldType);

const isNumericField = (field: TemplateField): field is NumericField => field.cedarFieldType === CedarFieldType.NUMERIC;

const isTemporalField = (field: TemplateField): field is TemporalField =>
  field.cedarFieldType === CedarFieldType.TEMPORAL;

const isControlledTermField = (field: TemplateField): field is ControlledTermField =>
  field.cedarFieldType === CedarFieldType.CONTROLLED_TERM;

const isCheckboxField = (field: TemplateField): field is CheckboxField =>
  field.cedarFieldType === CedarFieldType.CHECKBOX;

const isRadioField = (field: TemplateField): field is RadioField => field.cedarFieldType === CedarFieldType.RADIO;

/** Both list kinds, which differ in cardinality and share every constraint. */
const isListField = (field: TemplateField): field is SingleChoiceListField | MultipleChoiceListField =>
  field.cedarFieldType === CedarFieldType.SINGLE_SELECT_LIST ||
  field.cedarFieldType === CedarFieldType.MULTIPLE_SELECT_LIST;

const isYoutubeField = (field: TemplateField): field is StaticYoutubeField =>
  field.cedarFieldType === CedarFieldType.STATIC_YOUTUBE;

const isImageField = (field: TemplateField): field is StaticImageField =>
  field.cedarFieldType === CedarFieldType.STATIC_IMAGE;

const isRichTextField = (field: TemplateField): field is StaticRichTextField =>
  field.cedarFieldType === CedarFieldType.STATIC_RICH_TEXT;

/** A component that carries occurrence bounds, which both multi halves do. */
const isMultiComponent = (component: CedarComponent): component is MultiComponent =>
  component instanceof MultiFieldComponent || component instanceof MultiElementComponent;

/**
 * The four controlled-term constraint kinds and the arrangements applied to them,
 * as one element type.
 *
 * Derived from the exported `ControlledTermField` rather than named directly:
 * the library exports the field interfaces and the builders, not the constraint
 * entities, and reaching into its file layout to name them would tie CEE to a
 * path rather than to the model.
 */
type ControlledConstraints = ControlledTermField['valueConstraints'];
type ControlledAction = ControlledConstraints['actions'][number];
type ControlledConstraintEntry =
  | ControlledConstraints['ontologies'][number]
  | ControlledConstraints['valueSets'][number]
  | ControlledConstraints['classes'][number]
  | ControlledConstraints['branches'][number]
  | ControlledAction;

/**
 * Builds CEE's component tree from the CEDAR Model TypeScript Library's parsed model.
 *
 * The library owns the CEDAR vocabulary and the rules for reading it — which
 * `_ui.inputType` values exist, where each type keeps its constraints, that a
 * field with ontologies is a controlled term, that `_ui.order` decides the
 * children and their sequence, and how list `multipleChoice` is normalised
 * against property cardinality.
 */
export class ModelLibraryTemplateParser implements TemplateParser {
  /** The Template Designer's placeholder for a description nobody wrote. */
  private static readonly BLANK_DESCRIPTION = 'Help Text';

  /**
   * Read a template that arrived as JSON.
   *
   * The only part of this class that knows what a serialisation looks like.
   * Everything below works on the parsed model, which is why
   * `YamlTemplateParser` is four lines.
   */
  parse(templateJson: object, template: CedarTemplate, handlerContext: HandlerContext): void {
    // The compatibility reader supplies missing blueprint attributes, even for
    // an empty object or an instance. Require a schema container before asking
    // it to tolerate legacy details; otherwise an invalid host edit erases the
    // current form. An empty properties object is still an empty template.
    const properties = (templateJson as JsonNode)['properties'];
    if (!properties || typeof properties !== 'object' || Array.isArray(properties)) {
      throw new Error('A JSON template must have a properties object.');
    }
    const result = CedarReaders.json()
      .getFebruary2024()
      .getTemplateReader()
      // `JsonNode` is the library's name for a parsed JSON object, and differs
      // from `object` only in declaring the index signature that makes it one.
      .readFromObject(withoutCheckedDefaults(templateJson as JsonNode));
    const restored = restoreDeclaredDefaults(result.template, templateJson as JsonNode);

    ModelLibraryTemplateParser.report(result.parsingResult.getBlueprintComparisonErrors(), handlerContext);
    ModelLibraryTemplateParser.mapParsedTemplate(restored, template);
    template.stored = templateJson as JsonNode;
    ModelLibraryTemplateParser.keepStatedVersion(
      template,
      template.stored['pav:version'],
      template.stored['bibo:status'],
    );

    if (!template.isBasedOn) {
      // Every instance built from this template will have no `schema:isBasedOn`
      // and so will not say what it is an instance of. That is not something to
      // discover later from an unusable document.
      handlerContext.messageHandlerService.error(
        'Template has no @id, so instances of it cannot say which template they came from. ' +
          'This is a template that has never been saved.',
      );
    }
  }

  /**
   * Build CEE's component tree from a parsed template, whatever produced it.
   *
   * Nothing below this line mentions a format. A template read from YAML gives
   * the same `Template`, so it gives the same tree — which is the whole claim
   * that CEE no longer depends on JSON, and `format-independence.spec.ts`
   * checks it against all 37 corpus templates in both serialisations.
   */
  static mapParsedTemplate(parsed: Template, template: CedarTemplate): void {
    // Kept for the instance side: `InstanceInflater` completes an instance from
    // it, which is how the `@context` stops being CEE's to assemble.
    template.parsed = parsed;
    const language = parsed.language.getValue();
    ModelLibraryTemplateParser.wrap(parsed, template, [], language);
    ModelLibraryTemplateParser.generatePropertyIris(parsed, template);

    template.labelInfo.label = parsed.schema_name;
    template.labelInfo.description = parsed.schema_description;
    template.labelInfo.language = language;
    template.isBasedOn = parsed.at_id.getValue();
  }

  /** Keep the version and status of a document that states them. An empty one states nothing. */
  static keepStatedVersion(template: CedarTemplate, version: unknown, status: unknown): void {
    template.version = version ? (template.parsed?.pav_version.getValue() ?? null) : null;
    template.status = status ? (template.parsed?.bibo_status.getYamlValue() ?? null) : null;
  }

  /**
   * Turn the reader's blueprint findings into CEE's messages.
   *
   * The reader records every departure from the CEDAR blueprint and keeps
   * going, which is more than CEE wants to hear about. CEE is a renderer, not a
   * validator: a missing `propertyDescriptions` entry or an attribute-value
   * child with no `@context` IRI mapping — the two most common findings, and
   * the second is arguably the reader being over-strict — change nothing about
   * the form. Reporting all of them as errors buried the one that matters and
   * made every template with an attribute-value field look broken.
   *
   * So only `jtr07` is an error: `_ui.order` naming a child that `properties`
   * does not define means something the template asked for is not on the
   * screen. The rest are traced.
   */
  private static report(errors: ComparisonError[], handlerContext: HandlerContext): void {
    for (const error of errors) {
      if (error.errorLocation === ORPHAN_ORDER_ENTRY) {
        handlerContext.messageHandlerService.error(
          `Template lists "${error.encounteredValue}" in _ui.order but has no such property. Skipping it.`,
        );
      } else {
        handlerContext.messageHandlerService.trace(
          `Template departs from the CEDAR blueprint at ${JSON.stringify(error.errorPath)} (${error.errorLocation}).`,
        );
      }
    }
  }

  /**
   * Build the children of a container into a component.
   *
   * `language` is the language of the container's text, which its children's labels and
   * descriptions are written in. A nested element that declares a language of its own passes that
   * one on instead.
   */
  private static wrap(
    container: AbstractContainerArtifact,
    component: ElementComponent,
    parentPath: string[],
    language: string | null,
  ): void {
    for (const childInfo of container.getChildrenInfo().children) {
      const name = childInfo.name;
      const child = container.getChild(name);
      if (child === null) {
        continue;
      }

      const isMulti = childInfo.isMultiInAnyWay();
      const myPath: string[] = parentPath.slice();
      myPath.push(name);

      let r: CedarComponent | null = null;

      if (childInfo.atType === CedarArtifactType.TEMPLATE_FIELD) {
        const field = child as TemplateField;
        r = isMulti ? new MultiFieldComponent() : new SingleFieldComponent();
        ModelLibraryTemplateParser.extractValueConstraints(
          field,
          childInfo as ChildDeploymentInfo,
          r as FieldComponent,
        );
        ModelLibraryTemplateParser.extractLabels(field, childInfo, name, r as FieldComponent);
        r.labelInfo.language = language;
        (r as FieldComponent).basicInfo.valueLanguage = field.language.getValue();
      } else if (childInfo.atType === CedarArtifactType.TEMPLATE_ELEMENT) {
        const element = child as TemplateElement;
        r = isMulti ? new MultiElementComponent() : new SingleElementComponent();
        ModelLibraryTemplateParser.extractLabels(element, childInfo, name, r as FieldComponent);
        const elementLanguage = element.language.getValue() ?? language;
        r.labelInfo.language = elementLanguage;
        ModelLibraryTemplateParser.wrap(element, r as ElementComponent, myPath, elementLanguage);
        ModelLibraryTemplateParser.generatePropertyIris(element, r as AbstractElementComponent);
      } else if (childInfo.atType === CedarArtifactType.STATIC_TEMPLATE_FIELD) {
        const staticField = child as TemplateField;
        const sfc = new StaticFieldComponent();
        sfc.basicInfo.inputType = childInfo.uiInputType.getValue();
        // YouTube calls this value `videoId`; image and rich text call it
        // `content`; a page or section break has neither. They share no
        // interface exposing any of it, so which kind this is decides which
        // property exists to read.
        if (isYoutubeField(staticField)) {
          sfc.contentInfo.content = staticField.videoId ?? '';
          // `_ui._size`. Both sizeable kinds carry it now — the model library
          // used to model `width`/`height` on `StaticYoutubeField` alone, so an
          // image's size was gone before it reached here.
          sfc.contentInfo.width = staticField.width ?? null;
          sfc.contentInfo.height = staticField.height ?? null;
        } else if (isImageField(staticField)) {
          sfc.contentInfo.content = staticField.content ?? '';
          sfc.contentInfo.width = staticField.width ?? null;
          sfc.contentInfo.height = staticField.height ?? null;
        } else if (isRichTextField(staticField)) {
          sfc.contentInfo.content = staticField.content ?? '';
        }
        ModelLibraryTemplateParser.extractLabels(staticField, childInfo, name, sfc);
        sfc.labelInfo.language = language;
        r = sfc;
      }

      if (r === null) {
        continue;
      }

      if (isMulti && isMultiComponent(r)) {
        // Every dynamic child answers these. For a checkbox, a multiple-choice
        // list or an attribute-value field the template usually leaves them out
        // and the model derives them from `requiredValue` — the same rule the
        // JSON writer applies, so what CEE reads matches what a round-trip
        // would emit.
        const multiInfo = childInfo as AbstractDynamicChildDeploymentInfo;
        r.multiInfo.minItems = multiInfo.minItems ?? null;
        r.multiInfo.maxItems = multiInfo.maxItems ?? null;
      }

      // A child the template marks `_ui.hidden` is kept and flagged, not
      // dropped. Hiding is a display decision: the template still declares the
      // property and may still require it, so the instance needs a slot for it
      // whether or not anyone can see it. Dropping the child meant the instance
      // builder never learned about it and the document came out missing a
      // property its own schema demanded — three of the six non-conformant
      // corpus templates failed for exactly that.
      //
      // The renderer already skips a component whose `hidden` is set, so
      // marking it is enough to keep it off the screen.
      r.hiddenInTemplate = childInfo.hidden === true;
      r.hidden = r.hiddenInTemplate;
      component.children.push(r);
      r.name = name;
      r.path = myPath;
    }
  }

  /**
   * Record each child's property IRI, rather than copying a `@context` block.
   *
   * The IRIs come from the same mapping the library uses when it writes a
   * template, which takes each child's declared IRI and records nothing for a child
   * that declares none — the repository assigns one on upload. It used to build an
   * IRI out of the child's name, asserting an identity nobody had assigned and
   * deriving it from the one thing an author can rename. The block those IRIs end up in is the instance writer's
   * to build; the root used to be handed the standard prefixes here as well,
   * and every container is the same now.
   *
   * Generating drops whatever a template happens to carry that is not one of
   * those things. Across the 94 templates in the shared corpora that is two
   * entries, both in `template-003`, which is the deliberately malformed one: a
   * prefix named `rdfs--` and an IRI for a property the template never defines.
   * It also adds the entry that template is missing for a child it *does*
   * define, and drops the one `template-022` carries for an attribute-value
   * field — a field whose name is not a property of the instance, and whose
   * entry CEE deletes anyway the moment the user names an attribute.
   *
   * Every other container comes out identical.
   */
  private static generatePropertyIris(container: AbstractContainerArtifact, component: AbstractElementComponent): void {
    // The standard prefixes and typed entries are not copied, at the root or
    // anywhere else. They are the same for every CEDAR instance, and the JSON
    // writer emits them; what a container carries is the property IRI of each of
    // its children. Copying the verbatim block through here turned its typed
    // entries — `{'@type': 'xsd:string'}` and the like — into the string
    // "[object Object]", because a property IRI map holds IRIs.
    const entries: Record<string, string> = {};
    // `getChildIriMap` rather than `getIRIMap`: the latter returns the shape
    // JSON Schema wants — `{ name: { enum: [iri] } }` — and reading an IRI out
    // of it meant reaching through `[JsonSchema.enum][0]`, which was the last
    // raw key lookup left anywhere in CEE's template read path. Asking the model
    // for the mapping is the whole point of asking the model.
    const iriMap = container.getChildrenInfo().getChildIriMap();
    for (const name of Object.keys(iriMap)) {
      entries[name] = String(iriMap[name]);
      const child = component.getChildByName(name);
      if (child !== null) {
        child.propertyIri = entries[name];
      }
    }
    component.contextEntries = entries;
  }

  private static extractValueConstraints(
    field: TemplateField,
    childInfo: ChildDeploymentInfo,
    fc: FieldComponent,
  ): void {
    const fieldType = field.cedarFieldType;
    // `controlled` is CEE's own pseudo-type: the template says `textfield`, and
    // the presence of ontologies, classes, branches or value sets is what makes
    // it a controlled term. The library decides the same way and records the
    // answer in `cedarFieldType`.
    fc.basicInfo.inputType =
      fieldType === CedarFieldType.CONTROLLED_TERM ? InputType.controlled : fieldType.getUiInputType().getValue();

    // `requiredValue` and `recommendedValue` live in the field's own
    // `_valueConstraints`, but the library resolves them onto the child's
    // deployment info rather than the parsed field.
    fc.valueInfo.requiredValue = childInfo.requiredValue;
    fc.valueInfo.recommendedValue = childInfo.recommendedValue;

    if (fieldType === CedarFieldType.BOOLEAN) {
      fc.valueInfo.defaultValue = (field as BooleanField).valueConstraints.defaultValue;
    }

    if (fieldType === CedarFieldType.DURATION) {
      const { durationType, minValue, maxValue, coarsestGranularity, finestGranularity, defaultValue } = (
        field as DurationField
      ).valueConstraints;
      fc.valueInfo.duration = { durationType, minValue, maxValue, coarsestGranularity, finestGranularity };
      fc.valueInfo.defaultValue = defaultValue ?? null;
    }

    // The model accessors resolve constraint settings and legacy UI settings independently.
    if (isTemporalField(field)) {
      fc.basicInfo.timezoneEnabled = field.timezoneEnabled === true;
      fc.basicInfo.inputTimeFormat = field.inputTimeFormat.getValue();
      fc.basicInfo.temporalGranularity = field.temporalGranularity.getValue();
      fc.valueInfo.temporalType = field.valueConstraints.temporalType.getValue();
      fc.valueInfo.defaultValue = field.valueConstraints.defaultValue ?? null;
    }

    /*
     * `?? null` throughout, because a constraint the template omits is simply not
     * on the object the library built. The info models say null for an undeclared
     * bound, so the conversion belongs here — at the one place that reads the
     * model — rather than in each of the nine widgets and validators that go on to
     * ask what the bound is.
     *
     * Each read sits under the guard for the kind that declares it. That is not a
     * narrowing of what CEE reads: the kinds below are the only ones the library
     * gives a constraint object carrying these at all.
     */
    if (
      isTextField(field) ||
      isTextArea(field) ||
      isListField(field) ||
      isLiteralDefaultField(field) ||
      isRadioField(field) ||
      isCheckboxField(field)
    ) {
      fc.valueInfo.defaultValue = field.valueConstraints.defaultValue ?? null;
    }

    if (isIriDefaultField(field)) {
      fc.valueInfo.defaultValue = field.valueConstraints.defaultValue?.getValue() ?? null;
    }

    // A paragraph states character limits as a text field does, and the widget both share enforces
    // them and counts against them. Only the text field's were read, so a paragraph's limits were
    // neither checked as the user typed nor reported for a stored value. A pattern is a text field's
    // alone.
    if (isTextField(field) || isTextArea(field)) {
      fc.valueInfo.minLength = field.valueConstraints.minLength ?? null;
      fc.valueInfo.maxLength = field.valueConstraints.maxLength ?? null;
    }
    if (isTextField(field)) {
      fc.valueInfo.regex = field.valueConstraints.regex ?? null;
    }

    if (isNumericField(field)) {
      fc.numberInfo.numberType = field.valueConstraints.numberType.getValue();
      fc.valueInfo.defaultValue =
        field.valueConstraints.defaultValue == null || typeof field.valueConstraints.defaultValue === 'number'
          ? field.valueConstraints.defaultValue
          : String(field.valueConstraints.defaultValue);
      fc.numberInfo.unitOfMeasure = field.valueConstraints.unitOfMeasure ?? null;
      fc.numberInfo.minValue = field.valueConstraints.minValue ?? null;
      fc.numberInfo.maxValue = field.valueConstraints.maxValue ?? null;
      // The model spells it `decimalPlaces`; CEE's NumberInfo spells it
      // `decimalPlace`, matching the JSON key.
      fc.numberInfo.decimalPlace = field.valueConstraints.decimalPlaces ?? null;
    }

    if (isCheckboxField(field) || isRadioField(field) || isListField(field)) {
      for (const literal of field.valueConstraints.literals) {
        fc.choiceInfo.choices.push(new ChoiceOption(literal.label ?? '', literal.selectedByDefault === true));
      }
    }

    // Only list fields carry it, and only the select widget reads it.
    fc.choiceInfo.multipleChoice = isListField(field) && field.multipleChoice === true;

    if (isControlledTermField(field)) {
      ModelLibraryTemplateParser.extractControlledInfo(field, fc);
    }
  }

  /**
   * Rebuild the controlled-term constraints as plain JSON.
   *
   * `ControlledFieldDataService` forwards these verbatim to CEDAR's terminology
   * search endpoint, so what matters is that the objects match the template's
   * own, key for key. The library's value-constraint writers are used rather
   * than hand-copying fields: they are the code that reproduces the source
   * JSON, so they get the optional keys right — `numTerms`, for one, is present
   * on only some ontologies, and inventing `numTerms: null` for the rest would
   * change the request body.
   *
   * `includeInactive` is set only when true, and `values` and `exclude` only on a
   * composed field, so a flat field's constraints keep the five keys they had.
   */
  private static extractControlledInfo(field: ControlledTermField, fc: FieldComponent): void {
    const vc: ControlledConstraints = field.valueConstraints;
    const writers = getStrictJsonWriters();
    const asJson = (list: readonly ControlledConstraintEntry[]): object[] =>
      list.map((entry) => writers.getWriterForValueConstraint(entry).getAsJsonNode(entry));

    fc.controlledInfo.ontologies = asJson(vc.ontologies);
    fc.controlledInfo.valueSets = asJson(vc.valueSets);
    fc.controlledInfo.classes = asJson(vc.classes);
    fc.controlledInfo.branches = asJson(vc.branches);
    fc.controlledInfo.actions = asJson(vc.actions.filter(ModelLibraryTemplateParser.isServableAction));

    if (vc.includeInactive) {
      fc.controlledInfo.includeInactive = true;
    }
    if (vc.isComposed) {
      ModelLibraryTemplateParser.extractComposedRules(field, fc);
    }

    if (vc.defaultValue != null) {
      fc.valueInfo.defaultValue = {
        iri: vc.defaultValue.termUri.getValue(),
        label: vc.defaultValue.rdfsLabel,
      };
    } else {
      // Null, not undefined: a field with no declared default holds nothing, and
      // `ValueInfo.defaultValue` says `string | number | boolean | AuthorityTerm | null`.
      fc.valueInfo.defaultValue = null;
    }
  }

  /**
   * Copy a composed field's `values` and `exclude` as the library writes them.
   *
   * The library exports no writer for a single composed entry, so the field is
   * written whole and the two lists are taken from its `_valueConstraints`. That
   * keeps every key, nested `intersection` and `reference.resolved` snapshot
   * exactly as the template stores them, which is the form the terminology
   * server reads.
   */
  private static extractComposedRules(field: ControlledTermField, fc: FieldComponent): void {
    const written = getStrictJsonWriters().getFieldWriterForField(field).getAsJsonNode(field);
    const rules = written['_valueConstraints'] as JsonNode | undefined;
    const values = rules?.['values'];
    const exclude = rules?.['exclude'];
    if (Array.isArray(values) && values.length > 0) {
      fc.controlledInfo.values = values as object[];
    }
    if (Array.isArray(exclude) && exclude.length > 0) {
      fc.controlledInfo.exclude = exclude as object[];
    }
  }

  /**
   * Whether this arrangement is sent to the terminology server.
   *
   * Only a complete `delete`. The server validates every action it is sent and
   * answers 400 for the whole request when one of them is incomplete, so a malformed
   * arrangement would cost the field its autocomplete rather than just its own
   * effect. Incomplete is reachable: the library reads an absent `action`, `source`
   * or `type` as empty, and an absent `termUri` as the empty IRI, so a template that
   * stored a partial action parses into one. Dropping it here leaves the rest of the
   * field's arrangements working.
   *
   * A `move` is not sent. The server no longer applies one, since its position
   * referred to one query's window of results rather than to the field. Templates
   * saved with moves still parse; their moves are simply left out of the request.
   */
  private static isServableAction(action: ControlledAction): boolean {
    if (action.termUri.isEmpty() || action.source.length === 0 || action.type.getJsonValue() === null) {
      return false;
    }
    return action.action === 'delete';
  }

  /**
   * A parent display override describes this deployment, so it takes precedence over the reusable
   * artifact's own label and description. What counts as one is the narrow part.
   *
   * CEDAR's writers fill `_ui.propertyLabels` and `_ui.propertyDescriptions` for every child,
   * labelled or not, so the presence of an entry declares nothing. Two shapes are that fill. An
   * entry repeating the property key is one: the Template Designer writes the key into both maps
   * when a child is renamed, and the key identifies the child inside its parent rather than saying
   * anything a reader wants. An entry repeating what the artifact says about itself is the other,
   * which is what a YAML document comes back as — the YAML writers emit an entry only where it
   * differs from the artifact's own value, so a reader restores the artifact's value wherever the
   * document overrode nothing, and a template would otherwise label one way as JSON and another as
   * YAML. The Java library reads both shapes as no override.
   *
   * Anything else is an override, an explicit empty string included — a label the author cleared is
   * a label they cleared.
   *
   * Keep the preferred label separately so displaying an override does not change the field's
   * semantic metadata.
   */
  private static extractLabels(
    artifact: TemplateField | TemplateElement,
    childInfo: AbstractChildDeploymentInfo,
    name: string,
    fc: { labelInfo: LabelInfo },
  ): void {
    fc.labelInfo.preferredLabel = artifact.skos_prefLabel ?? null;
    fc.labelInfo.deploymentLabel = ModelLibraryTemplateParser.declared(childInfo.label, name, artifact.schema_name);
    fc.labelInfo.label = artifact.schema_name ?? null;
    fc.labelInfo.description =
      ModelLibraryTemplateParser.authored(
        ModelLibraryTemplateParser.declared(childInfo.description, name, artifact.schema_description),
      ) ?? ModelLibraryTemplateParser.authored(artifact.schema_description);
  }

  /**
   * What the parent declares about this child, or null where the entry only repeats the property
   * key or what the artifact already says about itself.
   */
  private static declared(
    entry: string | null | undefined,
    key: string,
    own: string | null | undefined,
  ): string | null {
    return entry == null || entry === key || entry === own ? null : entry;
  }

  /**
   * A description someone wrote, or null for `Help Text` — what the Template Designer stores when
   * the author left the box empty, and a string no form should put in front of a reader.
   */
  private static authored(description: string | null | undefined): string | null {
    return description == null || description === ModelLibraryTemplateParser.BLANK_DESCRIPTION ? null : description;
  }
}
