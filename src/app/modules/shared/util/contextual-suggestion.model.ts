/**
 * Framework-free domain model and runtime configuration validation for contextual
 * suggestions on empty controlled-term fields.
 *
 * Host rules and providers supply candidate IRIs only; they never establish
 * membership, trusted display labels, or authority links. Every candidate is
 * checked against the live target field's constraints and terminology evidence.
 */

export const MAX_CONTEXTUAL_SUGGESTIONS = 3;
export const MIN_CONTEXTUAL_SUPPORT = 5;
export const DEFAULT_CONTEXTUAL_TIMEOUT_MS = 1500;
export const MIN_CONTEXTUAL_TIMEOUT_MS = 100;
export const MAX_CONTEXTUAL_TIMEOUT_MS = 5000;
export const DEFAULT_MAX_CONCURRENT_VERIFICATIONS = 2;
export const MAX_CONCURRENT_VERIFICATIONS = 3;
export const MAX_CANDIDATES_TO_VERIFY = 6;
export const MAX_RULES_PER_CONFIG = 500;
export const MAX_SCOPES_PER_CONFIG = 200;
export const MAX_CANDIDATES_PER_RULE = 20;

export interface ContextualTemplateBinding {
  readonly templateId: string;
  readonly templateVersion?: string;
  readonly bindingDigest?: string;
}

export type ContextualModelStatus = 'approved' | 'draft' | 'shadow' | 'revoked';

export interface ContextualModelMetadata {
  readonly modelId: string;
  readonly modelVersion: string;
  readonly status: ContextualModelStatus;
  readonly minSupport?: number;
}

export interface ContextualSuggestionCandidate {
  readonly iri: string;
  readonly support?: number;
  readonly score?: number;
  readonly reason?: string;
}

export interface ContextualContextPredicate {
  readonly path: readonly string[];
  readonly iri: string;
}

export interface ContextualSuggestionRule {
  readonly id: string;
  readonly binding: ContextualTemplateBinding;
  readonly model: ContextualModelMetadata;
  readonly targetPath: readonly string[];
  readonly targetFieldId?: string;
  readonly allowedContextPaths: readonly (readonly string[])[];
  readonly when: readonly ContextualContextPredicate[];
  readonly support: number;
  readonly candidates: readonly ContextualSuggestionCandidate[];
}

export interface ContextualContextValue {
  readonly path: readonly string[];
  readonly fieldId: string | null;
  readonly iri: string;
}

export interface ContextualSuggestionQuery {
  readonly templateId: string;
  readonly templateVersion: string | null;
  readonly targetPath: readonly string[];
  readonly targetFieldId: string | null;
  readonly targetBindingDigest: string;
  readonly context: readonly ContextualContextValue[];
}

export interface ContextualSuggestionResult {
  readonly model: ContextualModelMetadata;
  readonly binding: ContextualTemplateBinding;
  readonly targetPath: readonly string[];
  readonly targetFieldId?: string;
  readonly matchedContextPaths: readonly (readonly string[])[];
  readonly support: number;
  readonly candidates: readonly ContextualSuggestionCandidate[];
}

export type ContextualSuggestionProvider = (
  query: ContextualSuggestionQuery,
  signal: AbortSignal,
) => ContextualSuggestionResult | null | undefined | Promise<ContextualSuggestionResult | null | undefined>;

export interface ContextualProviderScope {
  readonly binding: ContextualTemplateBinding;
  readonly targetPath: readonly string[];
  readonly targetFieldId?: string;
  readonly allowedContextPaths: readonly (readonly string[])[];
}

export interface ContextualSuggestionsConfig {
  readonly rules?: readonly ContextualSuggestionRule[];
  readonly provider?: ContextualSuggestionProvider;
  readonly scopes?: readonly ContextualProviderScope[];
  readonly maxSuggestions?: number;
  readonly minSupport?: number;
  readonly timeoutMs?: number;
  readonly maxConcurrentVerifications?: number;
}

