import {
  IdentifierPolicy,
  Iri,
  JsonNode,
  ModelCopies,
  Template,
  TemplateElement,
  TemplateField,
} from 'cedar-model-typescript-library';

/**
 * Prefixed names, such as `schema:name`, where an artifact states the IRI of a property, a term or a class.
 *
 * A strict reader refuses a prefixed name there, because nothing in the artifact says what the prefix
 * stands for. The editor still shows the form of such a template.
 * Each name is replaced in the document by an IRI that carries it, and is put back on the model that was
 * read, where the validator finds it.
 */
const STAND_IN = 'urn:cedar:cee:prefixed-name:';

/** The keys that hold such an IRI wherever they appear, in YAML and in the coded entries of a JSON field. */
const IRI_KEYS = new Set(['propertyIri', 'termIri', 'termBaseIri', 'instanceType']);

const isNode = (value: unknown): value is JsonNode =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** The value, or what stands in for it where it is a prefixed name. A list is taken entry by entry. */
function standIn(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(standIn);
  if (typeof value !== 'string' || !IdentifierPolicy.isValid(value) || IdentifierPolicy.isValidAnnotationKey(value))
    return value;
  return STAND_IN + encodeURIComponent(value);
}

/** Put a stand-in for each prefixed name in a JSON or YAML document, which is changed. */
export function replacePrefixedNames(document: unknown): void {
  if (Array.isArray(document)) document.forEach(replacePrefixedNames);
  if (!isNode(document)) return;
  const replace = (node: unknown, key: string) => {
    if (isNode(node) && Object.hasOwn(node, key)) node[key] = standIn(node[key]) as JsonNode;
  };
  for (const key of IRI_KEYS) replace(document, key);
  // YAML states a default term under `default`, and JSON with a field's other constraints.
  replace(document['default'], 'id');
  const constraints: unknown = document['_valueConstraints'];
  if (isNode(constraints)) {
    replace(constraints['defaultValue'], 'termUri');
    for (const [list, key] of [
      ['classes', 'uri'],
      ['branches', 'uri'],
      ['actions', 'termUri'],
    ]) {
      const entries: unknown = constraints[list];
      if (Array.isArray(entries)) for (const entry of entries as unknown[]) replace(entry, key);
    }
  }
  const properties: unknown = document['properties'];
  if (isNode(properties)) {
    const mappings: unknown = isNode(properties['@context']) ? properties['@context']['properties'] : null;
    if (isNode(mappings)) for (const mapping of Object.values(mappings)) replace(mapping, 'enum');
    const forms: unknown = isNode(properties['@type']) ? properties['@type']['oneOf'] : null;
    if (Array.isArray(forms))
      for (const form of forms as unknown[]) {
        replace(form, 'enum');
        if (isNode(form)) replace(form['items'], 'enum');
      }
  }
  for (const value of Object.values(document)) if (typeof value === 'object') replacePrefixedNames(value);
}

/** The value with each stand-in in it replaced by the name it carries. A value without one is returned as it is. */
function restored<T>(value: T): T;
function restored(value: unknown): unknown {
  if (typeof value === 'string')
    return value.startsWith(STAND_IN) ? decodeURIComponent(value.slice(STAND_IN.length)) : value;
  if (value instanceof Iri) {
    const iri = value.getValue();
    const name = restored(iri);
    return name === iri ? value : new Iri(name);
  }
  if (Array.isArray(value)) {
    const entries: unknown[] = value.map((entry: unknown) => restored(entry));
    return entries.some((entry, index) => entry !== value[index]) ? entries : value;
  }
  if (value === null || typeof value !== 'object') return value;
  const changes = Object.entries(value)
    .map(([key, member]: [string, unknown]) => [key, member, restored(member)])
    .filter(([, member, name]) => member !== name)
    .map(([key, , name]) => [key, name] as const);
  return changes.length ? ModelCopies.withChanges(value, Object.fromEntries(changes)) : value;
}

/** Put back on the model each prefixed name that `replacePrefixedNames` took out of its document. */
export function restorePrefixedNames<T extends Template | TemplateElement | TemplateField>(model: T): T;
export function restorePrefixedNames(
  model: Template | TemplateElement | TemplateField,
): Template | TemplateElement | TemplateField {
  if (!(model instanceof Template || model instanceof TemplateElement)) {
    const field: { valueConstraints: object } = model;
    const valueConstraints = restored(field.valueConstraints);
    return valueConstraints === field.valueConstraints
      ? model
      : ModelCopies.withChanges(model, { valueConstraints } as object);
  }
  const types = model.instanceTypeSpecifications;
  const instanceTypeSpecifications = restored(types);
  if (instanceTypeSpecifications !== types) model = ModelCopies.withChanges(model, { instanceTypeSpecifications });
  for (const info of model.getChildrenInfo().children) {
    const child: TemplateElement | TemplateField | null = model.getChild(info.name);
    if (!child) continue;
    const named: TemplateElement | TemplateField = restorePrefixedNames(child);
    const placement = restored(info);
    if (named !== child || placement !== info) model = model.withChild(named, placement);
  }
  return model;
}
