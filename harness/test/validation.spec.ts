/**
 * The data quality report's constraint checking.
 *
 * The report used to validate presence and nothing else. Eighteen measured
 * constraint violations — malformed email, text outside its length bounds, a
 * regex mismatch, numeric out of range, garbage temporal values, a choice value
 * outside its literals, cardinality bounds — all reported `isValid: true`,
 * while sixteen widget components rendered `mat-error` for the same data. The
 * form said red and the report said fine, simultaneously.
 *
 * `FieldValueValidator` closes that. It is pure and framework-free so the
 * widgets can eventually call it too: two of the defects found in this codebase
 * were a second place deciding independently what the first had already
 * decided, and three parallel notions of validity is how that recurs.
 *
 * Controlled-term *membership* is deliberately absent — it needs the
 * terminology server. Structural checks on controlled values are here.
 */
import { describe, expect, it } from 'vitest';
import { CedarBuilders, NumberType, TemporalGranularity, TemporalType } from 'cedar-model-typescript-library';
import { FieldKind, FIELD_KINDS } from '../src/axes';
import { buildTemplate } from '../src/generate';
import { CeeDriver } from '../src/driver';
import { instanceWith, linkNode, literalNode, templateIdOf, termNode } from '../src/values';
import { ValidationProblem } from '@cee/validation/validation-problem.model';

const TEXT = FIELD_KINDS.find((k) => k.inputType === 'textfield')!;
const CONTROLLED = FIELD_KINDS.find((k) => k.inputType === 'controlled')!;

let seq = 0;
const kindOf = (inputType: string, make: () => any, configure?: (b: any) => any): FieldKind => ({
  key: `v${seq++}`,
  inputType,
  make,
  isStatic: false,
  write: 'value',
  sample: 'x',
  configure,
});

/** Write a value and return the report's problem codes. */
const codesFor = (kind: FieldKind, value: string): string[] => {
  const driver = new CeeDriver(buildTemplate({ name: kind.key, children: [{ kind, name: 'f' }] }));
  driver.setValue(['_f'], kind, value);
  return driver.qualityReport.problems.map((p: any) => p.code);
};

const settledCodesFor = async (kind: FieldKind, value: string): Promise<string[]> => {
  const driver = new CeeDriver(buildTemplate({ name: kind.key, children: [{ kind, name: 'f' }] }));
  driver.setValue(['_f'], kind, value);
  await driver.settled();
  return driver.qualityReport.problems.map((p: any) => p.code);
};

const numeric = (configure: (b: any) => any) => kindOf('numeric', () => CedarBuilders.numericFieldBuilder(), configure);
const temporal = (type: any, granularity: any, timezone = false) =>
  kindOf(
    'temporal',
    () => CedarBuilders.temporalFieldBuilder(),
    (b) => b.withTemporalType(type).withTemporalGranularity(granularity).withTimezoneEnabled(timezone),
  );
const text = (configure?: (b: any) => any) => kindOf('textfield', () => CedarBuilders.textFieldBuilder(), configure);

