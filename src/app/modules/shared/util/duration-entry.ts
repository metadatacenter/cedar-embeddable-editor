import { DurationComponents, DurationPolicy, DurationRules } from 'cedar-model-typescript-library';

const units = ['year', 'month', 'day', 'hour', 'minute', 'second'] as const;
type Unit = (typeof units)[number];
const factors = { year: 12n, month: 1n, day: 86400n, hour: 3600n, minute: 60n, second: 1n };
export interface DurationBox {
  unit: Unit;
  decimal: boolean;
  value: string;
}

export function durationBoxes(rules: DurationRules): DurationBox[] {
  const index = (key: string) => units.findIndex((unit) => unit === (key === 'decimalSecond' ? 'second' : key));
  const first = index(rules.coarsestGranularity ?? 'year');
  const last = index(rules.finestGranularity ?? 'decimalSecond');
  return units
    .slice(first, last + 1)
    .map((unit) => ({ unit, decimal: unit === 'second' && rules.finestGranularity !== 'second', value: '' }));
}

/** Project the two axes separately. Never put a partial conversion in editable boxes. */
export function displayDuration(boxes: DurationBox[], literal: string): boolean {
  let amount;
  try {
    amount = DurationPolicy.parse(literal);
  } catch {
    return false;
  }
  const abs = (n: bigint) => (n < 0n ? -n : n);
  const remaining = { months: abs(amount.months), seconds: abs(amount.seconds) };
  const values = boxes.map(({ unit, decimal }) => {
    const axis = unit === 'year' || unit === 'month' ? 'months' : 'seconds';
    const factor = factors[unit] * (axis === 'months' ? 1n : amount.scale);
    const count = remaining[axis] / factor;
    remaining[axis] %= factor;
    if (decimal && remaining.seconds) {
      const fraction = String(remaining.seconds).padStart(String(amount.scale).length - 1, '0');
      remaining.seconds = 0n;
      return count + '.' + fraction;
    }
    return count ? String(count) : '';
  });
  if (remaining.months || remaining.seconds) return false;
  if (!values.some(Boolean)) values[values.length - 1] = '0';
  boxes.forEach((box, i) => (box.value = values[i]));
  return true;
}

export function validPart(box: DurationBox): boolean {
  return !box.value || (box.decimal ? /^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/ : /^\d+$/).test(box.value);
}

export function durationLiteral(boxes: DurationBox[], negative: boolean): string | null {
  const parts: DurationComponents = { negative };
  for (const box of boxes) {
    if (!validPart(box)) return null;
    parts[`${box.unit}s`] = box.value.replace(',', '.').replace(/^\./, '0.').replace(/\.$/, '');
  }
  return DurationPolicy.fromComponents(parts);
}
