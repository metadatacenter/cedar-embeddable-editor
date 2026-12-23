import { EnvironmentInjector, Injector, runInInjectionContext } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { HttpClient, HttpErrorResponse, HttpHeaders, HttpParams } from '@angular/common/http';
import { Observable, Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GlobalSettingsContextService } from './global-settings-context.service';
import {
  RESOURCE_DESCRIPTION_CONFIG,
  ResourceDescriptionConfig,
  ResourceDescriptionService,
} from './resource-description.service';
import {
  BatchResourceRevalidationItem,
  BatchResourceRevalidationRequest,
  ConstraintReference,
  RESOURCE_REVISION_ACCEPT,
  RESOURCE_REVISION_MEDIA_TYPE,
  ResourceDescription,
  canonicalReferenceKey,
  normalizeConstraintReference,
  sanitizeResourceDescription,
} from '../models/terminology-resource';
import recorded from './resource-revision-exchange.json';

const BASE = 'https://terms.example/';

/** Short durations, so a test walks through polls, expiries and backoff in simulated seconds. */
const CONFIG = {
  batchWindowMs: 10,
  requestTimeoutMs: 5_000,
  latestTtlMs: 3_000,
  pinnedTtlMs: 6_000,
  validatedTtlMs: 20_000,
  revisionPollMs: 1_000,
  maxRevisionPollMs: 8_000,
  transientErrorTtlMs: 500,
  authErrorTtlMs: 2_000,
  permanentErrorTtlMs: 20_000,
  unpinnedNotFoundTtlMs: 20_000,
} satisfies Partial<ResourceDescriptionConfig>;

type Answer =
  | { readonly validator: string; readonly description: ResourceDescription }
  | { readonly error: { readonly statusCode: number; readonly message?: string } };

interface Exchange {
  readonly method: 'GET' | 'POST';
  readonly url: string;
  readonly body: unknown;
  readonly contentType: string | null;
  readonly accept: string | null;
  readonly sources: readonly string[];
  readonly sentAt: number;
  readonly subject: Subject<unknown>;
  settled: boolean;
  unsubscribed: boolean;
}

const keyOf = (ref: ConstraintReference): string => {
  const normalized = normalizeConstraintReference(ref);
  if (!normalized) throw new Error('Not a constraint reference: ' + JSON.stringify(ref));
  return canonicalReferenceKey(normalized);
};

const itemsOf = (exchange: Exchange): readonly BatchResourceRevalidationItem[] =>
  (exchange.body as BatchResourceRevalidationRequest).items;

function reply(exchange: Exchange, body: unknown): void {
  exchange.settled = true;
  exchange.subject.next(body);
  exchange.subject.complete();
}

function fail(exchange: Exchange, status: number): void {
  exchange.settled = true;
  exchange.subject.error(new HttpErrorResponse({ status, url: exchange.url }));
}

/**
 * A terminology server that follows the revision protocol of the Java resource, with counters. With
 * `extension` false it is an older server: plain answers, and 415 for the extension's content type.
 */
class FakeServer {
  extension = true;
  signal = true;
  /** Answers an exchange in its own way when it returns true. */
  intercept: ((exchange: Exchange) => boolean) | null = null;
  readonly answers = new Map<string, Answer>();
  readonly sources = new Map<string, string>();
  /** Outcome of each item, by canonical reference key, for every batch answered. */
  readonly outcomes = new Map<Exchange, Map<string, 'description' | 'unchanged' | 'error'>>();
  readonly counters = {
    plainCalls: 0,
    conditionalCalls: 0,
    conditionalItems: 0,
    unchangedItems: 0,
    refreshedItems: 0,
    refused: 0,
    polls: 0,
    notModifiedPolls: 0,
    bytesSent: 0,
    bytesReceived: 0,
  };
  private readonly lastSignal = new Map<string, string>();

  set(ref: ConstraintReference, answer: Answer): void {
    this.answers.set(keyOf(ref), answer);
  }

  respond(exchange: Exchange): void {
    if (this.intercept?.(exchange)) return;
    if (exchange.method === 'GET') {
      this.answerSignal(exchange);
    } else {
      this.answerBatch(exchange);
    }
  }

  private answerSignal(exchange: Exchange): void {
    expect(exchange.url).toBe(BASE + 'resources/revision');
    if (!this.signal) {
      fail(exchange, 404);
      return;
    }
    this.counters.polls++;
    const sources: Record<string, string> = {};
    for (const acronym of exchange.sources) {
      const revision = this.sources.get(acronym);
      if (revision !== undefined) sources[acronym] = revision;
    }
    const text = JSON.stringify({ sources });
    // A browser revalidates the same URL with its entity tag, and an unchanged answer is a 304 without a body.
    const url = exchange.sources.join('&');
    if (this.lastSignal.get(url) === text) this.counters.notModifiedPolls++;
    else this.counters.bytesReceived += text.length;
    this.lastSignal.set(url, text);
    reply(exchange, { sources });
  }

  private answerBatch(exchange: Exchange): void {
    expect(exchange.url).toBe(BASE + 'resources/describe');
    expect(exchange.accept).toBe(RESOURCE_REVISION_ACCEPT);
    const revalidation = exchange.contentType === RESOURCE_REVISION_MEDIA_TYPE;
    expect(exchange.contentType === null || revalidation).toBe(true);
    if (revalidation && !this.extension) {
      this.counters.refused++;
      fail(exchange, 415);
      return;
    }
    const request = exchange.body as BatchResourceRevalidationRequest;
    const allowed = revalidation ? ['ifNoneMatch', 'key', 'reference'] : ['key', 'reference'];
    const keys = new Set<string>();
    const outcomes = new Map<string, 'description' | 'unchanged' | 'error'>();
    let conditional = false;
    const results = request.items.map((item) => {
      for (const field of Object.keys(item)) expect(allowed).toContain(field);
      expect(keys.has(item.key)).toBe(false);
      keys.add(item.key);
      const refKey = keyOf(item.reference);
      const answer = this.answers.get(refKey) ?? { error: { statusCode: 404, message: 'Not held' } };
      if (item.ifNoneMatch !== undefined) {
        conditional = true;
        this.counters.conditionalItems++;
      }
      if ('error' in answer) {
        outcomes.set(refKey, 'error');
        return { key: item.key, error: answer.error };
      }
      if (this.extension && item.ifNoneMatch === answer.validator) {
        this.counters.unchangedItems++;
        outcomes.set(refKey, 'unchanged');
        return { key: item.key, unchanged: true, validator: answer.validator };
      }
      if (item.ifNoneMatch !== undefined) this.counters.refreshedItems++;
      outcomes.set(refKey, 'description');
      return this.extension
        ? { key: item.key, description: answer.description, validator: answer.validator }
        : { key: item.key, description: answer.description };
    });
    if (conditional) this.counters.conditionalCalls++;
    else this.counters.plainCalls++;
    const sources: Record<string, string> = {};
    for (const item of request.items) {
      const revision = this.sources.get(item.reference.sourceAcronym);
      if (revision !== undefined) sources[item.reference.sourceAcronym] = revision;
    }
    const body = this.extension ? { results, sources } : { results };
    this.counters.bytesSent += JSON.stringify(request).length;
    this.counters.bytesReceived += JSON.stringify(body).length;
    this.outcomes.set(exchange, outcomes);
    reply(exchange, body);
  }
}

/** HttpClient for the service under test. Each request reaches the fake server after a simulated latency. */
class FakeHttp {
  readonly exchanges: Exchange[] = [];
  /** Null leaves every answer to the test. */
  latencyMs: number | null = 1;

  constructor(private readonly server: FakeServer) {}

