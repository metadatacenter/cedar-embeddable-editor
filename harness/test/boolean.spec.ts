import { toNQuads, toTurtle } from '@cee/util/rdf-export';
import { Parser } from 'n3';
import { it, expect } from 'vitest';
import { BiboStatus, CedarBuilders } from 'cedar-model-typescript-library';
import { BOOLEAN_KIND, FIELD_KINDS } from '../src/axes';
import { buildTemplate, buildTemplateYaml } from '../src/generate';
import { CeeDriver } from '../src/driver';

const typed = (value: boolean | null) => ({ '@type': 'xsd:boolean', '@value': value });
const text = FIELD_KINDS.find((k) => k.key === 'text')!;
const bound = {
  ...BOOLEAN_KIND,
  configure: (builder: ReturnType<typeof CedarBuilders.booleanFieldBuilder>) =>
    builder.withBoundValueConstraint(
      CedarBuilders.valueConstraintBuilder()
        .withDatatype('xsd:boolean')
        .withAtId('https://repo.metadatacenter.org/value-constraints/50000000-0000-4000-8000-000000000042')
        .withVersion('1.2.2')
        .withStatus(BiboStatus.PUBLISHED)
        .withSchemaName('Binary')
        .withSchemaDescription('Observation')
        .build(),
    ),
};
for (const kind of [BOOLEAN_KIND, bound]) {
  for (const required of [true, false]) {
    for (const defaultValue of [undefined, false, true]) {
      it(`preserves ${kind === bound ? 'bound' : 'inline'} answers required=${required} default=${defaultValue}`, () => {
        const schema = buildTemplate({
          name: 'freeze',
          children: [
            { name: 'frozen', kind, required, defaultValue },
            { name: 'note', kind: text },
          ],
        });
        const d = new CeeDriver(schema);
        const changes: unknown[] = [];
        d.handlerContext.setMutationListener((m) => changes.push(m.value));
        expect(d.emitted._frozen).toEqual(typed(defaultValue ?? null));
        const field = d.findOrThrow(['_frozen']);
        for (const value of [null, false, true, null, true, false, null]) {
          d.handlerContext.changeValue(field, value);
          expect(changes.at(-1)).toBe(value);
          expect(d.emitted._frozen).toEqual(typed(value));
          expect(d.qualityReport.canSave).toBe(true);
          expect(d.qualityReport.problems.map((p: { code: string }) => p.code)).toEqual(
            required && value === null ? ['required'] : [],
          );
          const reopened = new CeeDriver(schema, { instance: d.emitted });
          reopened.setValue(['_note'], text, 'false');
          expect(reopened.emitted._frozen).toEqual(typed(value));
          expect(reopened.emitted._note).toEqual({ '@value': 'false' });
        }
      });
    }
  }
}
for (const write of [buildTemplate, buildTemplateYaml]) {
  it('seeds new nested occurrences once and clears only the middle answer in ' + write.name, () => {
    const schema = write({
      name: 'freeze',
      elements: [
        {
          name: 'section',
          cardinality: 'multi',
          minItems: 2,
          children: [{ name: 'frozen', kind: BOOLEAN_KIND, defaultValue: false, cardinality: 'multi', minItems: 2 }],
        },
      ],
    });
    const d = new CeeDriver(schema);
    const f = d.findOrThrow(['_section', '_frozen']);
    expect(d.handlerContext.addMultiInstance(f)).toBe(true);
    d.handlerContext.setCurrentIndex(f, 1);
    d.handlerContext.changeValue(f, true);
    const previous = d.emitted;
    d.handlerContext.changeValue(f, null);
    expect(d.emitted._section[0]._frozen).toEqual([typed(false), typed(null), typed(false)]);
    expect(d.emitted._section[1]._frozen).toEqual([typed(false), typed(false)]);
    expect(new CeeDriver(schema, { instance: d.emitted }).emitted._section[0]._frozen).toEqual([
      typed(false),
      typed(null),
      typed(false),
    ]);
    expect(new CeeDriver(schema, { instance: previous }).emitted._section[0]._frozen).toEqual([
      typed(false),
      typed(true),
      typed(false),
    ]);
    expect(d.handlerContext.deleteMultiInstance(f)).toBe(true);
    expect(d.emitted._section[0]._frozen).toEqual([typed(false), typed(false)]);
  });
}
const schema = () =>
  buildTemplate({ name: 'freeze', children: [{ name: 'frozen', kind: BOOLEAN_KIND, defaultValue: false }] });
it('never backfills a missing historical answer', () => {
  const template = schema();
  const instance = new CeeDriver(template).emitted;
  delete instance._frozen;
  expect(new CeeDriver(template, { instance }).emitted._frozen).toEqual(typed(null));
});
it.each(['false', 'true', 'yes', '', 0, 1])('blocks malformed %j', (value) => {
  const template = schema();
  const instance = new CeeDriver(template).emitted;
  instance._frozen['@value'] = value;
  expect(new CeeDriver(template, { instance }).qualityReport.canSave).toBe(false);
});
it.each([
  { '@type': 'xsd:string', '@value': false },
  { '@type': 'xsd:boolean', '@value': true, '@language': 'en' },
])('blocks conflicting or malformed nodes %j', (node) => {
  const template = schema();
  const instance = new CeeDriver(template).emitted;
  instance._frozen = node;
  expect(new CeeDriver(template, { instance }).qualityReport.canSave).toBe(false);
});
it('does not accept native false as text', () => {
  const template = buildTemplate({ name: 'control', children: [{ name: 'note', kind: text }] });
  const instance = new CeeDriver(template).emitted;
  instance._note = typed(false);
  expect(new CeeDriver(template, { instance }).qualityReport.canSave).toBe(false);
});

it('rejects an object answer during instance reading', () => {
  const template = schema();
  const instance = new CeeDriver(template).emitted;
  instance._frozen['@value'] = { code: 'yes' };
  expect(() => new CeeDriver(template, { instance })).toThrow(/@value/);
});

it('exports both Boolean facts and omits a cleared occurrence', async () => {
  const d = new CeeDriver(
    buildTemplate({
      name: 'frozen',
      children: [{ name: 'answer', kind: BOOLEAN_KIND, cardinality: 'multi', minItems: 3 }],
    }),
  );
  const field = d.findOrThrow(['_answer']);
  for (const [i, value] of [true, false, null].entries()) {
    d.handlerContext.setCurrentIndex(field, i);
    d.handlerContext.changeValue(field, value);
  }
  for (const serialize of [toNQuads, toTurtle]) {
    const data = d.emitted;
    const values = new Parser()
      .parse(await serialize(data))
      .filter((q) => q.predicate.value === data['@context']._answer)
      .map((q) => q.object);
    expect(values.map((v) => v.value).sort()).toEqual(['false', 'true']);
    for (const v of values)
      expect(v).toMatchObject({ datatype: { value: 'http://www.w3.org/2001/XMLSchema#boolean' } });
  }
});
