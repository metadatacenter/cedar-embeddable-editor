import { AuthorityTerm } from '../models/authority/authority-search-response.model';
import { FieldComponent } from '../models/component/field-component.model';
import { validAbsoluteFieldIri } from '../validation/absolute-iri';
import { HandlerContext } from './handler-context';
import { pathKey } from './problem-index';
import {
  findLocallyProvableClass,
  isFullyPinnedConstraint,
  isDisallowedBranchRoot,
  isExcludedByAction,
  isTargetFieldEligible,
  LiveTargetBinding,
  matchesTemplateBinding,
  pathsEqual,
  resolveLiveTargetBinding,
  sanitizeLinks,
} from './contextual-suggestion-binding';
import {
  collectExistingSelectionIris,
  extractSiblingContext,
  isAllowedSiblingPath,
} from './contextual-suggestion-context';
import { buildContextualReasonDescriptor } from './contextual-suggestion-reason';
import { createInMemoryContextualProvider, deriveScopesFromRules } from './contextual-suggestion-reference-provider';
import {
  ContextualProviderScope,
  ContextualSuggestionCandidate,
  ContextualSuggestionProvider,
  ContextualSuggestionQuery,
  ContextualSuggestionResult,
  MAX_CANDIDATES_TO_VERIFY,
  MAX_CONTEXTUAL_SUGGESTIONS,
  MIN_CONTEXTUAL_SUPPORT,
  NormalizedContextualSuggestionsConfig,
  VerifiedContextualSuggestion,
} from './contextual-suggestion.model';

export type ExactCandidateLookup = (
  iri: string,
  component: FieldComponent,
  signal: AbortSignal,
  timeoutMs: number,
) => Promise<AuthorityTerm | null>;

export interface ContextualEvaluationInput {
  readonly handlerContext: HandlerContext;
  readonly target: FieldComponent;
  readonly ordinaryOptions: readonly AuthorityTerm[];
  readonly signal: AbortSignal;
}

interface VerificationCacheEntry {
  readonly term: AuthorityTerm | null;
  readonly expiresAt: number;
}

const MAX_VERIFICATION_CACHE_ENTRIES = 200;
const PINNED_CACHE_TTL_MS = 5 * 60_000;
const FLOATING_CACHE_TTL_MS = 60_000;
const NEGATIVE_CACHE_TTL_MS = 15_000;

const normalizeBaseUrl = (value: string | null | undefined): string | null => {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.endsWith('/') ? trimmed : trimmed + '/';
};

class ConcurrencyLimiter {
  private active = 0;
  private readonly queue: { readonly grant: () => void; readonly cancel: () => void }[] = [];

  constructor(private readonly limit: number) {}

