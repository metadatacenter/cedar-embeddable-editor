// @vitest-environment jsdom
import { ChangeDetectorRef, Injector, runInInjectionContext } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import { MatAutocompleteTrigger } from '@angular/material/autocomplete';
import { Subject, of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthorityTerm } from '../../../shared/models/authority/authority-search-response.model';
import { FieldComponent } from '../../../shared/models/component/field-component.model';
import { InputType } from '../../../shared/models/input-type.model';
import { ActiveComponentRegistryService } from '../../../shared/service/active-component-registry.service';
import { ComponentDataService } from '../../../shared/service/component-data.service';
import { ContextualSuggestionService } from '../../../shared/service/contextual-suggestion.service';
import { ControlledFieldDataService } from '../../../shared/service/controlled-field-data.service';
import { MessageHandlerService } from '../../../shared/service/message-handler.service';
import { UserPreferencesService } from '../../../shared/service/user-preferences.service';
import { VerifiedContextualSuggestion } from '../../../shared/util/contextual-suggestion.model';
import { HandlerContext, InstanceMutation } from '../../../shared/util/handler-context';
import { CedarInputControlledComponent } from './cedar-input-controlled.component';

afterEach(() => {
  vi.useRealTimers();
});

const TERM_A: AuthorityTerm = { iri: 'http://purl.obolibrary.org/obo/CL_0002063', label: 'type II pneumocyte' };
const TERM_B: AuthorityTerm = { iri: 'http://purl.obolibrary.org/obo/CL_0002062', label: 'type I pneumocyte' };
const TERM_C: AuthorityTerm = { iri: 'http://purl.obolibrary.org/obo/CL_0000583', label: 'alveolar macrophage' };

const SUGGESTION_A: VerifiedContextualSuggestion = {
  term: TERM_A,
  reason: { kind: 'translation', key: 'ContextualSuggestion.BasedOn', params: { context: 'Tissue' } },
  source: 'ordinary-options',
};

function mountControlled(options?: {
  withService?: boolean;
  hasApplicableContext?: () => boolean;
  suggest?: (
    hc: HandlerContext,
    target: FieldComponent,
    ordinary: readonly AuthorityTerm[],
    signal: AbortSignal,
  ) => Promise<readonly VerifiedContextualSuggestion[]>;
  getData?: (query: string) => Subject<AuthorityTerm[]> | ReturnType<typeof of<AuthorityTerm[]>>;
}) {
  const preferences = new UserPreferencesService();
  const registry = {
    registerComponent: vi.fn(),
    unregisterComponent: vi.fn(),
  } as unknown as ActiveComponentRegistryService;
  const invalidated$ = new Subject<void>();
  const mutations$ = new Subject<InstanceMutation>();
  const scopeChanges$ = new Subject<readonly string[] | 'all'>();
  const closing$ = new Subject<{ source?: unknown } | null>();
  const hasApplicableContext = vi.fn(options?.hasApplicableContext ?? (() => true));
  const suggest = vi.fn(options?.suggest ?? (async () => [SUGGESTION_A]));
  const getData = vi.fn(options?.getData ?? (() => of([TERM_A, TERM_B, TERM_C])));

  const contextualStub = {
    invalidated$: invalidated$.asObservable(),
    hasApplicableContext,
    suggest,
  };

  const injector = Injector.create({
    providers: [
      { provide: UserPreferencesService, useValue: preferences },
      { provide: ChangeDetectorRef, useValue: { markForCheck: vi.fn() } },
      { provide: ActiveComponentRegistryService, useValue: registry },
      ...(options?.withService === false ? [] : [{ provide: ContextualSuggestionService, useValue: contextualStub }]),
    ],
  });

  const component = runInInjectionContext(
    injector,
    () =>
      new CedarInputControlledComponent(
        new FormBuilder(),
        {} as ComponentDataService,
        registry,
        { getData } as unknown as ControlledFieldDataService,
        { errorObject: vi.fn() } as unknown as MessageHandlerService,
      ),
  );

  const field = {
    name: '_cell_type',
    path: ['_cell_type'],
    basicInfo: { inputType: InputType.controlled },
    valueInfo: { requiredValue: false },
    controlledInfo: { ontologies: [{ acronym: 'CL' }], branches: [], valueSets: [], classes: [], actions: [] },
  } as unknown as FieldComponent;

  let instanceRevision = 1;
  const written: { iri: string | null; label: string | null }[] = [];
  const handlerContext = {
    dataContext: {
      get instanceRevision() {
        return instanceRevision;
      },
    },
    mutations$,
    scopeChanges$,
    changeControlledValue: (_c: unknown, iri: string | null, label: string | null) => {
      instanceRevision++;
      written.push({ iri, label });
      mutations$.next({ operation: 'valueChanged', path: ['_cell_type'], value: { iri, label } });
    },
    multiInstanceObjectService: { getDataPathNode: () => ({ currentIndex: 0 }) },
  } as unknown as HandlerContext;

  component.componentToRender = field;
  component.handlerContext = handlerContext;
  component.ngOnInit();
  component.trigger = { panelClosingActions: closing$ } as unknown as MatAutocompleteTrigger;
  component.ngAfterViewInit();

  const delivered: AuthorityTerm[][] = [];
  component.filteredOptions.subscribe((terms) => delivered.push(terms));

  return {
    component,
    injector,
    preferences,
    invalidated$,
    mutations$,
    scopeChanges$,
    closing$,
    hasApplicableContext,
    suggest,
    getData,
    delivered,
    written,
    bumpRevision: () => {
      instanceRevision++;
    },
  };
}

