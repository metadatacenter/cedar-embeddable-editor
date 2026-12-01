import { describe, expect, it } from 'vitest';
import { CedarTemporalConfiguration, CedarTemporalParts, CedarTemporalValue } from '@cee/util/cedar-temporal-value';
import { Temporal } from '@cee/models/temporal.model';
import { Xsd } from '@cee/models/xsd.model';

const config = (temporalType: string, granularity: string, timezoneEnabled = false): CedarTemporalConfiguration => ({
  temporalType,
  granularity,
  timezoneEnabled,
});

const parts = (values: Partial<CedarTemporalParts>): CedarTemporalParts => ({
  ...CedarTemporalValue.empty(),
  ...values,
});

describe('the CEE temporal storage contract', () => {
  it.each([
    [Xsd.date, Temporal.year, '2026-08-09', '2026-01-01'],
    [Xsd.date, Temporal.month, '2026-08-09', '2026-08-01'],
    [Xsd.date, Temporal.day, '2026-08-09', '2026-08-09'],
    [Xsd.time, Temporal.hour, '21:45:32.125', '21:00:00'],
    [Xsd.time, Temporal.minute, '21:45:32.125', '21:45:00'],
    [Xsd.time, Temporal.second, '21:45:32.125', '21:45:32'],
    [Xsd.time, Temporal.decimalSecond, '21:45:32.001', '21:45:32.001'],
    [Xsd.dateTime, Temporal.year, '2026-08-09T21:45:32.125', '2026-01-01T00:00:00'],
    [Xsd.dateTime, Temporal.month, '2026-08-09T21:45:32.125', '2026-08-01T00:00:00'],
    [Xsd.dateTime, Temporal.day, '2026-08-09T21:45:32.125', '2026-08-09T00:00:00'],
    [Xsd.dateTime, Temporal.hour, '2026-08-09T21:45:32.125', '2026-08-09T21:00:00'],
    [Xsd.dateTime, Temporal.minute, '2026-08-09T21:45:32.125', '2026-08-09T21:45:00'],
    [Xsd.dateTime, Temporal.second, '2026-08-09T21:45:32.125', '2026-08-09T21:45:32'],
    [Xsd.dateTime, Temporal.decimalSecond, '2026-08-09T21:45:32.001', '2026-08-09T21:45:32.001'],
  ])('%s at %s granularity normalizes %s', (type, granularity, stored, expected) => {
    const configuration = config(type, granularity);
    const parsed = CedarTemporalValue.parse(stored, configuration);

    expect(parsed).not.toBeNull();
    expect(CedarTemporalValue.serialize(parsed!, configuration)).toBe(expected);
  });

  it('preserves fractional seconds as digits rather than converting them to a number', () => {
    const configuration = config(Xsd.time, Temporal.decimalSecond);

    for (const fraction of ['1', '01', '001', '100', '000001000']) {
      const stored = `12:30:45.${fraction}`;
      const parsed = CedarTemporalValue.parse(stored, configuration);
      expect(parsed?.fraction, stored).toBe(fraction);
      expect(CedarTemporalValue.serialize(parsed!, configuration), stored).toBe(stored);
    }
  });

  it('refuses to serialize a fraction that is not digits, rather than emitting it verbatim', () => {
    const configuration = config(Xsd.time, Temporal.decimalSecond);
    const parsed = CedarTemporalValue.parse('12:30:45.125', configuration);

    // The fraction is the one part a picker does not produce — the editor's box is free
    // text — so it is the one part that can arrive as something other than digits. It is
    // interpolated straight into the lexical value, so a serializer that took it on trust
    // would write `12:30:45.ddd` into an instance.
    for (const fraction of ['ddd', '1.5', '12e3', ' 125', '']) {
      expect(CedarTemporalValue.serialize({ ...parsed!, fraction }, configuration), fraction).toBeNull();
    }
    expect(CedarTemporalValue.serialize({ ...parsed!, fraction: '125' }, configuration)).toBe('12:30:45.125');
  });

  it('preserves an allowed offset while discarding finer time information', () => {
    const configuration = config(Xsd.dateTime, Temporal.day, true);
    const parsed = CedarTemporalValue.parse('2026-08-09T21:45:32.125-07:00', configuration);

    expect(CedarTemporalValue.serialize(parsed!, configuration)).toBe('2026-08-09T00:00:00-07:00');
  });

  it('drops an offset when the template does not enable one', () => {
    const configuration = config(Xsd.dateTime, Temporal.minute, false);
    const parsed = CedarTemporalValue.parse('2026-08-09T21:45:32-07:00', configuration);

    expect(CedarTemporalValue.serialize(parsed!, configuration)).toBe('2026-08-09T21:45:00');
  });

  it('keeps Z distinct from +00:00', () => {
    const configuration = config(Xsd.time, Temporal.second, true);

    for (const offset of ['Z', '+00:00']) {
      const stored = `12:30:45${offset}`;
      const parsed = CedarTemporalValue.parse(stored, configuration);
      expect(CedarTemporalValue.serialize(parsed!, configuration)).toBe(stored);
    }
  });

  it('pads parts supplied by the future segmented editor', () => {
    const configuration = config(Xsd.dateTime, Temporal.minute);
    const draft = parts({ year: '2026', month: '8', day: '9', hour: '7', minute: '5' });

    expect(CedarTemporalValue.serialize(draft, configuration)).toBe('2026-08-09T07:05:00');
  });

  it('does not serialize an incomplete visible value', () => {
    const configuration = config(Xsd.dateTime, Temporal.minute);
    const draft = parts({ year: '2026', month: '08', day: '09', hour: '21' });

    expect(CedarTemporalValue.serialize(draft, configuration)).toBeNull();
  });

  it.each([
    ['', Xsd.date, Temporal.day],
    ['not a date', Xsd.date, Temporal.day],
    ['2026-08', Xsd.date, Temporal.month],
    ['2026-08-09', Xsd.dateTime, Temporal.day],
    ['21:45', Xsd.dateTime, Temporal.minute],
    ['2026-08-09T21:45:00.1.2', Xsd.dateTime, Temporal.decimalSecond],
  ])('refuses malformed or structurally incompatible input %j', (stored, type, granularity) => {
    expect(CedarTemporalValue.parse(stored, config(type, granularity))).toBeNull();
  });
});

