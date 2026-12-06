import { describe, expect, it } from 'vitest';
import { CARDINALITIES, FIELD_KINDS, POPULATION_NESTINGS } from '../src/axes';
import { buildTemplate, sweep } from '../src/generate';
import { CeeDriver } from '../src/driver';
import { validateWithRawSchema } from '../src/instance-conformance';
import { instanceWith, templateIdOf } from '../src/values';

const cases = sweep(FIELD_KINDS.filter((kind) => !kind.isStatic), CARDINALITIES, POPULATION_NESTINGS, {
  multiElementMinItems: 2,
  multiFieldMinItems: 0,
});

// Older instances can omit unfilled fields. Test their actual load/save path,
// independently validating output against the raw schema, not the parsed model.
describe('saving instances with omitted fields', () => {
  it.each(cases.map((c) => [c.label, c] as const))('%s', (_label, c) => {
    const original = new CeeDriver(c.template).emitted;
    const sparse = structuredClone(original);
    const omit = (node: any, path: string[]): void => {
      if (Array.isArray(node)) {
        node.forEach((entry) => omit(entry, path));
      } else if (path.length === 1) {
        delete node[path[0]];
      } else {
        omit(node[path[0]], path.slice(1));
      }
    };
    omit(sparse, c.path);
    const emitted = new CeeDriver(c.template, { instance: sparse }).emitted;
    const result = validateWithRawSchema(c.template, emitted);
    expect(result.count, result.detail).toBe(0);
    // A second load/save must preserve the repaired document exactly.
    expect(new CeeDriver(c.template, { instance: emitted }).emitted).toEqual(emitted);
  });

  it('keeps occurrences and cursors aligned when adding to a sparse-instance omitted minItems element', () => {
    const text = FIELD_KINDS.find((k) => k.key === 'text')!;
    const template = buildTemplate({
      name: 'sparse_min_elem',
      elements: [{ name: 'rows', cardinality: 'multi', minItems: 1, maxItems: 5, children: [{ kind: text, name: 'v' }] }],
    });
    const sparse = instanceWith(templateIdOf(template), {});
    const driver = new CeeDriver(template, { instance: sparse });
    const rows = driver.findOrThrow(['_rows']);
    const info = driver.handlerContext.multiInstanceObjectService.getMultiInstanceInfoForComponent(rows)!;
    expect(info.currentCount).toBe(0);
    expect(info.occurrences).toHaveLength(0);

    driver.handlerContext.addMultiInstance(rows);
    expect(info.currentCount).toBe(1);
    expect(info.occurrences).toHaveLength(1);
    expect(info.currentIndex).toBe(0);
  });

  it('materializes an omitted checkbox array on a sparse instance when edited', () => {
    const checkbox = FIELD_KINDS.find((k) => k.key === 'checkbox')!;
    const template = buildTemplate({
      name: 'sparse_checkbox',
      children: [{ kind: checkbox, name: 'opts', cardinality: 'multi', minItems: 0, maxItems: 5 }],
    });
    const sparse = instanceWith(templateIdOf(template), {});
    const driver = new CeeDriver(template, { instance: sparse });
    const opts = driver.findOrThrow(['_opts']);
    driver.handlerContext.changeListValue(opts, ['Alpha']);
    expect(driver.messages.errors).toEqual([]);
    expect(driver.emitted._opts).toEqual([{ '@value': 'Alpha' }]);
  });
});