describe('numeric constraints', () => {
  it.each([
    ['xsd:int given "abc"', () => numeric((b) => b.withNumberType(NumberType.INT)), 'abc', 'numberType'],
    ['xsd:int given "3.7"', () => numeric((b) => b.withNumberType(NumberType.INT)), '3.7', 'numberType'],
    ['xsd:int over INT_MAX', () => numeric((b) => b.withNumberType(NumberType.INT)), '2147483648', 'numberType'],
    [
      'minValue 0 maxValue 10, given 999',
      () => numeric((b) => b.withNumberType(NumberType.INT).withMinValue(0).withMaxValue(10)),
      '999',
      'maxValue',
    ],
    ['minValue 5, given 1', () => numeric((b) => b.withNumberType(NumberType.INT).withMinValue(5)), '1', 'minValue'],
    [
      'decimalPlaces 2, given 1.23456',
      () => numeric((b) => b.withNumberType(NumberType.DOUBLE).withDecimalPlaces(2)),
      '1.23456',
      'decimalPlace',
    ],
  ])('%s → %s', (_label, make, value, code) => {
    expect(codesFor(make(), value)).toContain(code);
  });

  it('refuses a template whose decimal precision is not an integer, as the Java reader does', () => {
    const field = numeric((b) => b.withNumberType(NumberType.DECIMAL));
    const template = buildTemplate({
      name: 'invalid imported precision',
      children: [{ kind: field, name: 'f' }],
    }) as any;
    template.properties._f._valueConstraints.decimalPlace = 1.5;
    expect(() => new CeeDriver(template)).toThrow(/Invalid decimalPlace 1\.5/);
  });
  it.each([-1])('reports malformed decimal precision %s without throwing', (decimalPlaces) => {
    const field = numeric((b) => b.withNumberType(NumberType.DECIMAL));
    const template = buildTemplate({
      name: 'invalid imported precision',
      children: [{ kind: field, name: 'f' }],
    }) as any;
    template.properties._f._valueConstraints.decimalPlace = decimalPlaces;
    const driver = new CeeDriver(template);
    driver.setValue(['_f'], field, '1.2');
    expect(driver.qualityReport.problems.map((problem: ValidationProblem) => problem.code)).toContain(
      'templateConstraint',
    );
  });
  it.each([
    ['1e2', 2, 'numberType'],
    ['01', 2, 'numberType'],
    ['1.00', 1, 'decimalPlace'],
    ['1.', 0, null],
    ['.1', 1, null],
    ['1.234', 1000000000, null],
  ] as const)('preserves instance lexical compatibility for %s with %s places', (value, places, code) => {
    const codes = codesFor(
      numeric((b) => b.withNumberType(NumberType.DECIMAL).withDecimalPlaces(places)),
      value,
    );
    if (code) expect(codes).toContain(code);
    else expect(codes).toEqual([]);
  });

  /**
   * The three types CEE previously had no constants for. They fell through
   * every branch of the widget's `if` chain and were checked nowhere.
   */
  it.each([
    ['xsd:byte out of range', NumberType.BYTE, '999'],
    ['xsd:short out of range', NumberType.SHORT, '99999'],
    ['xsd:decimal given text', NumberType.DECIMAL, 'abc'],
    ['xsd:byte given text', NumberType.BYTE, 'abc'],
  ])('%s is now caught', (_label, type, value) => {
    expect(
      codesFor(
        numeric((b) => b.withNumberType(type)),
        value,
      ).length,
    ).toBeGreaterThan(0);
  });

  it.each([
    ['int', NumberType.INT, '42'],
    ['long', NumberType.LONG, '-9000'],
    ['byte', NumberType.BYTE, '127'],
    ['short', NumberType.SHORT, '-32768'],
    ['double', NumberType.DOUBLE, '1.5'],
    ['decimal', NumberType.DECIMAL, '0.25'],
  ])('accepts a valid %s', (_label, type, value) => {
    expect(
      codesFor(
        numeric((b) => b.withNumberType(type)),
        value,
      ),
    ).toEqual([]);
  });

  it('accepts a value at the exact bound', () => {
    const k = numeric((b) => b.withNumberType(NumberType.INT).withMinValue(0).withMaxValue(10));
    expect(codesFor(k, '0')).toEqual([]);
    expect(codesFor(k, '10')).toEqual([]);
  });

  /**
   * xsd:long's range is wider than the doubles the check used to run on. 2^63-1 written as
   * a numeric literal rounds up to 2^63, so the upper bound was one too high and every
   * value within an ulp of it collapsed onto the same double: 9223372036854775808 passed
   * as a long, and ...807 and ...809 were indistinguishable. The bounds are BigInt now.
   */
  describe('xsd:long at the edge of double precision', () => {
    const long = () => numeric((b) => b.withNumberType(NumberType.LONG));

    it.each([
      ['LONG_MAX', '9223372036854775807'],
      ['LONG_MIN', '-9223372036854775808'],
    ])('accepts %s exactly', (_label, value) => {
      expect(codesFor(long(), value)).toEqual([]);
    });

    it.each([
      ['one past LONG_MAX', '9223372036854775808'],
      ['one before LONG_MIN', '-9223372036854775809'],
      ['far past LONG_MAX', '99999999999999999999'],
    ])('rejects %s', (_label, value) => {
      expect(codesFor(long(), value)).toContain('numberType');
    });

    // Same double as LONG_MAX, two apart as integers. Only exact arithmetic separates them.
    it('separates values that share a double with LONG_MAX', () => {
      expect(Number('9223372036854775807')).toBe(Number('9223372036854775809'));
      expect(codesFor(long(), '9223372036854775807')).toEqual([]);
      expect(codesFor(long(), '9223372036854775809')).toContain('numberType');
    });
  });
});

