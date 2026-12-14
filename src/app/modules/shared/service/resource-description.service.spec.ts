import { EnvironmentInjector, Injector, runInInjectionContext } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Observable, Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GlobalSettingsContextService } from './global-settings-context.service';
import {
  RESOURCE_DESCRIPTION_ACCESS_CONTEXT,
  RESOURCE_DESCRIPTION_CONFIG,
  ResourceDescriptionConfig,
  ResourceDescriptionService,
} from './resource-description.service';
import {
  BatchResourceDescriptionRequest,
  BatchResourceDescriptionResponse,
  BatchResourceDescriptionResult,
  ConstraintReference,
  ResourceDescription,
} from '../models/terminology-resource';
import { ControlledInfo } from '../models/info/controlled-info.model';
import { SpecTermSource } from '../util/field-spec';

interface RecordedPost {
  readonly url: string;
  readonly body: unknown;
  readonly subject: Subject<unknown>;
  unsubscribed: boolean;
}

class FakeHttpClient {
  readonly posts: RecordedPost[] = [];
  maxConcurrent = 0;
  private active = 0;

  post<T>(url: string, body: unknown) {
    const subject = new Subject<T>();
    const entry: RecordedPost = { url, body, subject: subject as Subject<unknown>, unsubscribed: false };
    this.posts.push(entry);
    return new Observable<T>((subscriber) => {
      this.active++;
      if (this.active > this.maxConcurrent) this.maxConcurrent = this.active;
      const sub = subject.subscribe(subscriber);
      return () => {
        this.active--;
        entry.unsubscribed = true;
        sub.unsubscribe();
      };
    });
  }

  pending(suffix?: string): RecordedPost[] {
    return this.posts.filter(
      (post) =>
        !post.subject.isStopped && !post.subject.closed && !post.unsubscribed && (!suffix || post.url.endsWith(suffix)),
    );
  }
}

function createHarness(options?: {
  baseUrl?: string | null;
  accessContext?: string | null;
  accessSupplier?: () => string | null;
  config?: Partial<ResourceDescriptionConfig>;
}) {
  const http = new FakeHttpClient();
  const settings = new GlobalSettingsContextService();
  settings.terminologyBaseUrl = options?.baseUrl === undefined ? 'https://terms.example/' : options.baseUrl;
  settings.accessContext = options?.accessContext ?? null;
  const injector = Injector.create({
    providers: [
      { provide: HttpClient, useValue: http },
      { provide: GlobalSettingsContextService, useValue: settings },
      ...(options?.config ? [{ provide: RESOURCE_DESCRIPTION_CONFIG, useValue: options.config }] : []),
      ...(options?.accessSupplier
        ? [{ provide: RESOURCE_DESCRIPTION_ACCESS_CONTEXT, useValue: options.accessSupplier }]
        : []),
    ],
  }) as EnvironmentInjector;
  const service = runInInjectionContext(injector, () => new ResourceDescriptionService());
  const destroy = () => injector.destroy();
  return { service, http, settings, destroy };
}

function answerBatch(
  post: RecordedPost,
  responder: (
    item: { key: string; reference: ConstraintReference },
    index: number,
  ) => { description?: ResourceDescription; error?: { statusCode: number; status?: string; message?: string } },
  options?: { reverse?: boolean; omitKeys?: string[]; duplicateFirst?: boolean; extraUnknownKey?: boolean },
): void {
  const body = post.body as BatchResourceDescriptionRequest;
  const results: BatchResourceDescriptionResult[] = [];
  body.items.forEach((item, index) => {
    if (options?.omitKeys?.includes(item.key)) return;
    const outcome = responder(item, index);
    results.push({ key: item.key, ...outcome });
  });
  if (options?.duplicateFirst && results.length > 0) {
    results.push({ ...results[0] });
  }
  if (options?.extraUnknownKey) {
    results.push({
      key: 'unsolicited-key',
      description: {
        constraint: { type: 'ontology', sourceAcronym: 'ROGUE' },
        links: { landingPage: 'https://rogue.example/' },
      },
    });
  }
  if (options?.reverse) {
    results.reverse();
  }
  post.subject.next({ results } satisfies BatchResourceDescriptionResponse);
  post.subject.complete();
}

