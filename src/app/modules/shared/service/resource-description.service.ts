import { DestroyRef, inject, Injectable, InjectionToken, NgZone, signal, untracked } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { HttpClient, HttpErrorResponse, HttpHeaders, HttpParams } from '@angular/common/http';
import { Subscription } from 'rxjs';
import { first, timeout } from 'rxjs/operators';
import { GlobalSettingsContextService } from './global-settings-context.service';
import {
  BatchResourceDescriptionResponse,
  BatchResourceRevalidationItem,
  BatchResourceRevalidationRequest,
  ConstraintLinks,
  ConstraintReference,
  RESOURCE_REVISION_ACCEPT,
  RESOURCE_REVISION_MEDIA_TYPE,
  ResourceDescription,
  canonicalReferenceKey,
  isPinnedConstraintReference,
  isRevisionToken,
  landingLink,
  normalizeConstraintReference,
  readSourceRevisions,
  referenceKeyAcronym,
  sanitizeResourceDescription,
  sourceReference,
  termReference,
} from '../models/terminology-resource';
import { SpecTermSource } from '../util/field-spec';
import { ControlledInfo } from '../models/info/controlled-info.model';

/**
 * Tuning parameters for {@link ResourceDescriptionService}. Exposed internally via DI so tests can
 * exercise small cache/batch/TTL bounds deterministically without altering the public embed API.
 */
export interface ResourceDescriptionConfig {
  readonly maxBatchSize: number;
  readonly maxConcurrentRequests: number;
  readonly batchWindowMs: number;
  readonly requestTimeoutMs: number;
  readonly maxCacheEntries: number;
  readonly maxNegativeEntries: number;
  readonly maxInFlightEntries: number;
  /**
   * Finite TTL for pinned releases from a server without the revision extension. Pinned snapshot
   * content is immutable, but public link templates (`resource_presentation_v1`) and access rules
   * are mutable metadata, and such a server reports no revision of either. Revalidate conservatively.
   */
  readonly pinnedTtlMs: number;
  /** Shorter TTL for floating aliases (`latest` / omitted version), which move on ingest refresh. */
  readonly latestTtlMs: number;
  /**
   * Lifetime of a description that carries a validator and its source's revision while the server
   * reports source revisions. A change of the source refreshes it before this lifetime ends; the
   * lifetime only bounds what a missed signal can cost, and its expiry costs one conditional request.
   */
  readonly validatedTtlMs: number;
  /**
   * Interval at which a visible editor asks whether the sources it shows have changed, and the
   * starting interval of the expiry sweep against a server without revision signals.
   */
  readonly revisionPollMs: number;
  /** Longest interval the poll backs off to after failures, and the sweep after quiet rounds. */
  readonly maxRevisionPollMs: number;
  readonly transientErrorTtlMs: number;
  readonly authErrorTtlMs: number;
  readonly permanentErrorTtlMs: number;
  readonly unpinnedNotFoundTtlMs: number;
  readonly evictionCooldownMs: number;
}

export const DEFAULT_RESOURCE_DESCRIPTION_CONFIG: ResourceDescriptionConfig = {
  maxBatchSize: 100,
  maxConcurrentRequests: 4,
  batchWindowMs: 10,
  requestTimeoutMs: 30_000,
  maxCacheEntries: 1000,
  maxNegativeEntries: 1000,
  maxInFlightEntries: 1000,
  pinnedTtlMs: 5 * 60_000,
  latestTtlMs: 60_000,
  validatedTtlMs: 15 * 60_000,
  revisionPollMs: 60_000,
  maxRevisionPollMs: 15 * 60_000,
  transientErrorTtlMs: 15_000,
  authErrorTtlMs: 60_000,
  permanentErrorTtlMs: 5 * 60_000,
  unpinnedNotFoundTtlMs: 30_000,
  evictionCooldownMs: 30_000,
};

export const RESOURCE_DESCRIPTION_CONFIG = new InjectionToken<Partial<ResourceDescriptionConfig>>(
  'RESOURCE_DESCRIPTION_CONFIG',
);

export const RESOURCE_DESCRIPTION_ACCESS_CONTEXT = new InjectionToken<() => string | null>(
  'RESOURCE_DESCRIPTION_ACCESS_CONTEXT',
);

interface CacheEntry {
  readonly description: ResourceDescription;
  readonly serialized: string;
  readonly isPinned: boolean;
  /** When the server last delivered or confirmed this description. */
  readonly validatedAt: number;
  /** Validator the server issued for this description of this reference, if any. */
  readonly validator: string | null;
  /** Source acronym of the requested reference. */
  readonly acronym: string;
  /** Revision of that source the description was resolved under, if the server reported one. */
  readonly sourceRevision: string | null;
}

interface PendingLookup {
  readonly refKey: string;
  readonly ref: ConstraintReference;
  readonly isPinned: boolean;
}

interface ActiveRequest {
  readonly subscription: Subscription;
  readonly keys: readonly string[];
}

interface SentLookup {
  readonly item: PendingLookup;
  /** The entry whose validator the request carried, restored when the server confirms it unchanged. */
  readonly held: CacheEntry | null;
}

/** The latest revision seen for one source, and the sequence number of the request that reported it. */
interface KnownRevision {
  readonly revision: string;
  readonly seq: number;
}

type BatchCapability = 'unknown' | 'supported' | 'unsupported';
type RevisionCapability = 'unknown' | 'supported' | 'unsupported';

