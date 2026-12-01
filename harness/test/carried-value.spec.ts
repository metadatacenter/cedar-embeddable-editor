/**
 * One entry of an answer carried from the field it was typed in to the field that
 * replaces it.
 *
 * `carriedValue` keeps an entry only where the new field can hold it without an error
 * the entry did not already have. The carried-answer suites exercise it through whole
 * template edits. These ask it directly about the rules a whole edit rarely isolates:
 * the time zone a temporal field records, and which errors count as new.
 */
import { describe, expect, it } from 'vitest';
import {
  CedarBuilders,
  InstanceDataAttributeValueFieldName,
  InstanceDataControlledAtom,
  InstanceDataStringAtom,
  InstanceDataTypedAtom,
  TemporalGranularity,
  TemporalType,
} from 'cedar-model-typescript-library';
import { carriedValue, compatibleDraft, holdsAnswer } from '@cee/util/carried-value';
import type { FieldComponent } from '@cee/models/component/field-component.model';
import type { FieldKind } from '../src/axes';
import { buildTemplate } from '../src/generate';
import { CeeDriver } from '../src/driver';
import { literalOf } from '../src/values';

let seq = 0;
const fieldOf = (inputType: string, make: () => any, configure?: (builder: any) => any): FieldComponent => {
  const kind: FieldKind = {
    key: `cv${seq++}`,
    inputType,
    make,
    isStatic: false,
    write: 'value',
    sample: 'x',
    configure,
  };
  return new CeeDriver(buildTemplate({ name: kind.key, children: [{ kind, name: 'f' }] })).findOrThrow(['_f']);
};

const dateTime = (granularity: TemporalGranularity, timezone: boolean) =>
  fieldOf(
    'temporal',
    () => CedarBuilders.temporalFieldBuilder(),
    (builder) =>
      builder
        .withTemporalType(TemporalType.DATETIME)
        .withTemporalGranularity(granularity)
        .withTimezoneEnabled(timezone),
  );

const text = (configure?: (builder: any) => any) =>
  fieldOf('textfield', () => CedarBuilders.textFieldBuilder(), configure);

const stored = (value: string) => new InstanceDataTypedAtom(value, 'xsd:dateTime');

describe('a temporal answer and the time zone', () => {
  it('drops the offset when the new field records no time zone', () => {
    const carried = carriedValue(
      dateTime(TemporalGranularity.SECOND, true),
      dateTime(TemporalGranularity.MINUTE, false),
      stored('2026-08-09T10:30:45+02:00'),
    );
    expect(literalOf(carried)).toBe('2026-08-09T10:30:00');
  });

  it('keeps the offset when both fields record a time zone', () => {
    const carried = carriedValue(
      dateTime(TemporalGranularity.SECOND, true),
      dateTime(TemporalGranularity.MINUTE, true),
      stored('2026-08-09T10:30:45+02:00'),
    );
    expect(literalOf(carried)).toBe('2026-08-09T10:30:00+02:00');
  });

  it('treats a change of time zone setting as an incompatible draft', () => {
    expect(
      compatibleDraft(dateTime(TemporalGranularity.MINUTE, true), dateTime(TemporalGranularity.MINUTE, false)),
    ).toBe(false);
    expect(
      compatibleDraft(dateTime(TemporalGranularity.MINUTE, true), dateTime(TemporalGranularity.MINUTE, true)),
    ).toBe(true);
  });
});

describe('a draft between fields of different kinds', () => {
  it('is incompatible, and compatible between two fields of one non-temporal kind', () => {
    expect(
      compatibleDraft(
        text(),
        fieldOf('textarea', () => CedarBuilders.textAreaBuilder()),
      ),
    ).toBe(false);
    expect(
      compatibleDraft(
        text(),
        text((builder) => builder.withMaxLength(3)),
      ),
    ).toBe(true);
  });
});

describe('the errors that count as new', () => {
  it('refuses an entry that would break a constraint it did not break before', () => {
    const before = text((builder) => builder.withMinLength(5));
    const after = text((builder) => builder.withMaxLength(2));
    expect(carriedValue(before, after, new InstanceDataStringAtom('abc'))).toBeNull();
  });

  it('keeps an entry whose only error it already had', () => {
    const before = text((builder) => builder.withMinLength(5));
    const after = text((builder) => builder.withMinLength(4));
    expect(literalOf(carriedValue(before, after, new InstanceDataStringAtom('abc')))).toBe('abc');
  });
});

describe('a pattern the new field declares', () => {
  it('carries an entry the pattern admits while the pattern check is still running', () => {
    const before = text();
    const after = text((builder) => builder.withRegex('^a'));
    expect(literalOf(carriedValue(before, after, new InstanceDataStringAtom('abc')))).toBe('abc');
  });
});

describe('what counts as an answer', () => {
  it('counts a named attribute and not an unnamed one', () => {
    expect(holdsAnswer(new InstanceDataAttributeValueFieldName('colour'))).toBe(true);
    expect(holdsAnswer(new InstanceDataAttributeValueFieldName(''))).toBe(false);
  });

  it('never turns text into an IRI', () => {
    const link = fieldOf('link', () => CedarBuilders.linkFieldBuilder());
    expect(carriedValue(text(), link, new InstanceDataStringAtom('https://example.org/1'))).toBeNull();
  });

  it('carries a term into a field that holds terms', () => {
    const term = new InstanceDataControlledAtom('https://example.org/t/1', 'Term');
    const link = fieldOf('link', () => CedarBuilders.linkFieldBuilder());
    const carried = carriedValue(
      link,
      fieldOf('link', () => CedarBuilders.linkFieldBuilder()),
      term,
    );
    expect(carried).toEqual(term);
    expect(carried).not.toBe(term);
    expect(carriedValue(link, text(), term)).toBeNull();
  });
});
