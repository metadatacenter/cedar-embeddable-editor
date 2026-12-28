import { describe, expect, it } from 'vitest';
import { CARDINALITIES, FIELD_KINDS, repeatingMinimum } from '../src/axes';
import { asSaved, corpusTemplates } from '../src/corpus';
import { buildTemplate } from '../src/generate';
import { CeeDriver } from '../src/driver';
import { validateWithModel, withServerAssignedAttributeIris } from '../src/instance-conformance';

it('assigns only new attribute terms and leaves the submitted document intact', () => {
  const group = { type: 'array', items: { _ui: { inputType: 'attribute-value' } } };
  const template = { properties: { attributes: group, ordinary: { type: 'array' } } };
  const context = { assigned: 'https://example.org/assigned', invalid: '' };
  const submitted = { '@context': context, attributes: ['assigned', 'fresh', 'invalid'], ordinary: ['other'] };
  const stored = withServerAssignedAttributeIris(template, submitted);
  expect(stored['@context']).toEqual({ ...context, fresh: 'urn:cedar:test:attribute:1' });
  expect(context).toEqual({ assigned: 'https://example.org/assigned', invalid: '' });
});

/**
 * Does what CEE emits satisfy the template it came from?
 *
 * The model library answers the semantic half:
 * `InstanceValidator.validate` walks the instance against the parsed template
 * and reports what does not fit.  The separate population-matrix suite also
 * validates the exact emitted document against the unparsed Draft-04 template
 * schema, because parsing can legitimately repair a legacy shape and thereby
 * hide what the resource server will see.
 *
 * Worth being clear about what this does and does not test. It is not checking
 * the library — the library has its own suite for that. It is checking the tree
 * CEE hands the library, which the library cannot check on CEE's behalf because
 * it serialises faithfully whatever it is given: a field that lost its `@type`
 * is written back without one, and a property CEE never built cannot be
 * invented. Every defect below reached a saved document while the rest of this
 * suite stayed green.
 */
const VALUED = FIELD_KINDS.filter((k) => !k.isStatic);

const conformance = (template: object, driver: CeeDriver) => validateWithModel(template, driver.emitted);

const cases = VALUED.flatMap((kind, i) => CARDINALITIES.map((c) => [`${kind.key}/${c}`, i, c] as const));

describe('a freshly opened template', () => {
  it.each(cases)('%s produces an instance that satisfies it', (_label, index, cardinality) => {
    const kind = VALUED[index];
    const template = buildTemplate({
      name: `conf_${kind.key}_${cardinality}`,
      children: [
        {
          kind,
          name: 'f',
          cardinality: cardinality === 'multi' ? 'multi' : undefined,
          minItems: cardinality === 'multi' ? repeatingMinimum(kind, 2) : undefined,
          maxItems: cardinality === 'multi' ? 5 : undefined,
        },
      ],
    });
    const outcome = conformance(template, new CeeDriver(template));
    expect(outcome.count, outcome.detail).toBe(0);
  });
});

/**
 * The skeleton is not where instances break. A field's empty slot carries
 * whatever the build put there, so it conforms by construction; what fails is
 * a *written* value whose shape no longer matches. Editing a temporal or
 * numeric field dropped the `@type` its schema requires, and only a filled
 * field shows it.
 */
