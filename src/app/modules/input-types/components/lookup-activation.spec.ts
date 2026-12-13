// @vitest-environment jsdom
import { ChangeDetectorRef, Injector, runInInjectionContext } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import { Subject } from 'rxjs';
import { afterEach, vi } from 'vitest';
import { CedarInputControlledComponent } from './cedar-input-controlled/cedar-input-controlled.component';
import { ActiveComponentRegistryService } from '../../shared/service/active-component-registry.service';
import { ComponentDataService } from '../../shared/service/component-data.service';
import { ControlledFieldDataService } from '../../shared/service/controlled-field-data.service';
import { MessageHandlerService } from '../../shared/service/message-handler.service';
import { UserPreferencesService } from '../../shared/service/user-preferences.service';
import { AuthorityTerm } from '../../shared/models/authority/authority-search-response.model';
import { FieldComponent } from '../../shared/models/component/field-component.model';
import { InputType } from '../../shared/models/input-type.model';

// A form with many controlled fields used to search on every one of them as it rendered. These
// specs hold the rule that replaced that: a field searches once the person reaches it.

afterEach(() => {
  vi.useRealTimers();
});

const mount = (preferences = new UserPreferencesService()) => {
  const registry = { unregisterComponent: vi.fn() } as unknown as ActiveComponentRegistryService;
  const injector = Injector.create({
    providers: [
      { provide: UserPreferencesService, useValue: preferences },
      { provide: ChangeDetectorRef, useValue: { markForCheck: vi.fn() } },
      { provide: ActiveComponentRegistryService, useValue: registry },
    ],
  });
  const requests: { query: string; response: Subject<AuthorityTerm[]> }[] = [];
  const getData = vi.fn((query: string) => {
    const response = new Subject<AuthorityTerm[]>();
    requests.push({ query, response });
    return response;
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
  component.component = {
    valueInfo: { requiredValue: false },
    basicInfo: { inputType: InputType.controlled },
    controlledInfo: {},
    path: ['term'],
  } as unknown as FieldComponent;
  component.ngOnInit();
  // The template's async pipe subscribes as the field renders.
  const delivered: AuthorityTerm[][] = [];
  component.filteredOptions.subscribe((terms) => delivered.push(terms));
  return { component, injector, preferences, requests, getData, delivered };
};

it('rendering many controlled fields sends no lookup', () => {
  vi.useFakeTimers();
  const fields = Array.from({ length: 12 }, () => mount());
  try {
    fields[3].component.setCurrentValue({ iri: 'urn:stored', label: 'Stored' });
    vi.advanceTimersByTime(5000);
    expect(fields.reduce((sent, field) => sent + field.getData.mock.calls.length, 0)).toBe(0);
  } finally {
    fields.forEach((field) => field.injector.destroy());
  }
});

it('focusing one field sends exactly one lookup after the debounce', () => {
  vi.useFakeTimers();
  const fields = Array.from({ length: 5 }, () => mount());
  try {
    fields[2].component.activateLookup();
    expect(fields[2].component.loading).toBe(true);
    vi.advanceTimersByTime(399);
    expect(fields[2].getData).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fields[2].requests.map((request) => request.query)).toEqual(['']);
    // The panel opening right after the focus is the same activation.
    fields[2].component.activateLookup();
    vi.advanceTimersByTime(5000);
    expect(fields.map((field) => field.getData.mock.calls.length)).toEqual([0, 0, 1, 0, 0]);
  } finally {
    fields.forEach((field) => field.injector.destroy());
  }
});

it('typing after activation still debounces and cancels the previous lookup', () => {
  vi.useFakeTimers();
  const { component, injector, requests, getData } = mount();
  try {
    component.activateLookup();
    vi.advanceTimersByTime(400);
    const first = requests[0].response;
    component.inputValueControl.setValue('ne');
    expect(first.observed).toBe(false);
    vi.advanceTimersByTime(200);
    component.inputValueControl.setValue('neuron');
    vi.advanceTimersByTime(399);
    expect(getData).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(requests.map((request) => request.query)).toEqual(['', 'neuron']);
  } finally {
    injector.destroy();
  }
});

it('retires the previous answers before the next debounce and while waiting for the new reply', () => {
  vi.useFakeTimers();
  const { component, injector, requests, delivered } = mount();
  try {
    component.activateLookup();
    component.inputValueControl.setValue('Homo');
    vi.advanceTimersByTime(400);
    const human = { iri: 'urn:9606', label: 'Homo sapiens' };
    requests[0].response.next([human]);
    expect(delivered.at(-1)).toEqual([human]);
    component.inputValueControl.setValue('Mus');
    expect(delivered.at(-1)).toEqual([]);
    vi.advanceTimersByTime(520);
    expect(delivered.at(-1)).toEqual([]);
    const mouse = { iri: 'urn:10090', label: 'Mus musculus' };
    requests[1].response.next([mouse]);
    expect(delivered.at(-1)).toEqual([mouse]);
  } finally {
    injector.destroy();
  }
});

it('a failed first lookup is asked again when the panel reopens', () => {
  vi.useFakeTimers();
  const { component, injector, requests, delivered } = mount();
  try {
    component.activateLookup();
    vi.advanceTimersByTime(400);
    requests[0].response.error({ status: 504 });
    expect(component.lookupFailed).toBe(true);
    component.activateLookup();
    expect(component.lookupFailed).toBe(false);
    expect(component.loading).toBe(true);
    vi.advanceTimersByTime(400);
    expect(requests).toHaveLength(2);
    requests[1].response.next([{ iri: 'urn:term', label: 'Term' }]);
    requests[1].response.complete();
    expect(delivered.at(-1)).toEqual([{ iri: 'urn:term', label: 'Term' }]);
    // A lookup that succeeded is not asked again.
    component.activateLookup();
    vi.advanceTimersByTime(5000);
    expect(requests).toHaveLength(2);
  } finally {
    injector.destroy();
  }
});

it('read-only fields send nothing, even when focused', () => {
  vi.useFakeTimers();
  const preferences = new UserPreferencesService();
  preferences.setReadOnlyMode(true);
  const { component, injector, getData } = mount(preferences);
  try {
    component.setCurrentValue({ iri: 'urn:stored', label: 'Stored' });
    component.activateLookup();
    vi.advanceTimersByTime(5000);
    expect(getData).not.toHaveBeenCalled();
    // Focus in read-only mode does not count as reaching the field for a later edit.
    preferences.setReadOnlyMode(false);
    vi.advanceTimersByTime(5000);
    expect(getData).not.toHaveBeenCalled();
  } finally {
    injector.destroy();
  }
});