  async run<T>(signal: AbortSignal, task: () => Promise<T>): Promise<T> {
    if (signal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (this.active >= this.limit) {
      await new Promise<void>((resolve, reject) => {
        const onAbort = (): void => {
          const index = this.queue.indexOf(entry);
          if (index !== -1) this.queue.splice(index, 1);
          reject(new DOMException('Aborted', 'AbortError'));
        };
        const entry = {
          grant: () => {
            signal.removeEventListener('abort', onAbort);
            resolve();
          },
          cancel: () => {
            signal.removeEventListener('abort', onAbort);
            reject(new DOMException('Aborted', 'AbortError'));
          },
        };
        signal.addEventListener('abort', onAbort, { once: true });
        this.queue.push(entry);
      });
    }
    if (signal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    this.active++;
    try {
      return await task();
    } finally {
      this.active--;
      const next = this.queue.shift();
      next?.grant();
    }
  }

  cancelAll(): void {
    const waiting = this.queue.splice(0, this.queue.length);
    for (const waiter of waiting) {
      waiter.cancel();
    }
  }
}

/**
 * Editor-scoped coordinator for contextual suggestions on empty controlled fields.
 *
 * Framework-free pure TypeScript so all gating, binding, isolation, cancellation,
 * concurrency, verification, and privacy invariants are tested directly in the domain
 * harness as well as through Angular coordinator and browser suites.
 */
export class ContextualSuggestionCoordinator {
  private config: NormalizedContextualSuggestionsConfig | null = null;
  private provider: ContextualSuggestionProvider | null = null;
  private scopes: readonly ContextualProviderScope[] = [];
  private limiter: ConcurrencyLimiter | null = null;

  private activeContextKey: string | null = null;
  private activeBaseUrl: string | null = null;
  private contextEpoch = 0;
  private artifactEpoch = 0;
  private disposed = false;

  private readonly activeControllers = new Set<AbortController>();
  private readonly verificationCache = new Map<string, VerificationCacheEntry>();

  constructor(
    private readonly exactLookup: ExactCandidateLookup | null = null,
    private readonly onInvalidated: (() => void) | null = null,
    private readonly now: () => number = () => Date.now(),
    private readonly verifyClass?: (
      baseUrl: string,
      iri: string,
      target: FieldComponent,
      signal: AbortSignal,
    ) => Promise<boolean>,
  ) {}

  get isConfigured(): boolean {
    return !this.disposed && this.config !== null && this.provider !== null && this.scopes.length > 0;
  }

  configure(config: NormalizedContextualSuggestionsConfig | null): void {
    if (this.disposed) return;
    this.abortActive();
    this.verificationCache.clear();
    this.contextEpoch++;
    this.config = config;
    if (config === null) {
      this.provider = null;
      this.scopes = [];
      this.limiter = null;
    } else if (config.mode === 'rules') {
      this.scopes = deriveScopesFromRules(config.rules);
      this.provider =
        this.scopes.length > 0
          ? createInMemoryContextualProvider(config.rules, { minSupport: config.minSupport })
          : null;
      this.limiter = new ConcurrencyLimiter(config.maxConcurrentVerifications);
    } else {
      this.scopes = config.scopes;
      this.provider = config.provider;
      this.limiter = new ConcurrencyLimiter(config.maxConcurrentVerifications);
    }
    this.onInvalidated?.();
  }

  /** Detect endpoint or access-context changes and immediately retire stale work and cache. */
  syncContext(terminologyBaseUrl: string | null, accessContext: string | null): void {
    if (this.disposed) return;
    const baseUrl = normalizeBaseUrl(terminologyBaseUrl);
    const access = typeof accessContext === 'string' && accessContext.length > 0 ? accessContext : 'anonymous';
    const nextKey = baseUrl === null ? null : JSON.stringify([baseUrl, access]);
    if (nextKey === this.activeContextKey) return;

    this.contextEpoch++;
    this.abortActive();
    this.verificationCache.clear();
    this.activeContextKey = nextKey;
    this.activeBaseUrl = baseUrl;
    this.onInvalidated?.();
  }

  /** Cancel all pending work and clear verification cache when the template or instance resets. */
  resetArtifact(): void {
    if (this.disposed) return;
    this.artifactEpoch++;
    this.abortActive();
    this.verificationCache.clear();
    this.onInvalidated?.();
  }

  /** Idempotent teardown when the editor is destroyed. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.contextEpoch++;
    this.artifactEpoch++;
    this.abortActive();
    this.verificationCache.clear();
    this.config = null;
    this.provider = null;
    this.scopes = [];
    this.limiter = null;
    this.activeContextKey = null;
    this.activeBaseUrl = null;
  }

  /**
   * Fast synchronous check: true only when this editor is configured, online/configured
   * with a terminology endpoint, the target field is eligible, matches a declared scope,
   * and has at least one unambiguous coded sibling value ready.
   *
   * Returns `false` synchronously for unconfigured editors, unrelated templates/fields,
   * and empty sibling contexts so zero extra work or Enter-behavior changes occur.
   */
  hasApplicableContext(handlerContext: HandlerContext, target: FieldComponent): boolean {
    if (this.disposed || !this.isConfigured || this.activeBaseUrl === null) return false;
    if (handlerContext.readOnlyMode) return false;
    if (!isTargetFieldEligible(handlerContext.dataContext, target)) return false;

    const liveBinding = resolveLiveTargetBinding(handlerContext.dataContext, target);
    if (!liveBinding) return false;
    const allowedContextPaths = this.allowedPathsFor(liveBinding);
    if (allowedContextPaths.length === 0) return false;

    const extracted = extractSiblingContext(handlerContext, target, allowedContextPaths);
    return extracted.values.length > 0;
  }

  /**
   * Evaluate and verify up to `maxSuggestions` (<= 3) contextual suggestions for an
   * empty, focused controlled field. Always fails closed and silently returns `[]` on
   * any error, timeout, abort, stale transition, or failed check.
   */
  async evaluate(input: ContextualEvaluationInput): Promise<readonly VerifiedContextualSuggestion[]> {
    const config = this.config;
    const provider = this.provider;
    if (this.disposed || config === null || provider === null || this.activeBaseUrl === null || input.signal.aborted) {
      return [];
    }

    const { handlerContext, target, ordinaryOptions } = input;
    if (handlerContext.readOnlyMode) return [];
    if (!isTargetFieldEligible(handlerContext.dataContext, target)) return [];

    const liveBinding = resolveLiveTargetBinding(handlerContext.dataContext, target);
    if (!liveBinding) return [];

    const allowedContextPaths = this.allowedPathsFor(liveBinding);
    if (allowedContextPaths.length === 0) return [];

    const extracted = extractSiblingContext(handlerContext, target, allowedContextPaths);
    if (extracted.values.length === 0) return [];

    const startContextEpoch = this.contextEpoch;
    const startArtifactEpoch = this.artifactEpoch;
    const startInstanceRevision = handlerContext.dataContext.instanceRevision;
    const startedAt = this.now();

    const controller = new AbortController();
    this.activeControllers.add(controller);

    const onCallerAbort = (): void => controller.abort();
    input.signal.addEventListener('abort', onCallerAbort, { once: true });
    const timeoutHandle = setTimeout(() => controller.abort(), config.timeoutMs);

    const isFresh = (): boolean =>
      !this.disposed &&
      !controller.signal.aborted &&
      !input.signal.aborted &&
      this.contextEpoch === startContextEpoch &&
      this.artifactEpoch === startArtifactEpoch &&
      handlerContext.dataContext.instanceRevision === startInstanceRevision;

    try {
      const query: ContextualSuggestionQuery = {
        templateId: liveBinding.templateId,
        templateVersion: liveBinding.templateVersion,
        targetPath: liveBinding.targetPath,
        targetFieldId: liveBinding.targetFieldId,
        targetBindingDigest: liveBinding.bindingDigest,
        context: extracted.values,
      };

      // A host provider can ignore cancellation. Always release pending focus and Enter on timeout.
      const stopped = new Promise<null>((resolve) => {
        controller.signal.addEventListener('abort', () => resolve(null), { once: true });
      });
      const rawResult = await Promise.race([
        Promise.resolve().then(() => (isFresh() ? provider(query, controller.signal) : null)),
        stopped,
      ]);
      if (!isFresh()) return [];

      const validated = this.validateProviderResult(rawResult, liveBinding, extracted.values, config.minSupport);
      if (!validated) return [];

      const existingSelections = collectExistingSelectionIris(handlerContext, target);
      const ordinaryByIri = new Map<string, AuthorityTerm>();
      for (const term of ordinaryOptions) {
        const iri = term?.iri?.trim();
        const label = term?.label?.trim();
        if (iri && label && validAbsoluteFieldIri(iri) && !ordinaryByIri.has(iri)) {
          ordinaryByIri.set(iri, term);
        }
      }

      const maxToReturn = Math.min(MAX_CONTEXTUAL_SUGGESTIONS, config.maxSuggestions);
      const eligibleCandidates: {
        readonly candidate: ContextualSuggestionCandidate;
        readonly reason: ReturnType<typeof buildContextualReasonDescriptor>;
        readonly immediate: VerifiedContextualSuggestion | null;
      }[] = [];
      const seenIris = new Set<string>();

      for (const candidate of validated.candidates) {
        if (eligibleCandidates.length >= MAX_CANDIDATES_TO_VERIFY) break;
        const iri = candidate.iri;
        if (seenIris.has(iri)) continue;
        seenIris.add(iri);

        if (existingSelections.has(iri)) continue;
        if (isExcludedByAction(target.controlledInfo, iri)) continue;
        if (isDisallowedBranchRoot(target.controlledInfo, iri)) continue;

        const reason = buildContextualReasonDescriptor(
          validated.matchedContextPaths,
          extracted.siblingComponents,
          candidate.reason,
        );

        // Tier 1: already-verified allowed options from the live empty-focus search.
        const ordinaryMatch = ordinaryByIri.get(iri);
        if (ordinaryMatch) {
          const links = sanitizeLinks(ordinaryMatch.links);
          eligibleCandidates.push({
            candidate,
            reason,
            immediate: {
              term: {
                iri: ordinaryMatch.iri,
                label: ordinaryMatch.label.trim(),
                ...(links ? { links } : {}),
              },
              reason,
              source: 'ordinary-options',
            },
          });
          continue;
        }

        // Tier 2: locally provable unpinned explicit allowed class on the field.
        const localClass = findLocallyProvableClass(target.controlledInfo, iri);
        if (localClass) {
          eligibleCandidates.push({
            candidate,
            reason,
            immediate: {
              term: localClass,
              reason,
              source: 'explicit-class',
            },
          });
          continue;
        }

        eligibleCandidates.push({ candidate, reason, immediate: null });
      }

      const verified: VerifiedContextualSuggestion[] = [];
      let cursor = 0;

      while (cursor < eligibleCandidates.length && verified.length < maxToReturn && isFresh()) {
        const entry = eligibleCandidates[cursor];
        if (entry.immediate !== null) {
          verified.push(entry.immediate);
          cursor++;
          continue;
        }

        // Tier 3: verify a bounded wave of up to the remaining needed slots using the
        // editor's concurrency limiter and remaining time budget, preserving rank order.
        const remainingNeeded = maxToReturn - verified.length;
        const wave: typeof eligibleCandidates = [];
        while (cursor < eligibleCandidates.length && wave.length < remainingNeeded) {
          if (eligibleCandidates[cursor].immediate !== null) break;
          wave.push(eligibleCandidates[cursor]);
          cursor++;
        }

        const remainingMs = config.timeoutMs - (this.now() - startedAt);
        if (!this.exactLookup || !this.limiter || remainingMs <= 0) {
          continue;
        }

        const waveResults = await Promise.all(
          wave.map(async (item): Promise<VerifiedContextualSuggestion | null> => {
            const leftMs = config.timeoutMs - (this.now() - startedAt);
            if (!isFresh() || leftMs <= 0) return null;
            const retrieved = await this.verifyExactRemote(
              liveBinding.bindingDigest,
              item.candidate.iri,
              target,
              controller.signal,
              leftMs,
            );
            if (!retrieved || !isFresh()) return null;
            const links = sanitizeLinks(retrieved.links);
            return {
              term: {
                iri: retrieved.iri,
                label: retrieved.label.trim(),
                ...(links ? { links } : {}),
              },
              reason: item.reason,
              source: 'exact-retrieval',
            };
          }),
        );

        if (!isFresh()) return [];
        for (const resolved of waveResults) {
          if (resolved && verified.length < maxToReturn) {
            verified.push(resolved);
          }
        }
      }

      // An explicit class can come straight from a saved label, even on the ordinary page.
      // Require the declared release to admit its IRI before promoting that offer.
      if (!isFresh()) return [];
      const declared = target.controlledInfo.classes ?? [];
      const limiter = this.limiter;
      const base = this.activeBaseUrl;
      const verify = this.verifyClass;
      const eligible = await Promise.all(
        verified.map(async ({ term }) => {
          if (!declared.some((entry) => entry.uri === term.iri)) return true;
          if (!base || !limiter || !verify) return false;
          return limiter.run(controller.signal, () => verify(base, term.iri, target, controller.signal));
        }),
      );
      return isFresh() ? verified.filter((_, i) => eligible[i]) : [];
    } catch {
      return [];
    } finally {
      clearTimeout(timeoutHandle);
      controller.abort();
      input.signal.removeEventListener('abort', onCallerAbort);
      this.activeControllers.delete(controller);
    }
  }

  private allowedPathsFor(live: LiveTargetBinding): readonly (readonly string[])[] {
    const allowed: (readonly string[])[] = [];
    const seen = new Set<string>();
    for (const scope of this.scopes) {
      if (!matchesTemplateBinding(scope.binding, live)) continue;
      if (!pathsEqual(scope.targetPath, live.targetPath)) continue;
      if (scope.targetFieldId !== undefined && scope.targetFieldId !== live.targetFieldId) continue;
      for (const candidate of scope.allowedContextPaths) {
        if (!isAllowedSiblingPath(live.targetPath, candidate)) continue;
        const key = pathKey(candidate);
        if (seen.has(key)) continue;
        seen.add(key);
        allowed.push(candidate);
      }
    }
    return allowed;
  }

  private validateProviderResult(
    raw: unknown,
    live: LiveTargetBinding,
    suppliedContext: readonly { readonly path: readonly string[] }[],
    configMinSupport: number,
  ): {
    readonly matchedContextPaths: readonly (readonly string[])[];
    readonly candidates: readonly ContextualSuggestionCandidate[];
  } | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const result = raw as Partial<ContextualSuggestionResult>;

    // Approval check
    const model = result.model;
    if (
      !model ||
      typeof model !== 'object' ||
      model.status !== 'approved' ||
      typeof model.modelId !== 'string' ||
      !model.modelId.trim() ||
      typeof model.modelVersion !== 'string' ||
      !model.modelVersion.trim()
    ) {
      return null;
    }

    // Exact binding check (guards against stale provider results)
    if (!result.binding || typeof result.binding !== 'object' || !matchesTemplateBinding(result.binding, live)) {
      return null;
    }
    if (!Array.isArray(result.targetPath) || !pathsEqual(result.targetPath, live.targetPath)) {
      return null;
    }
    if (result.targetFieldId !== undefined && result.targetFieldId !== live.targetFieldId) {
      return null;
    }

    // Support floor check (always >= 5)
    const modelMinSupport =
      typeof model.minSupport === 'number' && Number.isInteger(model.minSupport)
        ? model.minSupport
        : MIN_CONTEXTUAL_SUPPORT;
    const effectiveMinSupport = Math.max(MIN_CONTEXTUAL_SUPPORT, configMinSupport, modelMinSupport);
    if (
      typeof result.support !== 'number' ||
      !Number.isInteger(result.support) ||
      result.support < effectiveMinSupport
    ) {
      return null;
    }

    // Matched context paths must be a non-empty subset of what CEE actually supplied.
    if (!Array.isArray(result.matchedContextPaths) || result.matchedContextPaths.length === 0) {
      return null;
    }
    const suppliedKeys = new Set(suppliedContext.map((entry) => pathKey(entry.path)));
    const matchedContextPaths: (readonly string[])[] = [];
    const seenMatched = new Set<string>();
    for (const ctxPath of result.matchedContextPaths) {
      if (!Array.isArray(ctxPath) || ctxPath.length === 0) return null;
      const key = pathKey(ctxPath);
      if (!suppliedKeys.has(key)) return null;
      if (!seenMatched.has(key)) {
        seenMatched.add(key);
        matchedContextPaths.push(ctxPath);
      }
    }

    if (!Array.isArray(result.candidates) || result.candidates.length === 0) {
      return null;
    }

    const candidates: ContextualSuggestionCandidate[] = [];
    const seenIris = new Set<string>();
    for (const candidate of result.candidates) {
      if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) continue;
      if (typeof candidate.iri !== 'string') continue;
      const iri = candidate.iri.trim();
      if (!iri || !validAbsoluteFieldIri(iri) || seenIris.has(iri)) continue;
      if (
        candidate.support !== undefined &&
        (typeof candidate.support !== 'number' ||
          !Number.isInteger(candidate.support) ||
          candidate.support < effectiveMinSupport)
      ) {
        continue;
      }
      seenIris.add(iri);
      candidates.push({
        iri,
        ...(candidate.support !== undefined ? { support: candidate.support } : {}),
        ...(typeof candidate.score === 'number' && Number.isFinite(candidate.score) ? { score: candidate.score } : {}),
        ...(typeof candidate.reason === 'string' ? { reason: candidate.reason } : {}),
      });
    }

    if (candidates.length === 0) return null;
    return { matchedContextPaths, candidates };
  }

