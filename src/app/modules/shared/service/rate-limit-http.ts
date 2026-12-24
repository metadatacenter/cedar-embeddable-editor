import { HttpErrorResponse } from '@angular/common/http';
import { MonoTypeOperatorFunction, defer, throwError, timer } from 'rxjs';
import { retry } from 'rxjs/operators';
import { retryDelay } from '../util/rate-limit';

/**
 * `fetchWhenAllowed` for a request `HttpClient` sends. Placed before the request's `timeout`, which
 * then bounds the waits as well. A query the user has replaced is unsubscribed from, which ends its wait.
 */
export const waitWhenRateLimited = <T>(budgetMs: number): MonoTypeOperatorFunction<T> => {
  return (source) =>
    defer(() => {
      const started = Date.now();
      return source.pipe(
        retry({
          delay: (error: unknown, refusals) => {
            if (!(error instanceof HttpErrorResponse) || error.status !== 429) return throwError(() => error);
            const wait = retryDelay(error.headers.get('Retry-After'), refusals);
            return Date.now() - started + wait > budgetMs ? throwError(() => error) : timer(wait);
          },
        }),
      );
    });
};