describe('ResourceDescriptionService batching, fallback, isolation and caching', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-13T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('rejects mismatched or missing pin and authority identities, but resolves a date to a hash', () => {
    const { service, http } = createHarness();
    const pin = 'a'.repeat(64);
    const refs: ConstraintReference[] = [0, 1, 2, 3].map((n) => ({
      type: 'class',
      sourceAcronym: 'EX',
      sourceSystem: 'test',
      termIri: 'urn:term:' + n,
      version: { id: n === 3 ? '2026-01-01' : pin },
    }));
    for (const ref of refs) service.describe(ref);
    service.flush();
    answerBatch(http.posts[0], ({ reference }, n) => ({
      description: {
        constraint: {
          ...reference,
          version: n === 0 ? { id: 'b'.repeat(64) } : n === 1 ? undefined : { id: pin },
          sourceSystem: n === 2 ? undefined : 'test',
        },
        links: { landingPage: 'https://example.org/term' },
      },
    }));
    for (const ref of refs.slice(0, 3)) expect(service.describe(ref)).toBeNull();
    expect(service.describe(refs[3])?.links?.landingPage).toBe('https://example.org/term');
  });

  it('drops concurrent results and cached links on access denial', () => {
    const { service, http } = createHarness({ config: { maxBatchSize: 1, maxConcurrentRequests: 2 } });
    const refs: ConstraintReference[] = [0, 1, 2, 3].map((n) => ({
      type: 'class',
      sourceAcronym: 'EX',
      termIri: 'urn:term:' + n,
    }));
    for (const ref of refs) service.describe(ref);
    service.flush();
    answerBatch(http.posts[0], ({ reference }) => ({ description: { constraint: reference } }));
    expect(http.posts).toHaveLength(3);
    http.posts[1].subject.error(new HttpErrorResponse({ status: 403 }));
    expect(http.posts[2].unsubscribed).toBe(true);
    for (const ref of refs) expect(service.describe(ref)).toBeNull();
    service.flush();
    expect(http.posts).toHaveLength(3);
  });

  it('splits an oversized batch and releases a slot even if the transport completes without a value', () => {
    const { service, http } = createHarness();
    const refs: ConstraintReference[] = [0, 1, 2].map((n) => ({
      type: 'class',
      sourceAcronym: 'EX',
      termIri: 'urn:term:' + n,
    }));
    for (const ref of refs) service.describe(ref);
    service.flush();
    http.posts[0].subject.error(new HttpErrorResponse({ status: 413 }));
    expect((http.posts[1].body as BatchResourceDescriptionRequest).items).toHaveLength(2);
    http.posts[1].subject.complete();
    expect((http.posts[2].body as BatchResourceDescriptionRequest).items).toHaveLength(1);
    answerBatch(http.posts[2], ({ reference }) => ({ description: { constraint: reference } }));
    expect(service.describe(refs[2])?.constraint).toEqual(refs[2]);
  });

  it('coalesces misses in a bounded window, deduplicates reordered keys, and distinguishes pins and kinds', () => {
    const { service, http } = createHarness();
    const classV1A: ConstraintReference = {
      type: 'class',
      sourceSystem: 'bioportal',
      sourceAcronym: 'DOID',
      sourceIri: 'http://purl.obolibrary.org/obo/doid',
      termIri: 'http://purl.obolibrary.org/obo/DOID_4',
      version: { id: 'pin-v1' },
    };
    const classV1Reordered = {
      version: { declaredVersion: '2025-01-01', id: 'pin-v1' },
      termIri: 'http://purl.obolibrary.org/obo/DOID_4',
      sourceIri: 'http://purl.obolibrary.org/obo/doid',
      sourceAcronym: 'DOID',
      sourceSystem: 'bioportal',
      type: 'class',
    } as ConstraintReference;
    const classV2: ConstraintReference = { ...classV1A, version: { id: 'pin-v2' } };
    const classLatestExplicit: ConstraintReference = { ...classV1A, version: 'latest' };
    const classLatestOmitted: ConstraintReference = {
      type: 'class',
      sourceSystem: 'bioportal',
      sourceAcronym: 'DOID',
      sourceIri: 'http://purl.obolibrary.org/obo/doid',
      termIri: 'http://purl.obolibrary.org/obo/DOID_4',
    };
    const branchV1: ConstraintReference = {
      type: 'branch',
      sourceSystem: 'bioportal',
      sourceAcronym: 'DOID',
      sourceIri: 'http://purl.obolibrary.org/obo/doid',
      termBaseIri: 'http://purl.obolibrary.org/obo/DOID_4',
      version: { id: 'pin-v1' },
    };

    expect(service.describe(classV1A)).toBeNull();
    expect(service.describe(classV1Reordered)).toBeNull();
    expect(service.describe(classV2)).toBeNull();
    expect(service.describe(classLatestExplicit)).toBeNull();
    expect(service.describe(classLatestOmitted)).toBeNull();
    expect(service.describe(branchV1)).toBeNull();

    // Still inside scheduling window: zero HTTP requests yet
    expect(http.posts).toHaveLength(0);
    vi.advanceTimersByTime(10);

    // Exactly ONE batch POST with 4 deduplicated distinct references
    expect(http.posts).toHaveLength(1);
    expect(http.posts[0].url).toBe('https://terms.example/resources/describe');
    const reqBody = http.posts[0].body as BatchResourceDescriptionRequest;
    expect(reqBody.items).toHaveLength(4);

    // Return response in REVERSED order to verify key correlation
    answerBatch(
      http.posts[0],
      (item) => {
        const ver = typeof item.reference.version === 'object' ? item.reference.version.id : 'resolved-latest';
        return {
          description: {
            constraint: item.reference,
            links: { landingPage: `https://example.org/${item.reference.type}/${ver}` },
          },
        };
      },
      { reverse: true, extraUnknownKey: true },
    );

    expect(service.describe(classV1A)?.links?.landingPage).toBe('https://example.org/class/pin-v1');
    expect(service.describe(classV1Reordered)?.links?.landingPage).toBe('https://example.org/class/pin-v1');
    expect(service.describe(classV2)?.links?.landingPage).toBe('https://example.org/class/pin-v2');
    expect(service.describe(classLatestExplicit)?.links?.landingPage).toBe('https://example.org/class/resolved-latest');
    expect(service.describe(classLatestOmitted)?.links?.landingPage).toBe('https://example.org/class/resolved-latest');
    expect(service.describe(branchV1)?.links?.landingPage).toBe('https://example.org/branch/pin-v1');

    // No further requests on cache hits
    vi.advanceTimersByTime(50);
    expect(http.posts).toHaveLength(1);
  });

  it('chunks oversized batches and caps concurrent HTTP requests', () => {
    const { service, http } = createHarness({
      config: { maxBatchSize: 100, maxConcurrentRequests: 3, batchWindowMs: 10 },
    });
    const refs: ConstraintReference[] = Array.from({ length: 550 }, (_, i) => ({
      type: 'class',
      sourceAcronym: 'ONT',
      termIri: `https://example.org/term/${i}`,
    }));

    for (const ref of refs) service.describe(ref);
    vi.advanceTimersByTime(10);

    // Initial unknown-capability probe sends 1 batch of 100 first
    expect(http.pending('/resources/describe')).toHaveLength(1);
    expect((http.posts[0].body as BatchResourceDescriptionRequest).items).toHaveLength(100);

    // Complete probe -> remaining 450 items dispatch up to maxConcurrentRequests (3)
    answerBatch(http.posts[0], (item) => ({
      description: { constraint: item.reference, links: { landingPage: 'https://example.org/p' } },
    }));
    expect(http.pending('/resources/describe')).toHaveLength(3);
    expect(http.maxConcurrent).toBe(3);

    while (http.pending('/resources/describe').length > 0) {
      const next = http.pending('/resources/describe')[0];
      expect((next.body as BatchResourceDescriptionRequest).items.length).toBeLessThanOrEqual(100);
      answerBatch(next, (item) => ({
        description: { constraint: item.reference, links: { landingPage: 'https://example.org/p' } },
      }));
    }

    // 550 items -> exactly 6 bounded batch requests (100+100+100+100+100+50)
    expect(http.posts).toHaveLength(6);
    expect(http.maxConcurrent).toBeLessThanOrEqual(3);
    expect(refs.filter((r) => service.describe(r) === null)).toHaveLength(0);
  });

  it('falls back to bounded deduplicated single requests on older servers without retry storms', () => {
    const { service, http } = createHarness({
      config: { maxConcurrentRequests: 2, batchWindowMs: 10 },
    });
    const refs: ConstraintReference[] = Array.from({ length: 5 }, (_, i) => ({
      type: 'class',
      sourceAcronym: 'DOID',
      termIri: `urn:term:${i}`,
    }));
    // Enqueue each reference twice to verify deduplication carries into fallback
    for (const ref of [...refs, ...refs]) service.describe(ref);
    vi.advanceTimersByTime(10);

    expect(http.posts).toHaveLength(1);
    expect(http.posts[0].url).toBe('https://terms.example/resources/describe');

    // Older server returns 404 on /resources/describe
    http.posts[0].subject.error(new HttpErrorResponse({ status: 404, statusText: 'Not Found' }));

    // Immediately falls back to POST /resources/description with concurrency capped at 2
    expect(http.pending('/resources/description')).toHaveLength(2);
    expect(http.maxConcurrent).toBe(2);

    while (http.pending('/resources/description').length > 0) {
      const next = http.pending('/resources/description')[0];
      const ref = next.body as ConstraintReference;
      next.subject.next({
        constraint: ref,
        links: { landingPage: `https://old.example/${(ref as { termIri: string }).termIri}` },
      });
      next.subject.complete();
    }

    // Subsequent new misses go straight to /resources/description (zero retry storm on /resources/describe)
    const extra: ConstraintReference = { type: 'class', sourceAcronym: 'DOID', termIri: 'urn:term:extra' };
    service.describe(extra);
    vi.advanceTimersByTime(10);
    const extraPost = http.pending('/resources/description')[0];
    expect(extraPost).toBeDefined();
    extraPost.subject.next({ constraint: extra, links: { landingPage: 'https://old.example/extra' } });
    extraPost.subject.complete();

    expect(http.posts.filter((p) => p.url.endsWith('/resources/describe'))).toHaveLength(1);
    expect(http.posts.filter((p) => p.url.endsWith('/resources/description'))).toHaveLength(6);
    expect(http.maxConcurrent).toBeLessThanOrEqual(2);
    expect(service.describe(extra)?.links?.landingPage).toBe('https://old.example/extra');
  });

  it('never falls back to single route on 401 or 403 authorization failures', () => {
    for (const status of [401, 403]) {
      const { service, http } = createHarness();
      const refs: ConstraintReference[] = Array.from({ length: 120 }, (_, i) => ({
        type: 'class',
        sourceAcronym: 'PRIV',
        termIri: `urn:priv:${i}`,
      }));
      for (const ref of refs) service.describe(ref);
      vi.advanceTimersByTime(10);

      expect(http.posts).toHaveLength(1);
      http.posts[0].subject.error(new HttpErrorResponse({ status, statusText: 'Unauthorized' }));

      // Zero fallback to /resources/description and zero follow-up chunks
      vi.advanceTimersByTime(100);
      expect(http.posts).toHaveLength(1);
      expect(http.posts.filter((p) => p.url.endsWith('/resources/description'))).toHaveLength(0);
      expect(service.describe(refs[0])).toBeNull();
    }
  });

  it('handles mixed item errors, partial/duplicate/malformed responses, and double emissions safely', () => {
    const { service, http } = createHarness();
    const okRef: ConstraintReference = {
      type: 'class',
      sourceAcronym: 'DOID',
      termIri: 'urn:ok',
      version: { id: 'v1' },
    };
    const missingPinRef: ConstraintReference = {
      type: 'class',
      sourceAcronym: 'DOID',
      termIri: 'urn:ok',
      version: { id: 'missing-pin' },
    };
    const missingKeyRef: ConstraintReference = { type: 'class', sourceAcronym: 'DOID', termIri: 'urn:omitted' };
    const dupKeyRef: ConstraintReference = { type: 'class', sourceAcronym: 'DOID', termIri: 'urn:dup-resp' };
    const badLinkRef: ConstraintReference = { type: 'class', sourceAcronym: 'DOID', termIri: 'urn:bad-link' };

    for (const ref of [dupKeyRef, okRef, missingPinRef, missingKeyRef, badLinkRef]) service.describe(ref);
    vi.advanceTimersByTime(10);

    const post = http.posts[0];
    const body = post.body as BatchResourceDescriptionRequest;
    const keyOf = (termIri: string, versionId?: string) =>
      body.items.find(
        (it) =>
          (it.reference as { termIri?: string }).termIri === termIri &&
          ((it.reference.version as { id?: string } | undefined)?.id ?? undefined) === versionId,
      )!.key;

    // Emit a response with: duplicate first key, valid okRef, 404 missing pin, omitted key, invalid link, AND double emission!
    const payload: BatchResourceDescriptionResponse = {
      results: [
        {
          key: keyOf('urn:dup-resp'),
          description: { constraint: dupKeyRef, links: { landingPage: 'https://example.org/a' } },
        },
        {
          key: keyOf('urn:dup-resp'),
          description: { constraint: dupKeyRef, links: { landingPage: 'https://example.org/b' } },
        },
        {
          key: keyOf('urn:ok', 'v1'),
          description: { constraint: okRef, links: { landingPage: 'https://example.org/ok' } },
        },
        {
          key: keyOf('urn:ok', 'missing-pin'),
          error: { statusCode: 404, status: 'NOT_FOUND', message: 'The requested version is not held' },
        },
        {
          key: keyOf('urn:bad-link'),
          description: {
            constraint: badLinkRef,
            links: { landingPage: 'javascript:alert(1)' },
          },
        },
      ],
    };

    // Double emission + trailing error must be ignored cleanly after first emission
    post.subject.next(payload);
    post.subject.next({ results: [] });
    post.subject.error(new HttpErrorResponse({ status: 500 }));

    expect(service.describe(okRef)?.links?.landingPage).toBe('https://example.org/ok');
    expect(service.describe(missingPinRef)).toBeNull();
    expect(service.describe(missingKeyRef)).toBeNull();
    // Duplicate response key rejected (not poisoned with either conflicting link)
    expect(service.describe(dupKeyRef)).toBeNull();
    // Unsafe link stripped while preserving descriptor
    expect(service.describe(badLinkRef)?.links).toBeUndefined();

    // Missing pin NEVER falls back to latest, and omitted/duplicate keys respect cooldown without loop
    vi.advanceTimersByTime(100);
    expect(http.posts).toHaveLength(1);

    // Malformed non-object batch envelope must not poison cache or loop
    const malformedRef: ConstraintReference = { type: 'class', sourceAcronym: 'DOID', termIri: 'urn:malformed-env' };
    service.describe(malformedRef);
    vi.advanceTimersByTime(10);
    http.posts[1].subject.next('not-json-object');
    http.posts[1].subject.complete();
    expect(service.describe(malformedRef)).toBeNull();
    vi.advanceTimersByTime(100);
    expect(http.posts).toHaveLength(2);
  });

  it('isolates caches across editors, deployments, and access contexts and discards delayed replies after switches and teardown', () => {
    // Two independent editors with different access contexts never share cache
    const editorA = createHarness({ baseUrl: 'https://terms.example/', accessContext: 'user-a' });
    const editorB = createHarness({ baseUrl: 'https://terms.example/', accessContext: 'user-b' });
    const sharedRef: ConstraintReference = {
      type: 'class',
      sourceAcronym: 'DOID',
      termIri: 'urn:shared',
      version: { id: 'v1' },
    };

    editorA.service.describe(sharedRef);
    vi.advanceTimersByTime(10);
    answerBatch(editorA.http.posts[0], (item) => ({
      description: { constraint: item.reference, links: { landingPage: 'https://private.example/a' } },
    }));
    expect(editorA.service.describe(sharedRef)?.links?.landingPage).toBe('https://private.example/a');
    expect(editorB.service.describe(sharedRef)).toBeNull();

    // Delayed reply from user-a arrives AFTER access context switches to user-b -> must NOT poison user-b
    const delayedRef: ConstraintReference = {
      type: 'class',
      sourceAcronym: 'DOID',
      termIri: 'urn:delayed',
      version: { id: 'v1' },
    };
    editorA.service.describe(delayedRef);
    vi.advanceTimersByTime(10);
    const staleUserAPost = editorA.http.posts[1];

    editorA.settings.accessContext = 'user-b';
    editorA.service.syncContext();
    expect(staleUserAPost.unsubscribed).toBe(true);
    // Prior user-a cached entry cleared immediately
    expect(editorA.service.describe(sharedRef)).toBeNull();
    // Even if fake transport delivers stale response late, it is discarded
    answerBatch(staleUserAPost, (item) => ({
      description: { constraint: item.reference, links: { landingPage: 'https://stale-user-a.example/' } },
    }));
    expect(editorA.service.describe(delayedRef)).toBeNull();

    // Deployment switch (old legacy deployment -> new batch-capable deployment) resets capability & isolates cache
    const mixed = createHarness({ baseUrl: 'https://legacy.example/' });
    mixed.service.describe(sharedRef);
    vi.advanceTimersByTime(10);
    mixed.http.posts[0].subject.error(new HttpErrorResponse({ status: 404 }));
    const legacySingle = mixed.http.pending('/resources/description')[0];
    legacySingle.subject.next({
      constraint: sharedRef,
      links: { landingPage: 'https://legacy.example/link' },
    });
    legacySingle.subject.complete();
    expect(mixed.service.describe(sharedRef)?.links?.landingPage).toBe('https://legacy.example/link');

    mixed.settings.terminologyBaseUrl = 'https://modern.example/';
    expect(mixed.service.describe(sharedRef)).toBeNull();
    vi.advanceTimersByTime(10);
    const modernBatch = mixed.http.pending('/resources/describe')[0];
    expect(modernBatch.url).toBe('https://modern.example/resources/describe');
    answerBatch(modernBatch, (item) => ({
      description: { constraint: item.reference, links: { landingPage: 'https://modern.example/link' } },
    }));
    expect(mixed.service.describe(sharedRef)?.links?.landingPage).toBe('https://modern.example/link');

    // Artifact switch cancels obsolete pending/in-flight requests while keeping valid same-context cache
    const obsoleteRef: ConstraintReference = { type: 'class', sourceAcronym: 'DOID', termIri: 'urn:obsolete' };
    mixed.service.describe(obsoleteRef);
    vi.advanceTimersByTime(10);
    const obsoletePost = mixed.http.pending('/resources/describe')[0];
    mixed.service.cancelPending();
    expect(obsoletePost.unsubscribed).toBe(true);
    answerBatch(obsoletePost, (item) => ({
      description: { constraint: item.reference, links: { landingPage: 'https://obsolete.example/' } },
    }));
    expect(mixed.service.describe(obsoleteRef)).toBeNull();
    // Valid same-context cache entry survives cancelPending()
    expect(mixed.service.describe(sharedRef)?.links?.landingPage).toBe('https://modern.example/link');
    // Explicit invalidate() clears cache and resets capability
    mixed.service.invalidate();
    expect(mixed.service.describe(sharedRef)).toBeNull();
    vi.advanceTimersByTime(10);
    const postAfterInvalidate = mixed.http.pending('/resources/describe')[0];
    answerBatch(postAfterInvalidate, (item) => ({
      description: { constraint: item.reference, links: { landingPage: 'https://modern.example/refreshed' } },
    }));
    expect(mixed.service.describe(sharedRef)?.links?.landingPage).toBe('https://modern.example/refreshed');

    // Teardown cancels timers & active subscriptions and discards any late reply
    const teardownRef: ConstraintReference = { type: 'class', sourceAcronym: 'DOID', termIri: 'urn:teardown' };
    mixed.service.describe(teardownRef);
    vi.advanceTimersByTime(10);
    const activeBeforeDestroy = mixed.http.pending('/resources/describe')[0];
    mixed.destroy();
    expect(activeBeforeDestroy.unsubscribed).toBe(true);
    answerBatch(activeBeforeDestroy, (item) => ({
      description: { constraint: item.reference, links: { landingPage: 'https://late.example/' } },
    }));
    expect(mixed.service.describe(teardownRef)).toBeNull();
  });

  it('revalidates floating latest aliases conservatively while keeping pins cached longer', () => {
    const { service, http } = createHarness({
      config: { latestTtlMs: 1_000, pinnedTtlMs: 10_000, batchWindowMs: 10 },
    });
    const pinnedRef: ConstraintReference = {
      type: 'class',
      sourceAcronym: 'DOID',
      termIri: 'urn:t:1',
      version: { id: 'hash-1' },
    };
    const latestRef: ConstraintReference = { type: 'class', sourceAcronym: 'DOID', termIri: 'urn:t:1' };

    service.describe(pinnedRef);
    service.describe(latestRef);
    vi.advanceTimersByTime(10);
    answerBatch(http.posts[0], (item) => ({
      description: { constraint: item.reference, links: { landingPage: 'https://example.org/v1' } },
    }));
    expect(http.posts).toHaveLength(1);

    // Advance past latestTtlMs (1s) but before pinnedTtlMs (10s)
    vi.advanceTimersByTime(2_000);
    // Pinned stays fresh (no request)
    expect(service.describe(pinnedRef)?.links?.landingPage).toBe('https://example.org/v1');
    vi.advanceTimersByTime(20);
    expect(http.posts).toHaveLength(1);

    // Latest returns current link immediately while scheduling background revalidation
    expect(service.describe(latestRef)?.links?.landingPage).toBe('https://example.org/v1');
    vi.advanceTimersByTime(10);
    expect(http.posts).toHaveLength(2);
    expect((http.posts[1].body as BatchResourceDescriptionRequest).items).toHaveLength(1);
    answerBatch(http.posts[1], (item) => ({
      description: { constraint: item.reference, links: { landingPage: 'https://example.org/v2' } },
    }));
    expect(service.describe(latestRef)?.links?.landingPage).toBe('https://example.org/v2');

    // Advance past pinnedTtlMs -> pinned revalidates public URL metadata too (404 clears stale link)
    vi.advanceTimersByTime(10_000);
    expect(service.describe(pinnedRef)?.links?.landingPage).toBe('https://example.org/v1');
    vi.advanceTimersByTime(10);
    expect(http.posts).toHaveLength(3);
    answerBatch(http.posts[2], () => ({ error: { statusCode: 404, status: 'NOT_FOUND', message: 'Removed' } }));
    expect(service.describe(pinnedRef)).toBeNull();
  });

  it('bounds cache, negative and in-flight maps without a render loop when visible refs exceed capacity', () => {
    const { service, http } = createHarness({
      config: {
        maxCacheEntries: 25,
        maxNegativeEntries: 25,
        maxInFlightEntries: 40,
        maxBatchSize: 20,
        maxConcurrentRequests: 2,
        batchWindowMs: 10,
      },
    });
    const visibleRefs: ConstraintReference[] = Array.from({ length: 80 }, (_, i) => ({
      type: 'class',
      sourceAcronym: 'BIG',
      termIri: `https://example.org/big/${i}`,
    }));

    // Simulate repeated Angular render passes whenever a batch completes
    const render = () => visibleRefs.map((ref) => service.describe(ref));
    render();
    let rounds = 0;
    for (; rounds < 20; rounds++) {
      vi.advanceTimersByTime(10);
      const pending = http.pending('/resources/describe');
      if (pending.length === 0) break;
      for (const req of pending) {
        answerBatch(req, (item) => ({
          description: { constraint: item.reference, links: { landingPage: 'https://example.org/ok' } },
        }));
        render();
      }
    }

    // Must settle quickly without spinning endlessly
    expect(rounds).toBeLessThan(10);
    const totalPosts = http.posts.length;
    // Further render passes trigger ZERO additional requests
    for (let pass = 0; pass < 5; pass++) {
      render();
      vi.advanceTimersByTime(20);
    }
    expect(http.posts).toHaveLength(totalPosts);
  });

  it('resolves a realistic populated synthetic form in 1 batch instead of 36 single calls without mutating inputs', () => {
    const { service, http } = createHarness();
    // 20 controlled fields with repeated branches, unions, pinned v1/v2, latest, embedded links, and ambiguous fields
    const doidV1Branch: SpecTermSource = {
      kind: 'branch',
      sourceSystem: 'bioportal',
      acronym: 'DOID',
      sourceIri: 'http://purl.obolibrary.org/obo/doid',
      versionId: 'doid-v1',
      name: 'disease',
      container: 'Human Disease Ontology',
      uri: 'http://purl.obolibrary.org/obo/DOID_4',
    };
    const doidV2Branch: SpecTermSource = { ...doidV1Branch, versionId: 'doid-v2' };
    const epa533: SpecTermSource = {
      kind: 'valueSet',
      sourceSystem: 'epa',
      acronym: 'EPA-PFAS',
      name: 'EPA Method 533',
      container: null,
      uri: 'https://cdxapps.epa.gov/oms-substance-registry-services/substance-list-details/477',
    };
    const epa537: SpecTermSource = {
      kind: 'valueSet',
      sourceSystem: 'epa',
      acronym: 'EPA-PFAS',
      name: 'EPA Method 537.1',
      container: null,
      uri: 'https://cdxapps.epa.gov/oms-substance-registry-services/substance-list-details/475',
    };
    const embeddedSource: SpecTermSource = {
      kind: 'ontology',
      sourceSystem: 'bioportal',
      acronym: 'OBI',
      name: 'Ontology for Biomedical Investigations',
      container: null,
      uri: 'https://data.bioontology.org/ontologies/OBI',
      links: { landingPage: 'https://embedded.example/OBI' },
    };

    const epaUnion = Object.assign(new ControlledInfo(), {
      valueSets: [
        { sourceSystem: 'epa', vsCollection: 'EPA-PFAS', uri: epa533.uri!, name: epa533.name },
        { sourceSystem: 'epa', vsCollection: 'EPA-PFAS', uri: epa537.uri!, name: epa537.name },
      ],
    });
    const doidV1Controlled = Object.assign(new ControlledInfo(), {
      branches: [
        {
          sourceSystem: 'bioportal',
          acronym: 'DOID',
          iri: doidV1Branch.sourceIri,
          version: { id: 'doid-v1' },
          uri: doidV1Branch.uri!,
        },
      ],
    });
    const ambiguousControlled = Object.assign(new ControlledInfo(), {
      branches: [
        { sourceSystem: 'bioportal', acronym: 'DOID', version: { id: 'doid-v1' }, uri: doidV1Branch.uri! },
        { sourceSystem: 'bioportal', acronym: 'DOID', version: { id: 'doid-v2' }, uri: doidV1Branch.uri! },
      ],
    });

    const beforeSnapshot = JSON.stringify({
      doidV1Branch,
      doidV2Branch,
      epa533,
      epa537,
      epaUnion,
      doidV1Controlled,
      ambiguousControlled,
    });

    // Simulate 36 visible link-slot reads across a reopened form (many repeated fields + selected terms)
    const readAllSlots = () => {
      const results: (string | null)[] = [];
      for (let i = 0; i < 6; i++) results.push(service.sourceLink(doidV1Branch)); // 6 fields sharing DOID v1 branch
      for (let i = 0; i < 4; i++) results.push(service.sourceLink(doidV2Branch)); // 4 fields sharing DOID v2 branch
      for (let i = 0; i < 4; i++) results.push(service.sourceLink(epa533)); // 4 EPA 533 spec links
      for (let i = 0; i < 4; i++) results.push(service.sourceLink(epa537)); // 4 EPA 537.1 spec links
      for (let i = 0; i < 4; i++) results.push(service.sourceLink(embeddedSource)); // 4 embedded links -> 0 network
      for (let i = 0; i < 6; i++)
        results.push(
          service.termLink(epaUnion, `https://comptox.epa.gov/dashboard/chemical/details/DTXSID${i % 3}`)
            ?.landingPage ?? null,
        ); // 6 selected terms (3 unique)
      for (let i = 0; i < 4; i++)
        results.push(
          service.termLink(doidV1Controlled, `http://purl.obolibrary.org/obo/DOID_${100 + i}`)?.landingPage ?? null,
        ); // 4 unique selected DOID v1 terms
      for (let i = 0; i < 4; i++)
        results.push(
          service.termLink(ambiguousControlled, 'http://purl.obolibrary.org/obo/DOID_999')?.landingPage ?? null,
        ); // 4 ambiguous -> stays null, 0 network
      return results;
    };

    const firstPass = readAllSlots();
    // Embedded links resolve immediately on pass 1 (indices 18..21)
    expect(firstPass.slice(18, 22)).toEqual([
      'https://embedded.example/OBI',
      'https://embedded.example/OBI',
      'https://embedded.example/OBI',
      'https://embedded.example/OBI',
    ]);

    vi.advanceTimersByTime(10);
    // 28 network-eligible visible slot reads -> deduplicated into 11 unique references in EXACTLY 1 batch request!
    expect(http.posts).toHaveLength(1);
    expect(http.posts[0].url).toBe('https://terms.example/resources/describe');
    const batchItems = (http.posts[0].body as BatchResourceDescriptionRequest).items;
    expect(batchItems).toHaveLength(11);

    answerBatch(http.posts[0], (item) => {
      const ref = item.reference;
      const target =
        ref.type === 'class'
          ? ref.termIri
          : ref.type === 'branch' || ref.type === 'valueSet'
            ? ref.termBaseIri
            : ref.sourceAcronym;
      const pin = typeof ref.version === 'object' ? ref.version.id : 'latest';
      return {
        description: {
          constraint: ref,
          links: { landingPage: `https://resolved.example/${ref.type}/${pin}?id=${encodeURIComponent(target)}` },
        },
      };
    });

    const secondPass = readAllSlots();
    // Zero additional HTTP requests on second pass
    vi.advanceTimersByTime(20);
    expect(http.posts).toHaveLength(1);
    // Ambiguous fields stay unlinked
    expect(secondPass.slice(32, 36)).toEqual([null, null, null, null]);
    // Embedded links preserved
    expect(secondPass.slice(18, 22)).toEqual([
      'https://embedded.example/OBI',
      'https://embedded.example/OBI',
      'https://embedded.example/OBI',
      'https://embedded.example/OBI',
    ]);
    // Distinct pins resolved distinctly
    expect(secondPass[0]).toContain('/branch/doid-v1?');
    expect(secondPass[6]).toContain('/branch/doid-v2?');
    // Union sets keep separate landing pages
    expect(secondPass[10]).toContain('477');
    expect(secondPass[14]).toContain('475');
    // Zero mutation of inputs
    expect(
      JSON.stringify({ doidV1Branch, doidV2Branch, epa533, epa537, epaUnion, doidV1Controlled, ambiguousControlled }),
    ).toBe(beforeSnapshot);
  });
});
