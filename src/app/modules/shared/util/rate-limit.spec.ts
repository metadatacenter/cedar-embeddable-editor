import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SemanticChecks } from '../validation/semantic-checks';
import { fetchWhenAllowed, retryDelay } from './rate-limit';

/** A refusal as the server sends it, with the wait it states when it states one. */
function refusal(retryAfter?: string): Response {
  return new Response('{}', { status: 429, headers: retryAfter === undefined ? {} : { 'Retry-After': retryAfter } });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('retryDelay', () => {
  it('waits the seconds or until the date the server states, and longer after each further refusal', () => {
    expect(retryDelay('3', 1)).toBe(3000);
    expect(retryDelay('3', 2)).toBe(6000);
    expect(retryDelay('3', 3)).toBe(12000);
    vi.setSystemTime(new Date('2026-12-24T12:00:00Z'));
    expect(retryDelay('Thu, 24 Dec 2026 12:00:05 GMT', 1)).toBe(5000);
  });

  it('waits a second when the server states no wait it can read', () => {
    for (const unreadable of [null, '', 'soon', '0', '-4', 'Thu, 24 Dec 2020 12:00:00 GMT']) {
      expect(retryDelay(unreadable, 1)).toBe(1000);
    }
  });

  it('spreads the requests refused together over as much time again', () => {
    vi.mocked(Math.random).mockReturnValue(0.5);
    expect(retryDelay('2', 1)).toBe(3000);
  });
});

describe('fetchWhenAllowed', () => {
  it('sends a refused request again once the stated wait is over, and not before', async () => {
    const send = vi.fn().mockResolvedValueOnce(refusal('2')).mockResolvedValueOnce(new Response('{"ok":true}'));
    vi.stubGlobal('fetch', send);
    const init = { method: 'POST', body: '{"q":1}' };
    const answered = fetchWhenAllowed('/lookup', init, 30_000);
    await vi.advanceTimersByTimeAsync(1999);
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect((await answered).status).toBe(200);
    expect(send.mock.calls).toEqual([
      ['/lookup', init],
      ['/lookup', init],
    ]);
  });

  it('returns any other answer at once', async () => {
    for (const status of [200, 404, 502, 503]) {
      const send = vi.fn(async () => new Response('{}', { status, headers: { 'Retry-After': '1' } }));
      vi.stubGlobal('fetch', send);
      expect((await fetchWhenAllowed('/lookup', {}, 30_000)).status).toBe(status);
      expect(send).toHaveBeenCalledTimes(1);
    }
  });

  it('returns the refusal when another wait would outlast the time allowed', async () => {
    const send = vi.fn(async () => refusal('4'));
    vi.stubGlobal('fetch', send);
    const answered = fetchWhenAllowed('/lookup', {}, 30_000);
    await vi.advanceTimersByTimeAsync(30_000);
    expect((await answered).status).toBe(429);
    // Sent at 0, 4, 12 and 28 seconds. A fifth request would wait until 60.
    expect(send).toHaveBeenCalledTimes(4);

    send.mockClear();
    send.mockResolvedValue(refusal('3600'));
    expect((await fetchWhenAllowed('/lookup', {}, 30_000)).status).toBe(429);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('ends a wait, and sends nothing more, when the request is cancelled', async () => {
    const send = vi.fn(async () => refusal('2'));
    vi.stubGlobal('fetch', send);
    const controller = new AbortController();
    const outcome = fetchWhenAllowed('/lookup', { signal: controller.signal }, 30_000).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(500);
    controller.abort();
    expect(await outcome).toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not start a wait for a request cancelled while its refusal arrived', async () => {
    const controller = new AbortController();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        controller.abort();
        return refusal('2');
      }),
    );
    await expect(fetchWhenAllowed('/lookup', { signal: controller.signal }, 30_000)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('the checks of a document holding many terms', () => {
  it('verifies every term although the server refuses most of them at first', async () => {
    let allowed = 15;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        if (allowed-- <= 0) return refusal('1');
        const { termIri } = JSON.parse(String(init.body)) as { termIri: string };
        return new Response(
          JSON.stringify({ iri: termIri, status: 'passed', code: 'controlledTermVerified', message: 'Verified.' }),
        );
      }),
    );
    const refill = setInterval(() => (allowed = Math.min(15, Math.max(0, allowed) + 10)), 1000);
    const checks = new SemanticChecks(() => undefined);
    const inspect = (term: number) =>
      checks.inspect('/validate-term', { termIri: `urn:${term}`, valueConstraints: {} }, `urn:${term}`);
    const terms = Array.from({ length: 40 }, (_, term) => term);
    terms.forEach(inspect);
    await vi.advanceTimersByTimeAsync(29_000);
    clearInterval(refill);
    expect(checks.pending).toBe(false);
    expect(terms.map((term) => inspect(term).status)).toEqual(terms.map(() => 'passed'));
  });
});