describe('reading a stored temporal value', () => {
  it('refuses a stored value that is not a string', () => {
    // A host document is untyped. A number can sit where a temporal literal belongs.
    const stored: unknown = 20260809;
    expect(CedarTemporalValue.parse(stored as string, config(Xsd.date, Temporal.day))).toBeNull();
  });

  it('refuses every value for a field that declares no temporal type', () => {
    for (const stored of ['2026-08-09', '21:45:00', '2026-08-09T21:45:00']) {
      expect(CedarTemporalValue.parse(stored, config('xsd:string', Temporal.day)), stored).toBeNull();
    }
  });

  it('starts from a draft with every part absent', () => {
    expect(CedarTemporalValue.empty()).toEqual({
      year: null,
      month: null,
      day: null,
      hour: null,
      minute: null,
      second: null,
      fraction: null,
      offset: null,
    });
  });
});

describe('the time zone offsets XML Schema allows', () => {
  it.each(['Z', '+00:00', '-00:00', '+05:30', '-13:59', '+14:00', '-14:00'])('accepts %s', (offset) => {
    expect(CedarTemporalValue.isValidOffset(offset)).toBe(true);
  });

  it.each(['+14:01', '-15:00', '+05:60', '+5:30', '05:30', 'z', '+05:30Z', ''])('refuses %j', (offset) => {
    expect(CedarTemporalValue.isValidOffset(offset)).toBe(false);
  });
});