describe('a populated template', () => {
  /**
   * A part-filled multi choice field does not satisfy its template, and should
   * not.
   *
   * `minItems` means different things to the two shapes that carry it. On a
   * multi-instance text field it is how many slots exist, and the builder pads
   * to it. On a choice field the array holds what the user ticked, so a group
   * declaring `minItems: 2` with one option ticked is a constraint not yet met —
   * an ordinary state a form passes through on the way to being filled in, not a
   * defect in what CEE wrote.
   *
   * The widget confirms it: `cedar-input-checkbox` passes `formArray.value`, the
   * options actually selected, so one tick really is a one-element array. The
   * harness models that faithfully.
   *
   * So the interesting assertion is not that these conform — they should not —
   * but that CEE and the library agree about why. CEE's own data quality report
   * raises `minItems` on the same field; the model validator reports the same
   * completeness finding without treating a well-formed array as unsaveable.
   *
   * `listSingle/multi` joined them when the model library stopped inferring
   * `multipleChoice` from cardinality and read it from `_valueConstraints`
   * instead. A single-choice list that repeats is a multi-instance field like
   * the others, so it starts with `minItems` slots and one written value leaves
   * the rest empty — the same part-filled state, reached by a field whose choice
   * is single.
   */
  const PART_FILLED_CHOICE = ['checkbox/multi', 'listMulti/multi', 'listSingle/multi'];

  it.each(cases)('%s still satisfies it once a value is written', (label, index, cardinality) => {
    const kind = VALUED[index];
    const template = buildTemplate({
      name: `confv_${kind.key}_${cardinality}`,
      children: [
        {
          kind,
          name: 'f',
          cardinality: cardinality === 'multi' ? 'multi' : undefined,
          minItems: cardinality === 'multi' ? repeatingMinimum(kind, 2) : undefined,
          maxItems: cardinality === 'multi' ? 5 : undefined,
        },
      ],
    });
    const driver = new CeeDriver(template);
    driver.setValue(['_f'], kind);
    const outcome = conformance(template, driver);

    if (PART_FILLED_CHOICE.includes(label)) {
      expect(outcome.count).toBe(0);
      expect(outcome.findingCodes).toContain('minItems');
      // `qualityReport` is a JSON round trip and so is typed `any`; name the one
      // member this reads rather than letting the parameter infer to `any`,
      // which the harness's `strict` no longer allows.
      const reported = driver.qualityReport.problems.map((problem: { code: string }) => problem.code);
      expect(reported, 'CEE should raise minItems where the validator does').toContain('minItems');
      return;
    }
    expect(outcome.count, outcome.detail).toBe(0);
  });
});

/**
 * The corpus templates whose stored form refuses an instance nobody has filled in.
 *
 * Judged against the stored template, as the server judges an instance, and CEE's
 * save decision reads the same document. Template 003 was written to trigger
 * validation errors. Its `required` names an undeclared child, its order omits
 * the declared TextfieldChildExtra so its recovered answer fails validation, and its
 * `@context` schema gives `rdfs` a value the instance's context cannot take. Template
 * 029 gives each language field, a list whose value CEE writes as `@value`, the
 * stored shape of an IRI-valued field: `@id`, `@type` and `rdfs:label`, and no
 * further keys.
 */
const REFUSED_BY_STORED_TEMPLATE = new Map<string, string[]>([
  [
    '003',
    [
      'valueShape at /TextfieldChildExtra',
      'valueShape at /@context/rdfs',
      'missingProperty at /TextfieldRequired',
    ],
  ],
  [
    '029',
    [
      'valueShape at /Data File Title/0/Language/@value',
      'valueShape at /Data File Language/Primary Language/@value',
      'valueShape at /Data File Language/Other Language/0/@value',
      'valueShape at /Data File Description/0/Description Language/@value',
    ],
  ],
]);

describe('the shared corpus', () => {
  const corpus = corpusTemplates().map((t) => [t.id, t] as const);

  it.each(corpus.filter(([id]) => !REFUSED_BY_STORED_TEMPLATE.has(id)))(
    'template-%s produces an instance that satisfies it',
    (_id, artifact) => {
      const template = asSaved(artifact);
      const outcome = conformance(template, new CeeDriver(template));
      expect(outcome.count, outcome.detail).toBe(0);
    },
  );

  it.each(corpus.filter(([id]) => REFUSED_BY_STORED_TEMPLATE.has(id)))(
    'template-%s produces an instance its stored template refuses, and CEE will not save it',
    (id, artifact) => {
      const template = asSaved(artifact);
      const driver = new CeeDriver(template);
      expect(conformance(template, driver).structural).toEqual(REFUSED_BY_STORED_TEMPLATE.get(id));
      expect(driver.qualityReport.canSave).toBe(false);
    },
  );

  it('still names only corpus templates among its refusals', () => {
    const ids = new Set(corpus.map(([id]) => id));
    expect([...REFUSED_BY_STORED_TEMPLATE.keys()].filter((id) => !ids.has(id))).toEqual([]);
  });
});