describe('temporal constraints', () => {
  it.each([
    [
      'granularity=year given a full datetime',
      () => temporal(TemporalType.DATETIME, TemporalGranularity.YEAR),
      '2026-08-02T10:30:00',
      'temporalGranularity',
    ],
    [
      'granularity=second with no seconds',
      () => temporal(TemporalType.DATETIME, TemporalGranularity.SECOND),
      '2026-08-02T10:30',
      'temporalGranularity',
    ],
    ['xsd:date given a time', () => temporal(TemporalType.DATE, TemporalGranularity.DAY), '10:30:00', 'temporalType'],
    [
      'xsd:time given a date',
      () => temporal(TemporalType.TIME, TemporalGranularity.MINUTE),
      '2026-08-02',
      'temporalType',
    ],
    [
      'a garbage string',
      () => temporal(TemporalType.DATETIME, TemporalGranularity.DAY),
      'not a date at all',
      'temporalType',
    ],
    ['month 13, day 40', () => temporal(TemporalType.DATE, TemporalGranularity.DAY), '2026-13-40', 'temporalCalendar'],
    ['hour 99', () => temporal(TemporalType.TIME, TemporalGranularity.MINUTE), '99:30', 'temporalCalendar'],
    [
      'an offset when timezone is disabled',
      () => temporal(TemporalType.DATETIME, TemporalGranularity.MINUTE, false),
      '2026-08-02T10:30-08:00',
      'timezone',
    ],
    [
      'an offset with sixty minutes',
      () => temporal(TemporalType.DATETIME, TemporalGranularity.SECOND, true),
      '2026-08-02T10:30:00+05:60',
      'timezoneOffset',
    ],
    [
      'an offset beyond fourteen hours',
      () => temporal(TemporalType.DATETIME, TemporalGranularity.SECOND, true),
      '2026-08-02T10:30:00-15:00',
      'timezoneOffset',
    ],
    [
      'year granularity with a non-padding month',
      () => temporal(TemporalType.DATE, TemporalGranularity.YEAR),
      '2026-08-01',
      'temporalGranularity',
    ],
    [
      'month granularity with a non-padding day',
      () => temporal(TemporalType.DATE, TemporalGranularity.MONTH),
      '2026-08-09',
      'temporalGranularity',
    ],
    [
      'day-granularity dateTime with a non-midnight time',
      () => temporal(TemporalType.DATETIME, TemporalGranularity.DAY),
      '2026-08-02T10:30:00',
      'temporalGranularity',
    ],
    [
      'minute granularity with non-zero seconds',
      () => temporal(TemporalType.TIME, TemporalGranularity.MINUTE),
      '10:30:01',
      'temporalGranularity',
    ],
    [
      'second granularity with a fraction',
      () => temporal(TemporalType.TIME, TemporalGranularity.SECOND),
      '10:30:01.5',
      'temporalGranularity',
    ],
  ])('%s → %s', (_label, make, value, code) => {
    expect(codesFor(make(), value)).toContain(code);
  });

  it.each([
    ['a valid date', () => temporal(TemporalType.DATE, TemporalGranularity.DAY), '2026-08-02'],
    ['a valid time', () => temporal(TemporalType.TIME, TemporalGranularity.MINUTE), '10:30'],
    ['a canonical year', () => temporal(TemporalType.DATE, TemporalGranularity.YEAR), '2026-01-01'],
    ['a canonical month', () => temporal(TemporalType.DATE, TemporalGranularity.MONTH), '2026-08-01'],
    ['a canonical hour', () => temporal(TemporalType.TIME, TemporalGranularity.HOUR), '10:00:00'],
    ['a canonical minute', () => temporal(TemporalType.TIME, TemporalGranularity.MINUTE), '10:30:00'],
    ['a valid dateTime', () => temporal(TemporalType.DATETIME, TemporalGranularity.SECOND), '2026-08-02T10:30:00'],
    [
      'a canonical day-granularity dateTime',
      () => temporal(TemporalType.DATETIME, TemporalGranularity.DAY),
      '2026-08-02T00:00:00',
    ],
    [
      'an offset when timezone is enabled',
      () => temporal(TemporalType.DATETIME, TemporalGranularity.SECOND, true),
      '2026-08-02T10:30:00-08:00',
    ],
    ['29 February in a leap year', () => temporal(TemporalType.DATE, TemporalGranularity.DAY), '2024-02-29'],
    [
      // No zone uses it, but XML Schema's range does, and so does the model library.
      'an offset no zone in current use has',
      () => temporal(TemporalType.DATETIME, TemporalGranularity.SECOND, true),
      '2026-08-02T10:30:00-13:45',
    ],
    [
      'the largest offset XML Schema allows',
      () => temporal(TemporalType.DATETIME, TemporalGranularity.SECOND, true),
      '2026-08-02T10:30:00-14:00',
    ],
  ])('accepts %s', (_label, make, value) => {
    expect(codesFor(make(), value)).toEqual([]);
  });

  it('rejects 29 February in a non-leap year', () => {
    expect(codesFor(temporal(TemporalType.DATE, TemporalGranularity.DAY), '2026-02-29')).toContain('temporalCalendar');
  });
});

