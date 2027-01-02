import { JsonSourcePolicy, ModelCopies } from 'cedar-model-typescript-library';
import {
  FieldValuePolicy,
  NumericPolicy,
  ExactDecimal,
  TextPolicy,
  JsonNode,
  Template,
  TemplateElement,
  TemplateField,
  CedarFieldType,
  NumericField,
  TemporalField,
  RadioField,
  LinkField,
  StaticImageField,
  ControlledTermField,
  ControlledTermDefaultValueBuilder,
  Iri,
  IdentifierPolicy,
  Language,
  PrefixedNames,
} from 'cedar-model-typescript-library';

/** The choice types as JSON and as YAML name them. */
const CHOICE_TYPE = /^(radio|checkbox|list|(radio|checkbox|(single|multi)-select-list)-field)$/;

/** The YAML types whose answer is one option. */
const ONE_CHOICE_TYPE = /^(radio|single-select-list)-field$/;

/**
 * A choice default a reader refuses. It is text that is none of the options, where the field has any. In
 * a YAML field that takes one option, it is also text other than the selected option. JSON states the
 * default and the options under `_valueConstraints`, and YAML on the field itself.
 */
function refusedChoiceDefault(source: JsonNode): string | undefined {
  const constraints = source['_valueConstraints'] as JsonNode | undefined;
  const type: unknown = (source['_ui'] as JsonNode | undefined)?.['inputType'] ?? source['type'];
  const options: unknown = constraints ? constraints['literals'] : source['values'];
  const value: unknown = constraints ? constraints['defaultValue'] : source['default'];
  if (typeof value !== 'string' || !value || !Array.isArray(options) || !options.length) return undefined;
  if (!CHOICE_TYPE.test(String(type))) return undefined;
  const stated = options as ({ label?: unknown; selected?: unknown } | null)[];
  const offered = stated.some((option) => option?.label === value);
  const conflicts =
    ONE_CHOICE_TYPE.test(String(type)) && stated.some((option) => option?.selected === true && option.label !== value);
  return offered && !conflicts ? undefined : value;
}

/** A length or a number of decimal places as the readers accept one, which is a 32-bit integer. */
const isInt = (value: unknown): value is number => typeof value === 'number' && (value | 0) === value;

/**
 * The text and numeric rules of a YAML field that its strict reader refuses where they contradict each
 * other or the default breaks them. A JSON template is opened with the compatibility reader, which reads
 * them. Bounds that cross and decimal places on an integer are left in place, for every reader to refuse.
 */
function refusedRules(source: JsonNode): Record<string, unknown> {
  const { type, regex, datatype, minValue, maxValue, decimalPlaces } = source as Record<string, unknown>;
  const held: Record<string, unknown> = {};
  if (/^(text|text-area|email|phone-number)-field$/.test(String(type))) {
    if (type === 'text-field' && typeof regex === 'string') held['regex'] = regex;
    for (const key of ['minLength', 'maxLength']) if (isInt(source[key])) held[key] = source[key];
  }
  if (type === 'numeric-field') {
    const numberType = datatype ?? 'xsd:decimal';
    const invalid = (rules: object) =>
      FieldValuePolicy.validateConfiguration({
        _ui: { inputType: 'numeric' },
        _valueConstraints: { numberType, ...rules },
      }).length > 0;
    if (isInt(decimalPlaces) && !FieldValuePolicy.integerWithDecimalPlaces(numberType, decimalPlaces))
      held['decimalPlaces'] = decimalPlaces;
    if (minValue == null || maxValue == null || !invalid({ numberType: 'xsd:decimal', minValue, maxValue }))
      for (const [key, bound] of Object.entries({ minValue, maxValue }))
        if ((typeof bound === 'number' || ExactDecimal.isExact(bound)) && invalid({ [key]: bound })) held[key] = bound;
  }
  return held;
}

/** The language a JSON template, element or field states in its context, where its reader refuses it. */
function refusedLanguage(artifact: JsonNode): string | undefined {
  const language: unknown = (artifact['@context'] as JsonNode | null | undefined)?.['@language'];
  return typeof language === 'string' && IdentifierPolicy.isRefusedSchemaLanguage(language) ? language : undefined;
}

