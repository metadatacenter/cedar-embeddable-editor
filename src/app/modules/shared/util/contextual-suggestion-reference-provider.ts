import { validAbsoluteFieldIri } from '../validation/absolute-iri';
import { pathKey } from './problem-index';
import { matchesTemplateBinding, pathsEqual } from './contextual-suggestion-binding';
import { isAllowedSiblingPath } from './contextual-suggestion-context';
import {
  ContextualProviderScope,
  ContextualSuggestionCandidate,
  ContextualSuggestionProvider,
  ContextualSuggestionQuery,
  ContextualSuggestionResult,
  ContextualSuggestionRule,
  MIN_CONTEXTUAL_SUPPORT,
} from './contextual-suggestion.model';

export interface InMemoryContextualProviderOptions {
  readonly minSupport?: number;
}

/**
 * Derive declared provider scopes from approved contextual rules.
 *
 * Unapproved rules and non-sibling/self-predictor paths are excluded up front so
 * CEE never reads sibling values for unapproved or malformed rules.
 */
export function deriveScopesFromRules(rules: readonly ContextualSuggestionRule[]): ContextualProviderScope[] {
  const scopes: ContextualProviderScope[] = [];
  for (const rule of rules) {
    if (rule.model.status !== 'approved') continue;
    if (!rule.allowedContextPaths.every((candidate) => isAllowedSiblingPath(rule.targetPath, candidate))) {
      continue;
    }
    const allowedSet = new Set(rule.allowedContextPaths.map((entry) => pathKey(entry)));
    if (!rule.when.every((predicate) => allowedSet.has(pathKey(predicate.path)))) {
      continue;
    }
    scopes.push({
      binding: rule.binding,
      targetPath: rule.targetPath,
      ...(rule.targetFieldId !== undefined ? { targetFieldId: rule.targetFieldId } : {}),
      allowedContextPaths: rule.allowedContextPaths,
    });
  }
  return scopes;
}

/**
 * Working in-memory reference provider for approved host-supplied contextual rules.
 *
 * Guarantees:
 * - Pure in-memory evaluation; zero network calls, zero persistence, zero tracking.
 * - Ignores unapproved models, stale bindings, self-predictors, non-sibling context,
 *   low-support rules/candidates, and ambiguous equal-specificity multi-rule ties.
 * - Ranks surviving candidates deterministically by descending score, then exact IRI.
 */
export function createInMemoryContextualProvider(
  rules: readonly ContextualSuggestionRule[],
  options: InMemoryContextualProviderOptions = {},
): ContextualSuggestionProvider {
  const configMinSupport = Math.max(MIN_CONTEXTUAL_SUPPORT, options.minSupport ?? MIN_CONTEXTUAL_SUPPORT);
  const snapshot = rules.slice();

  return (query: ContextualSuggestionQuery, signal: AbortSignal): ContextualSuggestionResult | null => {
    if (signal.aborted) return null;
    if (!query.templateId || query.context.length === 0) return null;

    const contextByPath = new Map<string, string>();
    for (const entry of query.context) {
      if (!isAllowedSiblingPath(query.targetPath, entry.path)) continue;
      if (!validAbsoluteFieldIri(entry.iri)) continue;
      const key = pathKey(entry.path);
      if (contextByPath.has(key)) {
        // Duplicate context path in query is ambiguous; fail closed.
        return null;
      }
      contextByPath.set(key, entry.iri);
    }
    if (contextByPath.size === 0) return null;

    const liveBinding = {
      templateId: query.templateId,
      templateVersion: query.templateVersion,
      targetPath: query.targetPath,
      targetFieldId: query.targetFieldId,
      bindingDigest: query.targetBindingDigest,
    };

    const matched: { readonly rule: ContextualSuggestionRule; readonly minSupport: number }[] = [];

    for (const rule of snapshot) {
      if (signal.aborted) return null;
      if (rule.model.status !== 'approved') continue;
      if (!matchesTemplateBinding(rule.binding, liveBinding)) continue;
      if (!pathsEqual(rule.targetPath, query.targetPath)) continue;
      if (rule.targetFieldId !== undefined && rule.targetFieldId !== query.targetFieldId) continue;

      if (rule.allowedContextPaths.length === 0) continue;
      if (!rule.allowedContextPaths.every((candidate) => isAllowedSiblingPath(rule.targetPath, candidate))) {
        continue;
      }
      const allowedKeys = new Set(rule.allowedContextPaths.map((entry) => pathKey(entry)));

      if (rule.when.length === 0) continue;
      const seenPredicateKeys = new Set<string>();
      let allPredicatesMatched = true;
      for (const predicate of rule.when) {
        const key = pathKey(predicate.path);
        if (!allowedKeys.has(key) || seenPredicateKeys.has(key) || !validAbsoluteFieldIri(predicate.iri)) {
          allPredicatesMatched = false;
          break;
        }
        seenPredicateKeys.add(key);
        if (contextByPath.get(key) !== predicate.iri) {
          allPredicatesMatched = false;
          break;
        }
      }
      if (!allPredicatesMatched) continue;

      const effectiveMinSupport = Math.max(configMinSupport, rule.model.minSupport ?? MIN_CONTEXTUAL_SUPPORT);
      if (!Number.isInteger(rule.support) || rule.support < effectiveMinSupport) continue;

      matched.push({ rule, minSupport: effectiveMinSupport });
    }

    if (matched.length === 0) return null;

    let maxSpecificity = 0;
    for (const item of matched) {
      if (item.rule.when.length > maxSpecificity) {
        maxSpecificity = item.rule.when.length;
      }
    }
    const mostSpecific = matched.filter((item) => item.rule.when.length === maxSpecificity);
    // Ambiguous tie between distinct rules at the same specificity: abstain.
    if (mostSpecific.length !== 1) return null;

    const { rule: winner, minSupport } = mostSpecific[0];
    const deduped = new Map<string, ContextualSuggestionCandidate>();
    for (const candidate of winner.candidates) {
      if (!validAbsoluteFieldIri(candidate.iri)) continue;
      if (candidate.support !== undefined && (!Number.isInteger(candidate.support) || candidate.support < minSupport)) {
        continue;
      }
      const previous = deduped.get(candidate.iri);
      if (!previous || (candidate.score ?? 0) > (previous.score ?? 0)) {
        deduped.set(candidate.iri, candidate);
      }
    }

    if (deduped.size === 0) return null;

    const ranked = [...deduped.values()].sort((a, b) => {
      const scoreDiff = (b.score ?? 0) - (a.score ?? 0);
      if (scoreDiff !== 0) return scoreDiff;
      return a.iri < b.iri ? -1 : a.iri > b.iri ? 1 : 0;
    });

    return {
      model: winner.model,
      binding: winner.binding,
      targetPath: winner.targetPath,
      ...(winner.targetFieldId !== undefined ? { targetFieldId: winner.targetFieldId } : {}),
      matchedContextPaths: winner.when.map((predicate) => [...predicate.path]),
      support: winner.support,
      candidates: ranked,
    };
  };
}