  post<T>(url: string, body: unknown, options?: { headers?: HttpHeaders }): Observable<T> {
    return this.record<T>('POST', url, body, options?.headers, undefined);
  }

  get<T>(url: string, options?: { params?: HttpParams; headers?: HttpHeaders }): Observable<T> {
    return this.record<T>('GET', url, undefined, options?.headers, options?.params);
  }

  pending(): Exchange[] {
    return this.exchanges.filter((exchange) => !exchange.settled && !exchange.unsubscribed);
  }

  posts(): Exchange[] {
    return this.exchanges.filter((exchange) => exchange.method === 'POST');
  }

  revalidations(): Exchange[] {
    return this.posts().filter((exchange) => exchange.contentType === RESOURCE_REVISION_MEDIA_TYPE);
  }

  polls(): Exchange[] {
    return this.exchanges.filter((exchange) => exchange.method === 'GET');
  }

  private record<T>(
    method: 'GET' | 'POST',
    url: string,
    body: unknown,
    headers: HttpHeaders | undefined,
    params: HttpParams | undefined,
  ): Observable<T> {
    const exchange: Exchange = {
      method,
      url,
      body,
      contentType: headers?.get('Content-Type') ?? null,
      accept: headers?.get('Accept') ?? null,
      sources: params?.getAll('source') ?? [],
      sentAt: Date.now(),
      subject: new Subject<unknown>(),
      settled: false,
      unsubscribed: false,
    };
    this.exchanges.push(exchange);
    return new Observable<T>((subscriber) => {
      const subscription = exchange.subject.subscribe({
        next: (value) => subscriber.next(value as T),
        error: (error: unknown) => subscriber.error(error),
        complete: () => subscriber.complete(),
      });
      if (this.latencyMs !== null) {
        setTimeout(() => {
          if (!exchange.settled && !exchange.unsubscribed) this.server.respond(exchange);
        }, this.latencyMs);
      }
      return () => {
        exchange.unsubscribed = true;
        subscription.unsubscribe();
      };
    });
  }
}

/** The page's visibility, which a test switches. */
class FakeDocument {
  visibilityState: 'visible' | 'hidden' = 'visible';
  private readonly listeners = new Set<() => void>();

  addEventListener(type: string, listener: () => void): void {
    if (type === 'visibilitychange') this.listeners.add(listener);
  }

  removeEventListener(type: string, listener: () => void): void {
    if (type === 'visibilitychange') this.listeners.delete(listener);
  }

  get listenerCount(): number {
    return this.listeners.size;
  }

  setVisible(visible: boolean): void {
    this.visibilityState = visible ? 'visible' : 'hidden';
    for (const listener of [...this.listeners]) listener();
  }
}

// The version signal is private; reading it is how an OnPush view that calls describe() learns of changes.
const versionOf = (service: ResourceDescriptionService): number =>
  (service as unknown as { cacheVersion: () => number }).cacheVersion();

/** Renders whenever the service's version changes, as an OnPush view that shows the links does. */
class View {
  shown: (ResourceDescription | null)[] = [];
  renders = 0;
  private seen = -1;
  private readonly timer: ReturnType<typeof setInterval>;

  constructor(
    private readonly service: ResourceDescriptionService,
    readonly refs: readonly ConstraintReference[],
  ) {
    this.render();
    this.timer = setInterval(() => this.render(), 2);
  }

  render(): void {
    const version = versionOf(this.service);
    if (version === this.seen) return;
    this.seen = version;
    this.renders++;
    this.shown = this.refs.map((ref) => this.service.describe(ref));
  }

  links(): (string | null)[] {
    return this.shown.map((description) => description?.links?.landingPage ?? null);
  }

  stop(): void {
    clearInterval(this.timer);
  }
}

function harness(
  options: { config?: Partial<ResourceDescriptionConfig>; document?: FakeDocument; access?: string } = {},
) {
  const server = new FakeServer();
  const http = new FakeHttp(server);
  const settings = new GlobalSettingsContextService();
  settings.terminologyBaseUrl = BASE;
  settings.accessContext = options.access ?? null;
  const injector = Injector.create({
    providers: [
      { provide: HttpClient, useValue: http },
      { provide: GlobalSettingsContextService, useValue: settings },
      { provide: RESOURCE_DESCRIPTION_CONFIG, useValue: { ...CONFIG, ...options.config } },
      ...(options.document ? [{ provide: DOCUMENT, useValue: options.document }] : []),
    ],
  }) as EnvironmentInjector;
  const service = runInInjectionContext(injector, () => new ResourceDescriptionService());
  const views: View[] = [];
  return {
    server,
    http,
    settings,
    service,
    view(refs: readonly ConstraintReference[]): View {
      const view = new View(service, refs);
      views.push(view);
      return view;
    },
    destroy(): void {
      for (const view of views) view.stop();
      injector.destroy();
    },
  };
}

/** Advances simulated time until the condition holds, and returns how long that took. */
function waitFor(condition: () => boolean, limitMs: number): number {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > limitMs) throw new Error(`Condition not reached within ${limitMs} ms`);
    vi.advanceTimersByTime(1);
  }
  return Date.now() - start;
}

const token = (prefix: string, n: number): string => `${prefix}-${String(n).padStart(22, 'x')}`;

const DOID_9351 = 'http://purl.obolibrary.org/obo/DOID_9351';
const LATEST: ConstraintReference = {
  type: 'class',
  sourceSystem: 'bioportal',
  sourceAcronym: 'DOID',
  termIri: DOID_9351,
};
const PINNED: ConstraintReference = { ...LATEST, version: { id: 'doid-v1' } };
const MISSING_PIN: ConstraintReference = { ...LATEST, version: { id: 'doid-v0' } };
const OTHER_AUTHORITY: ConstraintReference = { ...LATEST, sourceSystem: 'ols' };
const EPA_SET: ConstraintReference = {
  type: 'valueSet',
  sourceSystem: 'epa',
  sourceAcronym: 'EPA-PFAS',
  termBaseIri: 'https://cdxapps.epa.gov/oms-substance-registry-services/substance-list-details/477',
};

function described(ref: ConstraintReference, version: string, link: string): ResourceDescription {
  const normalized = normalizeConstraintReference(ref);
  if (!normalized) throw new Error('Not a constraint reference');
  return { constraint: { ...normalized, version: { id: version } }, links: { landingPage: link } };
}

/** The usual catalog: DOID at doid-v1 for latest and the pin, and one EPA value set. */
function seed(server: FakeServer): void {
  server.sources.set('DOID', token('s1', 1));
  server.sources.set('EPA-PFAS', token('s1', 2));
  server.set(LATEST, {
    validator: token('v1', 1),
    description: described(LATEST, 'doid-v1', 'https://bioportal.example/latest-v1'),
  });
  server.set(PINNED, {
    validator: token('v1', 2),
    description: described(PINNED, 'doid-v1', 'https://bioportal.example/pin-v1'),
  });
  server.set(EPA_SET, {
    validator: token('v1', 3),
    description: described(EPA_SET, 'epa-v1', 'https://epa.example/477'),
  });
}

