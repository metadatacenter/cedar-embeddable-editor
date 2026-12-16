import { it, expect, describe } from 'vitest';
import { BiboStatus, CedarBuilders, TemporalGranularity, TemporalType } from 'cedar-model-typescript-library';
import { FIELD_KINDS, FieldKind } from '../src/axes';
import { buildTemplate, buildTemplateYaml } from '../src/generate';
import { CeeDriver } from '../src/driver';
import { captureInstanceSave } from '@cee/util/instance-save-snapshot';
import { carriedValue } from '@cee/util/carried-value';
import { durationBoxes, durationLiteral, displayDuration } from '@cee/util/duration-entry';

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
    it('keeps the submitted seconds intact when corrected to whole minutes during a save', () => {
      const schema = template();
      const driver = new CeeDriver(schema);
      const field = driver.findOrThrow(['_elapsed']);
      driver.handlerContext.changeValue(field, 'PT30S');
      expect(driver.qualityReport.canSave).toBe(true);
      const snapshot = captureInstanceSave(
        driver.emitted,
        driver.fullData,
        () => driver.fullData,
        () => {},
      );
      const boxes = durationBoxes(field.valueInfo.duration!);
      expect(displayDuration(boxes, 'PT30S')).toBe(false);
      boxes[0].value = '1';
      driver.handlerContext.changeValue(field, durationLiteral(boxes, false));
      expect(driver.qualityReport.problems).toEqual([]);
      const saved = snapshot.acknowledge(snapshot.metadata);
      expect(new CeeDriver(schema, { instance: saved }).emitted._elapsed).toEqual(typed('PT30S'));
      expect(driver.emitted._elapsed).toEqual(typed('PT1M'));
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

describe('duration entry through the editor', () => {
  it.each([
    [
      'year',
      'decimalSecond',
      ['1', '2', '3', '4', '5', ',00000000000000000001'],
      true,
      '-P1Y2M3DT4H5M0.00000000000000000001S',
    ],
    ['day', 'minute', ['1', '2', '30'], false, 'P1DT2H30M'],
    ['hour', 'minute', ['30', ''], true, '-PT30H'],
    ['minute', 'minute', ['0'], true, 'PT0S'],
  ] as const)('reopens %s through %s without losing precision', (first, last, inputs, negative, expected) => {
    const kind: FieldKind = {
      ...duration,
      configure: (b) => b.withCoarsestGranularity(first).withFinestGranularity(last),
    };
    const schema = buildTemplate({ name: 'timer', children: [{ name: 'elapsed', kind }] });
    const driver = new CeeDriver(schema);
    const field = driver.findOrThrow(['_elapsed']);
    const boxes = durationBoxes(field.valueInfo.duration!);
    expect(boxes).toHaveLength(inputs.length);
    boxes.forEach((box, index) => (box.value = inputs[index]));
    driver.handlerContext.changeValue(field, durationLiteral(boxes, negative));
    expect(driver.emitted._elapsed).toEqual(typed(expected));
    const reopened = new CeeDriver(schema, { instance: driver.emitted });
    const parts = durationBoxes(reopened.findOrThrow(['_elapsed']).valueInfo.duration!);
    expect(displayDuration(parts, reopened.emitted._elapsed['@value'])).toBe(true);
    expect(parts.map((box) => box.value)).toEqual(inputs.map((input) => input.replace(/^,/, '0.')));
    expect(reopened.qualityReport.problems).toEqual([]);
  });

  it('leaves the whole answer unprojected when minutes cannot express it exactly', () => {
    const boxes = durationBoxes({ coarsestGranularity: 'minute', finestGranularity: 'minute' });
    for (const value of ['PT1.5H', 'PT90S', 'P1MT2M']) {
      expect(displayDuration(boxes, value)).toBe(false);
      expect(boxes[0].value).toBe('');
    }
    expect(displayDuration(boxes, 'PT1H30M')).toBe(true);
    expect(boxes[0].value).toBe('90');
    boxes[0].value = '1.5';
    expect(durationLiteral(boxes, false)).toBeNull();
  });
});
