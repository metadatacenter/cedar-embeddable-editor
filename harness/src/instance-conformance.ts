import Ajv from 'ajv-draft-04';
import addFormats from 'ajv-formats';
import { CedarReaders, InstanceValidator, JsonNode, Template } from 'cedar-model-typescript-library';
import {
  restoreDeclaredDefaults,
  withoutCheckedDefaults,
} from '../../src/app/modules/shared/factory/editable-template-defaults';

export interface ConformanceOutcome {
  count: number;
  detail: string;
  findingCodes?: string[];
  /** The save-blocking findings, each as `<code> at <RFC 6901 path>`. */
  structural?: string[];
}

/**
 * The model of a stored template, read as CEE reads one: a default that breaks its own field's rules
 * is held back from the reader, which refuses it, and put back afterwards. The server judges an
 * instance against such a template without reading it through a model library.
 */
export const readStoredTemplate = (template: object): Template => {
  const source = template as JsonNode;
  const { template: read } = CedarReaders.json()
    .getFebruary2024()
    .getTemplateReader()
    .readFromObject(withoutCheckedDefaults(source));
  return restoreDeclaredDefaults(read, source);
};

/**
 * Reproduce the repository's assignment of property IRIs to newly named attributes
 * before validation. Only a declared attribute group may supply a new name. Keep
 * existing terms, including invalid ones, for the validator to judge.
 */
export const withServerAssignedAttributeIris = (template: object, instance: object): JsonNode => {
  const copy = structuredClone(instance) as JsonNode;
  let sequence = 0;
  const record = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);
  const visit = (schema: unknown, node: unknown): void => {
    if (!record(schema) || !record(schema.properties) || !record(node)) return;
    const context = node['@context'];
    for (const [key, declared] of Object.entries(schema.properties)) {
      if (!record(declared)) continue;
      const child = declared.type === 'array' ? declared.items : declared;
      if (!record(child)) continue;
      const value = node[key];
      if (record(child._ui) && child._ui.inputType === 'attribute-value') {
        if (!record(context) || !Array.isArray(value)) continue;
        for (const name of value) {
          if (typeof name === 'string' && name.trim() && !Object.hasOwn(context, name)) {
            context[name] = `urn:cedar:test:attribute:${++sequence}`;
          }
        }
      } else if (child['@type'] === 'https://schema.metadatacenter.org/core/TemplateElement') {
        for (const occurrence of Array.isArray(value) ? value : [value]) visit(child, occurrence);
      }
    }
  };
  visit(template, copy);
  return copy;
};

/**
 * Validate through the TypeScript model's semantic instance validator.
 *
 * This catches CEDAR-level differences that are not conveniently expressed by
 * JSON Schema.  It deliberately remains independent of raw-schema validation:
 * parsing normalizes some legacy template shapes, so agreement here alone does
 * not prove that the resource server will accept the emitted document.
 *
 * The template document is passed as the stored template, as the server judges
 * an instance against it. Older templates state four facts differently from
 * what the model writes: the children a container requires, the further keys it
 * admits, the properties a field's value must carry, and each container's
 * property IRIs. The validator reads those from the stored document only, and
 * CEE's own save decision reads them there too.
 */
export const validateWithModel = (template: object, instance: object): ConformanceOutcome => {
  const parsedTemplate = readStoredTemplate(template);
  const parsedInstance = CedarReaders.json()
    .getFebruary2024()
    .getTemplateInstanceReader()
    .readFromObject(withServerAssignedAttributeIris(template, instance)).instance;

  const result = InstanceValidator.validate(parsedInstance, parsedTemplate, template as JsonNode);
  return {
    count: result.getBlueprintComparisonErrorCount(),
    findingCodes: result.getValidationReport().findings.map((finding) => finding.code),
    structural: result
      .getValidationReport()
      .findings.filter((finding) => finding.category === 'structural')
      .map((finding) => `${finding.code} at ${finding.path}`),
    detail: result
      .getBlueprintComparisonErrors()
      .map((e) => `${e.errorType.getValue()} at ${JSON.stringify(e.errorPath)}`)
      .join('; '),
  };
};

/**
 * Validate the exact emitted JSON-LD against the exact Draft-04 template JSON
 * Schema, without first reading either through a CEDAR model library.
 *
 * This is the server-facing contract.  In particular it catches a template
 * whose normalized model says a multi-select field is an array while the raw
 * artifact still declares the child as an object.
 */
export const validateWithRawSchema = (template: object, instance: object): ConformanceOutcome => {
  try {
    const ajv = new Ajv({ allErrors: true, strict: false });
    addFormats(ajv);
    const validate = ajv.compile(template);
    const valid = validate(instance);
    const errors = validate.errors ?? [];
    return {
      count: valid ? 0 : errors.length,
      detail: errors.map((e) => `${e.instancePath || '/'} ${e.message ?? 'failed'} (${e.schemaPath})`).join('; '),
    };
  } catch (error) {
    return {
      count: 1,
      detail: `template could not be compiled as Draft-04 JSON Schema: ${
        error instanceof Error ? error.message : error
      }`,
    };
  }
};