describe('ResourceDescriptionService revision extension', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-13T12:00:00Z'));
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it('asks for the extension with the plain body and revalidates only with validators the server issued', () => {
    const h = harness();
    seed(h.server);
    const view = h.view([LATEST, PINNED]);
    waitFor(() => view.links()[1] !== null, 100);
    const firstShown = view.shown;
    const [cold] = h.http.posts();
    expect(cold.contentType).toBeNull();
    expect(cold.accept).toBe(RESOURCE_REVISION_ACCEPT);
    expect(itemsOf(cold).map((item) => Object.keys(item).sort())).toEqual([
      ['key', 'reference'],
      ['key', 'reference'],
    ]);

    vi.advanceTimersByTime(CONFIG.validatedTtlMs + CONFIG.revisionPollMs);
    const revalidations = h.http.revalidations();
    expect(revalidations).toHaveLength(1);
    expect(itemsOf(revalidations[0]).map((item) => item.ifNoneMatch)).toEqual([token('v1', 1), token('v1', 2)]);
    expect(h.server.counters).toMatchObject({
      plainCalls: 1,
      conditionalCalls: 1,
      unchangedItems: 2,
      refreshedItems: 0,
    });
    // A confirmation keeps the description the editor already shows.
    view.shown.forEach((description, i) => expect(description).toBe(firstShown[i]));
    // The quiet editor polled every second; every poll after the first was a body-free 304.
    expect(h.server.counters.polls).toBeGreaterThanOrEqual(20);
    expect(h.server.counters.notModifiedPolls).toBe(h.server.counters.polls - 1);
    expect(h.http.polls().every((poll) => poll.sources.join() === 'DOID')).toBe(true);
    h.destroy();
  });

  it('refreshes a moved latest within one poll and leaves pins and other sources alone', () => {
    const h = harness();
    seed(h.server);
    const view = h.view([LATEST, PINNED, EPA_SET]);
    waitFor(() => view.links().every((link) => link !== null), 100);
    vi.advanceTimersByTime(2_500);
    const before = h.http.posts().length;

    // An ingest moves latest to doid-v2 and changes the DOID revision; the pin's description stays.
    h.server.sources.set('DOID', token('s1', 11));
    h.server.set(LATEST, {
      validator: token('v1', 11),
      description: described(LATEST, 'doid-v2', 'https://bioportal.example/latest-v2'),
    });
    const latency = waitFor(() => view.links()[0] === 'https://bioportal.example/latest-v2', 2 * CONFIG.revisionPollMs);
    expect(latency).toBeLessThanOrEqual(CONFIG.revisionPollMs + CONFIG.batchWindowMs + 10);

    const sent = h.http.posts().slice(before);
    expect(sent).toHaveLength(1);
    expect(sent[0].contentType).toBe(RESOURCE_REVISION_MEDIA_TYPE);
    expect(itemsOf(sent[0]).map((item) => [item.reference.version ?? 'latest', item.ifNoneMatch])).toEqual([
      ['latest', token('v1', 1)],
      [{ id: 'doid-v1' }, token('v1', 2)],
    ]);
    expect(h.server.counters).toMatchObject({ unchangedItems: 1, refreshedItems: 1 });
    expect(view.links()).toEqual([
      'https://bioportal.example/latest-v2',
      'https://bioportal.example/pin-v1',
      'https://epa.example/477',
    ]);
    h.destroy();
  });

  it('never lets an answer that was in flight while latest moved hide the move', () => {
    const h = harness();
    seed(h.server);
    h.http.latencyMs = null;
    const first = h.view([LATEST]);
    vi.advanceTimersByTime(20);
    h.http.pending().forEach((exchange) => h.server.respond(exchange));
    vi.advanceTimersByTime(5);
    expect(first.links()).toEqual(['https://bioportal.example/latest-v1']);

    // A second view asks for the pin. Its answer was computed before the ingest and is still in flight.
    const second = h.view([PINNED]);
    vi.advanceTimersByTime(20);
    const inFlight = h.http.pending();
    expect(inFlight).toHaveLength(1);
    const staleAnswer = {
      results: [
        {
          key: itemsOf(inFlight[0])[0].key,
          description: described(PINNED, 'doid-v1', 'https://bioportal.example/pin-v1'),
          validator: token('v1', 2),
        },
      ],
      sources: { DOID: token('s1', 1) },
    };

    // The ingest lands, and a poll sent after that request reports the new revision first.
    h.server.sources.set('DOID', token('s1', 11));
    waitFor(() => h.http.pending().some((exchange) => exchange.method === 'GET'), CONFIG.revisionPollMs + 20);
    h.http
      .pending()
      .filter((exchange) => exchange.method === 'GET')
      .forEach((poll) => h.server.respond(poll));
    reply(inFlight[0], staleAnswer);
    vi.advanceTimersByTime(20);

    // Both descriptions were resolved under the old revision, so both are revalidated now.
    const revalidations = h.http.revalidations();
    expect(revalidations).toHaveLength(1);
    expect(
      itemsOf(revalidations[0])
        .map((item) => item.ifNoneMatch)
        .sort(),
    ).toEqual([token('v1', 1), token('v1', 2)]);
    expect(second.links()).toEqual(['https://bioportal.example/pin-v1']);
    h.destroy();
  });

  it('keeps a missing exact pin missing and refuses a description for another authority', () => {
    const h = harness();
    seed(h.server);
    h.server.set(MISSING_PIN, { error: { statusCode: 404, message: 'The requested version is not held' } });
    // A misbehaving server answers the other authority with the bioportal description.
    h.server.set(OTHER_AUTHORITY, {
      validator: token('v1', 4),
      description: described(LATEST, 'doid-v1', 'https://bioportal.example/latest-v1'),
    });
    const view = h.view([MISSING_PIN, OTHER_AUTHORITY, LATEST]);
    waitFor(() => view.links()[2] !== null, 100);
    expect(view.links()).toEqual([null, null, 'https://bioportal.example/latest-v1']);
    vi.advanceTimersByTime(3 * CONFIG.revisionPollMs);
    expect(view.links()[0]).toBeNull();
    for (const exchange of h.http.posts()) {
      for (const item of itemsOf(exchange)) {
        if (item.reference.sourceSystem === 'bioportal' && item.reference.version !== undefined) {
          expect(item.reference.version).toEqual(
            keyOf(item.reference) === keyOf(MISSING_PIN) ? { id: 'doid-v0' } : { id: 'doid-v1' },
          );
        }
      }
    }

    // A backfill adds the release. The source's revision moves, and the pin is asked again at once
    // rather than after its 20-second cooldown.
    h.server.sources.set('DOID', token('s1', 12));
    h.server.set(MISSING_PIN, {
      validator: token('v1', 5),
      description: described(MISSING_PIN, 'doid-v0', 'https://bioportal.example/pin-v0'),
    });
    const latency = waitFor(() => view.links()[0] === 'https://bioportal.example/pin-v0', 2 * CONFIG.revisionPollMs);
    expect(latency).toBeLessThanOrEqual(CONFIG.revisionPollMs + CONFIG.batchWindowMs + 10);
    h.destroy();
  });

  it('sends nothing when only sources the editor does not show change', () => {
    const h = harness();
    seed(h.server);
    const view = h.view([LATEST, EPA_SET]);
    waitFor(() => view.links().every((link) => link !== null), 100);
    const posts = h.http.posts().length;
    h.server.sources.set('HP', token('s1', 99));
    vi.advanceTimersByTime(5 * CONFIG.revisionPollMs);
    expect(h.http.posts()).toHaveLength(posts);
    expect(h.http.polls().every((poll) => poll.sources.join() === 'DOID,EPA-PFAS')).toBe(true);
    h.destroy();
  });

  it('isolates malformed validators and confirmations of a validator that was not sent', () => {
    const h = harness();
    seed(h.server);
    h.server.set(LATEST, {
      validator: 'not a token!',
      description: described(LATEST, 'doid-v1', 'https://bioportal.example/latest-v1'),
    });
    const view = h.view([LATEST, PINNED]);
    waitFor(() => view.links().every((link) => link !== null), 100);

    // Without a usable validator, latest keeps the short lifetime and is asked again in full.
    vi.advanceTimersByTime(CONFIG.latestTtlMs + CONFIG.revisionPollMs);
    const refetch = h.http.posts().at(-1);
    expect(refetch?.contentType).toBeNull();
    expect(itemsOf(refetch as Exchange).map((item) => item.ifNoneMatch)).toEqual([undefined]);

    // A server confirms the pin with a validator other than the one it was sent.
    h.server.intercept = (exchange) => {
      if (exchange.contentType !== RESOURCE_REVISION_MEDIA_TYPE) return false;
      reply(exchange, {
        results: itemsOf(exchange).map((item) => ({ key: item.key, unchanged: true, validator: token('v1', 77) })),
        sources: { DOID: token('s1', 1) },
      });
      return true;
    };
    const shownPin = view.shown[1];
    waitFor(
      () => h.http.revalidations().length === 1 && h.http.pending().length === 0,
      CONFIG.validatedTtlMs + CONFIG.revisionPollMs,
    );
    const broken = h.http.revalidations();
    expect(itemsOf(broken[0]).map((item) => item.ifNoneMatch)).toEqual([token('v1', 2)]);
    // The pin is still shown, and it is asked for in full once the short pause ends.
    vi.advanceTimersByTime(5);
    expect(view.shown[1]).toBe(shownPin);
    h.server.intercept = null;
    const afterBroken = h.http.posts().length;
    const pinRequests = () =>
      h.http
        .posts()
        .slice(afterBroken)
        .filter((exchange) => itemsOf(exchange).some((item) => keyOf(item.reference) === keyOf(PINNED)));
    waitFor(() => pinRequests().length > 0, CONFIG.transientErrorTtlMs + 2 * CONFIG.revisionPollMs);
    const retried = pinRequests();
    expect(itemsOf(retried[0]).find((item) => keyOf(item.reference) === keyOf(PINNED))?.ifNoneMatch).toBeUndefined();
    expect(view.links()).toEqual(['https://bioportal.example/latest-v1', 'https://bioportal.example/pin-v1']);
    h.destroy();
  });

  it('keeps the finite lifetimes against an older server and backs off its expiry sweep', () => {
    const h = harness();
    seed(h.server);
    h.server.extension = false;
    h.server.signal = false;
    const view = h.view([LATEST]);
    waitFor(() => view.links()[0] !== null, 100);
    vi.advanceTimersByTime(60_000);
    const posts = h.http.posts();
    expect(h.http.polls()).toHaveLength(0);
    expect(posts.every((exchange) => exchange.contentType === null)).toBe(true);
    expect(h.server.counters.refused).toBe(0);
    // Expired links are refreshed in a quiet editor, and the sweep's interval doubles up to its cap.
    expect(posts.length).toBeGreaterThanOrEqual(5);
    expect(posts.length).toBeLessThanOrEqual(10);
    const gaps = posts.slice(1).map((exchange, i) => exchange.sentAt - posts[i].sentAt);
    expect(gaps.at(-1)).toBe(CONFIG.maxRevisionPollMs);
    expect(gaps.at(-2)).toBe(CONFIG.maxRevisionPollMs);

    // A change that a refresh brings shows, and the sweep returns to its starting interval.
    h.server.set(LATEST, {
      validator: token('v1', 11),
      description: described(LATEST, 'doid-v2', 'https://bioportal.example/latest-v2'),
    });
    waitFor(() => view.links()[0] === 'https://bioportal.example/latest-v2', CONFIG.maxRevisionPollMs + 100);
    h.destroy();
  });

  it('asks again in the plain form when a server refuses the extension content type', () => {
    const h = harness();
    seed(h.server);
    const view = h.view([LATEST, PINNED]);
    waitFor(() => view.links().every((link) => link !== null), 100);
    // A rolling deployment puts an older server behind the same address.
    h.server.extension = false;
    h.server.signal = false;
    h.server.set(LATEST, {
      validator: token('v1', 11),
      description: described(LATEST, 'doid-v2', 'https://bioportal.example/latest-v2'),
    });
    waitFor(
      () => view.links()[0] === 'https://bioportal.example/latest-v2',
      CONFIG.validatedTtlMs + 2 * CONFIG.revisionPollMs,
    );
    expect(h.server.counters.refused).toBe(1);
    const refused = h.http.revalidations();
    expect(refused).toHaveLength(1);
    const retry = h.http.posts()[h.http.posts().indexOf(refused[0]) + 1];
    expect(retry.contentType).toBeNull();
    expect(retry.sentAt - refused[0].sentAt).toBeLessThanOrEqual(CONFIG.batchWindowMs);
    vi.advanceTimersByTime(30_000);
    expect(h.http.revalidations()).toHaveLength(1);
    h.destroy();
  });

  it('falls back to the finite lifetimes, still conditional, when the revision route is missing', () => {
    const h = harness();
    seed(h.server);
    h.server.signal = false;
    const view = h.view([LATEST]);
    waitFor(() => view.links()[0] !== null, 100);
    vi.advanceTimersByTime(CONFIG.latestTtlMs + 3 * CONFIG.revisionPollMs);
    expect(h.http.polls()).toHaveLength(1);
    expect(h.http.revalidations().length).toBeGreaterThanOrEqual(1);
    expect(h.server.counters.unchangedItems).toBe(h.server.counters.conditionalItems);
    h.destroy();
  });

  it('drops every description and validator on 401 or 403 and ignores a success that arrives afterwards', () => {
    const h = harness({ config: { maxBatchSize: 1 } });
    seed(h.server);
    const view = h.view([LATEST, PINNED]);
    waitFor(() => view.links().every((link) => link !== null), 100);

    // Both revalidations are in flight when one of them is refused.
    h.http.latencyMs = null;
    waitFor(
      () => h.http.pending().filter((exchange) => exchange.method === 'POST').length === 2,
      CONFIG.validatedTtlMs + 2 * CONFIG.revisionPollMs,
    );
    h.http
      .pending()
      .filter((exchange) => exchange.method === 'GET')
      .forEach((poll) => h.server.respond(poll));
    const [refusedExchange, lateExchange] = h.http.pending();
    fail(refusedExchange, 403);
    h.server.respond(lateExchange);
    vi.advanceTimersByTime(10);
    expect(view.links()).toEqual([null, null]);

    // After the pause, everything is asked for again without a validator.
    h.http.latencyMs = 1;
    const afterDenial = h.http.posts().length;
    waitFor(() => view.links().every((link) => link !== null), CONFIG.authErrorTtlMs + 2 * CONFIG.revisionPollMs);
    const again = h.http.posts().slice(afterDenial);
    expect(again.every((exchange) => itemsOf(exchange).every((item) => item.ifNoneMatch === undefined))).toBe(true);

    // A refused poll denies access just the same.
    h.server.intercept = (exchange) => {
      if (exchange.method !== 'GET') return false;
      fail(exchange, 401);
      return true;
    };
    waitFor(() => view.links().every((link) => link === null), CONFIG.maxRevisionPollMs + CONFIG.revisionPollMs);
    h.destroy();
  });

  it('never carries validators across an access-context change and absorbs a server key rotation', () => {
    const h = harness({ access: 'session-a' });
    seed(h.server);
    const view = h.view([LATEST, PINNED]);
    waitFor(() => view.links().every((link) => link !== null), 100);

    h.settings.accessContext = 'session-b';
    const afterSwitch = h.http.posts().length;
    vi.advanceTimersByTime(2 * CONFIG.revisionPollMs);
    expect(view.links().every((link) => link !== null)).toBe(true);
    const switched = h.http.posts().slice(afterSwitch);
    expect(switched).toHaveLength(1);
    expect(itemsOf(switched[0]).every((item) => item.ifNoneMatch === undefined)).toBe(true);

    // The server starts issuing different validators for the same descriptions.
    h.server.sources.set('DOID', token('s1', 21));
    h.server.set(LATEST, {
      validator: token('v1', 21),
      description: described(LATEST, 'doid-v1', 'https://bioportal.example/latest-v1'),
    });
    h.server.set(PINNED, {
      validator: token('v1', 22),
      description: described(PINNED, 'doid-v1', 'https://bioportal.example/pin-v1'),
    });
    const shown = view.shown;
    waitFor(() => h.server.counters.refreshedItems === 2, 2 * CONFIG.revisionPollMs);
    vi.advanceTimersByTime(20);
    expect(view.shown).toEqual(shown);
    // The next revalidation uses the new validators and is confirmed.
    vi.advanceTimersByTime(CONFIG.validatedTtlMs + CONFIG.revisionPollMs);
    expect(itemsOf(h.http.revalidations().at(-1) as Exchange).map((item) => item.ifNoneMatch)).toEqual([
      token('v1', 21),
      token('v1', 22),
    ]);
    expect(h.server.counters.unchangedItems).toBe(2);
    h.destroy();
  });

  it('keeps the last links while offline, backs off its polls and recovers', () => {
    const h = harness();
    seed(h.server);
    const view = h.view([LATEST]);
    waitFor(() => view.links()[0] !== null, 100);
    h.server.intercept = (exchange) => {
      if (exchange.method !== 'GET') return false;
      fail(exchange, 0);
      return true;
    };
    const offlineFrom = h.http.polls().length;
    vi.advanceTimersByTime(30_000);
    const offline = h.http.polls().slice(offlineFrom);
    // Each failed answer doubles the interval from the moment it arrives, up to the cap.
    const gaps = offline.slice(1).map((poll, i) => poll.sentAt - offline[i].sentAt);
    expect(gaps.slice(0, 4).map((gap) => Math.round(gap / 1_000) * 1_000)).toEqual([2_000, 4_000, 8_000, 8_000]);
    expect(Math.max(...gaps)).toBeLessThanOrEqual(CONFIG.maxRevisionPollMs + 5);
    expect(view.links()[0]).toBe('https://bioportal.example/latest-v1');

    h.server.intercept = null;
    const online = h.http.polls().length;
    vi.advanceTimersByTime(CONFIG.maxRevisionPollMs + 10);
    vi.advanceTimersByTime(3 * CONFIG.revisionPollMs);
    expect(h.http.polls().length - online).toBeGreaterThanOrEqual(3);
    h.destroy();
  });

  it('sends nothing while hidden and checks at once when shown again', () => {
    const doc = new FakeDocument();
    const h = harness({ document: doc });
    seed(h.server);
    const view = h.view([LATEST]);
    waitFor(() => view.links()[0] !== null, 100);
    expect(doc.listenerCount).toBe(1);

    h.http.latencyMs = null;
    waitFor(() => h.http.pending().length > 0, 2 * CONFIG.revisionPollMs);
    const inFlight = h.http.pending();
    doc.setVisible(false);
    expect(inFlight.every((exchange) => exchange.unsubscribed)).toBe(true);
    const hiddenAt = h.http.exchanges.length;
    vi.advanceTimersByTime(60_000);
    expect(h.http.exchanges).toHaveLength(hiddenAt);

    h.http.latencyMs = 1;
    doc.setVisible(true);
    vi.advanceTimersByTime(CONFIG.batchWindowMs + 5);
    const shownAgain = h.http.exchanges.slice(hiddenAt);
    expect(shownAgain.map((exchange) => exchange.method).sort()).toEqual(['GET', 'POST']);
    expect(shownAgain.find((exchange) => exchange.method === 'POST')?.contentType).toBe(RESOURCE_REVISION_MEDIA_TYPE);
    h.destroy();
  });

  it.each([
    { stage: 'queued', shownForMs: 5, sent: 0 },
    { stage: 'in flight', shownForMs: 15, sent: 1 },
  ])('asks again when shown after being hidden with its first lookup $stage', ({ shownForMs, sent }) => {
    const doc = new FakeDocument();
    const h = harness({ document: doc });
    seed(h.server);
    h.http.latencyMs = null;
    const view = h.view([LATEST]);
    vi.advanceTimersByTime(shownForMs);
    expect(h.http.exchanges).toHaveLength(sent);

    doc.setVisible(false);
    expect(h.http.pending()).toHaveLength(0);
    vi.advanceTimersByTime(60_000);
    expect(h.http.exchanges).toHaveLength(sent);
    expect(view.links()).toEqual([null]);

    h.http.latencyMs = 1;
    const version = versionOf(h.service);
    doc.setVisible(true);
    expect(versionOf(h.service)).toBe(version + 1);
    waitFor(() => view.links()[0] === 'https://bioportal.example/latest-v1', 100);
    expect(h.http.exchanges).toHaveLength(sent + 1);

    // Polling continues at its usual interval.
    vi.advanceTimersByTime(3 * CONFIG.revisionPollMs);
    expect(h.http.polls()).toHaveLength(3);
    expect(h.http.posts()).toHaveLength(sent + 1);
    h.destroy();
  });

  it('asks only under the current access context when it changed while the first lookup was hidden', () => {
    const doc = new FakeDocument();
    const h = harness({ document: doc, access: 'session-a' });
    seed(h.server);
    h.http.latencyMs = null;
    const view = h.view([LATEST]);
    vi.advanceTimersByTime(15);
    const [abandoned] = h.http.pending();
    doc.setVisible(false);
    h.settings.accessContext = 'session-b';
    h.server.set(LATEST, {
      validator: token('v1', 31),
      description: described(LATEST, 'doid-v1', 'https://bioportal.example/session-b'),
    });

    h.http.latencyMs = 1;
    doc.setVisible(true);
    // The abandoned answer of the previous session arrives late and is ignored.
    reply(abandoned, {
      results: [
        {
          key: itemsOf(abandoned)[0].key,
          description: described(LATEST, 'doid-v1', 'https://bioportal.example/session-a'),
        },
      ],
    });
    vi.advanceTimersByTime(5);
    expect(view.links()).toEqual([null]);
    waitFor(() => view.links()[0] === 'https://bioportal.example/session-b', 100);
    expect(h.http.posts()).toHaveLength(2);
    h.destroy();
  });

  it.each([
    { hidden: 'briefly', hiddenForMs: 100 },
    { hidden: 'past the pause', hiddenForMs: 60_000 },
  ])('keeps the pause after a refused first lookup and recovers when hidden $hidden', ({ hiddenForMs }) => {
    const doc = new FakeDocument();
    const h = harness({ document: doc });
    seed(h.server);
    h.http.latencyMs = null;
    const view = h.view([LATEST]);
    vi.advanceTimersByTime(15);
    fail(h.http.pending()[0], 403);
    const refusedAt = Date.now();
    h.http.latencyMs = 1;

    doc.setVisible(false);
    vi.advanceTimersByTime(hiddenForMs);
    expect(h.http.exchanges).toHaveLength(1);
    doc.setVisible(true);
    waitFor(() => view.links()[0] !== null, CONFIG.authErrorTtlMs + 2 * CONFIG.revisionPollMs);
    expect(h.http.posts()).toHaveLength(2);
    expect(h.http.posts()[1].sentAt - refusedAt).toBeGreaterThanOrEqual(CONFIG.authErrorTtlMs);
    h.destroy();
  });

  it('defers a first lookup requested while the editor is already hidden', () => {
    const doc = new FakeDocument();
    doc.setVisible(false);
    const h = harness({ document: doc });
    seed(h.server);
    const view = h.view([LATEST]);
    vi.advanceTimersByTime(1_000);
    expect(h.http.exchanges).toHaveLength(0);
    expect(view.links()).toEqual([null]);
    doc.setVisible(true);
    waitFor(() => view.links()[0] !== null, 100);
    expect(h.http.posts()).toHaveLength(1);
    h.destroy();
  });

  it('does nothing when hidden and shown before anything was asked for', () => {
    const doc = new FakeDocument();
    const h = harness({ document: doc });
    seed(h.server);
    const version = versionOf(h.service);
    doc.setVisible(false);
    doc.setVisible(true);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(versionOf(h.service)).toBe(version);
    expect(h.http.exchanges).toHaveLength(0);
    h.destroy();
  });

  it('stops timers, listeners and in-flight work when the editor is destroyed', () => {
    const doc = new FakeDocument();
    const h = harness({ document: doc });
    seed(h.server);
    const view = h.view([LATEST]);
    waitFor(() => view.links()[0] !== null, 100);
    h.http.latencyMs = null;
    waitFor(() => h.http.pending().length > 0, 2 * CONFIG.revisionPollMs);
    const inFlight = h.http.pending();
    h.destroy();
    expect(doc.listenerCount).toBe(0);
    expect(inFlight.every((exchange) => exchange.unsubscribed)).toBe(true);
    const count = h.http.exchanges.length;
    vi.advanceTimersByTime(60_000);
    expect(h.http.exchanges).toHaveLength(count);
    expect(h.service.describe(LATEST)).toBeNull();
  });

  it('deduplicates revalidations across views and sends no request per keystroke', () => {
    const h = harness();
    seed(h.server);
    const views = Array.from({ length: 50 }, () => h.view([LATEST]));
    for (let keystroke = 0; keystroke < 100; keystroke++) {
      for (const view of views) h.service.describe(view.refs[0]);
      vi.advanceTimersByTime(1);
    }
    expect(h.http.posts()).toHaveLength(1);
    expect(itemsOf(h.http.posts()[0])).toHaveLength(1);
    vi.advanceTimersByTime(CONFIG.validatedTtlMs);
    for (let keystroke = 0; keystroke < 100; keystroke++) {
      for (const view of views) h.service.describe(view.refs[0]);
      vi.advanceTimersByTime(1);
    }
    expect(h.http.revalidations()).toHaveLength(1);
    expect(itemsOf(h.http.revalidations()[0])).toHaveLength(1);
    h.destroy();
  });
});

