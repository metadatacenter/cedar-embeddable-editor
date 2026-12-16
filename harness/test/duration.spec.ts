import { it, expect, describe } from 'vitest';
import { BiboStatus, CedarBuilders, TemporalGranularity, TemporalType } from 'cedar-model-typescript-library';
import { FIELD_KINDS, FieldKind } from '../src/axes';
import { buildTemplate, buildTemplateYaml } from '../src/generate';
import { CeeDriver } from '../src/driver';
import { carriedValue } from '@cee/util/carried-value';

const duration = FIELD_KINDS.find((k) => k.key === 'duration')!;
const definition = (datatype: string) =>
  CedarBuilders.valueConstraintBuilder()
    .withAtId('https://repo.metadatacenter.org/value-constraints/40000000-0000-4000-8000-000000000042')
    .withVersion('1.2.2')
    .withStatus(BiboStatus.PUBLISHED)
    .withSchemaName('Rules')
    .withSchemaDescription('Rules')
    .withDatatype(datatype);
const typed = (value: string | null) => ({ '@type': 'xsd:duration', '@value': value });
for (const bound of [false, true]) {
  describe(bound ? 'pinned' : 'inline', () => {
    const kind: FieldKind = {
      ...duration,
      configure: (b) => {
        const rules = (bound ? definition('xsd:duration') : b)
          .withMinValue('PT0S')
          .withCoarsestGranularity('minute')
          .withFinestGranularity('minute');
        return bound ? b.withBoundValueConstraint(rules.build()) : rules;
      },
    };
    const template = () =>
      buildTemplate({
        name: 'timer',
        children: [
          { kind, name: 'elapsed', required: true, defaultValue: 'PT1H30M' },
          { kind: duration, name: 'offset' },
        ],
      });
    it.each([
      ['PT90M', null, true],
      ['PT5400S', null, true],
      ['P2D', null, true],
      ['PT0S', null, true],
      ['PT30S', 'durationGranularity', true],
      ['P1M', 'durationGranularity', true],
      ['-P2D', 'minValue', true],
      ['PT1.5H', 'durationType', false],
      [null, 'required', true],
    ] as const)('judges %s separately from saving', (value, code, canSave) => {
      const schema = template();
      const driver = new CeeDriver(schema);
      expect(driver.emitted._elapsed).toEqual(typed('PT1H30M'));
      driver.handlerContext.changeValue(driver.findOrThrow(['_elapsed']), value);
      expect(driver.qualityReport.problems.map((p: { code: string }) => p.code)).toEqual(code ? [code] : []);
      expect(driver.qualityReport.canSave).toBe(canSave);
      if (canSave) {
        const next = new CeeDriver(schema, { instance: driver.emitted });
        next.setValue(['_offset'], duration, '-P2D');
        expect(next.emitted._elapsed).toEqual(typed(value));
        expect(next.emitted._offset).toEqual(typed('-P2D'));
        expect(next.qualityReport.problems.map((p: { code: string }) => p.code)).toEqual(code ? [code] : []);
      }
    });
    it('preserves spelling when carrying a copy', () => {
      const d = new CeeDriver(template()),
        f = d.findOrThrow(['_elapsed']);
      expect(carriedValue(f, new CeeDriver(template()).findOrThrow(['_elapsed']), d.fullData.values._elapsed)).toEqual(
        d.fullData.values._elapsed,
      );
    });
  });
}
for (const write of [buildTemplate, buildTemplateYaml]) {
  it('keeps nested repeats independent through clearing', () => {
    const schema = write({
      name: 'repeat',
      elements: [
        {
          name: 'section',
          cardinality: 'multi',
          minItems: 2,
          children: [{ name: 'elapsed', kind: duration, cardinality: 'multi', minItems: 2, defaultValue: 'P42D' }],
        },
      ],
    });
    const d = new CeeDriver(schema);
    // The default supplies one occurrence. minItems pads the rest with empty slots.
    const field = d.findOrThrow(['_section', '_elapsed']);
    d.handlerContext.changeValue(field, null);
    d.handlerContext.setCurrentIndex(field, 1);
    d.handlerContext.changeValue(field, 'P2M');
    expect(d.emitted._section[0]._elapsed).toEqual([typed(null), typed('P2M')]);
    expect(d.emitted._section[1]._elapsed).toEqual([typed('P42D'), typed(null)]);
  });
}
for (const mode of ['legacy', 'legacy bound', 'inline', 'bound'])
  for (const zone of [true, false]) {
    it(mode + ' uses minute precision and zone ' + zone, () => {
      const kind: FieldKind = {
        ...FIELD_KINDS.find((k) => k.key === 'temporal')!,
        configure: (b) => {
          if (mode === 'bound')
            return b.withBoundValueConstraint(
              definition('xsd:time').withGranularity('minute').withTimezoneEnabled(zone).build(),
            );
          if (mode === 'legacy bound')
            return b
              .withBoundValueConstraint(definition('xsd:time').build())
              .withTemporalGranularity(TemporalGranularity.MINUTE)
              .withTimezoneEnabled(zone);
          return (mode === 'inline' ? b.withConstraintRules() : b)
            .withTemporalType(TemporalType.TIME)
            .withTemporalGranularity(TemporalGranularity.MINUTE)
            .withTimezoneEnabled(zone);
        },
      };
      const d = new CeeDriver(buildTemplate({ name: 'clock', children: [{ name: 'time', kind }] }));
      expect(d.findOrThrow(['_time']).basicInfo).toMatchObject({
        temporalGranularity: 'minute',
        timezoneEnabled: zone,
      });
      d.setValue(['_time'], kind, '14:35:00');
      expect(d.qualityReport.problems).toEqual([]);
      d.setValue(['_time'], kind, '14:35:12Z');
      expect(d.qualityReport.problems.map((p: { code: string }) => p.code).sort()).toEqual(
        zone ? ['temporalGranularity'] : ['temporalGranularity', 'timezone'],
      );
      expect(d.qualityReport.canSave).toBe(true);
    });
  }
