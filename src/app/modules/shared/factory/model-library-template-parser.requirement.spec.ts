import type { JsonNode } from 'cedar-model-typescript-library';
import { describe, expect, it } from 'vitest';
import { FIELD_KEY, flatField, parseJsonField, templateJsonOf } from '../../../../testing/controlled-term-templates';

/** The flat field's template, stating what it asks of an answer as a stored template states it. */
function fieldStating(requirement: { requiredValue?: boolean; recommendedValue?: boolean }) {
  const template = templateJsonOf(flatField(false));
  const field = (template['properties'] as Record<string, JsonNode>)[FIELD_KEY]!;
  Object.assign(field['_valueConstraints'] as JsonNode, requirement);
  return parseJsonField(template).valueInfo;
}

describe('what a template asks of an answer', () => {
  it('reads a recommended field as recommended and not required', () => {
    expect(fieldStating({ recommendedValue: true })).toMatchObject({ requiredValue: false, recommendedValue: true });
  });

  it('reads a required field as required, and a field that states neither as neither', () => {
    expect(fieldStating({ requiredValue: true })).toMatchObject({ requiredValue: true, recommendedValue: false });
    expect(fieldStating({})).toMatchObject({ requiredValue: false, recommendedValue: false });
  });
});