describe('ResourceDescriptionService recovery of lookups that failed or were dropped', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-13T12:00:00Z'));
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it.each([
    { failure: 'an unreachable network', answer: (exchange: Exchange) => fail(exchange, 0) },
    { failure: 'an unavailable service', answer: (exchange: Exchange) => fail(exchange, 503) },
    { failure: 'a malformed answer', answer: (exchange: Exchange) => reply(exchange, 'not a batch answer') },
  ])('asks again when the first lookup after a hidden start meets $failure', ({ answer }) => {
    const doc = new FakeDocument();
    const h = harness({ document: doc });
    seed(h.server);
    h.http.latencyMs = null;
    const view = h.view([LATEST, EPA_SET]);
    vi.advanceTimersByTime(15);
    doc.setVisible(false);
    vi.advanceTimersByTime(60_000);
    doc.setVisible(true);
    vi.advanceTimersByTime(15);
    expect(h.http.posts()).toHaveLength(2);
    answer(h.http.pending()[0]);
    const failedAt = Date.now();

    h.http.latencyMs = 1;
    waitFor(() => view.links().every((link) => link !== null), CONFIG.revisionPollMs + 100);
    expect(h.http.posts()).toHaveLength(3);
    expect(h.http.posts()[2].sentAt - failedAt).toBeGreaterThanOrEqual(CONFIG.transientErrorTtlMs);
    h.destroy();
  });

  it('asks an older server again after its single lookup failed', () => {
    const h = harness();
    let available = false;
    h.server.intercept = (exchange) => {
      if (exchange.url === BASE + 'resources/describe') fail(exchange, 404);
      else if (!available) fail(exchange, 503);
      else reply(exchange, described(LATEST, 'doid-v1', 'https://bioportal.example/latest-v1'));
      return true;
    };
    const view = h.view([LATEST]);
    vi.advanceTimersByTime(20);
    expect(h.http.posts()).toHaveLength(2);
    expect(h.http.pending()).toHaveLength(0);

    available = true;
    waitFor(() => view.links()[0] !== null, CONFIG.revisionPollMs + 100);
    expect(h.http.posts().map((exchange) => exchange.url)).toEqual([
      BASE + 'resources/describe',
      BASE + 'resources/description',
      BASE + 'resources/description',
    ]);
    h.destroy();
  });

  it('backs off its retries while nothing has ever been answered', () => {
    const h = harness();
    h.server.intercept = (exchange) => {
      fail(exchange, 503);
      return true;
    };
    h.view([LATEST, EPA_SET]);
    vi.advanceTimersByTime(60_000);
    const posts = h.http.posts();
    expect(posts.length).toBeGreaterThanOrEqual(5);
    expect(posts.length).toBeLessThanOrEqual(10);
    expect(posts[posts.length - 1].sentAt - posts[posts.length - 2].sentAt).toBeGreaterThanOrEqual(
      CONFIG.maxRevisionPollMs,
    );
    expect(h.http.polls()).toHaveLength(0);
    h.destroy();
  });

  it.each([
    { state: 'queued', sent: 0, answer: null },
    { state: 'refused', sent: 1, answer: (exchange: Exchange) => fail(exchange, 403) },
    {
      state: 'answered as not found',
      sent: 1,
      answer: (exchange: Exchange) =>
        reply(exchange, { results: [{ key: itemsOf(exchange)[0].key, error: { statusCode: 404 } }], sources: {} }),
    },
  ])('asks again under a new access context when the only lookup was $state', ({ sent, answer }) => {
    const h = harness({ access: 'session-a' });
    seed(h.server);
    h.http.latencyMs = null;
    const view = h.view([LATEST]);
    vi.advanceTimersByTime(answer === null ? 5 : 15);
    expect(h.http.posts()).toHaveLength(sent);
    answer?.(h.http.pending()[0]);

    h.settings.accessContext = 'session-b';
    h.http.latencyMs = 1;
    waitFor(() => view.links()[0] !== null, CONFIG.revisionPollMs + 100);
    expect(h.http.posts()).toHaveLength(sent + 1);
    expect(itemsOf(h.http.posts()[sent]).map((item) => item.ifNoneMatch)).toEqual([undefined]);
    h.destroy();
  });

  it('never shows an answer of the previous access context that arrives after the change', () => {
    const h = harness({ access: 'session-a' });
    seed(h.server);
    h.http.latencyMs = null;
    const view = h.view([LATEST]);
    vi.advanceTimersByTime(15);
    const [previous] = h.http.pending();

    h.settings.accessContext = 'session-b';
    h.http.latencyMs = 1;
    reply(previous, {
      results: [
        {
          key: itemsOf(previous)[0].key,
          description: described(LATEST, 'doid-v1', 'https://bioportal.example/session-a'),
          validator: token('v1', 41),
        },
      ],
      sources: { DOID: token('s1', 41) },
    });
    const shown = new Set<string | null>();
    waitFor(() => {
      shown.add(view.links()[0]);
      return view.links()[0] !== null;
    }, 100);
    expect([...shown]).toEqual([null, 'https://bioportal.example/latest-v1']);
    expect(itemsOf(h.http.posts()[1]).map((item) => item.ifNoneMatch)).toEqual([undefined]);
    h.destroy();
  });
});