/** Most sources one revision poll names, as the server bounds it. */
const MAX_POLLED_SOURCES = 100;

const normalizeBaseUrl = (value: string | null | undefined): string | null => {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.endsWith('/') ? trimmed : trimmed + '/';
};

const httpStatusOf = (error: unknown): number => {
  if (error instanceof HttpErrorResponse) return error.status;
  if (error && typeof error === 'object' && 'status' in error) {
    const status = (error as { status?: unknown }).status;
    if (typeof status === 'number') return status;
  }
  return 0;
};

const isLegacyMissingBatchRoute = (status: number): boolean => status === 404 || status === 405 || status === 501;
const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const isAuthFailure = (status: number): boolean => status === 401 || status === 403;

/**
 * Editor-scoped batched read-through resolver for existing controlled-term link slots.
 *
 * Keeps all state strictly per editor instance (never global), isolated by deployment base URL,
 * access context, reference kind, canonical source identity, resource IRI, and release identity.
 * Coalesces visible misses in a bounded leading-edge window, chunks to at most 100 references per
 * `POST /resources/describe` request with bounded concurrency, and falls back to bounded
 * deduplicated `POST /resources/description` calls only when an older server lacks the batch route
 * (never on 401/403 authorization failures).
 *
 * Revision signals. Every batch request lists the revision extension in `Accept`, and its body is
 * the plain one, so an older server answers it as before. A server with the extension returns a
 * validator with each description and the revision of each source. From then on, a description that
 * is due is revalidated with the validator held for it: the server resolves the reference again under
 * current rules and access, and answers `unchanged` instead of the description when nothing changed.
 * While the editor is visible it polls `GET /resources/revision` for the sources it shows, which the
 * browser cache answers from a 304 when nothing changed. A source whose revision moved makes every
 * description from it due at once, so visible links follow an ingest, a corrected link or a
 * withdrawn source within one poll. A server without the extension keeps the conservative finite TTLs
 * (shorter for floating `latest` than pinned releases), and an expiry sweep with a backing-off
 * interval keeps a quiet editor from showing expired links indefinitely. A failed lookup is asked again
 * from the same background timer once its pause ends, even when the editor holds no description yet.
 * Host, access-context and editor teardown transitions invalidate everything, validators included,
 * immediately.
 */
@Injectable({ providedIn: 'root' })
export class ResourceDescriptionService {
  private readonly http = inject(HttpClient, { optional: true });
  private readonly settings = inject(GlobalSettingsContextService);
  private readonly destroyRef = inject(DestroyRef, { optional: true });
  private readonly accessContextSupplier = inject(RESOURCE_DESCRIPTION_ACCESS_CONTEXT, { optional: true });
  private readonly document = inject(DOCUMENT, { optional: true });
  private readonly zone = inject(NgZone, { optional: true });
  private readonly config: ResourceDescriptionConfig = {
    ...DEFAULT_RESOURCE_DESCRIPTION_CONFIG,
    ...(inject(RESOURCE_DESCRIPTION_CONFIG, { optional: true }) ?? {}),
  };

  private readonly cache = new Map<string, CacheEntry>();
  private readonly negativeCache = new Map<string, number>();
  private readonly evictionCooldown = new Map<string, number>();
  private readonly pending = new Map<string, PendingLookup>();
  private readonly inFlightKeys = new Set<string>();
  private readonly activeRequests = new Set<ActiveRequest>();
  private readonly cacheVersion = signal(0);

  private activeContextKey: string | null = null;
  private activeBaseUrl: string | null = null;
  private batchCapability: BatchCapability = 'unknown';
  private batchLimit = 100;
  private accessRetryAt = 0;
  private contextEpoch = 0;
  private requestEpoch = 0;
  private keySeq = 0;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private evictionsInWindow = 0;
  private evictionWindowResetAt = 0;
  private capacitySaturatedUntil = 0;
  private draining = false;
  private drainRequested = false;
  private destroyed = false;

  // Revision state. It belongs to one deployment and access context and is reset with the cache.
  private readonly sourceRevisions = new Map<string, KnownRevision>();
  private revisionCapability: RevisionCapability = 'unknown';
  private signalCapability: RevisionCapability = 'unknown';
  private revisionSeq = 0;
  private heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
  private pollSubscription: Subscription | null = null;
  private lastPollAt = 0;
  private pollFailures = 0;
  private quietSweeps = 0;
  private changedSinceSweep = false;
  /** Whether a view must repeat a cancelled or deferred lookup when the page becomes visible. */
  private interruptedByHiding = false;
  private readonly onVisibilityChange = (): void => this.zoned(() => this.visibilityChanged());

  constructor() {
    this.destroyRef?.onDestroy(() => this.dispose());
    const doc = this.document;
    if (doc && typeof doc.addEventListener === 'function') {
      this.outsideZone(() => doc.addEventListener('visibilitychange', this.onVisibilityChange));
    }
  }

  describe(ref: ConstraintReference | null): ResourceDescription | null {
    if (this.destroyed || !this.http) return null;
    this.syncContext();
    if (!this.activeBaseUrl) return null;

    // Subscribe OnPush templates to reactive cache updates without cloning Maps on every write.
    this.cacheVersion();

    const normalized = normalizeConstraintReference(ref);
    if (!normalized) return null;

    const refKey = canonicalReferenceKey(normalized);
    const isPinned = isPinnedConstraintReference(normalized);
    const now = Date.now();

    const cached = this.cache.get(refKey);
    if (cached !== undefined) {
      this.touchLru(refKey, cached);
      if (this.isDue(cached, now)) {
        this.enqueueMiss(refKey, normalized, isPinned, now);
      }
      this.ensureHeartbeat();
      return cached.description;
    }

    this.enqueueMiss(refKey, normalized, isPinned, now);
    return null;
  }

