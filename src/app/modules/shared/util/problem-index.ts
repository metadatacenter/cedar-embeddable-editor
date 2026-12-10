import { DataQualityReport } from '../models/data-quality-report.model';
import { ValidationProblem } from '../validation/validation-problem.model';

const cachedIndexByReport = new WeakMap<DataQualityReport, Map<string, readonly ValidationProblem[]>>();
const EMPTY_PROBLEMS: readonly ValidationProblem[] = [];

/** Stable lookup key for a component's schema path segments. */
export function pathKey(path: readonly string[]): string {
  return path.join('\u0000');
}

/** True when `scopePath` is the same path as `targetPath` or an ancestor prefix of it. */
export function isScopeAncestorOrSelf(scopePath: readonly string[], targetPath: readonly string[]): boolean {
  if (scopePath.length > targetPath.length) {
    return false;
  }
  for (let i = 0; i < scopePath.length; i++) {
    if (scopePath[i] !== targetPath[i]) {
      return false;
    }
  }
  return true;
}

/**
 * Return the problems in `report` whose path matches `path` in O(1) after indexing `report` once.
 */
export function problemsForPath(
  report: DataQualityReport | null | undefined,
  path: readonly string[],
): readonly ValidationProblem[] {
  if (!report?.problems?.length) {
    return EMPTY_PROBLEMS;
  }
  let index = cachedIndexByReport.get(report);
  if (!index) {
    index = new Map();
    for (const problem of report.problems) {
      const key = pathKey(problem.path);
      let list = index.get(key) as ValidationProblem[] | undefined;
      if (!list) {
        list = [];
        index.set(key, list);
      }
      list.push(problem);
    }
    cachedIndexByReport.set(report, index);
  }
  return index.get(pathKey(path)) ?? EMPTY_PROBLEMS;
}

/** Build a per-path map of problem lists for diffing validation updates across paths. */
export function indexProblemsByPath(
  report: DataQualityReport | null | undefined,
): Map<string, readonly ValidationProblem[]> {
  if (!report?.problems?.length) {
    return new Map();
  }
  problemsForPath(report, EMPTY_PROBLEMS as unknown as readonly string[]);
  return cachedIndexByReport.get(report) ?? new Map();
}

/**
 * Return every component path whose problem list differs between `prev` and `next`.
 */
export function diffChangedProblemPaths(
  prev: DataQualityReport | null | undefined,
  next: DataQualityReport | null | undefined,
): readonly (readonly string[])[] {
  const prevLen = prev?.problems?.length ?? 0;
  const nextLen = next?.problems?.length ?? 0;
  if (prevLen === 0 && nextLen === 0) {
    return [];
  }
  const prevMap = indexProblemsByPath(prev);
  const nextMap = indexProblemsByPath(next);
  const changed: (readonly string[])[] = [];

  for (const [key, nextList] of nextMap) {
    const prevList = prevMap.get(key);
    if (!prevList || !sameProblemLists(prevList, nextList)) {
      changed.push(nextList[0].path);
    }
  }
  for (const [key, prevList] of prevMap) {
    if (!nextMap.has(key)) {
      changed.push(prevList[0].path);
    }
  }
  return changed;
}

function sameProblemLists(a: readonly ValidationProblem[], b: readonly ValidationProblem[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const pa = a[i];
    const pb = b[i];
    if (
      pa.code !== pb.code ||
      pa.severity !== pb.severity ||
      pa.message !== pb.message ||
      pa.value !== pb.value ||
      pa.occurrences.length !== pb.occurrences.length ||
      !pa.occurrences.every((v, idx) => v === pb.occurrences[idx])
    ) {
      return false;
    }
  }
  return true;
}