const PROVIDERS = ['bioportal', 'ols', 'epa', 'cadsr'];
const LARGE_SOURCES = 12;
const TERMS_PER_SOURCE = 20;
const LARGE_HELD = LARGE_SOURCES * (TERMS_PER_SOURCE - 1);

/**
 * An artifact with 240 references to 12 sources of four providers. Floating and pinned references
 * alternate, and the last pin of each source is not held.
 */
function seedLargeArtifact(server: FakeServer, session = 'session-a'): ConstraintReference[] {
  const refs: ConstraintReference[] = [];
  for (let source = 0; source < LARGE_SOURCES; source++) {
    const sourceSystem = PROVIDERS[source % PROVIDERS.length];
    const sourceAcronym = `SRC-${String(source).padStart(2, '0')}`;
    server.sources.set(sourceAcronym, token('s1', source));
    for (let term = 0; term < TERMS_PER_SOURCE; term++) {
      const ref: ConstraintReference = {
        type: 'class',
        sourceSystem,
        sourceAcronym,
        termIri: `https://terms.example/${source}/${term}`,
        ...(term % 2 === 1 ? { version: { id: 'r1' } } : {}),
      };
      refs.push(ref);
      server.set(
        ref,
        term === TERMS_PER_SOURCE - 1
          ? { error: { statusCode: 404, message: 'The requested version is not held' } }
          : {
              validator: token('v1', source * TERMS_PER_SOURCE + term),
              description: described(ref, 'r1', `https://${sourceSystem}.example/${session}/${source}/${term}`),
            },
      );
    }
  }
  return refs;
}