  sourceLink(source: SpecTermSource): string | null {
    return (
      landingLink(source.links)?.landingPage ??
      landingLink(this.describe(sourceReference(source))?.links)?.landingPage ??
      null
    );
  }

  termLink(controlled: ControlledInfo, iri: string | null | undefined): ConstraintLinks | null {
    const matches = controlled.classes.filter((entry) => entry.uri === iri);
    return (
      (matches.length === 1 ? landingLink(matches[0].links) : null) ??
      landingLink(this.describe(termReference(controlled, iri))?.links)
    );
  }

  /** Detects host deployment or access-context changes and invalidates prior state immediately. */
  syncContext(): void {
    if (this.destroyed) return;
    const baseUrl = normalizeBaseUrl(this.settings.terminologyBaseUrl);
    const access = this.currentAccessContext();
    const nextContextKey = baseUrl === null ? null : JSON.stringify([baseUrl, access]);
    if (nextContextKey === this.activeContextKey) return;

    const hadCached = this.cache.size > 0;
    this.contextEpoch++;
    this.requestEpoch++;
    this.cancelTimersAndRequests();
    this.cache.clear();
    this.negativeCache.clear();
    this.evictionCooldown.clear();
    this.evictionsInWindow = 0;
    this.evictionWindowResetAt = 0;
    this.capacitySaturatedUntil = 0;
    this.batchCapability = 'unknown';
    this.batchLimit = 100;
    this.accessRetryAt = 0;
    this.resetRevisionState();
    this.activeContextKey = nextContextKey;
    this.activeBaseUrl = baseUrl;
    if (hadCached) {
      this.bumpVersion();
    }
  }

  /**
   * Cancels queued and in-flight requests from a superseded editor artifact view while preserving
   * still-valid cached descriptions belonging to the same deployment and access context.
   */
  cancelPending(): void {
    if (this.destroyed) return;
    this.requestEpoch++;
    this.cancelTimersAndRequests();
  }

  /** Clears all cached entries, capability state, and pending requests for the current editor. */
  invalidate(): void {
    if (this.destroyed) return;
    const hadCached = this.cache.size > 0;
    this.contextEpoch++;
    this.requestEpoch++;
    this.cancelTimersAndRequests();
    this.cache.clear();
    this.negativeCache.clear();
    this.evictionCooldown.clear();
    this.evictionsInWindow = 0;
    this.evictionWindowResetAt = 0;
    this.capacitySaturatedUntil = 0;
    this.batchCapability = 'unknown';
    this.batchLimit = 100;
    this.accessRetryAt = 0;
    this.resetRevisionState();
    if (hadCached) {
      this.bumpVersion();
    }
  }

  /** Immediately dispatches currently queued misses (useful for deterministic coordinator tests). */
  flush(): void {
    if (this.destroyed) return;
    this.syncContext();
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    this.drainQueue();
  }