  private async verifyExactRemote(
    bindingDigest: string,
    iri: string,
    target: FieldComponent,
    signal: AbortSignal,
    remainingMs: number,
  ): Promise<AuthorityTerm | null> {
    const cacheKey = JSON.stringify([bindingDigest, iri]);
    const now = this.now();
    const cached = this.verificationCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      // Refresh LRU ordering.
      this.verificationCache.delete(cacheKey);
      this.verificationCache.set(cacheKey, cached);
      return cached.term;
    }
    if (cached) {
      this.verificationCache.delete(cacheKey);
    }

    const lookup = this.exactLookup;
    const limiter = this.limiter;
    if (!lookup || !limiter) return null;

    const epochBefore = this.contextEpoch;
    const artifactBefore = this.artifactEpoch;
    try {
      const answer = await limiter.run(signal, () => lookup(iri, target, signal, remainingMs));
      if (
        this.disposed ||
        signal.aborted ||
        this.contextEpoch !== epochBefore ||
        this.artifactEpoch !== artifactBefore
      ) {
        return null;
      }
      const trusted =
        answer && answer.iri === iri && typeof answer.label === 'string' && answer.label.trim().length > 0
          ? {
              iri: answer.iri,
              label: answer.label.trim(),
              ...(sanitizeLinks(answer.links) ? { links: sanitizeLinks(answer.links) } : {}),
            }
          : null;

      const ttl = trusted
        ? isFullyPinnedConstraint(target.controlledInfo)
          ? PINNED_CACHE_TTL_MS
          : FLOATING_CACHE_TTL_MS
        : NEGATIVE_CACHE_TTL_MS;
      this.storeCacheEntry(cacheKey, { term: trusted, expiresAt: this.now() + ttl });
      return trusted;
    } catch {
      // Never cache aborts or transient errors; fail closed and silently.
      return null;
    }
  }

  private storeCacheEntry(key: string, entry: VerificationCacheEntry): void {
    if (this.verificationCache.has(key)) {
      this.verificationCache.delete(key);
    } else if (this.verificationCache.size >= MAX_VERIFICATION_CACHE_ENTRIES) {
      const oldest = this.verificationCache.keys().next();
      if (!oldest.done) {
        this.verificationCache.delete(oldest.value);
      }
    }
    this.verificationCache.set(key, entry);
  }

  private abortActive(): void {
    for (const controller of [...this.activeControllers]) {
      controller.abort();
    }
    this.activeControllers.clear();
    this.limiter?.cancelAll();
  }
}