const linkedCount = (view: View): number => view.links().filter((link) => link !== null).length;
const batchSizes = (exchanges: readonly Exchange[]): number[] => exchanges.map((exchange) => itemsOf(exchange).length);
const conditionalCount = (exchanges: readonly Exchange[]): number =>
  exchanges.flatMap((exchange) => itemsOf(exchange)).filter((item) => item.ifNoneMatch !== undefined).length;

describe('ResourceDescriptionService requests when a large mixed-provider artifact is reopened', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-13T12:00:00Z'));
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it('sends nothing within the lifetime, and one poll with one conditional pass after a long hidden spell', () => {
    const doc = new FakeDocument();
    const h = harness({ document: doc });
    const refs = seedLargeArtifact(h.server);
    const first = h.view(refs);
    waitFor(() => linkedCount(first) === LARGE_HELD, 200);
    expect(batchSizes(h.http.posts())).toEqual([100, 100, 40]);
    expect(h.http.exchanges).toHaveLength(3);
    const cold = { ...h.server.counters };

    // The artifact is installed again in the same editor.
    first.stop();
    h.service.cancelPending();
    const view = h.view(refs);
    const links = first.links();
    expect(view.links()).toEqual(links);
    vi.advanceTimersByTime(CONFIG.batchWindowMs + 5);
    expect(h.http.exchanges).toHaveLength(3);

    // The tab is hidden until every lifetime, that of the missing pins included, has ended.
    doc.setVisible(false);
    vi.advanceTimersByTime(CONFIG.validatedTtlMs + CONFIG.revisionPollMs);
    expect(h.http.exchanges).toHaveLength(3);
    doc.setVisible(true);
    waitFor(() => h.server.counters.unchangedItems === LARGE_HELD && h.http.pending().length === 0, 200);
    const warm = { ...h.server.counters };
    const revalidations = h.http.posts().slice(3);
    expect(batchSizes(revalidations)).toEqual([100, 100, 40]);
    expect(conditionalCount(revalidations)).toBe(LARGE_HELD);
    expect(warm.refreshedItems).toBe(0);
    expect(h.http.polls()).toHaveLength(1);
    expect(h.http.polls()[0].sources).toHaveLength(LARGE_SOURCES);
    expect(view.links()).toEqual(links);
    const warmBytes = warm.bytesReceived - cold.bytesReceived;
    expect(warmBytes).toBeLessThan(cold.bytesReceived / 2);

    // A quiet visible editor then sends one poll per interval, each answered by a 304.
    vi.advanceTimersByTime(3 * CONFIG.revisionPollMs);
    expect(h.http.polls()).toHaveLength(4);
    expect(h.server.counters.notModifiedPolls).toBe(3);
    expect(h.http.posts()).toHaveLength(6);

    // One source moves: only its references are asked again, its missing pin without a validator.
    const moved = 3 * TERMS_PER_SOURCE;
    h.server.sources.set('SRC-03', token('s1', 100));
    h.server.set(refs[moved], {
      validator: token('v1', 1_000),
      description: described(refs[moved], 'r2', 'https://cadsr.example/moved'),
    });
    waitFor(() => view.links()[moved] === 'https://cadsr.example/moved', 2 * CONFIG.revisionPollMs);
    const refresh = h.http.posts().slice(6);
    expect(batchSizes(refresh)).toEqual([TERMS_PER_SOURCE]);
    expect(itemsOf(refresh[0]).every((item) => item.reference.sourceAcronym === 'SRC-03')).toBe(true);
    expect(conditionalCount(refresh)).toBe(TERMS_PER_SOURCE - 1);
    console.info(
      '[large-artifact-reopen]',
      JSON.stringify({
        references: refs.length,
        coldPosts: 3,
        coldBytesSent: cold.bytesSent,
        coldBytesReceived: cold.bytesReceived,
        reopenPosts: revalidations.length,
        reopenBytesSent: warm.bytesSent - cold.bytesSent,
        reopenBytesReceived: warmBytes,
      }),
    );
    h.destroy();
  });

  it('asks again for only the batch that failed', () => {
    const h = harness();
    const refs = seedLargeArtifact(h.server);
    h.server.intercept = (exchange) => {
      if (exchange !== h.http.posts()[1]) return false;
      fail(exchange, 503);
      return true;
    };
    const view = h.view(refs);
    vi.advanceTimersByTime(50);
    expect(batchSizes(h.http.posts())).toEqual([100, 100, 40]);
    expect(linkedCount(view)).toBe(LARGE_HELD - 95);
    waitFor(() => linkedCount(view) === LARGE_HELD, 2 * CONFIG.revisionPollMs);
    const [, failed, , retried] = h.http.posts();
    expect(h.http.posts()).toHaveLength(4);
    expect(itemsOf(retried).map((item) => item.reference)).toEqual(itemsOf(failed).map((item) => item.reference));
    expect(conditionalCount([retried])).toBe(0);
    h.destroy();
  });

  it('drops every link and validator when the access context changed while the tab was hidden', () => {
    const doc = new FakeDocument();
    const h = harness({ document: doc, access: 'session-a' });
    const refs = seedLargeArtifact(h.server);
    const view = h.view(refs);
    waitFor(() => linkedCount(view) === LARGE_HELD, 200);
    doc.setVisible(false);
    h.settings.accessContext = 'session-b';
    seedLargeArtifact(h.server, 'session-b');
    vi.advanceTimersByTime(60_000);
    doc.setVisible(true);
    view.render();
    expect(linkedCount(view)).toBe(0);
    waitFor(() => linkedCount(view) === LARGE_HELD, 200);
    expect(view.links().every((link) => link === null || link.includes('/session-b/'))).toBe(true);
    const switched = h.http.posts().slice(3);
    expect(batchSizes(switched)).toEqual([100, 100, 40]);
    expect(conditionalCount(switched)).toBe(0);
    expect(h.http.polls()).toHaveLength(0);
    h.destroy();
  });

  it('polls once per editor and interval, with the same sources, when several editors show the artifact', () => {
    const editors = [0, 1, 2].map(() => harness({ access: 'session-a' }));
    const views = editors.map((h) => h.view(seedLargeArtifact(h.server)));
    waitFor(() => views.every((view) => linkedCount(view) === LARGE_HELD), 200);
    vi.advanceTimersByTime(3 * CONFIG.revisionPollMs + 50);
    expect(editors.map((h) => h.http.posts().length)).toEqual([3, 3, 3]);
    expect(editors.map((h) => h.http.polls().length)).toEqual([3, 3, 3]);
    const requested = new Set(editors.flatMap((h) => h.http.polls().map((poll) => poll.sources.join())));
    expect(requested.size).toBe(1);
    editors.forEach((h) => h.destroy());
  });

  it('cancels its concurrent batches and leaves no timer when destroyed', () => {
    const doc = new FakeDocument();
    const h = harness({ document: doc });
    const refs = seedLargeArtifact(h.server);
    h.http.latencyMs = null;
    h.view(refs);
    vi.advanceTimersByTime(15);
    h.server.respond(h.http.pending()[0]);
    const inFlight = h.http.pending();
    expect(batchSizes(inFlight)).toEqual([100, 40]);
    h.destroy();
    expect(inFlight.every((exchange) => exchange.unsubscribed)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    expect(doc.listenerCount).toBe(0);
    inFlight.forEach((exchange) => h.server.respond(exchange));
    expect(refs.every((ref) => h.service.describe(ref) === null)).toBe(true);
    expect(h.http.exchanges).toHaveLength(3);
  });
});