describe('CedarInputControlledComponent contextual shortlist lifecycle', () => {
  it('preserves baseline order and zero contextual overhead when service is absent', () => {
    vi.useFakeTimers();
    const h = mountControlled({ withService: false });
    try {
      h.component.activateLookup();
      vi.advanceTimersByTime(400);
      expect(h.getData).toHaveBeenCalledTimes(1);
      expect(h.delivered.at(-1)).toEqual([TERM_A, TERM_B, TERM_C]);
      expect(h.component.contextualSuggestions).toEqual([]);
      expect(h.component.contextualSuggestionsActive).toBe(false);
      expect(h.component.ordinaryOptions(h.delivered.at(-1) ?? null)).toEqual([TERM_A, TERM_B, TERM_C]);
    } finally {
      h.injector.destroy();
    }
  });

  it('shows verified suggestions on empty focus, deduplicates ordinary options, and retires immediately on typing, blur, sibling edit, panel close, invalidation, selection, and departure', async () => {
    vi.useFakeTimers();
    const h = mountControlled();
    try {
      h.component.activateLookup();
      vi.advanceTimersByTime(400);
      await Promise.resolve();
      await Promise.resolve();

      expect(h.component.contextualSuggestions).toEqual([SUGGESTION_A]);
      expect(h.component.contextualSuggestionsActive).toBe(true);
      expect(h.component.ordinaryOptions([TERM_A, TERM_B, TERM_C])).toEqual([TERM_B, TERM_C]);

      // Blur retires immediately.
      h.component.onInputBlur();
      expect(h.component.contextualSuggestions).toEqual([]);
      expect(h.component.contextualSuggestionsActive).toBe(false);

      // Refocus after sibling edit re-evaluates using cached ordinary options without another search request.
      h.bumpRevision();
      h.component.activateLookup();
      await Promise.resolve();
      await Promise.resolve();
      expect(h.getData).toHaveBeenCalledTimes(1);
      expect(h.component.contextualSuggestions).toEqual([SUGGESTION_A]);

      // Sibling mutation retires immediately.
      h.bumpRevision();
      h.mutations$.next({ operation: 'valueChanged', path: ['_tissue'], value: { iri: null, label: null } });
      expect(h.component.contextualSuggestions).toEqual([]);

      // Refocus again, then typing retires immediately without holding up search.
      h.component.activateLookup();
      await Promise.resolve();
      await Promise.resolve();
      expect(h.component.contextualSuggestions).toEqual([SUGGESTION_A]);
      h.component.inputValueControl.setValue('macro');
      expect(h.component.contextualSuggestions).toEqual([]);

      // Clear & refocus re-enables empty suggestions after lookup settles.
      h.component.clearValue();
      h.component.activateLookup();
      vi.advanceTimersByTime(400);
      await Promise.resolve();
      await Promise.resolve();
      expect(h.component.contextualSuggestions).toEqual([SUGGESTION_A]);

      // Endpoint / accessContext invalidation retires immediately.
      h.invalidated$.next();
      expect(h.component.contextualSuggestions).toEqual([]);

      // Selection retires immediately and records through normal handlerContext path.
      h.component.activateLookup();
      vi.advanceTimersByTime(400);
      await Promise.resolve();
      h.component.onSelectionChange(TERM_A, { isUserInput: true });
      expect(h.component.contextualSuggestions).toEqual([]);
      expect(h.written.at(-1)).toEqual({ iri: TERM_A.iri, label: TERM_A.label });

      // Completed field never triggers contextual suggestions on focus.
      h.suggest.mockClear();
      h.component.activateLookup();
      await Promise.resolve();
      expect(h.suggest).not.toHaveBeenCalled();

      // Panel close, read-only transition, and beforeunload retire immediately.
      h.component.clearValue();
      h.component.activateLookup();
      vi.advanceTimersByTime(400);
      await Promise.resolve();
      await Promise.resolve();
      expect(h.component.contextualSuggestions).toEqual([SUGGESTION_A]);
      h.closing$.next(null);
      expect(h.component.contextualSuggestions).toEqual([]);

      h.component.activateLookup();
      await Promise.resolve();
      await Promise.resolve();
      window.dispatchEvent(new Event('beforeunload'));
      expect(h.component.contextualSuggestions).toEqual([]);

      h.component.activateLookup();
      await Promise.resolve();
      await Promise.resolve();
      h.preferences.setReadOnlyMode(true);
      expect(h.component.contextualSuggestions).toEqual([]);
    } finally {
      h.injector.destroy();
    }
  });

  it('aborts a late provider when the user starts typing and suppresses suggestions when ordinary lookup fails offline', async () => {
    vi.useFakeTimers();
    let capturedSignal: AbortSignal | null = null;
    let resolveLate!: (value: readonly VerifiedContextualSuggestion[]) => void;

    const h = mountControlled({
      suggest: (_hc, _target, _ordinary, signal) => {
        capturedSignal = signal;
        return new Promise((resolve) => {
          resolveLate = resolve;
        });
      },
    });
    try {
      h.component.activateLookup();
      vi.advanceTimersByTime(400);
      expect(h.component.contextualSuggestionsActive).toBe(true);
      expect(capturedSignal).not.toBeNull();
      expect(capturedSignal!.aborted).toBe(false);

      // User types before provider resolves -> immediately aborted and discarded.
      h.component.inputValueControl.setValue('type');
      expect(capturedSignal!.aborted).toBe(true);
      expect(h.component.contextualSuggestionsActive).toBe(false);
      resolveLate([SUGGESTION_A]);
      await Promise.resolve();
      await Promise.resolve();
      expect(h.component.contextualSuggestions).toEqual([]);
    } finally {
      h.injector.destroy();
    }

    // Offline / failed lookup never invokes contextual suggestions.
    const failingResponse = new Subject<AuthorityTerm[]>();
    const offline = mountControlled({ getData: () => failingResponse });
    try {
      offline.component.activateLookup();
      vi.advanceTimersByTime(400);
      failingResponse.error({ status: 503 });
      await Promise.resolve();
      expect(offline.component.lookupFailed).toBe(true);
      expect(offline.suggest).not.toHaveBeenCalled();
      expect(offline.component.contextualSuggestions).toEqual([]);
    } finally {
      offline.injector.destroy();
    }
  });
});
