import { DestroyRef, inject, Injectable, InjectionToken } from '@angular/core';
import { Subject } from 'rxjs';
import { AuthorityTerm } from '../models/authority/authority-search-response.model';
import { FieldComponent } from '../models/component/field-component.model';
import { ContextualSuggestionCoordinator } from '../util/contextual-suggestion-coordinator';
import {
  checkContextualSuggestionsConfig,
  ContextualSuggestionsConfig,
  NormalizedContextualSuggestionsConfig,
  VerifiedContextualSuggestion,
} from '../util/contextual-suggestion.model';
import { SemanticChecks } from '../validation/semantic-checks';
import { HandlerContext } from '../util/handler-context';
import { ControlledFieldDataService } from './controlled-field-data.service';
import { GlobalSettingsContextService } from './global-settings-context.service';

export const CONTEXTUAL_SUGGESTIONS_ACCESS_CONTEXT = new InjectionToken<() => string | null>(
  'CONTEXTUAL_SUGGESTIONS_ACCESS_CONTEXT',
);

const isNormalizedConfig = (value: unknown): value is NormalizedContextualSuggestionsConfig =>
  value !== null &&
  typeof value === 'object' &&
  'mode' in value &&
  ((value as { mode?: unknown }).mode === 'rules' || (value as { mode?: unknown }).mode === 'provider');

/**
 * Editor-scoped Angular service wrapping {@link ContextualSuggestionCoordinator}.
 *
 * Provided per `<cedar-embeddable-editor>` wrapper instance so concurrent editors keep
 * completely isolated configuration, caches, concurrency budgets, and cancellation state.
 * Never provided on `<cedar-embeddable-field>`.
 */
@Injectable()
export class ContextualSuggestionService {
  private readonly controlledFields = inject(ControlledFieldDataService, { optional: true });
  private readonly settings = inject(GlobalSettingsContextService, { optional: true });
  private readonly destroyRef = inject(DestroyRef, { optional: true });
  private readonly accessContextSupplier = inject(CONTEXTUAL_SUGGESTIONS_ACCESS_CONTEXT, { optional: true });

  private readonly invalidatedSubject = new Subject<void>();
  readonly invalidated$ = this.invalidatedSubject.asObservable();

  private readonly coordinator: ContextualSuggestionCoordinator;

  constructor() {
    this.coordinator = new ContextualSuggestionCoordinator(
      (iri, component, signal, timeoutMs) => this.lookupExact(iri, component, signal, timeoutMs),
      () => this.invalidatedSubject.next(),
      Date.now,
      async (base, iri, target, signal) => {
        const { branches, classes, ontologies, valueSets, actions } = target.controlledInfo;
        const answer = await SemanticChecks.request(
          base + 'bioportal/validate-term',
          { termIri: iri, valueConstraints: { branches, classes, ontologies, valueSets, actions } },
          iri,
          signal,
        );
        return answer.status === 'passed' && answer.code === 'controlledTermVerified';
      },
    );
    this.destroyRef?.onDestroy(() => this.dispose());
  }

  get isConfigured(): boolean {
    return this.coordinator.isConfigured;
  }

  configure(config: NormalizedContextualSuggestionsConfig | ContextualSuggestionsConfig | null | undefined): void {
    if (config == null) {
      this.coordinator.configure(null);
      return;
    }
    const normalized = isNormalizedConfig(config) ? config : checkContextualSuggestionsConfig(config).normalized;
    this.syncContext();
    this.coordinator.configure(normalized);
  }

  syncContext(): void {
    const baseUrl = this.settings?.terminologyBaseUrl ?? null;
    const access = this.accessContextSupplier?.() ?? this.settings?.accessContext ?? null;
    this.coordinator.syncContext(baseUrl, access);
  }

  resetArtifact(): void {
    this.coordinator.resetArtifact();
  }

  dispose(): void {
    this.coordinator.dispose();
    this.invalidatedSubject.complete();
  }

  hasApplicableContext(handlerContext: HandlerContext, target: FieldComponent): boolean {
    this.syncContext();
    return this.coordinator.hasApplicableContext(handlerContext, target);
  }

  suggest(
    handlerContext: HandlerContext,
    target: FieldComponent,
    ordinaryOptions: readonly AuthorityTerm[],
    signal: AbortSignal,
  ): Promise<readonly VerifiedContextualSuggestion[]> {
    this.syncContext();
    return this.coordinator.evaluate({ handlerContext, target, ordinaryOptions, signal });
  }

  private lookupExact(
    iri: string,
    component: FieldComponent,
    signal: AbortSignal,
    timeoutMs: number,
  ): Promise<AuthorityTerm | null> {
    if (!this.controlledFields || signal.aborted) {
      return Promise.resolve(null);
    }
    return new Promise<AuthorityTerm | null>((resolve) => {
      let settled = false;
      const finish = (value: AuthorityTerm | null): void => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      };
      const onAbort = (): void => {
        subscription.unsubscribe();
        finish(null);
      };
      const subscription = this.controlledFields!.lookupExactTerm(iri, component, timeoutMs).subscribe({
        next: (term) => finish(term),
        error: () => finish(null),
        complete: () => finish(null),
      });
      if (settled) {
        subscription.unsubscribe();
      } else {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    });
  }
}