/** Normalized, defensively copied host configuration after validation. */
export interface NormalizedContextualSuggestionsConfig {
  readonly mode: 'rules' | 'provider';
  readonly rules: readonly ContextualSuggestionRule[];
  readonly provider: ContextualSuggestionProvider | null;
  readonly scopes: readonly ContextualProviderScope[];
  readonly maxSuggestions: number;
  readonly minSupport: number;
  readonly timeoutMs: number;
  readonly maxConcurrentVerifications: number;
}

export type ContextualReasonDescriptor =
  | { readonly kind: 'custom'; readonly text: string }
  | { readonly kind: 'translation'; readonly key: string; readonly params?: Readonly<Record<string, string>> };

export interface VerifiedContextualSuggestion {
  readonly term: {
    iri: string;
    label: string;
    links?: { landingPage?: string; icon?: string };
  };
  readonly reason: ContextualReasonDescriptor;
  readonly source: 'ordinary-options' | 'explicit-class' | 'exact-retrieval';
}

export interface CheckedContextualSuggestionsConfig {
  readonly problems: string[];
  readonly normalized: NormalizedContextualSuggestionsConfig | null;
}

const IGNORED = 'Ignored, and the key reads as unset.';

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

const isStringPath = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.length > 0 && value.every((segment) => isNonEmptyString(segment));

const isValidBinding = (value: unknown): value is ContextualTemplateBinding => {
  if (!isPlainRecord(value)) return false;
  if (!isNonEmptyString(value['templateId'])) return false;
  const hasVersion = value['templateVersion'] !== undefined;
  const hasDigest = value['bindingDigest'] !== undefined;
  if (!hasVersion && !hasDigest) return false;
  if (hasVersion && !isNonEmptyString(value['templateVersion'])) return false;
  if (hasDigest && !isNonEmptyString(value['bindingDigest'])) return false;
  return true;
};

const VALID_MODEL_STATUSES = new Set<string>(['approved', 'draft', 'shadow', 'revoked']);

const isValidModel = (value: unknown): value is ContextualModelMetadata => {
  if (!isPlainRecord(value)) return false;
  if (!isNonEmptyString(value['modelId']) || !isNonEmptyString(value['modelVersion'])) return false;
  if (typeof value['status'] !== 'string' || !VALID_MODEL_STATUSES.has(value['status'])) return false;
  if (
    value['minSupport'] !== undefined &&
    (typeof value['minSupport'] !== 'number' || !Number.isInteger(value['minSupport']) || value['minSupport'] < 1)
  ) {
    return false;
  }
  return true;
};

const isValidScope = (value: unknown): value is ContextualProviderScope => {
  if (!isPlainRecord(value)) return false;
  if (!isValidBinding(value['binding'])) return false;
  if (!isStringPath(value['targetPath'])) return false;
  if (value['targetFieldId'] !== undefined && !isNonEmptyString(value['targetFieldId'])) return false;
  if (
    !Array.isArray(value['allowedContextPaths']) ||
    value['allowedContextPaths'].length === 0 ||
    !value['allowedContextPaths'].every(isStringPath)
  ) {
    return false;
  }
  return true;
};

const isValidCandidate = (value: unknown): value is ContextualSuggestionCandidate => {
  if (!isPlainRecord(value)) return false;
  if (!isNonEmptyString(value['iri'])) return false;
  if (
    value['support'] !== undefined &&
    (typeof value['support'] !== 'number' || !Number.isInteger(value['support']) || value['support'] < 0)
  ) {
    return false;
  }
  if (value['score'] !== undefined && (typeof value['score'] !== 'number' || !Number.isFinite(value['score']))) {
    return false;
  }
  if (value['reason'] !== undefined && typeof value['reason'] !== 'string') return false;
  return true;
};

const isValidPredicate = (value: unknown): value is ContextualContextPredicate =>
  isPlainRecord(value) && isStringPath(value['path']) && isNonEmptyString(value['iri']);