/**
 * A static image field's address that the strict readers refuse (such as a `javascript:` or `data:`
 * URL). Holding it back from the read lets the editor open the template and show its own refusal
 * notice in place of the image rather than failing to open the form.
 */
function refusedStaticImageContent(source: JsonNode): string | undefined {
  const ui = source['_ui'] as JsonNode | undefined;
  const content: unknown =
    ui?.['inputType'] === 'image' ? ui['_content'] : source['type'] === 'static-image' ? source['content'] : undefined;
  return typeof content === 'string' && content !== '' && !IdentifierPolicy.isValidAnnotationKey(content)
    ? content
    : undefined;
}

/** Take out of one static image field, which is changed, an address its reader would refuse. */
export function removeRefusedStaticImageContent(artifact: JsonNode): void {
  if (refusedStaticImageContent(artifact) === undefined) return;
  delete (artifact['_ui'] as JsonNode | undefined)?.['_content'];
  delete artifact['content'];
}

/** The field with the static image address its document states, where the reader refuses that address. */
export function withRefusedStaticImageContent<T extends Template | TemplateElement | TemplateField>(
  artifact: T,
  definition: JsonNode,
): T {
  if (!(artifact instanceof TemplateField) || artifact.cedarFieldType !== CedarFieldType.STATIC_IMAGE) return artifact;
  const content = refusedStaticImageContent(definition);
  if (content === undefined) return artifact;
  return ModelCopies.withChanges<StaticImageField>(artifact as StaticImageField, { content }) as unknown as T;
}

/** Take out of one JSON template, element or field, which is changed, the language its reader would refuse. */
export function removeRefusedLanguage(artifact: JsonNode): void {
  if (refusedLanguage(artifact) !== undefined) delete (artifact['@context'] as JsonNode)['@language'];
}

/** The artifact with the language its document states, where the reader refuses that language. */
export function withRefusedLanguage<T extends Template | TemplateElement | TemplateField>(
  artifact: T,
  definition: JsonNode,
): T {
  const language = refusedLanguage(definition);
  if (language === undefined) return artifact;
  return ModelCopies.withChanges<Template | TemplateElement | TemplateField>(artifact, {
    language: Language.forValue(language),
  }) as T;
}

type DefaultedField = RadioField | LinkField | ControlledTermField | NumericField | TemporalField;

/** The field with this default, held where every field type holds one. */
function withDefault<F extends DefaultedField>(field: F, defaultValue: F['valueConstraints']['defaultValue']): F {
  const valueConstraints = ModelCopies.withChanges<object>(field.valueConstraints, { defaultValue });
  return ModelCopies.withChanges<DefaultedField>(field, { valueConstraints } as Partial<DefaultedField>) as F;
}

/** The children a YAML container states. */
const yamlChildren = (node: JsonNode): JsonNode[] => (Array.isArray(node['children']) ? node['children'] : []);

/** Preserve well-shaped defaults which violate constraints, so the live report can locate them. */
function deferredDefault(source: JsonNode): number | string | { termUri: string; label: string } | undefined {
  const type = (source['_ui'] as JsonNode | undefined)?.['inputType'];
  const value = (source['_valueConstraints'] as JsonNode | undefined)?.['defaultValue'];
  if (
    (type === 'temporal' || type === 'link' || (typeof type === 'string' && type.startsWith('ext-'))) &&
    typeof value === 'string'
  )
    return value;
  const term = value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonNode) : null;
  if (
    term &&
    typeof term['termUri'] === 'string' &&
    term['termUri'] !== '' &&
    typeof term['rdfs:label'] === 'string' &&
    !TextPolicy.isBlank(term['rdfs:label'])
  )
    return { termUri: term['termUri'], label: term['rdfs:label'] };
  if (type === 'numeric' && (typeof value === 'number' || typeof value === 'string' || ExactDecimal.isExact(value))) {
    try {
      const exact = NumericPolicy.value(value);
      return typeof exact === 'number' ? exact : String(exact);
    } catch {
      return undefined;
    }
  }
  return undefined;
}
/**
 * A copy of a JSON or YAML document without the defaults, rules and languages its reader would refuse, and
 * with a stand-in for each prefixed name.
 */