describe('text and format constraints', () => {
  it.each([
    ['minLength 8 given "abc"', () => text((b) => b.withMinLength(8)), 'abc', 'minLength'],
    ['maxLength 3 given 8 characters', () => text((b) => b.withMaxLength(3)), 'abcdefgh', 'maxLength'],
    ['regex mismatch', () => text((b) => b.withRegex('^[A-Z]{3}$')), 'zzz', 'regex'],
    ['a malformed email', () => kindOf('email', () => CedarBuilders.emailFieldBuilder()), 'not-an-email', 'email'],
    [
      'a non-URI link',
      () => kindOf('link', () => CedarBuilders.linkFieldBuilder()),
      'totally not a uri',
      'iriMalformed',
    ],
    [
      'a nonsense phone number',
      () => kindOf('phone-number', () => CedarBuilders.phoneNumberFieldBuilder()),
      '!!!',
      'phoneNumber',
    ],
    [
      'a non-IRI ORCID',
      () => kindOf('ext-orcid', () => CedarBuilders.extOrcidFieldBuilder()),
      'banana',
      'iriMalformed',
    ],
    ['a non-IRI DOI', () => kindOf('ext-doi', () => CedarBuilders.extDoiFieldBuilder()), 'nope', 'iriMalformed'],
  ])('%s → %s', async (_label, make, value, code) => {
    expect(await settledCodesFor(make(), value)).toContain(code);
  });

  it.each([
    ['a matching regex', () => text((b) => b.withRegex('^[A-Z]{3}$')), 'ZZZ'],
    ['a valid email', () => kindOf('email', () => CedarBuilders.emailFieldBuilder()), 'someone@example.org'],
    ['a valid link', () => kindOf('link', () => CedarBuilders.linkFieldBuilder()), 'https://example.org/x'],
    [
      'a valid ORCID IRI',
      () => kindOf('ext-orcid', () => CedarBuilders.extOrcidFieldBuilder()),
      'https://orcid.org/0000-0002-1825-0097',
    ],
    ['length exactly at the bounds', () => text((b) => b.withMinLength(3).withMaxLength(3)), 'abc'],
  ])('accepts %s', async (_label, make, value) => {
    expect(await settledCodesFor(make(), value)).toEqual(_label === 'a valid ORCID IRI' ? ['semanticNotChecked'] : []);
  });

  it('reports an unparseable template regex instead of silently disabling it', async () => {
    // A broken pattern is the template's problem; it must not make every
    // instance invalid.
    expect(
      await settledCodesFor(
        text((b) => b.withRegex('[unclosed')),
        'anything',
      ),
    ).toEqual(['templateConstraint']);
  });
});

