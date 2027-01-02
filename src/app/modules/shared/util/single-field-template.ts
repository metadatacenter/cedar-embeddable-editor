import {
  AbstractFieldChildDeploymentInfoBuilder,
  BiboStatus,
  CedarReaders,
  JsonNode,
  JsonSourcePolicy,
  SchemaVersion,
  TemplateBuilder,
  TemplateField,
  PrefixedNames,
} from 'cedar-model-typescript-library';
import { getStrictJsonWriters } from './cedar-writers-cache';
import {
  removeRefusedLanguage,
  removeRefusedStaticImageContent,
  withRefusedLanguage,
  withRefusedStaticImageContent,
} from '../factory/editable-template-defaults';
import { ModelLibraryTemplateParser } from '../factory/model-library-template-parser';
import { TemplateParser } from '../factory/template-parser';

/**
 * The property the synthetic template deploys its one field under.
 *
 * Fixed rather than derived from the field's name, so the path a widget is bound to
 * is the same for every field the element is handed, and a field whose name is empty
 * or unusable as a key is not a special case. Uses an internal sentinel rather than
 * a common English word like `"value"` so an attribute-value field hosted in CEF can
 * name an attribute `"value"` without colliding with its own slot array on the parent
 * instance container.
 */
export const SINGLE_FIELD_PROPERTY = '__cee_single_field__';

/**
 * The name a field is read with when it states none.
 *
 * The strict reader refuses a field whose name is empty, absent or null, as Java's reader does, and
 * one that leaves out its title or its description. A designer hands this element a field the moment
 * its author adds one, before a name is typed. The field is read with this name in place of a missing
 * one, an empty title and description in place of missing ones, and the name the field stated is then
 * put back on the model, so an unnamed field renders as it did before the reader refused one.
 */
const STAND_IN_NAME = 'unnamed';

/** The definition a field document states: the items of an attribute-value field's array, or the document. */
function definitionOf(fieldJson: JsonNode): JsonNode {
  const items = fieldJson['items'];
  return fieldJson['type'] === 'array' && items !== null && typeof items === 'object' && !Array.isArray(items)
    ? (items as JsonNode)
    : fieldJson;
}

/** Whether a field states no name: it leaves the name out, or states null or nothing. */
function statesNoName(definition: JsonNode): boolean {
  const name = definition['schema:name'];
  return name === undefined || name === null || name === '';
}

function withStandInName(fieldJson: JsonNode): JsonNode {
  const copy = JsonSourcePolicy.clone(fieldJson);
  const definition = definitionOf(copy);
  if (statesNoName(definition)) definition['schema:name'] = STAND_IN_NAME;
  for (const key of ['title', 'schema:description'])
    if (definition[key] === undefined || definition[key] === null) definition[key] = '';
  return copy;
}

/** Put back on the model the empty name, or the absence of one, that `withStandInName` read past. */
function restoreStatedName(field: TemplateField, fieldJson: JsonNode): TemplateField {
  const definition = definitionOf(fieldJson);
  if (!statesNoName(definition)) return field;
  const stated = definition['schema:name'] === '' ? '' : null;
  // The title restates the name, so it restates the one the field gave.
  const restoredTitle =
    stated === null || field.title === null
      ? null
      : field.title.startsWith(STAND_IN_NAME)
        ? stated + field.title.slice(STAND_IN_NAME.length)
        : field.title;
  return field.withChanges({
    title: restoredTitle,
    schema_name: stated,
  });
}

/** What the synthetic template calls itself, which nothing renders. */
const SINGLE_FIELD_TEMPLATE_NAME = 'Single field';

/**
 * What the synthetic template is, said in a form nothing will try to resolve.
 *
 * A template with no `@id` is reported, and rightly: an instance of it cannot record
 * which template it came from. No instance of this one is ever stored — the element
 * produces a value, not a document — so what the report asks for is an identifier, and
 * the honest identifier for a wrapper CEE builds around a field is a URN naming the
 * wrapper. A repository IRI here would be a claim that some artifact server holds this
 * template, which none does.
 */
const SINGLE_FIELD_TEMPLATE_ID = 'urn:cedar:cee:single-field-template';

/**
 * A field artifact, wrapped in the smallest template that can hold it.
 *
 * Everything CEE knows how to render is reached through a template: the component
 * tree, the instance skeleton beneath it, and the path that ties one widget to one
 * slot in that instance. A field on its own has none of those — it is a schema for a
 * value, with no statement about where the value goes — so the `cedar-embeddable-field`
 * element makes the missing statement in the only place it can be made once, here,
 * rather than asking every host to hand over a template it does not have.
 *
 * The deployment is all this decides. Cardinality lives on the deployment, so the value
 * is single. So does requirement. A template or element says whether the field it places
 * is required or recommended, and a field written on its own says neither. The strict
 * reader refuses one that does, as both model libraries do. The host's configuration says
 * whether it places the field as required, and the deployment states it, so an empty value
 * is reported as missing exactly as it is in a form. A field type that keeps no
 * requirement, such as an attribute-value field or a static one, takes none.
 */
export function templateForField(fieldJson: JsonNode, required = false): { source: JsonNode; parser: TemplateParser } {
  const readable = withStandInName(fieldJson);
  // A language, static image address, or prefixed name the strict reader refuses is held back from
  // the read, as it is from a template's.
  removeRefusedLanguage(definitionOf(readable));
  removeRefusedStaticImageContent(definitionOf(readable));
  PrefixedNames.replace(readable);
  let field: TemplateField = CedarReaders.json().getStrict().getTemplateFieldReader().readFromObject(readable).field;
  field = restoreStatedName(
    withRefusedStaticImageContent(
      withRefusedLanguage(PrefixedNames.restore(field), definitionOf(fieldJson)),
      definitionOf(fieldJson),
    ),
    fieldJson,
  );
  let template = new TemplateBuilder()
    .withAtId(SINGLE_FIELD_TEMPLATE_ID)
    .withSchemaName(SINGLE_FIELD_TEMPLATE_NAME)
    .withSchemaVersion(SchemaVersion.CURRENT)
    .withStatus(BiboStatus.DRAFT)
    .build();

  const deployment = field.createDeploymentBuilder(SINGLE_FIELD_PROPERTY);
  if (deployment instanceof AbstractFieldChildDeploymentInfoBuilder) {
    // A populated field needs a predicate even when only the wrapper uses it.
    deployment.withRequiredValue(required).withIri('urn:cedar:cee:single-field-property');
  }
  /*
   * Added to the built template rather than through the builder's own `addChild`,
   * which declares the one dynamic deployment class and so cannot take the static
   * one a section break or an image builds. The container's method takes the base
   * both extend, and a static field is a field this element renders.
   */
  template = template.withChild(field, deployment.build());

  const source = getStrictJsonWriters().getTemplateWriter().getAsJsonNode(template);
  return {
    source,
    parser: {
      parse(_source, representation) {
        // The field has already passed the strict reader, and its deployment was built above.
        // Re-reading our own serialized wrapper repeats that work for every field summary.
        // Use the same model-to-component mapper as the ordinary template reader, retaining
        // the canonical source for validation and the model for instance construction.
        ModelLibraryTemplateParser.mapParsedTemplate(template, representation);
        // An unnamed standalone field must not fall through to the synthetic SINGLE_FIELD_PROPERTY ('__cee_single_field__').
        if (statesNoName(definitionOf(fieldJson)) && representation.children[0]) {
          representation.children[0].labelInfo.label = '';
        }
        representation.stored = source;
      },
    },
  };
}
