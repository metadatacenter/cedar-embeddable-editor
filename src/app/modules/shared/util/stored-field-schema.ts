import { CedarTemplate } from '../models/template/cedar-template.model';
import { DataContext } from './data-context';

/** The parts of a stored template's JSON Schema that CEE reads directly. */
export interface StoredSchemaNode {
  type?: string;
  properties?: Record<string, StoredSchemaNode>;
  items?: StoredSchemaNode;
  _valueConstraints?: object;
  _ui?: { inputType?: string };
}

/**
 * The JSON Schema the stored template gives the field at `path`, or undefined when there is none.
 *
 * The parsed model keeps what a field means, not every key its stored schema declares. A question
 * that depends on the stored schema itself, such as whether a published field's `properties`
 * declares `skos:notation`, has to be answered from the document the template was read from.
 */
export const storedFieldSchema = (dataContext: DataContext, path: readonly string[]): StoredSchemaNode | undefined => {
  const template = dataContext.templateRepresentation;
  let node = ((template instanceof CedarTemplate ? template.stored : null) ?? dataContext.templateInput) as
    StoredSchemaNode | null | undefined;
  for (const part of path) {
    node = node?.properties?.[part];
    if (node?.type === 'array') node = node.items;
  }
  return node ?? undefined;
};

/**
 * Whether a stored field schema lets its values carry a SKOS notation.
 *
 * The key is the stored document's own spelling. A field published before notations were declared
 * refuses the key, and the validator still judges it against that schema.
 */
export const declaresNotation = (schema: StoredSchemaNode | undefined): boolean =>
  schema?.properties !== undefined && Object.hasOwn(schema.properties, 'skos:notation');