describe('choice membership', () => {
  const radio = (labels: string[]) =>
    kindOf(
      'radio',
      () => CedarBuilders.radioFieldBuilder(),
      (b) => labels.reduce((acc, l) => acc.addRadioOption(l, false), b),
    );

  it('reports a value outside the declared literals', () => {
    expect(codesFor(radio(['Alpha', 'Beta']), 'Zeta')).toContain('choiceMembership');
  });

  it('accepts a value among them', () => {
    expect(codesFor(radio(['Alpha', 'Beta']), 'Alpha')).toEqual([]);
  });
});

describe('cardinality', () => {
  const bounded = () =>
    buildTemplate({
      name: 'card',
      elements: [{ name: 'el', cardinality: 'multi', minItems: 2, maxItems: 3, children: [{ kind: TEXT, name: 'f' }] }],
    });

  /**
   * The handlers now refuse to cross a bound, so these violations can only
   * arrive in an injected instance — which is exactly the case the report's
   * cardinality check exists for.
   */
  it('refuses to delete below minItems', () => {
    const driver = new CeeDriver(bounded());
    const el = driver.findOrThrow(['_el']);
    expect(driver.handlerContext.deleteMultiInstance(el)).toBe(false);
    expect(driver.extract.values._el).toHaveLength(2);
  });

  it('refuses to delete from a list with nothing in it', () => {
    const template = buildTemplate({
      name: 'card_empty',
      children: [{ kind: TEXT, name: 'f', cardinality: 'multi', minItems: 0 }],
    });
    const driver = new CeeDriver(template);
    const field = driver.findOrThrow(['_f']);
    expect(driver.extract.values._f).toHaveLength(0);
    expect(driver.handlerContext.deleteMultiInstance(field)).toBe(false);
    expect(driver.extract.values._f).toHaveLength(0);
  });

  it('tells the host which operation changed which path, with the count it left', () => {
    const driver = new CeeDriver(bounded());
    const el = driver.findOrThrow(['_el']);
    const mutations: unknown[] = [];
    driver.handlerContext.setMutationListener((mutation) => mutations.push(mutation));

    driver.handlerContext.addMultiInstance(el);
    driver.handlerContext.deleteMultiInstance(el);
    driver.handlerContext.copyMultiInstance(el);
    driver.handlerContext.changeValue(driver.findOrThrow(['_el', '_f']), 'x');

    expect(mutations).toEqual([
      { operation: 'multiInstanceAdded', path: ['_el'], value: { count: 3 } },
      { operation: 'multiInstanceDeleted', path: ['_el'], value: { count: 2 } },
      { operation: 'multiInstanceCopied', path: ['_el'], value: { count: 3 } },
      { operation: 'valueChanged', path: ['_el', '_f'], value: 'x' },
    ]);
  });

  it('refuses to add past maxItems', () => {
    const driver = new CeeDriver(bounded());
    const el = driver.findOrThrow(['_el']);
    expect(driver.handlerContext.addMultiInstance(el)).toBe(true);
    expect(driver.handlerContext.addMultiInstance(el)).toBe(false);
    expect(driver.extract.values._el).toHaveLength(3);
  });

  it('refuses to copy past maxItems', () => {
    const driver = new CeeDriver(bounded());
    const el = driver.findOrThrow(['_el']);
    expect(driver.handlerContext.copyMultiInstance(el)).toBe(true);
    expect(driver.handlerContext.copyMultiInstance(el)).toBe(false);
    expect(driver.extract.values._el).toHaveLength(3);
  });

  it('reports too few instances in an injected instance', () => {
    const template = bounded();
    const seed = new CeeDriver(template);
    const instance: any = seed.metadata;
    instance._el = [instance._el[0]];

    const driver = new CeeDriver(template, { instance });
    expect(driver.qualityReport.problems.map((p: any) => p.code)).toContain('minItems');
  });

  it('reports too many instances in an injected instance', () => {
    const template = bounded();
    const seed = new CeeDriver(template);
    const instance: any = seed.metadata;
    instance._el = [...instance._el, ...instance._el, ...instance._el];

    const driver = new CeeDriver(template, { instance });
    expect(driver.qualityReport.problems.map((p: any) => p.code)).toContain('maxItems');
  });

  it('accepts a count within the bounds', () => {
    expect(new CeeDriver(bounded()).qualityReport.problems).toEqual([]);
  });

  it('reports a multi field below its minItems', () => {
    const template = buildTemplate({
      name: 'cardf',
      children: [{ kind: TEXT, name: 'f', cardinality: 'multi', minItems: 3, maxItems: 4 }],
    });
    const seed = new CeeDriver(template);
    const instance: any = seed.metadata;
    instance._f = [literalNode('only one')];

    const driver = new CeeDriver(template, { instance });
    expect(driver.qualityReport.problems.map((p: any) => p.code)).toContain('minItems');
  });
});

