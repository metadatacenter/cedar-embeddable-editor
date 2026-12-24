import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { defer, firstValueFrom, of, throwError } from 'rxjs';
import { FieldComponent } from '../models/component/field-component.model';
import { InputType } from '../models/input-type.model';
import { ControlledFieldDataService } from './controlled-field-data.service';
import { ExternalAuthorityLookupService } from './external-authority-lookup.service';
import { MessageHandlerService } from './message-handler.service';
import { waitWhenRateLimited } from './rate-limit-http';

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('waitWhenRateLimited', () => {
  const refused = (retryAfter: string) =>
    new HttpErrorResponse({ status: 429, headers: new HttpHeaders({ 'Retry-After': retryAfter }) });

  /** An `HttpClient` that gives these answers in turn, counting the requests it is sent. */
  function client(...answers: unknown[]) {
    const sent = vi.fn(() => {
      const answer = answers.length > 1 ? answers.shift() : answers[0];
      return answer instanceof HttpErrorResponse ? throwError(() => answer) : of(answer);
    });
    return { sent, http: { get: () => defer(sent), post: () => defer(sent) } as unknown as HttpClient };
  }
  const messages = { error: vi.fn(), errorObject: vi.fn() } as unknown as MessageHandlerService;

  it('holds a term search and an authority lookup until the server allows them', async () => {
    const term = { '@id': 'urn:heart', prefLabel: 'Heart' };
    const terminology = client(refused('2'), { collection: [term] });
    const terms = new ControlledFieldDataService(terminology.http, messages);
    terms.setIntegratedSearchUrl('https://terminology.example/bioportal/integrated-search');
    const found = firstValueFrom(terms.getData('heart', { controlledInfo: {} } as FieldComponent));
    await vi.advanceTimersByTimeAsync(1999);
    expect(terminology.sent).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await found).toMatchObject([{ iri: 'urn:heart' }]);

    const bridge = client(refused('1'), { found: true, results: {} }, refused('1'), {
      found: true,
      id: 'x',
      name: 'X',
    });
    const authorities = new ExternalAuthorityLookupService(bridge.http, messages);
    authorities.setEndpoints(InputType.orcid, 'https://bridge.example/search', 'https://bridge.example');
    const searched = firstValueFrom(authorities.search(InputType.orcid, 'smith'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(await searched).toMatchObject({ found: true });
    const resolved = firstValueFrom(authorities.resolve(InputType.orcid, 'x'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(await resolved).toMatchObject({ name: 'X' });
    expect(bridge.sent).toHaveBeenCalledTimes(4);
  });

  it('reports the refusal once another wait would outlast the time allowed, and any other failure at once', async () => {
    const limited = client(refused('4'));
    const outcome = firstValueFrom(defer(limited.sent).pipe(waitWhenRateLimited(30_000))).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await outcome).toMatchObject({ status: 429 });
    expect(limited.sent).toHaveBeenCalledTimes(4);

    const down = client(new HttpErrorResponse({ status: 503, headers: new HttpHeaders({ 'Retry-After': '1' }) }));
    await expect(firstValueFrom(defer(down.sent).pipe(waitWhenRateLimited(30_000)))).rejects.toMatchObject({
      status: 503,
    });
    expect(down.sent).toHaveBeenCalledTimes(1);
  });

  it('sends nothing more for a query the user has replaced', async () => {
    const limited = client(refused('2'));
    const query = defer(limited.sent).pipe(waitWhenRateLimited(30_000)).subscribe();
    await vi.advanceTimersByTimeAsync(500);
    query.unsubscribe();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(limited.sent).toHaveBeenCalledTimes(1);
  });
});
