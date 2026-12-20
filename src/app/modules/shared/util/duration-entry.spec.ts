import { describe, it, expect } from 'vitest';
import { DurationPolicy, DurationRules } from 'cedar-model-typescript-library';
import { displayDuration, durationBoxes, durationLiteral } from './duration-entry';

describe('Duration entry', () => {
  const seconds = '0.00000000000000000000400';
  it.each([
    ['day', 'minute', ['1', '2', '30'], 'P1DT2H30M'],
    ['hour', 'minute', ['1', '30'], 'PT1H30M'],
    ['day', 'day', ['42'], 'P42D'],
    ['minute', 'minute', ['90'], 'PT90M'],
    ['month', 'month', ['2'], 'P2M'],
    ['second', 'decimalSecond', [seconds], 'PT0.000000000000000000004S'],
    ['decimalSecond', 'decimalSecond', [',25'], 'PT0.25S'],
    ['year', 'year', ['0'], 'PT0S'],
  ] as const)('writes %s through %s', (coarsestGranularity, finestGranularity, values, expected) => {
    const boxes = durationBoxes({ coarsestGranularity, finestGranularity });
    expect(boxes).toHaveLength(values.length);
    expect(durationLiteral(boxes, false)).toBeNull();
    boxes.forEach((b, i) => (b.value = values[i]));
    expect(durationLiteral(boxes, false)).toBe(expected);
    expect(durationLiteral(boxes, true)).toBe(expected === 'PT0S' ? expected : '-' + expected);
  });
  it.each(['year', 'month', 'day', 'hour', 'minute', 'second'])('refuses fractions for whole %s', (unit) => {
    const boxes = durationBoxes({ coarsestGranularity: unit, finestGranularity: unit });
    boxes[0].value = '1.5';
    expect(durationLiteral(boxes, false)).toBeNull();
    expect(boxes[0].value).toBe('1.5');
  });
  it('agrees with the model on every range without crossing axes or losing precision', () => {
    const units = [undefined, 'year', 'month', 'day', 'hour', 'minute', 'second', 'decimalSecond'];
    for (const [i, coarsestGranularity] of units.entries())
      for (const finestGranularity of [undefined, ...units.slice(Math.max(1, i))]) {
        const rules: DurationRules = { coarsestGranularity, finestGranularity };
        for (const literal of [
          'P12M',
          'P1M',
          'PT1H30M',
          'PT5400S',
          'P0D',
          'PT90S',
          'PT1.000S',
          '-P2D',
          'P12345678901234567890Y1M3DT4H5M' + seconds + 'S',
          'PT.25S',
        ]) {
          const boxes = durationBoxes(rules);
          const possible = DurationPolicy.validate(literal, rules).length === 0;
          expect(displayDuration(boxes, literal)).toBe(possible);
          if (possible)
            expect(DurationPolicy.compare(durationLiteral(boxes, literal.startsWith('-'))!, literal)).toBe(0);
          else expect(boxes.every((b) => b.value === '')).toBe(true);
        }
      }
  });
});