describe('controlled term structure', () => {
  /**
   * Membership in the declared ontologies, value sets, classes or branches is
   * out of scope — it needs the terminology server, and a local report that
   * quietly skipped the call would be worse than one that never claimed to make
   * it. What is checkable locally is the shape.
   */
  const withNode = (node: unknown) => {
    const template = buildTemplate({ name: `ct${seq++}`, children: [{ kind: CONTROLLED, name: 'f' }] });
    const seed = new CeeDriver(template);
    seed.setValue(['_f'], CONTROLLED);
    const instance: any = seed.metadata;
    instance._f = node;
    return new CeeDriver(template, { instance }).qualityReport.problems.map((p: any) => p.code);
  };

  it('accepts an @id without an optional label while reporting unverified membership', () => {
    expect(withNode(linkNode('https://example.org/t/1'))).toEqual(['semanticNotChecked']);
  });

  /**
   * BEHAVIOUR CHANGE, and a known gap.
   *
   * A label with no `@id` is not a value node — there is no term, only a piece
   * of text where one should be. The model library says so while parsing, and
   * since CEE now reads injected instances through it, the node arrives as
   * empty and the field reads as unfilled. The `controlledStructure` diagnostic
   * that used to name the problem is gone with it.
   *
   * What is *not* lost by the change: the label was already being discarded
   * before it, because `currentMetadata` serialises through the same library.
   * The instance CEE emitted never carried that label either way. So this
   * costs a message, not data.
   *
   * The discard is no longer silent. `InstanceDataEmptyAtom` carries what the
   * library dropped, and `InstanceDeserializer` reports it when an instance is
   * injected — so the user is told which field lost what, instead of being shown
   * a blank box. See `instance-deserialization.spec.ts`. What remains gone is
   * the per-field `mat-error`; the message goes to the message handler.
   *
   * The other two malformed shapes still report: an `@id` with no label, and a
   * malformed `@id`, both of which survive parsing intact.
   */

  /**
   * The consequence, at the level a host page sees: the field counts as
   * unfilled and the instance is invalid. When the field is required, the
   * report also names its path with a `required` problem.
   */

  it('reports a malformed @id', () => {
    expect(withNode(termNode('banana', 'Banana'))).toContain('iriMalformed');
  });

  it('accepts the structure but marks a pair unverified without a terminology service', () => {
    expect(withNode(termNode('https://example.org/t/1', 'Term'))).toEqual(['semanticNotChecked']);
  });

  it('does not claim an unrelated term is verified when no membership check can run', () => {
    expect(withNode(termNode('https://example.org/not-in-any-ontology', 'Elsewhere'))).toEqual(['semanticNotChecked']);
  });
});

