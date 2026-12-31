/**
 * The value a new instance starts with for a field whose template declares a default.
 *
 * `getDefaultValueWrappers` turns the declared default into the occurrences a new
 * instance holds. The declared value reaches it as the parser read it, so these set
 * it on the parsed field directly and ask what the instance would start with.
 */
import { describe, expect, it } from 'vitest';
import { CedarBuilders, TemporalGranularity, TemporalType } from 'cedar-model-typescript-library';
import { DataObjectUtil } from '@cee/util/data-object-util';
import { ChoiceOption } from '@cee/models/info/choice-option.model';
import type { FieldComponent } from '@cee/models/component/field-component.model';
import type { ValueInfo } from '@cee/models/info/value-info.model';
import { FIELD_KINDS, type FieldKind } from '../src/axes';
import { buildTemplate } from '../src/generate';
import { CeeDriver } from '../src/driver';
import { heldValue, iriOf, labelOf, literalOf, xsdTypeOf } from '../src/values';

let seq = 0;
const fieldOf = (kind: FieldKind): FieldComponent =>
  new CeeDriver(buildTemplate({ name: `dou${seq++}`, children: [{ kind, name: 'f' }] })).findOrThrow(['_f']);

const kindOf = (key: string): FieldKind => {
  const kind = FIELD_KINDS.find((candidate) => candidate.key === key);
  if (kind === undefined) throw new Error(`No field kind ${key}`);
  return kind;
};

const dateTimeAtSecond = (timezone: boolean): FieldKind => ({
  key: `dou_temporal_${timezone}`,
  inputType: 'temporal',
  make: () => CedarBuilders.temporalFieldBuilder(),
  isStatic: false,
  write: 'value',
  sample: '2026-08-09T10:00:00',
  configure: (builder) =>
    builder
      .withTemporalType(TemporalType.DATETIME)
      .withTemporalGranularity(TemporalGranularity.SECOND)
      .withTimezoneEnabled(timezone),
});

/** What a new instance would start with, given this declared default. */
const startsWith = (field: FieldComponent, declared: ValueInfo['defaultValue']) => {
  field.valueInfo.defaultValue = declared;
  return DataObjectUtil.getDefaultValueWrappers(field);
};

describe('the value a declared default seeds', () => {
  it('uses a selected radio option first and the field default only when none is selected', () => {
    const field = fieldOf(kindOf('radio'));
    field.choiceInfo.choices = [new ChoiceOption('A', false), new ChoiceOption('B', true)];
    expect(startsWith(field, 'A').map(heldValue)).toEqual(['B']);
    field.choiceInfo.choices = [new ChoiceOption('A', false), new ChoiceOption('B', false)];
    expect(startsWith(field, 'A').map(heldValue)).toEqual(['A']);
  });

  it('seeds nothing for a controlled term whose default is not a term', () => {
    expect(startsWith(fieldOf(kindOf('controlled')), 'Homo sapiens')).toEqual([]);
  });

  it('seeds a term for a controlled term whose default is one', () => {
    const [seeded] = startsWith(fieldOf(kindOf('controlled')), {
      iri: 'https://example.org/t/1',
      label: 'Term',
    });
    expect([iriOf(seeded), labelOf(seeded)]).toEqual(['https://example.org/t/1', 'Term']);
  });

  it('seeds the IRI of a link', () => {
    const [seeded] = startsWith(fieldOf(kindOf('link')), 'https://example.org/thing');
    expect(iriOf(seeded)).toBe('https://example.org/thing');
  });

  it('seeds the text of a number or a flag', () => {
    expect(startsWith(fieldOf(kindOf('text')), true).map(heldValue)).toEqual(['true']);
    expect(startsWith(fieldOf(kindOf('text')), 3).map(heldValue)).toEqual(['3']);
  });

  it('seeds nothing for an empty default', () => {
    expect(startsWith(fieldOf(kindOf('text')), '')).toEqual([]);
  });

  it('keeps the offset of a temporal default only where the field records a time zone', () => {
    const declared = '2026-08-09T10:00:00+02:00';
    const [zoned] = startsWith(fieldOf(dateTimeAtSecond(true)), declared);
    const [unzoned] = startsWith(fieldOf(dateTimeAtSecond(false)), declared);
    expect([literalOf(zoned), xsdTypeOf(zoned)]).toEqual([declared, 'xsd:dateTime']);
    expect(literalOf(unzoned)).toBe('2026-08-09T10:00:00');
  });
});

describe('comparing two lists of components', () => {
  it('compares nested lists item by item, and objects by identity', () => {
    const shared = { name: 'a' };
    expect(DataObjectUtil.arraysEqual([shared, [1, 2]], [shared, [1, 2]])).toBe(true);
    expect(DataObjectUtil.arraysEqual([shared, [1, 2]], [shared, [1, 3]])).toBe(false);
    expect(DataObjectUtil.arraysEqual([{ name: 'a' }], [{ name: 'a' }])).toBe(false);
    expect(DataObjectUtil.arraysEqual([1, 2], [1])).toBe(false);
    expect(DataObjectUtil.arraysEqual([1], [1, 2])).toBe(false);
    expect(DataObjectUtil.arraysEqual([1, 2], [2, 1])).toBe(false);
    expect(DataObjectUtil.arraysEqual([], [])).toBe(true);
  });
});