export function withoutCheckedDefaults(source: JsonNode): JsonNode {
  const copy = JsonSourcePolicy.clone(source);
  const visit = (node: JsonNode) => {
    removeRefusedLanguage(node);
    removeRefusedStaticImageContent(node);
    if (refusedChoiceDefault(node) !== undefined || deferredDefault(node) !== undefined) {
      delete node['default'];
      delete (node['_valueConstraints'] as JsonNode | undefined)?.['defaultValue'];
    }
    for (const key of Object.keys(refusedRules(node))) delete node[key];
    for (const child of yamlChildren(node)) if (child && typeof child === 'object') visit(child);
    const properties = node['properties'] as JsonNode | undefined;
    for (const value of Object.values(properties ?? {}))
      if (value && typeof value === 'object' && !Array.isArray(value)) visit(value as JsonNode);
    if (node['items'] && typeof node['items'] === 'object') visit(node['items'] as JsonNode);
  };
  visit(copy);
  PrefixedNames.replace(copy);
  return copy;
}
/** Put back on the model what `withoutCheckedDefaults` held back from the same document. */
export function restoreDeclaredDefaults<T extends Template | TemplateElement | TemplateField>(
  model: T,
  source: JsonNode,
): T {
  return PrefixedNames.restore(withDeclaredDefaults(model, source));
}

/** The model with the defaults, rules and languages its document states. */
function withDeclaredDefaults<T extends Template | TemplateElement | TemplateField>(model: T, source: JsonNode): T;
function withDeclaredDefaults(
  model: Template | TemplateElement | TemplateField,
  source: JsonNode,
): Template | TemplateElement | TemplateField {
  const definition = (source['items'] ?? source) as JsonNode;
  model = withRefusedLanguage(model, definition);
  if (model instanceof Template || model instanceof TemplateElement) {
    const properties = definition['properties'] as JsonNode | undefined;
    for (const child of model.getChildrenInfo().children) {
      const artifact: TemplateElement | TemplateField | null = model.getChild(child.name);
      const original =
        properties?.[child.name] ?? yamlChildren(definition).find((node) => node?.['key'] === child.name);
      if (artifact && original) {
        const restored: TemplateElement | TemplateField = withDeclaredDefaults(artifact, original as JsonNode);
        if (restored !== artifact) model = model.withChild(restored, child);
      }
    }
  } else {
    if (model.cedarFieldType === CedarFieldType.STATIC_IMAGE) return withRefusedStaticImageContent(model, definition);
    const constraints: object = model.valueConstraints;
    const rules = Object.entries(refusedRules(definition)).filter(([name]) => name in constraints);
    if (rules.length)
      model = ModelCopies.withChanges(model, {
        valueConstraints: ModelCopies.withChanges(constraints, Object.fromEntries(rules)),
      } as object);
    const choice = refusedChoiceDefault(definition);
    if (choice !== undefined) return withDefault(model as RadioField, choice);
    const value = deferredDefault(definition);
    const type = (definition['_ui'] as JsonNode | undefined)?.['inputType'];
    if ((type === 'link' || (typeof type === 'string' && type.startsWith('ext-'))) && typeof value === 'string')
      return withDefault(model as LinkField, new Iri(value));
    if (value !== undefined && typeof value === 'object')
      return withDefault(
        model as ControlledTermField,
        new ControlledTermDefaultValueBuilder().withTermUri(new Iri(value.termUri)).withRdfsLabel(value.label).build(),
      );
    if (model.cedarFieldType === CedarFieldType.NUMERIC && (typeof value === 'number' || typeof value === 'string'))
      return withDefault(model as NumericField, NumericPolicy.value(value));
    if (model.cedarFieldType === CedarFieldType.TEMPORAL && typeof value === 'string')
      return withDefault(model as TemporalField, value);
  }
  return model;
}
