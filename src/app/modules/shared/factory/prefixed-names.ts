import {
  IdentifierPolicy,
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

/**
 * The keys that state such an IRI. YAML has one key for each position. JSON has `uri` and `termUri` in a
 * field's constraints, and an `enum` for a property and for the permitted classes.
 */
const IRI_KEY = /^(propertyIri|term(Base)?Iri|instanceType|uri|termUri|enum)$/;

/** The value, or what stands in for it where it is a prefixed name. A list is taken entry by entry. */
const standIn = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(standIn)
    : typeof value === 'string' && IdentifierPolicy.isValid(value) && !IdentifierPolicy.isValidAnnotationKey(value)
      ? STAND_IN + encodeURIComponent(value)
      : value;

/** Put a stand-in for each prefixed name in a JSON or YAML document, which is changed. */
export function replacePrefixedNames(node: JsonNode, parent?: string): void {
  for (const [key, value] of Object.entries(node)) {
    // YAML states a default term as the `id` of `default`.
    if (IRI_KEY.test(key) || (parent === 'default' && key === 'id')) node[key] = standIn(value) as JsonNode;
    if (value && typeof value === 'object') replacePrefixedNames(node[key] as JsonNode, key);
  }
}

/** The value with each stand-in in it replaced by the name it carries. A value without one is returned as it is. */
function restored<T>(value: T): T;
function restored(value: unknown): unknown {
  if (typeof value === 'string')
    return value.startsWith(STAND_IN) ? decodeURIComponent(value.slice(STAND_IN.length)) : value;
  if (!value || typeof value !== 'object') return value;
  const changes = Object.entries(value)
    .map(([key, member]: [string, unknown]) => [key, restored(member), member])
    .filter(([, name, member]) => name !== member);
  if (!changes.length) return value;
  return Array.isArray(value)
    ? value.map((entry: unknown) => restored(entry))
    : ModelCopies.withChanges(value, Object.fromEntries(changes) as object);
}

/** Put back on the model each prefixed name that `replacePrefixedNames` took out of its document. */
export function restorePrefixedNames<T extends Template | TemplateElement | TemplateField>(model: T): T;
export function restorePrefixedNames(
  model: Template | TemplateElement | TemplateField,
): Template | TemplateElement | TemplateField {
  const container = model instanceof Template || model instanceof TemplateElement;
  const key = container ? 'instanceTypeSpecifications' : 'valueConstraints';
  const stated: unknown = (model as unknown as Record<string, unknown>)[key];
  const named = restored(stated);
  if (named !== stated) model = ModelCopies.withChanges(model, { [key]: named });
  if (container)
    for (const info of (model as Template).getChildrenInfo().children) {
      const child = (model as Template).getChild(info.name);
      if (!child) continue;
      const changed = restorePrefixedNames(child as TemplateElement | TemplateField);
      const placement = restored(info);
      if (changed !== child || placement !== info) model = (model as Template).withChild(changed, placement);
    }
  return model;
}
