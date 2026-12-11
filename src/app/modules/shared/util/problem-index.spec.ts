import { describe, expect, it } from 'vitest';
import { DataQualityReport } from '../models/data-quality-report.model';
import { ValidationProblem } from '../validation/validation-problem.model';
import { diffChangedProblemPaths, isScopeAncestorOrSelf, pathKey, problemsForPath } from './problem-index';

function problem(
  path: string[],
  overrides: { code?: string; message?: string; value?: unknown; occurrences?: number[] } = {},
): ValidationProblem {
  return new ValidationProblem(
    path,
    path.at(-1) ?? '',
    'textfield',
    overrides.code ?? 'required',
    overrides.message ?? 'Required value is missing',
    overrides.value ?? null,
    overrides.occurrences ?? [],
  );
}

function reportOf(problems: ValidationProblem[]): DataQualityReport {
  const report = new DataQualityReport();
  report.requiredFieldValueCount = 1;
  report.nonNullRequiredFieldValueCount = problems.length === 0 ? 1 : 0;
  report.problems = problems;
  return report;
}

describe('problem-index', () => {
  it('computes unambiguous path keys and ancestor scope checks', () => {
    expect(pathKey(['a', 'b'])).toBe(JSON.stringify(['a', 'b']));
    expect(pathKey(['a\u0000b', 'c'])).not.toBe(pathKey(['a', 'b\u0000c']));
    expect(isScopeAncestorOrSelf(['element'], ['element', 'field'])).toBe(true);
    expect(isScopeAncestorOrSelf(['element', 'field'], ['element', 'field'])).toBe(true);
    expect(isScopeAncestorOrSelf(['element', 'field', 'deep'], ['element', 'field'])).toBe(false);
    expect(isScopeAncestorOrSelf(['other'], ['element', 'field'])).toBe(false);
  });

  it('indexes and retrieves problems per path and handles empty or null reports', () => {
    expect(problemsForPath(null, ['field'])).toEqual([]);
    expect(problemsForPath(undefined, ['field'])).toEqual([]);
    expect(problemsForPath(reportOf([]), ['field'])).toEqual([]);

    const p1 = problem(['element', 'title'], { code: 'required' });
    const p2 = problem(['element', 'title'], { code: 'pattern' });
    const p3 = problem(['other'], { code: 'minLength' });
    const report = reportOf([p1, p2, p3]);

    expect(problemsForPath(report, ['element', 'title'])).toEqual([p1, p2]);
    expect(problemsForPath(report, ['other'])).toEqual([p3]);
    expect(problemsForPath(report, ['missing'])).toEqual([]);
    expect(problemsForPath(report, ['element', 'title'])).toEqual([p1, p2]);
  });

  it('diffs added, removed, and altered problems across two reports', () => {
    const base = reportOf([problem(['a']), problem(['b'], { occurrences: [0] })]);
    const same = reportOf([problem(['a']), problem(['b'], { occurrences: [0] })]);
    expect(diffChangedProblemPaths(base, same)).toEqual([]);
    expect(diffChangedProblemPaths(reportOf([]), reportOf([]))).toEqual([]);

    const changed = reportOf([
      problem(['a']),
      problem(['b'], { occurrences: [1] }),
      problem(['c'], { message: 'Added problem' }),
    ]);
    expect(diffChangedProblemPaths(base, changed)).toEqual([['b'], ['c']]);

    const removed = reportOf([problem(['c'], { message: 'Added problem' })]);
    expect(diffChangedProblemPaths(changed, removed)).toEqual([['a'], ['b']]);

    // Deeply equal fresh object values do not trigger spurious path diffs.
    const objA = reportOf([problem(['attr'], { value: { key: 'k', value: 'v' } })]);
    const objB = reportOf([problem(['attr'], { value: { key: 'k', value: 'v' } })]);
    const objC = reportOf([problem(['attr'], { value: { key: 'k2', value: 'v' } })]);
    expect(diffChangedProblemPaths(objA, objB)).toEqual([]);
    expect(diffChangedProblemPaths(objA, objC)).toEqual([['attr']]);
  });
});