const isValidRule = (value: unknown): value is ContextualSuggestionRule => {
  if (!isPlainRecord(value)) return false;
  if (!isNonEmptyString(value['id'])) return false;
  if (!isValidBinding(value['binding'])) return false;
  if (!isValidModel(value['model'])) return false;
  if (!isStringPath(value['targetPath'])) return false;
  if (value['targetFieldId'] !== undefined && !isNonEmptyString(value['targetFieldId'])) return false;
  if (
    !Array.isArray(value['allowedContextPaths']) ||
    value['allowedContextPaths'].length === 0 ||
    !value['allowedContextPaths'].every(isStringPath)
  ) {
    return false;
  }
  if (!Array.isArray(value['when']) || value['when'].length === 0 || !value['when'].every(isValidPredicate)) {
    return false;
  }
  if (typeof value['support'] !== 'number' || !Number.isInteger(value['support']) || value['support'] < 0) {
    return false;
  }
  if (
    !Array.isArray(value['candidates']) ||
    value['candidates'].length === 0 ||
    value['candidates'].length > MAX_CANDIDATES_PER_RULE ||
    !value['candidates'].every(isValidCandidate)
  ) {
    return false;
  }
  return true;
};

const cloneBinding = (binding: ContextualTemplateBinding): ContextualTemplateBinding => ({
  templateId: binding.templateId.trim(),
  ...(binding.templateVersion !== undefined ? { templateVersion: binding.templateVersion.trim() } : {}),
  ...(binding.bindingDigest !== undefined ? { bindingDigest: binding.bindingDigest.trim() } : {}),
});

const cloneScope = (scope: ContextualProviderScope): ContextualProviderScope => ({
  binding: cloneBinding(scope.binding),
  targetPath: scope.targetPath.map((segment) => segment.trim()),
  ...(scope.targetFieldId !== undefined ? { targetFieldId: scope.targetFieldId.trim() } : {}),
  allowedContextPaths: scope.allowedContextPaths.map((entry) => entry.map((segment) => segment.trim())),
});

const cloneRule = (rule: ContextualSuggestionRule): ContextualSuggestionRule => ({
  id: rule.id.trim(),
  binding: cloneBinding(rule.binding),
  model: {
    modelId: rule.model.modelId.trim(),
    modelVersion: rule.model.modelVersion.trim(),
    status: rule.model.status,
    ...(rule.model.minSupport !== undefined ? { minSupport: rule.model.minSupport } : {}),
  },
  targetPath: rule.targetPath.map((segment) => segment.trim()),
  ...(rule.targetFieldId !== undefined ? { targetFieldId: rule.targetFieldId.trim() } : {}),
  allowedContextPaths: rule.allowedContextPaths.map((entry) => entry.map((segment) => segment.trim())),
  when: rule.when.map((predicate) => ({
    path: predicate.path.map((segment) => segment.trim()),
    iri: predicate.iri.trim(),
  })),
  support: rule.support,
  candidates: rule.candidates.map((candidate) => ({
    iri: candidate.iri.trim(),
    ...(candidate.support !== undefined ? { support: candidate.support } : {}),
    ...(candidate.score !== undefined ? { score: candidate.score } : {}),
    ...(candidate.reason !== undefined ? { reason: candidate.reason } : {}),
  })),
});

const KNOWN_KEYS = new Set([
  'rules',
  'provider',
  'scopes',
  'maxSuggestions',
  'minSupport',
  'timeoutMs',
  'maxConcurrentVerifications',
]);

/**
 * Validate and normalize `config.contextualSuggestions`.
 *
 * Fails closed on unknown/malformed structures, missing mode, dual ambiguous mode,
 * or invalid bounds. Clamps operational bounds safely (`maxSuggestions` 1..3,
 * `minSupport` >= 5, `timeoutMs` 100..5000, `maxConcurrentVerifications` 1..3).
 */