describe('a default declared at the field granularity', () => {
  it.each([
    [Xsd.date, Temporal.year, '2026', false, '2026-01-01'],
    [Xsd.date, Temporal.month, '2026-08', false, '2026-08-01'],
    [Xsd.time, Temporal.hour, '14', false, '14:00:00'],
    [Xsd.time, Temporal.hour, '14Z', true, '14:00:00Z'],
    [Xsd.time, Temporal.hour, '14+05:30', true, '14:00:00+05:30'],
    [Xsd.time, Temporal.hour, '14-07:00', true, '14:00:00-07:00'],
    [Xsd.dateTime, Temporal.day, '2026-08-09', false, '2026-08-09T00:00:00'],
    [Xsd.dateTime, Temporal.hour, '2026-08-09T14', false, '2026-08-09T14:00:00'],
    [Xsd.dateTime, Temporal.hour, '2026-08-09T14+05:30', true, '2026-08-09T14:00:00+05:30'],
    [Xsd.dateTime, Temporal.hour, '2026-08-09T14Z', true, '2026-08-09T14:00:00Z'],
  ] as const)('%s at %s granularity reads %j', (type, granularity, declared, timezone, expected) => {
    expect(CedarTemporalValue.normalizeDeclaredDefault(declared, config(type, granularity, timezone))).toBe(expected);
  });

  it('reads a default already in instance form through the ordinary parser', () => {
    expect(CedarTemporalValue.normalizeDeclaredDefault('2026-08-09', config(Xsd.date, Temporal.year))).toBe(
      '2026-01-01',
    );
  });

  /**
   * Each partial form belongs to one granularity. The same text at another granularity,
   * or with anything around it, is not a default the field can hold.
   */
  it.each([
    [Xsd.date, Temporal.year, '12026'],
    [Xsd.date, Temporal.year, '2026x'],
    [Xsd.date, Temporal.month, '2026'],
    [Xsd.date, Temporal.month, '12026-08'],
    [Xsd.date, Temporal.month, '2026-08x'],
    [Xsd.date, Temporal.year, '2026-08'],
    [Xsd.date, Temporal.day, '2026'],
    [Xsd.time, Temporal.hour, '114'],
    [Xsd.time, Temporal.hour, '14x'],
    [Xsd.time, Temporal.hour, '14+5:30'],
    [Xsd.time, Temporal.hour, '14+05:3'],
    [Xsd.time, Temporal.hour, '14*05:30'],
    [Xsd.time, Temporal.minute, '14'],
    [Xsd.dateTime, Temporal.day, '12026-08-09'],
    [Xsd.dateTime, Temporal.day, '2026-08-09x'],
    [Xsd.dateTime, Temporal.minute, '2026-08-09'],
    [Xsd.dateTime, Temporal.hour, '2026-08-09'],
    [Xsd.dateTime, Temporal.hour, '12026-08-09T14'],
    [Xsd.dateTime, Temporal.hour, '2026-08-09T14x'],
    [Xsd.dateTime, Temporal.hour, '2026-08-09T14+5:30'],
    [Xsd.dateTime, Temporal.hour, '2026-08-09T14+05:3'],
    [Xsd.dateTime, Temporal.hour, '2026-08-09T14*05:30'],
    [Xsd.dateTime, Temporal.minute, '2026-08-09T14'],
    ['xsd:string', Temporal.day, '2026-08-09'],
    ['xsd:string', Temporal.year, '2026'],
  ] as const)('%s at %s granularity refuses %j', (type, granularity, declared) => {
    expect(CedarTemporalValue.normalizeDeclaredDefault(declared, config(type, granularity, true))).toBeNull();
  });
});

