import { DestroyRef, inject, Injectable, InjectionToken, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Subscription } from 'rxjs';
import { first, timeout } from 'rxjs/operators';
import { GlobalSettingsContextService } from './global-settings-context.service';
import {
  BatchResourceDescriptionItem,
  BatchResourceDescriptionRequest,
  BatchResourceDescriptionResponse,
  ConstraintLinks,
  ConstraintReference,
  ResourceDescription,
  canonicalReferenceKey,
  isPinnedConstraintReference,
  landingLink,
  normalizeConstraintReference,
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
   * Finite TTL for pinned releases. Pinned snapshot content is immutable, but public link
   * templates (`resource_presentation_v1`) and access rules are mutable metadata and neither
   * `/resources/describe` nor `/resources/description` currently emits an ETag or presentation
   * revision header (both return `Cache-Control: private, no-cache`). Revalidate conservatively.
   */
  readonly pinnedTtlMs: number;
  /** Shorter TTL for floating aliases (`latest` / omitted version), which move on ingest refresh. */
  readonly latestTtlMs: number;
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
  readonly expiresAt: number;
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

type BatchCapability = 'unknown' | 'supported' | 'unsupported';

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
 * Revision signals note: the server endpoints currently return `Cache-Control: private, no-cache`
 * without an ETag or catalog/presentation revision token, so cached entries use conservative finite
 * TTLs (shorter for floating `latest` than pinned releases) plus immediate invalidation on host,
 * access-context, or editor teardown transitions.
 */
@Injectable({ providedIn: 'root' })
export class ResourceDescriptionService {
  private readonly http = inject(HttpClient, { optional: true });
  private readonly settings = inject(GlobalSettingsContextService);
  private readonly destroyRef = inject(DestroyRef, { optional: true });
  private readonly accessContextSupplier = inject(RESOURCE_DESCRIPTION_ACCESS_CONTEXT, { optional: true });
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

  constructor() {
    this.destroyRef?.onDestroy(() => this.dispose());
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
      if (now >= cached.expiresAt) {
        this.enqueueMiss(refKey, normalized, isPinned, now);
      }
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
    this.activeContextKey = null;
    this.activeBaseUrl = null;
  }

  private currentAccessContext(): string {
    const raw = this.accessContextSupplier?.() ?? this.settings.accessContext;
    return typeof raw === 'string' && raw.length > 0 ? raw : 'anonymous';
  }

  private enqueueMiss(refKey: string, ref: ConstraintReference, isPinned: boolean, now: number): void {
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
      this.syncContext();
      this.drainQueue();
    }, this.config.batchWindowMs);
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
    const byCorrelationKey = new Map<string, PendingLookup>();
    const requestItems: BatchResourceDescriptionItem[] = chunk.map((item) => {
      const correlationKey = `r${++this.keySeq}`;
      byCorrelationKey.set(correlationKey, item);
      return { key: correlationKey, reference: item.ref };
    });
    const body: BatchResourceDescriptionRequest = { items: requestItems };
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
      .post<BatchResourceDescriptionResponse>(baseUrl + 'resources/describe', body)
      .pipe(first(), timeout(this.config.requestTimeoutMs))
      .subscribe({
        next: (response) => {
          if (settled) return;
          settled = true;
          release();
          if (this.destroyed || contextEpoch !== this.contextEpoch || requestEpoch !== this.requestEpoch) return;
          this.handleBatchResponse(response, byCorrelationKey, chunk);
          this.drainQueue();
        },
        error: (error) => {
          if (settled) return;
          settled = true;
          release();
          if (this.destroyed || contextEpoch !== this.contextEpoch || requestEpoch !== this.requestEpoch) return;
          this.handleBatchError(error, chunk);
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
    byCorrelationKey: Map<string, PendingLookup>,
    chunk: PendingLookup[],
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

    let changed = false;

    for (const duplicateKey of duplicateKeys) {
      const item = byCorrelationKey.get(duplicateKey);
      if (item) {
        this.recordNegative(item.refKey, now + this.config.transientErrorTtlMs, now);
      }
    }

    for (const [correlationKey, rawEntry] of validEntries) {
      const item = byCorrelationKey.get(correlationKey);
      if (!item) continue;
      const entry = rawEntry as Record<string, unknown>;
      const hasDescription = entry['description'] !== undefined && entry['description'] !== null;
      const hasError = entry['error'] !== undefined && entry['error'] !== null;

      if (hasDescription === hasError) {
        this.recordNegative(item.refKey, now + this.config.transientErrorTtlMs, now);
        continue;
      }

      if (hasDescription) {
        const sanitized = sanitizeResourceDescription(entry['description'], item.ref);
        if (!sanitized) {
          this.recordNegative(item.refKey, now + this.config.transientErrorTtlMs, now);
          continue;
        }
        if (this.storePositive(item.refKey, sanitized, item.isPinned, now)) {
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
    for (const [correlationKey, item] of byCorrelationKey) {
      if (!seenKeys.has(correlationKey)) {
        this.recordNegative(item.refKey, now + this.config.transientErrorTtlMs, now);
      }
    }

    if (changed) {
      this.bumpVersion();
    }
  }

  private denyAccess(now: number): void {
    // A concurrent success must never restore links after the session was refused.
    this.invalidate();
    this.accessRetryAt = now + this.config.authErrorTtlMs;
  }

  private handleBatchError(error: unknown, chunk: PendingLookup[]): void {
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
          } else if (this.storePositive(item.refKey, sanitized, item.isPinned, now)) {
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

  private storePositive(refKey: string, description: ResourceDescription, isPinned: boolean, now: number): boolean {
    this.negativeCache.delete(refKey);
    this.evictionCooldown.delete(refKey);

    const ttl = isPinned ? this.config.pinnedTtlMs : this.config.latestTtlMs;
    const serialized = JSON.stringify(description);
    const previous = this.cache.get(refKey);
    const nextEntry: CacheEntry = {
      description,
      serialized,
      isPinned,
      expiresAt: now + ttl,
    };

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
    for (const active of [...this.activeRequests]) {
      active.subscription.unsubscribe();
    }
    this.activeRequests.clear();
    this.inFlightKeys.clear();
    this.pending.clear();
  }

  private bumpVersion(): void {
    this.cacheVersion.update((v) => v + 1);
  }
}