export function checkContextualSuggestionsConfig(raw: unknown): CheckedContextualSuggestionsConfig {
  if (!isPlainRecord(raw)) {
    return {
      problems: [`Configuration key "contextualSuggestions" must be a plain object. ${IGNORED}`],
      normalized: null,
    };
  }

  const problems: string[] = [];
  for (const key of Object.keys(raw)) {
    if (raw[key] !== undefined && !KNOWN_KEYS.has(key)) {
      problems.push(`Configuration key "contextualSuggestions.${key}" is unknown. ${IGNORED}`);
    }
  }
  if (problems.length > 0) {
    return { problems, normalized: null };
  }

  const hasRules = raw['rules'] !== undefined;
  const hasProvider = raw['provider'] !== undefined;
  if (hasRules && hasProvider) {
    return {
      problems: [
        `Configuration key "contextualSuggestions" accepts either "rules" or "provider", not both. ${IGNORED}`,
      ],
      normalized: null,
    };
  }
  if (!hasRules && !hasProvider) {
    return {
      problems: [
        `Configuration key "contextualSuggestions" must supply either "rules" or "provider" with "scopes". ${IGNORED}`,
      ],
      normalized: null,
    };
  }

  const parseBoundedInteger = (
    key: string,
    defaultValue: number,
    min: number,
    max: number,
    clampFloor?: number,
  ): number | null => {
    const value = raw[key];
    if (value === undefined) return defaultValue;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
      problems.push(`Configuration key "contextualSuggestions.${key}" must be a positive integer. ${IGNORED}`);
      return null;
    }
    const lower = clampFloor ?? min;
    return Math.min(max, Math.max(lower, value));
  };

  const maxSuggestions = parseBoundedInteger(
    'maxSuggestions',
    MAX_CONTEXTUAL_SUGGESTIONS,
    1,
    MAX_CONTEXTUAL_SUGGESTIONS,
  );
  const minSupport = parseBoundedInteger(
    'minSupport',
    MIN_CONTEXTUAL_SUPPORT,
    MIN_CONTEXTUAL_SUPPORT,
    Number.MAX_SAFE_INTEGER,
    MIN_CONTEXTUAL_SUPPORT,
  );
  const timeoutMs = parseBoundedInteger(
    'timeoutMs',
    DEFAULT_CONTEXTUAL_TIMEOUT_MS,
    MIN_CONTEXTUAL_TIMEOUT_MS,
    MAX_CONTEXTUAL_TIMEOUT_MS,
  );
  const maxConcurrentVerifications = parseBoundedInteger(
    'maxConcurrentVerifications',
    DEFAULT_MAX_CONCURRENT_VERIFICATIONS,
    1,
    MAX_CONCURRENT_VERIFICATIONS,
  );

  if (
    problems.length > 0 ||
    maxSuggestions === null ||
    minSupport === null ||
    timeoutMs === null ||
    maxConcurrentVerifications === null
  ) {
    return { problems, normalized: null };
  }

  if (hasRules) {
    if (raw['scopes'] !== undefined) {
      return {
        problems: [`Configuration key "contextualSuggestions.scopes" applies only with "provider". ${IGNORED}`],
        normalized: null,
      };
    }
    const rules = raw['rules'];
    if (!Array.isArray(rules) || rules.length > MAX_RULES_PER_CONFIG || !rules.every(isValidRule)) {
      return {
        problems: [
          `Configuration key "contextualSuggestions.rules" must be an array of valid contextual rules (at most ${MAX_RULES_PER_CONFIG}). ${IGNORED}`,
        ],
        normalized: null,
      };
    }
    return {
      problems: [],
      normalized: {
        mode: 'rules',
        rules: rules.map(cloneRule),
        provider: null,
        scopes: [],
        maxSuggestions,
        minSupport,
        timeoutMs,
        maxConcurrentVerifications,
      },
    };
  }

  const provider = raw['provider'];
  if (typeof provider !== 'function') {
    return {
      problems: [`Configuration key "contextualSuggestions.provider" must be a function. ${IGNORED}`],
      normalized: null,
    };
  }
  const scopes = raw['scopes'];
  if (
    !Array.isArray(scopes) ||
    scopes.length === 0 ||
    scopes.length > MAX_SCOPES_PER_CONFIG ||
    !scopes.every(isValidScope)
  ) {
    return {
      problems: [
        `Configuration key "contextualSuggestions.scopes" must be a non-empty array of valid provider scopes (at most ${MAX_SCOPES_PER_CONFIG}). ${IGNORED}`,
      ],
      normalized: null,
    };
  }

  return {
    problems: [],
    normalized: {
      mode: 'provider',
      rules: [],
      provider: provider as ContextualSuggestionProvider,
      scopes: scopes.map(cloneScope),
      maxSuggestions,
      minSupport,
      timeoutMs,
      maxConcurrentVerifications,
    },
  };
}