describe('the parts a granularity keeps', () => {
  const full = parts({
    year: '2026',
    month: '08',
    day: '09',
    hour: '21',
    minute: '45',
    second: '32',
    fraction: '125',
  });

  it('removes the time from a date', () => {
    expect(CedarTemporalValue.normalize(full, config(Xsd.date, Temporal.day))).toEqual(
      parts({ year: '2026', month: '08', day: '09' }),
    );
  });

  it('removes the date from a time', () => {
    expect(CedarTemporalValue.normalize(full, config(Xsd.time, Temporal.decimalSecond))).toEqual(
      parts({ hour: '21', minute: '45', second: '32', fraction: '125' }),
    );
  });

  it.each([
    [Temporal.hour, { minute: '00', second: '00', fraction: null }],
    [Temporal.minute, { minute: '45', second: '00', fraction: null }],
    [Temporal.second, { minute: '45', second: '32', fraction: null }],
    [Temporal.decimalSecond, { minute: '45', second: '32', fraction: '125' }],
  ])('pads a time below %s granularity with zeroes', (granularity, expected) => {
    expect(CedarTemporalValue.normalize(full, config(Xsd.time, granularity))).toEqual(
      parts({ hour: '21', ...expected }),
    );
  });

  it.each([
    [Temporal.year, { month: '01', day: '01' }],
    [Temporal.month, { month: '08', day: '01' }],
    [Temporal.day, { month: '08', day: '09' }],
  ])('sets the time of a dateTime at %s granularity to midnight', (granularity, expected) => {
    expect(CedarTemporalValue.normalize(full, config(Xsd.dateTime, granularity))).toEqual(
      parts({ year: '2026', ...expected, hour: '00', minute: '00', second: '00', fraction: null }),
    );
  });

  it('leaves the parts of a field with no temporal type as they are', () => {
    expect(CedarTemporalValue.normalize(full, config('xsd:string', Temporal.day))).toEqual(full);
  });

  it('pads a short year to four digits', () => {
    expect(CedarTemporalValue.serialize(parts({ year: '726' }), config(Xsd.date, Temporal.year))).toBe('0726-01-01');
  });
});

describe('whether a draft is complete', () => {
  it.each([
    [Xsd.date, Temporal.year, { year: '2026' }, true],
    [Xsd.date, Temporal.year, { year: '' }, false],
    [Xsd.date, Temporal.month, { year: '2026' }, false],
    [Xsd.date, Temporal.month, { year: '2026', month: '08' }, true],
    [Xsd.date, Temporal.day, { year: '2026', month: '08' }, false],
    [Xsd.date, Temporal.day, { year: '2026', month: '08', day: '09' }, true],
    [Xsd.date, Temporal.hour, { year: '2026', month: '08', day: '09' }, false],
    [Xsd.time, Temporal.second, { hour: '21', minute: '45' }, false],
    [Xsd.time, Temporal.decimalSecond, { hour: '21', minute: '45', second: '32' }, false],
    [Xsd.time, Temporal.decimalSecond, { hour: '21', minute: '45', second: '32', fraction: '1' }, true],
    [Xsd.time, Temporal.day, { hour: '21', minute: '45', second: '32', fraction: '1' }, false],
    [Xsd.dateTime, Temporal.year, { year: '2026' }, true],
    [Xsd.dateTime, Temporal.month, { year: '2026' }, false],
    [Xsd.dateTime, Temporal.day, { year: '2026', month: '08' }, false],
    [Xsd.dateTime, Temporal.hour, { year: '2026', month: '08', day: '09' }, false],
    [Xsd.dateTime, Temporal.hour, { year: '2026', month: '08', day: '09', hour: '21' }, true],
    [Xsd.dateTime, Temporal.minute, { month: '08', day: '09', hour: '21', minute: '45' }, false],
  ] as const)('%s at %s granularity with %o: %s', (type, granularity, values, expected) => {
    expect(CedarTemporalValue.isComplete(parts(values), config(type, granularity))).toBe(expected);
  });

  it('is never complete for a field with no temporal type', () => {
    const all = parts({ year: '2026', month: '08', day: '09', hour: '21', minute: '45', second: '32', fraction: '1' });
    for (const granularity of [Temporal.year, Temporal.day, Temporal.second, Temporal.decimalSecond]) {
      expect(CedarTemporalValue.isComplete(all, config('xsd:string', granularity)), granularity).toBe(false);
    }
  });
});
