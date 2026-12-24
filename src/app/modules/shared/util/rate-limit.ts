/**
 * How long to wait before sending a refused request again, in milliseconds.
 *
 * `Retry-After` states the wait in seconds or as a date. Without a readable one the wait starts from a
 * second, which is what CEDAR's own limit states. Each further refusal of the same request doubles the
 * wait, and up to as much again is added at random, so that the requests of one page do not all return at
 * once and refuse each other again.
 */
export function retryDelay(retryAfter: string | null, refusals: number): number {
  const stated = retryAfter?.trim() ?? '';
  const seconds = /^\d+$/.test(stated) ? Number(stated) : (Date.parse(stated) - Date.now()) / 1000;
  const wait = Number.isFinite(seconds) && seconds > 0 ? seconds : 1;
  return wait * 1000 * 2 ** (refusals - 1) * (1 + Math.random());
}

/**
 * `fetch`, sent again after the stated wait when the server answers 429.
 *
 * A server limiting its callers refuses the requests a page sends in one burst, such as a check of every
 * term a template holds, and serves them a moment later. The refusal itself is returned once another wait
 * would pass `budgetMs`, so the caller reports it as it reports any other. An aborted `signal` ends a wait.
 */
export async function fetchWhenAllowed(input: string, init: RequestInit, budgetMs: number): Promise<Response> {
  const started = Date.now();
  for (let refusals = 1; ; refusals++) {
    const response = await fetch(input, init);
    if (response.status !== 429) return response;
    const wait = retryDelay(response.headers.get('Retry-After'), refusals);
    if (Date.now() - started + wait > budgetMs) return response;
    await pause(wait, init.signal);
  }
}

function pause(ms: number, signal: AbortSignal | null | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const stop = (): void => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, ms);
    signal?.addEventListener('abort', stop, { once: true });
  });
}
