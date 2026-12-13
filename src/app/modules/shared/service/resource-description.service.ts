import { DestroyRef, inject, Injectable, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Subscription } from 'rxjs';
import { timeout } from 'rxjs/operators';
import { GlobalSettingsContextService } from './global-settings-context.service';
import {
  ResourceDescription,
  ConstraintReference,
  landingLink,
  sourceReference,
  termReference,
} from '../models/terminology-resource';
import { SpecTermSource } from '../util/field-spec';
import { ControlledInfo } from '../models/info/controlled-info.model';

/** Small read-through resolver for existing link slots. Full batch/revalidation policy is separate. */
@Injectable({ providedIn: 'root' })
export class ResourceDescriptionService {
  private readonly http = inject(HttpClient, { optional: true });
  private readonly settings = inject(GlobalSettingsContextService);
  private readonly destroyRef = inject(DestroyRef, { optional: true });
  private readonly retryAfter = new Map<string, number>();
  private readonly inFlight = new Map<string, Subscription>();
  private readonly descriptions = signal(new Map<string, ResourceDescription>());

  constructor() {
    this.destroyRef?.onDestroy(() => {
      for (const sub of this.inFlight.values()) sub.unsubscribe();
      this.inFlight.clear();
    });
  }

  describe(ref: ConstraintReference | null): ResourceDescription | null {
    const base = this.settings.terminologyBaseUrl;
    if (!ref || !base || !this.http) return null;
    const key = base + JSON.stringify(ref);
    const now = Date.now();
    const retry = this.retryAfter.get(key);
    if (retry !== undefined) {
      if (retry > now) return null;
      this.retryAfter.delete(key);
    }
    const cached = this.descriptions();
    if (cached.has(key)) return cached.get(key) ?? null;
    if (this.inFlight.has(key)) return null;
    const subscription = this.http
      .post<ResourceDescription>(base + 'resources/description', ref)
      .pipe(timeout(30_000))
      .subscribe({
        next: (description) => {
          this.inFlight.delete(key);
          // Unbounded on purpose. Each editor provides its own service, so the cache holds only the
          // references that editor's template names and goes when the editor does. A bound evicted
          // descriptions still on screen, and the view asked for them again without end.
          this.descriptions.update((old) => new Map(old).set(key, description));
        },
        // A missing description leaves the stored name readable. Do not change the selected value.
        error: () => {
          this.inFlight.delete(key);
          const cutoff = Date.now();
          for (const [k, expiry] of this.retryAfter) {
            if (expiry <= cutoff) this.retryAfter.delete(k);
          }
          this.retryAfter.set(key, cutoff + 30_000);
        },
      });
    this.inFlight.set(key, subscription);
    return null;
  }

  sourceLink(source: SpecTermSource): string | null {
    return (
      landingLink(source.links)?.landingPage ??
      landingLink(this.describe(sourceReference(source))?.links)?.landingPage ??
      null
    );
  }

  termLink(controlled: ControlledInfo, iri: string | null | undefined) {
    const matches = controlled.classes.filter((entry) => entry.uri === iri);
    return (
      (matches.length === 1 ? landingLink(matches[0].links) : null) ??
      landingLink(this.describe(termReference(controlled, iri))?.links)
    );
  }
}