  /** Idempotent teardown invoked on editor destruction. */
  dispose(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.contextEpoch++;
    this.requestEpoch++;
    this.cancelTimersAndRequests();
    this.cache.clear();
    this.negativeCache.clear();
    this.evictionCooldown.clear();
    this.resetRevisionState();
    this.activeContextKey = null;
    this.activeBaseUrl = null;
    const doc = this.document;
    if (doc && typeof doc.removeEventListener === 'function') {
      doc.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
  }

  private currentAccessContext(): string {
    const raw = this.accessContextSupplier?.() ?? this.settings.accessContext;
    return typeof raw === 'string' && raw.length > 0 ? raw : 'anonymous';
  }

  private enqueueMiss(refKey: string, ref: ConstraintReference, isPinned: boolean, now: number): void {
    if (!this.isVisible()) {
      this.interruptedByHiding = true;
      return;
    }
    const negativeExpiry = this.negativeCache.get(refKey);
    if (negativeExpiry !== undefined) {
      if (negativeExpiry > now) return;
      this.negativeCache.delete(refKey);
    }

    const evictedExpiry = this.evictionCooldown.get(refKey);
    if (evictedExpiry !== undefined) {
      if (evictedExpiry > now) return;
      this.evictionCooldown.delete(refKey);
    }

    if (now < this.accessRetryAt || now < this.capacitySaturatedUntil) return;
    if (this.inFlightKeys.has(refKey) || this.pending.has(refKey)) return;
    if (this.pending.size + this.inFlightKeys.size >= this.config.maxInFlightEntries) return;

    this.pending.set(refKey, { refKey, ref, isPinned });
    this.scheduleFlush();
  }

  private scheduleFlush(): void {
    if (this.flushTimer !== null || this.destroyed) return;
    // Fixed leading-edge window: never reset when more misses arrive in the same render pass.
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      if (this.destroyed) return;
      this.syncContextFromTimer();
      this.drainQueue();
    }, this.config.batchWindowMs);
  }

  /**
   * Syncs the context outside a render. A change drops queued, failed and refused lookups, which no
   * view would repeat by itself, so views are told to ask again even when nothing was cached.
   */
  private syncContextFromTimer(): void {
    const previousContextKey = this.activeContextKey;
    this.syncContext();
    if (this.activeContextKey !== previousContextKey) this.bumpVersion();
  }

  private drainQueue(): void {
    if (this.draining) {
      this.drainRequested = true;
      return;
    }
    this.draining = true;
    try {
      do {
        this.drainRequested = false;
        if (this.destroyed || !this.http || !this.activeBaseUrl) return;
        while (this.pending.size > 0 && this.activeRequests.size < this.config.maxConcurrentRequests) {
          // Probe batch support with a single request first so an older server never receives a burst
          // of concurrent 404s before falling back to the single-resource endpoint.
          if (this.batchCapability === 'unknown' && this.activeRequests.size > 0) {
            break;
          }
          if (this.batchCapability === 'unsupported') {
            const next = this.takePending(1);
            if (next.length === 0) break;
            this.sendSingleFallback(next[0]);
          } else {
            const chunk = this.takePending(Math.min(this.batchLimit, this.config.maxBatchSize));
            if (chunk.length === 0) break;
            this.sendBatch(chunk);
          }
        }
      } while (this.drainRequested && !this.destroyed);
    } finally {
      this.draining = false;
    }
  }

  private takePending(limit: number): PendingLookup[] {
    const taken: PendingLookup[] = [];
    for (const [key, item] of this.pending) {
      if (taken.length >= limit) break;
      this.pending.delete(key);
      if (this.inFlightKeys.has(key)) continue;
      this.inFlightKeys.add(key);
      taken.push(item);
    }
    return taken;
  }

  private sendBatch(chunk: PendingLookup[]): void {
    if (!this.http || !this.activeBaseUrl) return;
    const contextEpoch = this.contextEpoch;
    const requestEpoch = this.requestEpoch;
    const baseUrl = this.activeBaseUrl;
    const byCorrelationKey = new Map<string, SentLookup>();
    let conditional = false;
    const requestItems: BatchResourceRevalidationItem[] = chunk.map((item) => {
      const correlationKey = `r${++this.keySeq}`;
      // Validators are sent only to a server that issued them, and only from this context's cache.
      const held = this.revisionCapability === 'supported' ? (this.cache.get(item.refKey) ?? null) : null;
      if (held?.validator) {
        conditional = true;
        byCorrelationKey.set(correlationKey, { item, held });
        return { key: correlationKey, reference: item.ref, ifNoneMatch: held.validator };
      }
      byCorrelationKey.set(correlationKey, { item, held: null });
      return { key: correlationKey, reference: item.ref };
    });
    const body: BatchResourceRevalidationRequest = { items: requestItems };
    // The plain request body is what an older server accepts; only a revalidation needs the extension.
    const headers = new HttpHeaders(
      conditional
        ? { Accept: RESOURCE_REVISION_ACCEPT, 'Content-Type': RESOURCE_REVISION_MEDIA_TYPE }
        : { Accept: RESOURCE_REVISION_ACCEPT },
    );
    const seq = ++this.revisionSeq;
    const trackedKeys = chunk.map((item) => item.refKey);
    let settled = false;
    let activeHandle: ActiveRequest | null = null;

    const release = (): void => {
      if (activeHandle !== null) {
        this.activeRequests.delete(activeHandle);
        activeHandle.subscription.unsubscribe();
      }
      if (contextEpoch === this.contextEpoch && requestEpoch === this.requestEpoch) {
        for (const key of trackedKeys) {
          this.inFlightKeys.delete(key);
        }
      }
    };

    const subscription = this.http
      .post<unknown>(baseUrl + 'resources/describe', body, { headers })
      .pipe(first(), timeout(this.config.requestTimeoutMs))
      .subscribe({
        next: (response) => {
          if (settled) return;
          settled = true;
          release();
          if (this.destroyed || contextEpoch !== this.contextEpoch || requestEpoch !== this.requestEpoch) return;
          this.handleBatchResponse(response, byCorrelationKey, chunk, seq);
          this.drainQueue();
        },
        error: (error) => {
          if (settled) return;
          settled = true;
          release();
          if (this.destroyed || contextEpoch !== this.contextEpoch || requestEpoch !== this.requestEpoch) return;
          this.handleBatchError(error, chunk, conditional);
          this.drainQueue();
        },
      });

    if (!settled) {
      activeHandle = { subscription, keys: trackedKeys };
      this.activeRequests.add(activeHandle);
    }
  }

  private handleBatchResponse(
    rawResponse: unknown,
    byCorrelationKey: Map<string, SentLookup>,
    chunk: PendingLookup[],
    seq: number,
  ): void {
    const now = Date.now();
    if (
      !rawResponse ||
      typeof rawResponse !== 'object' ||
      Array.isArray(rawResponse) ||
      !Array.isArray((rawResponse as { results?: unknown }).results)
    ) {
      for (const item of chunk) {
        this.recordNegative(item.refKey, now + this.config.transientErrorTtlMs, now);
      }
      return;
    }

    this.batchCapability = 'supported';
    const results = (rawResponse as BatchResourceDescriptionResponse).results;
    // The most recent answer decides whether the server has the extension, so a server upgraded or
    // replaced during a session is followed in both directions.
    const reported = readSourceRevisions(
      (rawResponse as { sources?: unknown }).sources,
      new Set(chunk.map((item) => item.ref.sourceAcronym)),
    );
    const extended = reported !== null;
    this.revisionCapability = extended ? 'supported' : 'unsupported';
    let changed = false;
    // Revisions are applied before items, so a negative entry this answer records is not cleared by it.
    for (const [acronym, revision] of reported ?? []) {
      if (this.observeRevision(acronym, revision, seq)) changed = true;
    }
    const seenKeys = new Set<string>();
    const duplicateKeys = new Set<string>();
    const validEntries = new Map<string, unknown>();

    for (const entry of results) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const key = (entry as { key?: unknown }).key;
      if (typeof key !== 'string' || !byCorrelationKey.has(key)) continue;
      if (seenKeys.has(key)) {
        duplicateKeys.add(key);
        validEntries.delete(key);
      } else {
        seenKeys.add(key);
        validEntries.set(key, entry);
      }
    }

    for (const duplicateKey of duplicateKeys) {
      const sent = byCorrelationKey.get(duplicateKey);
      if (sent) {
        this.recordNegative(sent.item.refKey, now + this.config.transientErrorTtlMs, now);
      }
    }

    for (const [correlationKey, rawEntry] of validEntries) {
      const sent = byCorrelationKey.get(correlationKey);
      if (!sent) continue;
      const { item, held } = sent;
      const entry = rawEntry as Record<string, unknown>;
      const hasDescription = entry['description'] !== undefined && entry['description'] !== null;
      const hasError = entry['error'] !== undefined && entry['error'] !== null;
      const unchangedValue = entry['unchanged'];
      const unchanged = extended && unchangedValue === true;
      const malformedUnchanged =
        unchangedValue !== undefined && unchangedValue !== null && unchangedValue !== false && !unchanged;

      if (malformedUnchanged || [hasDescription, hasError, unchanged].filter(Boolean).length !== 1) {
        this.recordNegative(item.refKey, now + this.config.transientErrorTtlMs, now);
        continue;
      }

      const sourceRevision = reported?.get(item.ref.sourceAcronym) ?? null;
      if (unchanged) {
        // A server may only confirm the validator it was sent. Anything else is a broken answer: the
        // validator is dropped, so the reference is asked for in full after a short pause.
        if (held === null || held.validator === null || entry['validator'] !== held.validator) {
          this.dropValidator(item.refKey);
          this.recordNegative(item.refKey, now + this.config.transientErrorTtlMs, now);
          continue;
        }
        if (this.storeEntry(item.refKey, { ...held, validatedAt: now, sourceRevision }, now)) {
          changed = true;
        }
        continue;
      }

      if (hasDescription) {
        const sanitized = sanitizeResourceDescription(entry['description'], item.ref);
        if (!sanitized) {
          this.recordNegative(item.refKey, now + this.config.transientErrorTtlMs, now);
          continue;
        }
        const validator = extended && isRevisionToken(entry['validator']) ? entry['validator'] : null;
        if (this.storePositive(item, sanitized, now, validator, sourceRevision)) {
          changed = true;
        }
      } else {
        const errObj = entry['error'] as { statusCode?: unknown };
        const status = typeof errObj?.statusCode === 'number' ? errObj.statusCode : 500;
        if (this.applyItemError(item, status, now)) {
          changed = true;
        }
      }
    }

    // Missing keys in a partial response get short negative cooldowns without discarding sibling results.
    for (const [correlationKey, sent] of byCorrelationKey) {
      if (!seenKeys.has(correlationKey)) {
        this.recordNegative(sent.item.refKey, now + this.config.transientErrorTtlMs, now);
      }
    }

    if (changed) {
      this.changedSinceSweep = true;
      this.bumpVersion();
    }
    this.ensureHeartbeat();
  }

  private denyAccess(now: number): void {
    // A concurrent success must never restore links after the session was refused.
    this.invalidate();
    this.accessRetryAt = now + this.config.authErrorTtlMs;
    // One check after the pause shows the links again if access was restored meanwhile.
    this.ensureHeartbeat();
  }

  private handleBatchError(error: unknown, chunk: PendingLookup[], conditional: boolean): void {
    const now = Date.now();
    const status = httpStatusOf(error);

    if (isAuthFailure(status)) {
      this.denyAccess(now);
      return;
    }
    // Even a valid item count can exceed the server byte budget. Split only on 413.
    if (status === 413 && chunk.length > 1) {
      this.batchLimit = Math.min(this.batchLimit, Math.ceil(chunk.length / 2));
      this.requeueAtFront(chunk);
      return;
    }
    // A server without the extension refuses its content type. The same items are asked again in
    // the plain form, which every server accepts.
    if (status === 415 && conditional) {
      this.revisionCapability = 'unsupported';
      this.requeueAtFront(chunk);
      return;
    }
    if (isLegacyMissingBatchRoute(status)) {
      this.batchCapability = 'unsupported';
      this.requeueAtFront(chunk);
      return;
    }

    const ttl = status === 400 ? this.config.permanentErrorTtlMs : this.config.transientErrorTtlMs;
    for (const item of chunk) {
      this.recordNegative(item.refKey, now + ttl, now);
    }
  }

  private sendSingleFallback(item: PendingLookup): void {
    if (!this.http || !this.activeBaseUrl) return;
    const contextEpoch = this.contextEpoch;
    const requestEpoch = this.requestEpoch;
    const baseUrl = this.activeBaseUrl;
    const trackedKeys = [item.refKey];
    let settled = false;
    let activeHandle: ActiveRequest | null = null;

    const release = (): void => {
      if (activeHandle !== null) {
        this.activeRequests.delete(activeHandle);
        activeHandle.subscription.unsubscribe();
      }
      if (contextEpoch === this.contextEpoch && requestEpoch === this.requestEpoch) {
        this.inFlightKeys.delete(item.refKey);
      }
    };

    const subscription = this.http
      .post<ResourceDescription>(baseUrl + 'resources/description', item.ref)
      .pipe(first(), timeout(this.config.requestTimeoutMs))
      .subscribe({
        next: (rawDescription) => {
          if (settled) return;
          settled = true;
          release();
          if (this.destroyed || contextEpoch !== this.contextEpoch || requestEpoch !== this.requestEpoch) return;
          const now = Date.now();
          const sanitized = sanitizeResourceDescription(rawDescription, item.ref);
          if (!sanitized) {
            this.recordNegative(item.refKey, now + this.config.transientErrorTtlMs, now);
          } else if (this.storePositive(item, sanitized, now, null, null)) {
            this.changedSinceSweep = true;
            this.bumpVersion();
          }
          this.drainQueue();
        },
        error: (error) => {
          if (settled) return;
          settled = true;
          release();
          if (this.destroyed || contextEpoch !== this.contextEpoch || requestEpoch !== this.requestEpoch) return;
          const now = Date.now();
          const status = httpStatusOf(error);
          if (isAuthFailure(status)) {
            this.denyAccess(now);
            return;
          }
          if (this.applyItemError(item, status, now)) {
            this.changedSinceSweep = true;
            this.bumpVersion();
          }
          this.drainQueue();
        },
      });

    if (!settled) {
      activeHandle = { subscription, keys: trackedKeys };
      this.activeRequests.add(activeHandle);
    }
  }

  private requeueAtFront(items: PendingLookup[]): void {
    const existing = [...this.pending.entries()];
    this.pending.clear();
    for (const item of items) {
      if (
        !this.inFlightKeys.has(item.refKey) &&
        this.pending.size + this.inFlightKeys.size < this.config.maxInFlightEntries
      ) {
        this.pending.set(item.refKey, item);
      }
    }
    for (const [key, item] of existing) {
      if (!this.pending.has(key) && this.pending.size + this.inFlightKeys.size < this.config.maxInFlightEntries) {
        this.pending.set(key, item);
      }
    }
  }

  private storePositive(
    item: PendingLookup,
    description: ResourceDescription,
    now: number,
    validator: string | null,
    sourceRevision: string | null,
  ): boolean {
    return this.storeEntry(
      item.refKey,
      {
        description,
        serialized: JSON.stringify(description),
        isPinned: item.isPinned,
        validatedAt: now,
        validator,
        acronym: item.ref.sourceAcronym,
        sourceRevision,
      },
      now,
    );
  }

  /** Stores an entry and reports whether what the editor shows for it changed. */
  private storeEntry(refKey: string, nextEntry: CacheEntry, now: number): boolean {
    this.negativeCache.delete(refKey);
    this.evictionCooldown.delete(refKey);
    const serialized = nextEntry.serialized;
    const previous = this.cache.get(refKey);

    if (previous !== undefined) {
      this.cache.delete(refKey);
      this.cache.set(refKey, nextEntry);
      return previous.serialized !== serialized;
    }

    if (this.cache.size >= this.config.maxCacheEntries) {
      this.evictOldestPositive(now);
    }
    this.cache.set(refKey, nextEntry);
    return true;
  }

  private evictOldestPositive(now: number): void {
    const oldest = this.cache.keys().next();
    if (oldest.done) return;
    const evictedKey = oldest.value;
    this.cache.delete(evictedKey);

    if (now >= this.evictionWindowResetAt) {
      this.evictionsInWindow = 0;
      this.evictionWindowResetAt = now + this.config.evictionCooldownMs;
    }
    this.evictionsInWindow++;
    this.recordBoundedExpiry(this.evictionCooldown, evictedKey, now + this.config.evictionCooldownMs, now);

    // If a single render burst evicts more than the cache's own capacity, suppress automatic new
    // fetches for the cooldown window so a view exceeding capacity settles instead of looping.
    if (this.evictionsInWindow > this.config.maxCacheEntries) {
      this.capacitySaturatedUntil = now + this.config.evictionCooldownMs;
    }
  }

  private applyItemError(item: PendingLookup, status: number, now: number): boolean {
    let changed = false;
    if (isAuthFailure(status)) {
      if (this.cache.delete(item.refKey)) changed = true;
      this.recordNegative(item.refKey, now + this.config.authErrorTtlMs, now);
      return changed;
    }
    if (status === 404) {
      if (this.cache.delete(item.refKey)) changed = true;
      const ttl = item.isPinned ? this.config.permanentErrorTtlMs : this.config.unpinnedNotFoundTtlMs;
      this.recordNegative(item.refKey, now + ttl, now);
      return changed;
    }
    if (status === 400) {
      if (this.cache.delete(item.refKey)) changed = true;
      this.recordNegative(item.refKey, now + this.config.permanentErrorTtlMs, now);
      return changed;
    }
    this.recordNegative(item.refKey, now + this.config.transientErrorTtlMs, now);
    return false;
  }

  private recordNegative(refKey: string, expiry: number, now: number): void {
    this.recordBoundedExpiry(this.negativeCache, refKey, expiry, now);
    // A failure changes nothing a view shows, so only the timer can bring the view to ask again.
    this.ensureHeartbeat();
  }

  private recordBoundedExpiry(target: Map<string, number>, key: string, expiry: number, now: number): void {
    if (target.has(key)) {
      target.delete(key);
    } else if (target.size >= this.config.maxNegativeEntries) {
      for (const [candidate, candidateExpiry] of target) {
        if (candidateExpiry <= now) {
          target.delete(candidate);
        }
      }
      while (target.size >= this.config.maxNegativeEntries) {
        const oldest = target.keys().next();
        if (oldest.done) break;
        target.delete(oldest.value);
      }
    }
    target.set(key, expiry);
  }

  private touchLru(refKey: string, entry: CacheEntry): void {
    this.cache.delete(refKey);
    this.cache.set(refKey, entry);
  }

  private cancelTimersAndRequests(): void {
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.heartbeatTimer !== null) {
      clearTimeout(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.pollSubscription !== null) {
      this.pollSubscription.unsubscribe();
      this.pollSubscription = null;
    }
    for (const active of [...this.activeRequests]) {
      active.subscription.unsubscribe();
    }
    this.activeRequests.clear();
    this.inFlightKeys.clear();
    this.pending.clear();
  }

  private bumpVersion(): void {
    // A template that calls describe() can be the first to notice a context change. Angular refuses a
    // tracked signal write there, and other views still have to drop the previous context's links.
    untracked(() => this.cacheVersion.update((v) => v + 1));
  }

  /** Whether a held description must be confirmed or fetched again before it is trusted further. */
  private isDue(entry: CacheEntry, now: number): boolean {
    if (now >= entry.validatedAt + this.lifetimeOf(entry)) return true;
    if (entry.sourceRevision === null) return false;
    const known = this.sourceRevisions.get(entry.acronym);
    return known !== undefined && known.revision !== entry.sourceRevision;
  }

  private lifetimeOf(entry: CacheEntry): number {
    if (entry.validator !== null && entry.sourceRevision !== null && this.usesRevisionSignal()) {
      return this.config.validatedTtlMs;
    }
    return entry.isPinned ? this.config.pinnedTtlMs : this.config.latestTtlMs;
  }

  /** Whether source revisions are reported and polled, so a change can reach the editor before expiry. */
  private usesRevisionSignal(): boolean {
    return this.revisionCapability === 'supported' && this.signalCapability !== 'unsupported';
  }

  /**
   * Records a revision a server reported for a source. An answer to a request sent before the one
   * that reported the known revision never replaces it: a batch that was in flight while an ingest
   * moved `latest` cannot hide the move. Returns whether a known revision changed.
   */
  private observeRevision(acronym: string, revision: string, seq: number): boolean {
    const known = this.sourceRevisions.get(acronym);
    if (known !== undefined && known.seq > seq) return false;
    this.sourceRevisions.set(acronym, { revision, seq });
    if (known === undefined || known.revision === revision) return false;
    // A source that changed may now hold a release or term that was missing, so its failures are
    // asked again rather than waiting out their cooldowns.
    for (const key of [...this.negativeCache.keys()]) {
      if (referenceKeyAcronym(key) === acronym) this.negativeCache.delete(key);
    }
    return true;
  }

  private dropValidator(refKey: string): void {
    const entry = this.cache.get(refKey);
    if (entry?.validator) this.cache.set(refKey, { ...entry, validator: null, sourceRevision: null });
  }

  private resetRevisionState(): void {
    this.sourceRevisions.clear();
    this.revisionCapability = 'unknown';
    this.signalCapability = 'unknown';
    this.lastPollAt = 0;
    this.pollFailures = 0;
    this.quietSweeps = 0;
    this.changedSinceSweep = false;
  }

  private isVisible(): boolean {
    return this.document?.visibilityState !== 'hidden';
  }

  private canWorkInBackground(): boolean {
    return !this.destroyed && this.http !== null && this.activeBaseUrl !== null && this.isVisible();
  }

  private zoned(work: () => void): void {
    if (this.zone) this.zone.run(work);
    else work();
  }

  // A pending timer inside the Angular zone would keep the application from becoming stable for as
  // long as the editor is open, so background timers and listeners are registered outside it.
  private outsideZone(work: () => void): void {
    if (this.zone) this.zone.runOutsideAngular(work);
    else work();
  }

  /**
   * Arms the single background timer while a visible editor holds anything. Each beat polls source
   * revisions where the server reports them, and otherwise sweeps for expired entries with an interval
   * that doubles after every round that changed nothing.
   */
  private ensureHeartbeat(): void {
    if (this.heartbeatTimer !== null || !this.canWorkInBackground()) return;
    if (this.cache.size === 0 && this.negativeCache.size === 0 && this.accessRetryAt === 0) return;
    const exponent = Math.min(this.usesRevisionSignal() ? this.pollFailures : this.quietSweeps, 16);
    const delay = Math.min(this.config.maxRevisionPollMs, this.config.revisionPollMs * 2 ** exponent);
    this.outsideZone(() => {
      this.heartbeatTimer = setTimeout(() => this.zoned(() => this.beat()), delay);
    });
  }

  private beat(): void {
    this.heartbeatTimer = null;
    if (!this.canWorkInBackground()) return;
    this.syncContextFromTimer();
    if (!this.canWorkInBackground()) return;
    const now = Date.now();
    if (this.usesRevisionSignal()) {
      this.pollRevisions(now);
    } else {
      this.quietSweeps = this.changedSinceSweep ? 0 : this.quietSweeps + 1;
    }
    this.changedSinceSweep = false;
    // Visible components describe again on a version change; only entries that are due send anything.
    if (this.hasDueWork(now)) this.bumpVersion();
    this.ensureHeartbeat();
  }

  private hasDueWork(now: number): boolean {
    if (this.accessRetryAt !== 0 && now >= this.accessRetryAt) {
      this.accessRetryAt = 0;
      return true;
    }
    let due = false;
    for (const [key, expiry] of [...this.negativeCache]) {
      if (expiry <= now) {
        this.negativeCache.delete(key);
        due = true;
      }
    }
    if (due) return true;
    for (const [key, entry] of this.cache) {
      if (this.pending.has(key) || this.inFlightKeys.has(key)) continue;
      if (this.isDue(entry, now)) return true;
    }
    return false;
  }

  /** Sources of held descriptions that carry a revision, most recently shown first, at most 100. */
  private signalledAcronyms(): string[] {
    const acronyms = new Set<string>();
    const held = new Set<string>();
    for (const entry of [...this.cache.values()].reverse()) {
      held.add(entry.acronym);
      if (entry.sourceRevision !== null && acronyms.size < MAX_POLLED_SOURCES) acronyms.add(entry.acronym);
    }
    // Revisions of sources the editor no longer holds are forgotten, which bounds the map by the cache.
    for (const acronym of [...this.sourceRevisions.keys()]) {
      if (!held.has(acronym)) this.sourceRevisions.delete(acronym);
    }
    // A stable order gives the same URL for the same sources, so the browser cache can revalidate it.
    return [...acronyms].sort();
  }

  /**
   * Asks whether the sources the editor shows have changed. The answer carries an entity tag, so a
   * browser revalidates it with `If-None-Match` and an unchanged answer transfers no body.
   */
  private pollRevisions(now: number): void {
    if (this.pollSubscription !== null || !this.http || !this.activeBaseUrl) return;
    const acronyms = this.signalledAcronyms();
    if (acronyms.length === 0) return;
    const contextEpoch = this.contextEpoch;
    const requestEpoch = this.requestEpoch;
    const seq = ++this.revisionSeq;
    this.lastPollAt = now;
    let settled = false;
    const finish = (): boolean => {
      settled = true;
      this.pollSubscription = null;
      return !this.destroyed && contextEpoch === this.contextEpoch && requestEpoch === this.requestEpoch;
    };
    const subscription = this.http
      .get<unknown>(this.activeBaseUrl + 'resources/revision', {
        params: new HttpParams({ fromObject: { source: acronyms } }),
      })
      .pipe(first(), timeout(this.config.requestTimeoutMs))
      .subscribe({
        next: (body) => {
          if (settled || !finish()) return;
          this.handleSignal(body, acronyms, seq);
        },
        error: (error) => {
          if (settled || !finish()) return;
          this.handleSignalError(error);
        },
      });
    if (!settled) this.pollSubscription = subscription;
  }

  private handleSignal(body: unknown, requested: readonly string[], seq: number): void {
    const reported = readSourceRevisions(isPlainObject(body) ? body['sources'] : undefined, requested);
    if (reported === null) {
      this.pollFailures++;
      this.rearmHeartbeat();
      return;
    }
    this.signalCapability = 'supported';
    if (this.pollFailures > 0) {
      this.pollFailures = 0;
      this.rearmHeartbeat();
    }
    let changed = false;
    for (const [acronym, revision] of reported) {
      if (this.observeRevision(acronym, revision, seq)) changed = true;
    }
    if (changed) {
      this.changedSinceSweep = true;
      this.bumpVersion();
    }
  }

  private handleSignalError(error: unknown): void {
    const status = httpStatusOf(error);
    if (isAuthFailure(status)) {
      this.denyAccess(Date.now());
      return;
    }
    if (isLegacyMissingBatchRoute(status)) {
      // Without the signal, descriptions keep the finite lifetimes of a server without the extension
      // and are still revalidated with their validators when they expire.
      this.signalCapability = 'unsupported';
      this.bumpVersion();
      return;
    }
    this.pollFailures++;
    this.rearmHeartbeat();
  }

  /** Restarts the background timer, so a changed poll interval applies from the answer that changed it. */
  private rearmHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      clearTimeout(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.ensureHeartbeat();
  }

  private visibilityChanged(): void {
    if (this.destroyed) return;
    if (!this.isVisible()) {
      // A hidden editor sends nothing. What it holds is checked again when it is shown.
      if (this.pending.size > 0 || this.inFlightKeys.size > 0) this.interruptedByHiding = true;
      this.cancelPending();
      return;
    }
    // Cancelled first lookups and a refused session leave both caches empty, yet views still wait.
    const waiting = this.interruptedByHiding || this.accessRetryAt !== 0;
    this.interruptedByHiding = false;
    if (this.cache.size === 0 && this.negativeCache.size === 0 && !waiting) return;
    this.syncContext();
    const now = Date.now();
    if (this.usesRevisionSignal() && now >= this.lastPollAt + this.config.revisionPollMs) {
      this.pollRevisions(now);
    }
    this.bumpVersion();
    this.ensureHeartbeat();
  }
}