describe('problem diagnostics', () => {
  it('names the field, path, input type and code', () => {
    const kind = numeric((b) => b.withNumberType(NumberType.INT).withMaxValue(10));
    const driver = new CeeDriver(
      buildTemplate({
        name: 'diag',
        elements: [{ name: 'el', children: [{ kind, name: 'age' }] }],
      }),
    );
    driver.setValue(['_el', '_age'], kind, '999');

    const [problem] = driver.qualityReport.problems;
    expect(problem.path).toEqual(['_el', '_age']);
    expect(problem.field).toBe('_age');
    expect(problem.inputType).toBe('numeric');
    expect(problem.code).toBe('maxValue');
    expect(problem.message).toContain('10');
    expect(problem.value).toBe('999');
  });

  it('is empty and valid for a well-formed instance', () => {
    const driver = new CeeDriver(
      buildTemplate({ name: 'clean', children: [{ kind: TEXT, name: 'f', required: true }] }),
    );
    driver.setValue(['_f'], TEXT, 'fine');

    expect(driver.qualityReport.problems).toEqual([]);
    expect(driver.qualityReport.isValid).toBe(true);
  });

  it('keeps the legacy counters alongside the new list', () => {
    // Existing embedders read these two integers; they must not change meaning.
    const driver = new CeeDriver(
      buildTemplate({ name: 'legacy', children: [{ kind: TEXT, name: 'f', required: true }] }),
    );
    expect(driver.qualityReport.requiredFieldValueCount).toBe(1);
    expect(driver.qualityReport.nonNullRequiredFieldValueCount).toBe(0);
    expect(driver.qualityReport.problems.map((p: any) => p.code)).toEqual(['required']);
  });

  it('does not report constraint problems for an empty value', () => {
    // Absence is the required check's business. A blank field must not also be
    // reported as malformed, or every empty form would produce noise.
    const kind = numeric((b) => b.withNumberType(NumberType.INT).withMinValue(5));
    const driver = new CeeDriver(buildTemplate({ name: 'blank', children: [{ kind, name: 'f' }] }));
    expect(driver.qualityReport.problems).toEqual([]);
  });

  it('reports a violation on any instance, not only the displayed page', () => {
    const kind = numeric((b) => b.withNumberType(NumberType.INT).withMaxValue(10));
    const driver = new CeeDriver(
      buildTemplate({
        name: 'pagedprob',
        elements: [{ name: 'el', cardinality: 'multi', minItems: 3, children: [{ kind, name: 'n' }] }],
      }),
    );
    const el = driver.findOrThrow(['_el']);
    driver.handlerContext.setCurrentIndex(el, 2);
    driver.setValue(['_el', '_n'], kind, '999');

    driver.handlerContext.setCurrentIndex(el, 0);
    driver.handlerContext.buildQualityReport();

    expect(driver.qualityReport.problems.map((p: any) => p.code)).toContain('maxValue');
  });
});

it('compares precise decimal and long bounds without rounding either side', () => {
  const decimal = numeric((b) =>
    b.withNumberType(NumberType.DECIMAL).withMinValue('1.00000000000000001').withMaxValue('1.00000000000000003'),
  );
  expect(codesFor(decimal, '1.00000000000000002')).toEqual([]);
  expect(codesFor(decimal, '1')).toContain('minValue');
  expect(codesFor(decimal, '1.00000000000000004')).toContain('maxValue');
  const long = numeric((b) => b.withNumberType(NumberType.LONG).withMaxValue('9007199254740992'));
  expect(codesFor(long, '9007199254740993')).toContain('maxValue');
});

describe('a required controlled term', () => {
  /**
   * The requirement asks for a term, and a term is its IRI. A label stored without
   * one names no term, so the field stays unfilled.
   */
  it('is not satisfied by a label without its IRI', () => {
    const template = buildTemplate({ name: `rq${seq++}`, children: [{ kind: CONTROLLED, name: 'f', required: true }] });
    const driver = new CeeDriver(template, {
      instance: { ...instanceWith(templateIdOf(template), {}), _f: { 'rdfs:label': 'Homo sapiens' } },
    });
    expect(driver.qualityReport.requiredFieldValueCount).toBe(1);
    expect(driver.qualityReport.nonNullRequiredFieldValueCount).toBe(0);
    expect(driver.qualityReport.problems.map((p: ValidationProblem) => p.code)).toContain('required');
  });
});

describe('the shape an element slot holds', () => {
  const template = buildTemplate({
    name: 'element_shape',
    elements: [{ name: 'el', children: [{ kind: TEXT, name: 'f' }] }],
  });
  const elementShapeCodes = (held: unknown): string[] => {
    const driver = new CeeDriver(template, { instance: { ...instanceWith(templateIdOf(template), {}), _el: held } });
    return driver.qualityReport.problems
      .filter((p: ValidationProblem) => p.path.length === 1 && p.path[0] === '_el' && p.inputType === 'element')
      .map((p: ValidationProblem) => p.code);
  };

  it.each([[null], [{}]])('reports nothing about the element itself when it holds %j', (held) => {
    expect(elementShapeCodes(held)).toEqual([]);
  });

  it.each([[{ '@value': 'x' }], [{ '@value': null }], [[]]])('reports a value in place of the element: %j', (held) => {
    expect(elementShapeCodes(held)).toEqual(['valueShape']);
  });
});