interface RecordedState {
  readonly name: string;
  readonly sources: Readonly<Record<string, string>>;
  readonly answers: Readonly<Record<string, Answer>>;
}

interface RecordedExchange {
  readonly state: string;
  readonly purpose: string;
  readonly request: { readonly items?: readonly { readonly ref: string; readonly ifNoneMatch?: string }[] };
  readonly response: { readonly outcomes?: Readonly<Record<string, string>> };
}

interface RecordedFixture {
  readonly mediaType: string;
  readonly accept: string;
  readonly references: Readonly<Record<string, ConstraintReference>>;
  readonly states: readonly RecordedState[];
  readonly exchanges: readonly RecordedExchange[];
  readonly totals: Readonly<Record<string, number>>;
}

describe('ResourceDescriptionService replay of the exchange recorded against the Java server', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-13T12:00:00Z'));
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it('revalidates exactly what the Java client revalidated, with the same validators and outcomes', () => {
    const fixture = recorded as unknown as RecordedFixture;
    expect(fixture.mediaType).toBe(RESOURCE_REVISION_MEDIA_TYPE);
    expect(fixture.accept).toBe(RESOURCE_REVISION_ACCEPT);
    const names = Object.keys(fixture.references);
    const refs = names.map((name) => fixture.references[name]);
    const nameOf = new Map(names.map((name) => [keyOf(fixture.references[name]), name]));
    const h = harness();
    const load = (state: RecordedState): void => {
      h.server.answers.clear();
      h.server.sources.clear();
      for (const name of names) h.server.answers.set(keyOf(fixture.references[name]), state.answers[name]);
      for (const [acronym, revision] of Object.entries(state.sources)) h.server.sources.set(acronym, revision);
    };
    const shows = (view: View, state: RecordedState): boolean =>
      names.every((name, i) => {
        const answer = state.answers[name];
        const expected = 'description' in answer ? sanitizeResourceDescription(answer.description, refs[i]) : null;
        return JSON.stringify(view.shown[i]) === JSON.stringify(expected);
      });
    const named = (exchange: Exchange) =>
      itemsOf(exchange)
        .map((item) => ({
          ref: nameOf.get(keyOf(item.reference)) ?? 'unknown',
          ...(item.ifNoneMatch === undefined ? {} : { ifNoneMatch: item.ifNoneMatch }),
        }))
        .sort((a, b) => a.ref.localeCompare(b.ref));
    const outcomesOf = (exchange: Exchange): Record<string, string> =>
      Object.fromEntries(
        [...(h.server.outcomes.get(exchange) ?? new Map<string, string>())].map(([key, outcome]) => [
          nameOf.get(key),
          outcome,
        ]),
      );
    const recordedRevalidation = (state: string): RecordedExchange | undefined =>
      fixture.exchanges.find((exchange) => exchange.state === state && exchange.purpose === 'revalidate');
    const expectSameAsRecorded = (sent: Exchange, state: string): void => {
      const expected = recordedRevalidation(state);
      if (!expected) throw new Error('No revalidation was recorded in ' + state);
      expect(named(sent)).toEqual([...(expected.request.items ?? [])].sort((a, b) => a.ref.localeCompare(b.ref)));
      expect(outcomesOf(sent)).toEqual(expected.response.outcomes);
    };

    const [initial, ...changes] = fixture.states;
    expect([initial.name, ...changes.map((state) => state.name)]).toEqual([
      'initial',
      'latestMoved',
      'linkCorrected',
      'unrelatedRelease',
      'sourceWithdrawn',
    ]);

    // Cold open: one plain request for every reference.
    load(initial);
    const view = h.view(refs);
    const coldLatency = waitFor(() => shows(view, initial), 100);
    expect(h.http.posts()).toHaveLength(1);
    expect(named(h.http.posts()[0]).map((item) => item.ref)).toEqual([...names].sort());
    expect(named(h.http.posts()[0]).every((item) => item.ifNoneMatch === undefined)).toBe(true);

    // The lifetime lapses in a quiet editor: one revalidation of everything it holds.
    vi.advanceTimersByTime(CONFIG.validatedTtlMs + CONFIG.revisionPollMs);
    expect(h.http.revalidations()).toHaveLength(1);
    expectSameAsRecorded(h.http.revalidations()[0], 'initial');

    const latencies: Record<string, number> = {};
    for (const state of changes) {
      const before = h.http.revalidations().length;
      const posts = h.http.posts().length;
      load(state);
      if (recordedRevalidation(state.name)) {
        latencies[state.name] = waitFor(
          () => shows(view, state) && h.http.revalidations().length > before && h.http.pending().length === 0,
          CONFIG.revisionPollMs + 100,
        );
        const sent = h.http.revalidations().slice(before);
        expect(sent).toHaveLength(1);
        expectSameAsRecorded(sent[0], state.name);
        expect(latencies[state.name]).toBeLessThanOrEqual(CONFIG.revisionPollMs + CONFIG.batchWindowMs + 10);
      } else {
        vi.advanceTimersByTime(3 * CONFIG.revisionPollMs);
        expect(h.http.posts()).toHaveLength(posts);
        expect(shows(view, state)).toBe(true);
      }
    }

    // The counts the Java client recorded, reached by CEE's own scheduling.
    expect({
      unconditionalCalls: h.server.counters.plainCalls,
      revalidationCalls: h.server.counters.conditionalCalls,
      revalidatedItems: h.server.counters.conditionalItems,
      unchangedItems: h.server.counters.unchangedItems,
      refreshedItems: h.server.counters.refreshedItems,
    }).toEqual({
      unconditionalCalls: fixture.totals['unconditionalCalls'],
      revalidationCalls: fixture.totals['revalidationCalls'],
      revalidatedItems: fixture.totals['revalidatedItems'],
      unchangedItems: fixture.totals['unchangedItems'],
      refreshedItems: fixture.totals['refreshedItems'],
    });
    console.info(
      '[revision-replay]',
      JSON.stringify({
        counters: h.server.counters,
        coldLatencyMs: coldLatency,
        invalidationLatencyMs: latencies,
        elapsedMs: Date.now() - new Date('2026-12-13T12:00:00Z').getTime(),
      }),
    );
    h.destroy();
  });
});
