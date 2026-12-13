// @vitest-environment jsdom
import { type Mock, vi } from 'vitest';
import {
  CedarEmbeddableMetadataEditorWrapperComponent,
  emptyDataQualityReport,
} from './cedar-embeddable-metadata-editor-wrapper.component';
import { ChangeDetectorRef, ElementRef, Injector, runInInjectionContext } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import { ControlledFieldDataService, INTEGRATED_SEARCH_PATH } from '../../service/controlled-field-data.service';
import { MessageHandlerService } from '../../service/message-handler.service';
import { ActiveComponentRegistryService } from '../../service/active-component-registry.service';
import { GlobalSettingsContextService } from '../../service/global-settings-context.service';
import { FieldRevealService } from '../../service/field-reveal.service';
import {
  DefaultMissingTranslationHandler,
  MissingTranslationHandler,
  TRANSLATE_SERVICE_CONFIG,
  TranslateCompiler,
  TranslateDefaultParser,
  TranslateLoader,
  TranslateNoOpCompiler,
  TranslateParser,
  TranslateService,
  TranslateStore,
} from '@ngx-translate/core';
import { HttpClient } from '@angular/common/http';
import { of } from 'rxjs';
import { FallbackTranslateLoader } from '../../util/fallback-translate-loader';
import { CeeConfig } from '../../util/config-reader';
import { CeeChangeDetail, CeeJsonObject } from '../../../../cee-public-api';
import inputTypesTemplate from '../../../../../../visual/fixtures/01-input-types.json';
import nestedTemplate from '../../../../../../visual/fixtures/03-nested-multi.json';
import choicesFixture from '../../../../../../visual/fixtures/02-choices.json';
import { InstanceSerializer } from '../../util/instance-serializer';
import { FieldComponent } from '../../models/component/field-component.model';
import { CedarInputSelectComponent } from '../../../input-types/components/cedar-input-select/cedar-input-select.component';
import { ComponentDataService } from '../../service/component-data.service';
import { UserPreferencesService } from '../../service/user-preferences.service';
import { JsonSourcePolicy } from 'cedar-model-typescript-library';

const validTemplate = inputTypesTemplate as unknown as CeeJsonObject;
const choicesTemplate = choicesFixture as unknown as CeeJsonObject;

describe('CedarEmbeddableMetadataEditorWrapperComponent lifecycle', () => {
  interface Mocks {
    setIntegratedSearchUrl: Mock;
    setFallbackLang: Mock;
    use: Mock;
    getLangs: Mock;
    reloadLang: Mock;
    setTranslation: Mock;
    clearRegistry: Mock;
    valueChanged: Mock;
    host: HTMLElement;
    globalSettings: { languageMapPathPrefix?: string };
  }

  const make = (): { component: CedarEmbeddableMetadataEditorWrapperComponent; mocks: Mocks } => {
    const mocks: Mocks = {
      setIntegratedSearchUrl: vi.fn(),
      setFallbackLang: vi.fn(),
      use: vi.fn(),
      // No language loaded yet, which is every case in this describe: the doubles
      // below record calls and load nothing. What happens once a map *is* loaded from
      // one source and the host names another is the subject of the real-service test
      // at the end of this file, which a double of `use` cannot answer.
      getLangs: vi.fn(() => []),
      reloadLang: vi.fn(),
      setTranslation: vi.fn(),
      clearRegistry: vi.fn(),
      valueChanged: vi.fn(),
      host: document.createElement('cedar-embeddable-editor'),
      globalSettings: {},
    };
    const messaging = {
      trace: (): void => undefined,
      traceGroup: (): void => undefined,
      error: vi.fn(),
      valueChanged: mocks.valueChanged,
    };
    // `as unknown as T` throughout, rather than `as any`. Each double implements only
    // what this test exercises, which is the point of a double — but naming the
    // service it stands in for keeps the constructor's shape under test. Reorder or
    // retype a parameter and these stop compiling; under `as any` they would have
    // gone on silently standing in for the wrong thing.
    const component = new CedarEmbeddableMetadataEditorWrapperComponent(
      new ElementRef(mocks.host),
      {
        setIntegratedSearchUrl: mocks.setIntegratedSearchUrl,
      } as unknown as ControlledFieldDataService,
      messaging as unknown as MessageHandlerService,
      { clear: mocks.clearRegistry } as unknown as ActiveComponentRegistryService,
      {
        setFallbackLang: mocks.setFallbackLang,
        use: mocks.use,
        getLangs: mocks.getLangs,
        reloadLang: mocks.reloadLang,
        setTranslation: mocks.setTranslation,
        instant: (key: string) => key,
      } as unknown as TranslateService,
      { getTranslation: () => of({}) } as unknown as TranslateLoader,
      mocks.globalSettings as unknown as GlobalSettingsContextService,
      { reveal: vi.fn() } as unknown as FieldRevealService,
    );
    return { component, mocks };
  };

  it('announces resolved validation without an instance edit and cancels replaced documents', async () => {
    const { component, mocks } = make();
    const template = structuredClone(validTemplate);
    const properties = template['properties'] as CeeJsonObject;
    const field = properties['_text'] as CeeJsonObject;
    field['_valueConstraints'] = { ...(field['_valueConstraints'] as CeeJsonObject), regex: '[A-Z]+' };
    const changed = vi.fn();
    const validated = vi.fn();
    mocks.host.addEventListener('change', changed);
    mocks.host.addEventListener('validationChange', validated);
    component.ngOnInit();
    component.templateObject = template;
    await component.handlerContext.validation.settled();
    expect(validated).toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
    validated.mockClear();
    const previous = component.handlerContext;
    previous.changeValue(
      previous.dataContext.templateRepresentation!.children.find((child) => child.name === '_text') as FieldComponent,
      'bad',
    );
    component.templateObject = validTemplate;
    await previous.validation.settled();
    expect(validated).not.toHaveBeenCalled();
    component.ngOnDestroy();
  });

  it('a host report read retries expired verification on unchanged metadata and releases save when it settles', async () => {
    let now = 1_000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    const iri = 'https://orcid.org/0000-0002-1825-0097';
    let status = 'unavailable';
    const fetcher = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            iri,
            status,
            code: status === 'passed' ? 'authorityVerified' : 'semanticUnavailable',
            message: 'Checked.',
          }),
        ),
    );
    vi.stubGlobal('fetch', fetcher);
    const { component } = make();
    try {
      const template = structuredClone(validTemplate);
      const link = (template['properties'] as CeeJsonObject)['_link'] as CeeJsonObject;
      link['_ui'] = { inputType: 'ext-orcid' };
      component.config = { bridgeBaseUrl: 'https://bridge.example.org/' };
      component.ngOnInit();
      component.templateObject = template;
      component.instanceObject = { ...(component.currentMetadata as CeeJsonObject), _link: { '@id': iri } };
      await component.handlerContext.validation.settled();
      expect(component.dataQualityReport).toMatchObject({ canSave: true, semanticChecks: [{ status: 'unavailable' }] });
      const before = component.currentMetadata;
      now += 30_000;
      status = 'passed';
      expect(component.dataQualityReport).toMatchObject({ pendingValidation: true, canSave: false });
      expect(component.dataQualityReport).toMatchObject({ pendingValidation: true });
      expect(fetcher).toHaveBeenCalledTimes(2);
      await component.handlerContext.validation.settled();
      expect(component.dataQualityReport).toMatchObject({ canSave: true, semanticChecks: [{ status: 'passed' }] });
      expect(component.currentMetadata).toEqual(before);
    } finally {
      component.ngOnDestroy();
      clock.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it('applies config identically whether Angular supplies it before or after ngOnInit', () => {
    const config = {
      terminologyBaseUrl: '/terminology/',
      languageMapPathPrefix: '/languages/',
      fallbackLanguage: 'fr',
      defaultLanguage: 'hu',
      readOnlyMode: true,
    };
    const before = make();
    const after = make();

    before.component.config = config;
    before.component.ngOnInit();
    after.component.ngOnInit();
    after.component.config = config;

    // Exactly once: a second, identical call would be a real failure rather than a harmless repeat.
    for (const candidate of [before, after]) {
      expect(candidate.mocks.setIntegratedSearchUrl).toHaveBeenCalledExactlyOnceWith(
        '/terminology/' + INTEGRATED_SEARCH_PATH,
      );
      expect(candidate.mocks.globalSettings.languageMapPathPrefix).toBe('/languages/');
      expect(candidate.mocks.setFallbackLang).toHaveBeenCalledExactlyOnceWith('fr');
      expect(candidate.mocks.use).toHaveBeenCalledExactlyOnceWith('hu');
      expect(candidate.component.handlerContext.readOnlyMode).toBe(true);
    }
  });

  /**
   * A host with nothing to say must be able to say it.
   *
   * Every key on `CeeConfig` is optional and documents a default, so an unset
   * configuration and `{}` have to mean the same thing. They did not: the editor
   * rendered only once `config` had been assigned, so an element given a template
   * and nothing else stayed blank for good — `currentMetadata` answering `{}` and
   * `currentMetadataYaml` answering `''`, with no error and nothing in the console
   * tying the blank frame to a key nobody set.
   */
  it('renders on a template alone, taking every default', () => {
    const { component, mocks } = make();

    component.ngOnInit();
    component.templateObject = validTemplate;

    expect(component.editorDataReady(), 'a template alone did not build the editor').toBe(true);
    // The languages a host did not choose, which is what a blank editor never reached.
    expect(mocks.setFallbackLang).toHaveBeenCalledExactlyOnceWith('en');
    expect(mocks.use).toHaveBeenCalledExactlyOnceWith('en');
    expect(component.handlerContext.readOnlyMode).toBe(false);
  });

  it('adopts saved element IDs into the live form without a change event or remount', () => {
    const { component, mocks } = make();
    expect(component.captureSave()).toBeNull();
    component.ngOnInit();
    component.templateObject = nestedTemplate as unknown as CeeJsonObject;
    const root = component.handlerContext.dataContext.instanceFullData;
    const snapshot = component.captureSave()!;
    expect(snapshot.needsElementIds).toBe(true);
    const stored = structuredClone(snapshot.metadata);
    const authors = stored['_author'] as CeeJsonObject[];
    expect(authors.length).toBeGreaterThan(0);
    authors.forEach((author, index) => {
      author['@id'] = `urn:author:${index}`;
      (author['_affiliation'] as CeeJsonObject[])?.forEach((affiliation, childIndex) => {
        affiliation['@id'] = `urn:affiliation:${index}:${childIndex}`;
      });
    });
    const changed = vi.fn();
    mocks.host.addEventListener('change', changed);
    const baseline = snapshot.acknowledge(stored);
    expect(component.currentMetadata).toEqual(baseline);
    expect(component.handlerContext.dataContext.instanceFullData).toBe(root);
    expect(changed).not.toHaveBeenCalled();
    expect(component.captureSave()!.needsElementIds).toBe(false);
  });

  /**
   * Rendering does not wait for configuration, so the two can arrive in either
   * order around the render. Config assigned second must still apply — the
   * settings it carries reach already-built widgets through services they
   * subscribe to, rather than by being read once at construction.
   */
  it('applies configuration assigned after the template', () => {
    const { component, mocks } = make();

    component.ngOnInit();
    component.templateObject = validTemplate;
    component.config = { defaultLanguage: 'hu', readOnlyMode: true };

    expect(component.editorDataReady()).toBe(true);
    expect(mocks.use).toHaveBeenLastCalledWith('hu');
    expect(component.handlerContext.readOnlyMode).toBe(true);
  });

  it('round-trips unfinished input independently of accepted metadata and restores validation', () => {
    const { component } = make();
    expect(component.captureDraft()).toBeNull();
    component.ngOnInit();
    component.templateObject = validTemplate;
    const field = component.dataContext.templateRepresentation!.children.find(
      (child): child is FieldComponent => 'basicInfo' in child,
    )!;
    component.handlerContext.changeValue(field, 'accepted');
    component.handlerContext.validation.setDraft(field, {
      code: 'unfinished',
      message: 'Finish the input',
      value: 'partial',
      state: { text: 'partial' },
    });
    const captured = component.captureDraft()!;
    expect(captured.format).toBe('cedar-cee-draft');
    expect(captured.version).toBe(2);
    expect(typeof captured.state).toBe('string');
    expect(captured.hasUnfinishedDrafts).toBe(true);
    const wire = JSON.parse(JSON.stringify(captured));
    const { component: restored } = make();
    restored.config = { readOnlyMode: true };
    restored.ngOnInit();
    expect(() => restored.restoreDraft(wire)).not.toThrow();
    expect(restored.currentMetadata).toEqual(component.currentMetadata);
    expect(restored.captureDraft()).toEqual(captured);
    expect(restored.dataQualityReport).toMatchObject({
      valid: false,
      isValid: false,
      problems: expect.arrayContaining([expect.objectContaining({ code: 'unfinished', value: 'partial' })]),
    });
    expect(restored.handlerContext.readOnlyMode).toBe(true);
    expect(() => restored.restoreDraft(captured), 'must not replace a claimed form').toThrow(
      /cannot replace an already loaded form/,
    );
  });

  it('rejects a corrupt recovery draft without consuming claims or changing the form', () => {
    const source = make().component;
    source.templateObject = validTemplate;
    const draft = source.captureDraft()!;
    const parsed = JSON.parse(draft.state);
    const target = make().component;
    for (const bad of [
      { ...draft, version: 1 },
      {
        ...draft,
        state: JSON.stringify({ ...parsed, drafts: [{ path: ['missing'], draft: { code: 'x', message: 'x' } }] }),
      },
      { ...draft, state: JSON.stringify({ ...parsed, drafts: null }) },
      { ...draft, state: JSON.stringify({ ...parsed, metadata: { '@id': {} } }) },
      { ...draft, state: '{bad json' },
    ]) {
      expect(() => target.restoreDraft(bad as typeof draft)).toThrow(/recovery draft could not be restored/);
      expect(target.captureDraft()).toBeNull();
    }
    expect(() => target.restoreDraft(draft)).not.toThrow();
  });

  it('publishes non-bubbling metadataChange and deprecated change events and suppresses no-op writes', () => {
    const { component, mocks } = make();
    const metadataEvents: CustomEvent<CeeChangeDetail>[] = [];
    const changes: CustomEvent<CeeChangeDetail>[] = [];
    mocks.host.addEventListener('metadataChange', (event) =>
      metadataEvents.push(event as CustomEvent<CeeChangeDetail>),
    );
    mocks.host.addEventListener('change', (event) => changes.push(event as CustomEvent<CeeChangeDetail>));

    component.ngOnInit();
    component.templateObject = validTemplate;
    expect(metadataEvents, 'building the canonical instance was reported as a user mutation').toEqual([]);
    expect(changes, 'building the canonical instance was reported as a user mutation').toEqual([]);
    const field = component.dataContext.templateRepresentation?.children.find(
      (child): child is FieldComponent => 'basicInfo' in child,
    ) as FieldComponent;

    component.handlerContext.changeValue(field, 'edited');
    expect(metadataEvents).toHaveLength(1);
    expect(metadataEvents[0].bubbles).toBe(false);
    expect(metadataEvents[0].composed).toBe(false);
    expect(changes).toHaveLength(1);
    expect(changes[0].bubbles).toBe(false);
    expect(changes[0].composed).toBe(false);
    expect(metadataEvents[0].detail.value).toBe('edited');
    expect(changes[0].detail.value).toBe('edited');
  });

  it('gives every host payload its own copy of a multi-select value', () => {
    const { component, mocks } = make();
    // A host that edits what it is handed: one sorts, one truncates, one empties the list.
    mocks.host.addEventListener('metadataChange', (event) =>
      ((event as CustomEvent<CeeChangeDetail>).detail.value as string[]).sort().reverse(),
    );
    mocks.host.addEventListener('change', (event) => {
      (event as CustomEvent<CeeChangeDetail>).detail.value = 'replaced';
    });
    mocks.host.addEventListener('change', (event) => {
      const value = (event as CustomEvent<CeeChangeDetail>).detail.value;
      if (Array.isArray(value)) value.length = 1;
    });
    mocks.valueChanged.mockImplementation((_path: string[], value: unknown) => {
      if (Array.isArray(value)) value.splice(0);
    });
    component.ngOnInit();
    component.templateObject = choicesTemplate;
    const field = component.dataContext.templateRepresentation!.children.find(
      (child) => child.name === '_bounded_list',
    ) as FieldComponent;
    const registry = { registerComponent: vi.fn(), unregisterComponent: vi.fn() };
    const injector = Injector.create({
      providers: [
        { provide: ActiveComponentRegistryService, useValue: registry },
        { provide: UserPreferencesService, useValue: new UserPreferencesService() },
        { provide: ChangeDetectorRef, useValue: { markForCheck: vi.fn() } },
      ],
    });
    const select = runInInjectionContext(
      injector,
      () =>
        new CedarInputSelectComponent(
          registry as unknown as ActiveComponentRegistryService,
          {} as ComponentDataService,
          new FormBuilder(),
        ),
    );
    select.componentToRender = field;
    select.handlerContext = component.handlerContext;
    select.ngOnInit();
    expect(select.maxSelections).toBe(2);

    select.inputValueControl.setValue(['Up', 'Down']);
    select.inputChanged();
    expect(mocks.valueChanged).toHaveBeenCalledOnce();
    // A pick over the bound puts back what the person chose, whatever the host did to its copies.
    select.inputValueControl.setValue(['Up', 'Down', 'Sideways']);
    select.inputChanged();

    expect(select.inputValueControl.value).toEqual(['Up', 'Down']);
    expect(select.selections).toEqual(['Up', 'Down']);
    injector.destroy();
    component.ngOnDestroy();
  });

  it('publishes actual model mutations once and suppresses no-op writes', () => {
    const { component, mocks } = make();
    const changes: CeeChangeDetail[] = [];
    mocks.host.addEventListener('change', (event) => changes.push((event as CustomEvent<CeeChangeDetail>).detail));

    component.ngOnInit();
    component.templateObject = validTemplate;
    expect(changes, 'building the canonical instance was reported as a user mutation').toEqual([]);
    const field = component.dataContext.templateRepresentation?.children.find(
      (child): child is FieldComponent => 'basicInfo' in child,
    ) as FieldComponent;

    component.handlerContext.changeValue(field, 'edited');

    expect(changes).toHaveLength(1);
    const instance = component.dataContext.instanceFullData;
    const report = component.dataQualityReport as CeeChangeDetail['dataQualityReport'];
    expect(changes[0]).toEqual({
      operation: 'valueChanged',
      path: field.path,
      value: 'edited',
      validity: report.isValid,
      dataQualityReport: report,
      title: instance?.schema_name ?? null,
      description: instance?.schema_description ?? null,
    });
    expect(mocks.valueChanged).toHaveBeenCalledOnce();
    expect(mocks.valueChanged).toHaveBeenLastCalledWith(field.path, 'edited');

    component.handlerContext.changeValue(field, 'edited');
    expect(changes, 'an identical serialization was announced twice').toHaveLength(1);
    expect(mocks.valueChanged).toHaveBeenCalledOnce();

    component.handlerContext.changeValue(field, null);
    expect(changes).toHaveLength(2);
    expect(changes[1]).toMatchObject({ operation: 'valueChanged', path: field.path, value: null });
  });

  it('caches unchanged serialized outputs and invalidates on edits and view invalidation', () => {
    const { component } = make();
    component.ngOnInit();
    component.templateObject = validTemplate;

    const toHostSpy = vi.spyOn(InstanceSerializer, 'toHostJson');
    const toComparableSpy = vi.spyOn(InstanceSerializer, 'toComparableJson');
    const toYamlSpy = vi.spyOn(InstanceSerializer, 'toHostYaml');

    const firstMeta = component.currentMetadata as CeeJsonObject;
    expect(component.currentMetadata).toEqual(firstMeta);
    expect(toHostSpy.mock.calls.length + toComparableSpy.mock.calls.length).toBeLessThanOrEqual(1);

    const firstYaml = component.currentMetadataYaml;
    expect(component.currentMetadataYaml).toBe(firstYaml);
    expect(toYamlSpy).toHaveBeenCalledTimes(1);

    // Caller mutations on returned snapshots must not leak back into cached state.
    firstMeta['schema:name'] = 'tampered-by-host';
    expect((component.currentMetadata as CeeJsonObject)['schema:name']).not.toBe('tampered-by-host');

    const firstReport = component.dataQualityReport;
    firstReport.problems.push({
      code: 'tampered',
      severity: 'error',
      field: '_text',
      inputType: 'textfield',
      path: ['_text'],
      occurrences: [],
      message: 'tampered',
      displayMessage: 'tampered',
    });
    expect(component.dataQualityReport.problems).not.toEqual(firstReport.problems);

    const field = component.dataContext.templateRepresentation?.children.find(
      (child): child is FieldComponent => 'basicInfo' in child,
    ) as FieldComponent;
    component.handlerContext.changeValue(field, 'updated-value');
    const updatedMeta = component.currentMetadata as CeeJsonObject;
    expect((updatedMeta['_text'] as { '@value'?: unknown })['@value']).toBe('updated-value');
    expect(component.currentMetadataYaml).not.toBe(firstYaml);
    expect(toYamlSpy).toHaveBeenCalledTimes(2);

    // Explicit view invalidation (such as save ID/provenance minting) invalidates cached serialization.
    component.dataContext.invalidateDerivedViews();
    const callsAfterEdit = toComparableSpy.mock.calls.length + toHostSpy.mock.calls.length;
    void component.currentMetadata;
    expect(toComparableSpy.mock.calls.length + toHostSpy.mock.calls.length).toBe(callsAfterEdit + 1);

    toHostSpy.mockRestore();
    toComparableSpy.mockRestore();
    toYamlSpy.mockRestore();
  });

  /**
   * An instance of a template with no identifier names no template, so it has no metadata to hand
   * out and `currentMetadata` stays empty. Its edits are still told apart: each is published once,
   * including one that leaves the quality report as it was, and a write that changes nothing is not.
   */
  it('publishes the edits of an instance whose template has no identifier', () => {
    const { component, mocks } = make();
    const changes: CeeChangeDetail[] = [];
    mocks.host.addEventListener('change', (event) => changes.push((event as CustomEvent<CeeChangeDetail>).detail));
    const unsaved: CeeJsonObject = { ...validTemplate };
    delete unsaved['@id'];

    component.ngOnInit();
    component.templateObject = unsaved;
    expect(changes).toEqual([]);
    const field = component.dataContext.templateRepresentation?.children.find(
      (child): child is FieldComponent => 'basicInfo' in child,
    ) as FieldComponent;

    component.handlerContext.changeValue(field, 'edited');
    const report = JsonSourcePolicy.stringify(component.dataQualityReport);
    component.handlerContext.changeValue(field, 'edited');
    component.handlerContext.changeValue(field, 'edited again');

    expect(JsonSourcePolicy.stringify(component.dataQualityReport)).toBe(report);
    expect(changes.map((change) => change.value)).toEqual(['edited', 'edited again']);
    expect(component.currentMetadata).toEqual({});
  });
});

/**
 * Every input on the element takes one assignment and keeps it.
 *
 * The element used only ever to accumulate state: a second `config` patched the
 * first for most keys and replaced it for `outputSerialization`, and three inputs
 * could each supply an artifact with nothing saying which won. So a host could
 * never say "here is what I want now", only "here is one more thing on top of
 * whatever you already have" — and the same assignments in a different order gave a
 * different editor, with no way back to a known one short of a new element. Which is
 * now the supported way to get different behaviour.
 */
describe('CedarEmbeddableMetadataEditorWrapperComponent set-once inputs', () => {
  const make = (): {
    component: CedarEmbeddableMetadataEditorWrapperComponent;
    errors: Mock;
  } => {
    const errors = vi.fn();
    const messaging = { trace: (): void => undefined, traceGroup: (): void => undefined, error: errors };
    const component = new CedarEmbeddableMetadataEditorWrapperComponent(
      new ElementRef(document.createElement('cedar-embeddable-editor')),
      { setIntegratedSearchUrl: vi.fn() } as unknown as ControlledFieldDataService,
      messaging as unknown as MessageHandlerService,
      { clear: vi.fn() } as unknown as ActiveComponentRegistryService,
      {
        setFallbackLang: vi.fn(),
        use: vi.fn(),
        getLangs: vi.fn(() => []),
        reloadLang: vi.fn(),
        setTranslation: vi.fn(),
        instant: (key: string) => key,
      } as unknown as TranslateService,
      { getTranslation: () => of({}) } as unknown as TranslateLoader,
      {} as unknown as GlobalSettingsContextService,
      { reveal: vi.fn() } as unknown as FieldRevealService,
    );
    return { component, errors };
  };

  /**
   * A distinguishable artifact, built rather than cast.
   *
   * Which object was kept is the whole question here, so identity is all these need
   * and none of them looks inside one. `id` makes a failure report readable.
   */
  const artifact = (id: string): CeeJsonObject => ({ '@id': id });
  const schema = (id: string): CeeJsonObject => ({ '@id': id, properties: {} });

  /** What the host was told, as one string. */
  const reported = (errors: Mock): string => errors.mock.calls.map(([message]) => String(message)).join('\n');

  it('keeps the first configuration and reports the second', () => {
    const { component, errors } = make();
    component.ngOnInit();

    component.config = { defaultLanguage: 'hu' };
    component.config = { defaultLanguage: 'fr' };

    expect(component.innerConfig).toEqual({ defaultLanguage: 'hu' });
    expect(reported(errors)).toContain('"config" ignored, because the editor is already configured');
  });

  /**
   * A framework host binding `[config]` can deliver null before it has anything to
   * send, so a null must not spend the one assignment it is entitled to.
   */
  it('does not let a null configuration spend the assignment', () => {
    const { component, errors } = make();
    component.ngOnInit();

    component.config = null;
    component.config = { defaultLanguage: 'hu' };

    expect(component.innerConfig).toEqual({ defaultLanguage: 'hu' });
    expect(errors).not.toHaveBeenCalled();
  });

  /**
   * A template with nothing recorded against it is a rendering, not an artifact someone
   * is working in, so replacing it takes nothing away. This is what lets a host show a
   * live view of a template that is itself being edited without discarding the editor and
   * starting another for every change.
   */
  it('replaces a template that has no instance behind it', () => {
    const { component, errors } = make();
    const second = schema('second');

    component.templateObject = schema('first');
    component.templateObject = second;

    expect(component.templateJson).toEqual(second);
    expect(component.templateJson).not.toBe(second);
    expect(errors).not.toHaveBeenCalled();
  });

  it('renders each replacement rather than the first one again', () => {
    const { component } = make();

    component.templateObject = schema('first');
    const first = component.artifactRevision;
    component.templateObject = schema('second');

    // The revision is what reaches the inner editor and asks it to render, so a
    // replacement that did not move it would leave the previous form on screen.
    expect(component.artifactRevision).toBeGreaterThan(first);
  });

  it('keeps the template once an instance is loaded against it, and reports the second', () => {
    const { component, errors } = make();
    const first = schema('first');

    component.instanceObject = schema('instance');
    component.templateObject = first;
    component.templateObject = schema('second');

    // The answers in front of a person were recorded against the template that would be
    // taken away, and there is no good answer to what becomes of them.
    expect(component.templateJson).toEqual(first);
    expect(component.templateJson).not.toBe(first);
    expect(reported(errors)).toContain('"templateObject" ignored, because an instance is loaded');
  });

  it('reports an unreadable template without spending its claim, then accepts the correction', () => {
    const { component, errors } = make();
    const corrected = schema('corrected');

    component.templateObject = { '@id': {} } as unknown as CeeJsonObject;

    expect(component.templateJson).toBeNull();
    expect(reported(errors)).toContain('"templateObject" rejected because it is not a readable CEDAR template');

    component.templateObject = corrected;

    expect(component.templateJson).toEqual(corrected);
    expect(component.templateJson).not.toBe(corrected);
    expect(reported(errors)).not.toContain('"templateObject" ignored');
  });

  /**
   * A template the reader refuses leaves `currentMetadata` empty, which is how a host tells a refused
   * input from an accepted one at the moment it assigns it. A child stored under a reserved key is
   * the refusal hosts meet: the meta-schema accepts such a template, and the reader does not.
   */
  it('leaves currentMetadata empty for a template whose child is stored under a reserved key', () => {
    const { component, errors } = make();
    const reserved = structuredClone(validTemplate) as unknown as {
      properties: Record<string, unknown>;
      _ui: { order: string[] };
    };
    reserved.properties['@foo'] = reserved.properties['_text'];
    delete reserved.properties['_text'];
    reserved._ui.order = reserved._ui.order.map((key) => (key === '_text' ? '@foo' : key));

    component.ngOnInit();
    component.templateObject = reserved as unknown as CeeJsonObject;

    expect(component.templateJson).toBeNull();
    expect(component.currentMetadata).toEqual({});
    expect(reported(errors)).toContain('"templateObject" rejected because it is not a readable CEDAR template');

    component.templateObject = validTemplate;

    expect(Object.keys(component.currentMetadata).length).toBeGreaterThan(0);
  });

  it('leaves currentMetadata empty when the combined input carries a template it refuses', () => {
    const { component, errors } = make();
    const reserved = structuredClone(validTemplate) as unknown as {
      properties: Record<string, unknown>;
      _ui: { order: string[] };
    };
    reserved.properties['@foo'] = reserved.properties['_text'];
    delete reserved.properties['_text'];
    reserved._ui.order = reserved._ui.order.map((key) => (key === '_text' ? '@foo' : key));

    component.ngOnInit();
    component.templateAndInstanceObject = {
      templateObject: reserved as unknown as CeeJsonObject,
      instanceObject: { '@id': 'https://repo.metadatacenter.org/template-instances/1' },
    };

    expect(component.currentMetadata).toEqual({});
    expect(reported(errors)).toContain(
      '"templateAndInstanceObject.templateObject" rejected because it is not a readable CEDAR template',
    );
  });

  /**
   * The two separate inputs are independent claims, which is what lets a host set
   * them in either order — the route three of the six consumers take.
   */
  it('accepts a template and an instance as one assignment each', () => {
    const { component, errors } = make();
    const template = schema('template');
    const instance = artifact('instance');

    component.instanceObject = instance;
    component.templateObject = template;

    expect(component.instanceJson).toEqual(instance);
    expect(component.instanceJson).not.toBe(instance);
    expect(component.templateJson).toEqual(template);
    expect(component.templateJson).not.toBe(template);
    expect(errors).not.toHaveBeenCalled();
  });

  it('keeps the first instance and reports the second', () => {
    const { component, errors } = make();
    const first = artifact('first');

    component.instanceObject = first;
    component.instanceObject = artifact('second');

    expect(component.instanceJson).toEqual(first);
    expect(component.instanceJson).not.toBe(first);
    expect(reported(errors)).toContain('"instanceObject" ignored, because the instance is already set');
  });

  /**
   * The YAML writer refuses an instance that names no template, which is all an unsaved template can
   * give it. The getter then answers as it does for a rejected instance, rather than throwing at a host
   * that only read a property.
   */
  it('answers an empty YAML string while the template has no identifier, and YAML once it has one', () => {
    const unsaved: CeeJsonObject = { ...validTemplate };
    delete unsaved['@id'];
    const draft = make();
    draft.component.ngOnInit();
    draft.component.templateObject = unsaved;
    expect(draft.component.editorDataReady()).toBe(true);
    expect(draft.component.currentMetadataYaml).toBe('');

    const saved = make();
    saved.component.ngOnInit();
    saved.component.templateObject = validTemplate;
    expect(saved.component.currentMetadataYaml).toContain(String(validTemplate['@id']));
  });

  /**
   * The JSON writer refuses an instance that names no template too. The getter answers the empty
   * object it answers for a rejected instance, and assigning the template, which reads the instance to
   * tell one state of the form from the next, does not throw.
   */
  it('answers an empty object while the template has no identifier, and the instance once it has one', () => {
    const unsaved: CeeJsonObject = { ...validTemplate };
    delete unsaved['@id'];
    const draft = make();
    draft.component.ngOnInit();
    draft.component.templateObject = unsaved;
    expect(draft.component.editorDataReady()).toBe(true);
    expect(draft.component.currentMetadata).toEqual({});

    const saved = make();
    saved.component.ngOnInit();
    saved.component.templateObject = validTemplate;
    expect((saved.component.currentMetadata as CeeJsonObject)['schema:isBasedOn']).toBe(validTemplate['@id']);
  });

  /**
   * An instance that names no template has no metadata to recover or to save, so both captures answer
   * null, as they do before a form is loaded. Once the template has an identifier, both carry the
   * instance, naming its template.
   */
  it('captures no draft and no save while the template has no identifier', () => {
    const unsaved: CeeJsonObject = { ...validTemplate };
    delete unsaved['@id'];
    const draft = make();
    draft.component.ngOnInit();
    draft.component.templateObject = unsaved;
    expect(draft.component.editorDataReady()).toBe(true);
    expect(draft.component.captureDraft()).toBeNull();
    expect(draft.component.captureSave()).toBeNull();

    const saved = make();
    saved.component.ngOnInit();
    saved.component.templateObject = validTemplate;
    const savedDraft = saved.component.captureDraft();
    expect(savedDraft).toMatchObject({ format: 'cedar-cee-draft', version: 2, hasUnfinishedDrafts: false });
    expect(JSON.parse(savedDraft!.state).metadata['schema:isBasedOn']).toBe(validTemplate['@id']);
    expect(saved.component.captureSave()?.metadata['schema:isBasedOn']).toBe(validTemplate['@id']);
  });

  it('reports an unreadable instance without spending its claim, then accepts the correction', () => {
    const { component, errors } = make();
    const corrected = artifact('corrected');

    component.ngOnInit();
    component.instanceObject = { '@id': {} };
    component.templateObject = { properties: {} };

    expect(component.instanceJson).toBeNull();
    expect(component.handlerContext.instanceSupplied).toBe(false);
    expect(component.editorDataReady(), 'a rejected instance was replaced by a blank form').toBe(false);
    expect(component.currentMetadata, 'a rejected instance exposed a replacement skeleton').toEqual({});
    expect(component.currentMetadataYaml).toBe('');
    expect(component.dataQualityReport).toEqual(emptyDataQualityReport());
    expect(reported(errors)).toContain('"instanceObject" rejected because it is not a readable CEDAR instance');

    component.instanceObject = corrected;

    expect(component.instanceJson).toEqual(corrected);
    expect(component.instanceJson).not.toBe(corrected);
    expect(component.handlerContext.instanceSupplied).toBe(true);
    expect(component.editorDataReady(), 'the corrected first instance did not unblock the template').toBe(true);
    expect(reported(errors)).not.toContain('"instanceObject" ignored');
  });

  it('leaves both claims reusable when the combined input contains an unreadable instance', () => {
    const { component, errors } = make();
    const corrected = { templateObject: schema('template'), instanceObject: artifact('instance') };

    component.ngOnInit();
    component.templateAndInstanceObject = { templateObject: { properties: {} }, instanceObject: { '@id': {} } };

    expect(component.templateAndInstanceJson).toBeNull();
    expect(component.editorDataReady()).toBe(false);
    expect(reported(errors)).toContain(
      '"templateAndInstanceObject.instanceObject" rejected because it is not a readable CEDAR instance',
    );

    component.templateAndInstanceObject = corrected;

    expect(component.templateAndInstanceJson).toEqual(corrected);
    expect(component.templateAndInstanceJson).not.toBe(corrected);
    expect(component.editorDataReady()).toBe(true);
    expect(reported(errors)).not.toContain('"templateAndInstanceObject" ignored');
  });

  it('spends both claims on the combined input, so neither separate input follows it', () => {
    const { component, errors } = make();
    component.templateAndInstanceObject = { templateObject: schema('t'), instanceObject: artifact('i') };

    component.templateObject = schema('template');
    component.instanceObject = artifact('instance');

    expect(component.templateJson).toBeNull();
    expect(component.instanceJson).toBeNull();
    expect(reported(errors)).toContain('"templateObject" ignored');
    expect(reported(errors)).toContain('"instanceObject" ignored');
  });

  it('refuses the combined input after either separate one', () => {
    const { component, errors } = make();
    component.instanceObject = artifact('instance');

    component.templateAndInstanceObject = { templateObject: schema('t'), instanceObject: artifact('i') };

    expect(component.templateAndInstanceJson).toBeNull();
    expect(reported(errors)).toContain('"templateAndInstanceObject" ignored, because the instance is already set');
  });

  it('names both halves when the combined input follows itself', () => {
    const { component, errors } = make();
    const first = { templateObject: schema('first'), instanceObject: artifact('i') };

    component.templateAndInstanceObject = first;
    component.templateAndInstanceObject = { templateObject: schema('second'), instanceObject: artifact('i') };

    expect(component.templateAndInstanceJson).toEqual(first);
    expect(component.templateAndInstanceJson).not.toBe(first);
    expect(reported(errors)).toContain(
      '"templateAndInstanceObject" ignored, because the template and instance are already set',
    );
  });
});

/**
 * Language configuration arriving after the artifact, against the real translation
 * service.
 *
 * A double of `TranslateService` cannot answer this, and the ordering test above is
 * the demonstration: it asserts `use` was called with the language the late config
 * named, which a double always records. The real service has two guards behind that
 * call — `use()` returns at once when the language asked for is already current, and
 * `retrieveTranslations` reaches the loader only when it holds no map for the
 * language — so a host that rendered a template first and then named a
 * `languageMapPathPrefix` got no fetch at all, and kept the built-in labels. That
 * went out in a shipped bundle with a green suite.
 *
 * So this wires up what production wires up: the real `TranslateService`, the real
 * `FallbackTranslateLoader` reading the prefix at load time, and an `HttpClient`
 * standing in for the network and counting what was asked of it. `of(...)` makes
 * every load synchronous, so the assertions need no waiting.
 */
describe('CedarEmbeddableMetadataEditorWrapperComponent late language configuration', () => {
  const BUILT_IN = { Generic: { ExpandAll: 'Expand All' } };
  const EXTERNAL = { Generic: { ExpandAll: 'Alles Aufklappen' } };
  const PREFIX = '/languages/';

  interface Wired {
    component: CedarEmbeddableMetadataEditorWrapperComponent;
    translate: TranslateService;
    fetched: string[];
  }

  const wire = (): Wired => {
    const fetched: string[] = [];
    const http = {
      get: (url: string) => {
        fetched.push(url);
        return of(EXTERNAL);
      },
    } as unknown as HttpClient;
    const messaging = { trace: (): void => undefined, traceGroup: (): void => undefined, error: vi.fn() };
    const globalSettings = new GlobalSettingsContextService();
    const loader = new FallbackTranslateLoader(http, messaging as unknown as MessageHandlerService, globalSettings, {
      en: BUILT_IN,
    });
    // A real service over a fake loader, assembled by hand. `provideTranslateService`
    // would say this more briefly, but it needs an Angular environment injector, and
    // these specs deliberately run without `TestBed` or a zone; a static injector is
    // enough, since the service asks for its collaborators through `inject()`.
    //
    // Naming no language matters: a `lang` here would be loaded on creation, before
    // the component has said anything.
    const translate = Injector.create({
      providers: [
        { provide: TranslateLoader, useValue: loader },
        { provide: TranslateCompiler, useClass: TranslateNoOpCompiler, deps: [] },
        { provide: TranslateParser, useClass: TranslateDefaultParser, deps: [] },
        { provide: MissingTranslationHandler, useClass: DefaultMissingTranslationHandler, deps: [] },
        { provide: TranslateStore, useClass: TranslateStore, deps: [] },
        { provide: TRANSLATE_SERVICE_CONFIG, useValue: { fallbackLang: null, lang: undefined, isRoot: true } },
        { provide: TranslateService, useClass: TranslateService, deps: [] },
      ],
    }).get(TranslateService);
    const component = new CedarEmbeddableMetadataEditorWrapperComponent(
      new ElementRef(document.createElement('cedar-embeddable-editor')),
      { setIntegratedSearchUrl: vi.fn() } as unknown as ControlledFieldDataService,
      messaging as unknown as MessageHandlerService,
      { clear: vi.fn() } as unknown as ActiveComponentRegistryService,
      translate,
      loader,
      globalSettings,
      { reveal: vi.fn() } as unknown as FieldRevealService,
    );
    return { component, translate, fetched };
  };

  it('loads the named language map when the template arrived first', () => {
    const { component, translate, fetched } = wire();
    /*
     * The event an already-rendered editor depends on, and the half of the repair
     * that a loaded map does not evidence. A map stored without an announcement puts
     * the new labels where `instant` finds them while every rendered widget goes on
     * showing the old ones. `onTranslationChange` is what the pipes are subscribed
     * to, so this is how the test sees what a reader would see. It also sees an
     * announcement too many: one carrying an empty map would blank every label until
     * the external map arrived.
     */
    const announced: string[] = [];
    translate.onTranslationChange.subscribe((event) => announced.push(event.lang));

    component.ngOnInit();
    component.templateObject = { properties: {} };

    // The built-in map, since the host has named no source yet.
    expect(translate.instant('Generic.ExpandAll')).toBe('Expand All');
    expect(fetched).toEqual([]);

    component.config = { languageMapPathPrefix: PREFIX };

    expect(fetched, 'the late prefix reached no loader').toEqual([PREFIX + 'en.json']);
    expect(translate.instant('Generic.ExpandAll'), 'the editor kept the built-in label').toBe('Alles Aufklappen');
    // Twice, and both are real: the built-in map becoming available, then the external
    // map replacing it. A widget that rendered against the built-in labels has to hear
    // the second one, which is what this test exists to catch.
    expect(announced, 'nothing told the rendered widgets to re-read their labels').toEqual(['en', 'en']);
  });

  it('loads it once when the host configures before supplying the template', () => {
    const { component, translate, fetched } = wire();

    component.ngOnInit();
    component.config = { languageMapPathPrefix: PREFIX };
    component.templateObject = { properties: {} };

    expect(fetched).toEqual([PREFIX + 'en.json']);
    expect(translate.instant('Generic.ExpandAll')).toBe('Alles Aufklappen');
  });

  /**
   * A late config naming a different language gets past both guards on its own, so
   * the repair must not add a second fetch of the map `use()` has just loaded. Only
   * `en`, loaded from the built-in map before the prefix existed, is stale.
   */
  it('fetches each language once when the late config also changes the language', () => {
    const { component, fetched } = wire();

    component.ngOnInit();
    component.templateObject = { properties: {} };
    component.config = { languageMapPathPrefix: PREFIX, defaultLanguage: 'de' };

    expect(fetched.filter((url) => url === PREFIX + 'de.json')).toHaveLength(1);
    expect(fetched.filter((url) => url === PREFIX + 'en.json')).toHaveLength(1);
  });

  it('leaves the built-in map alone when the host names no source', () => {
    const { component, translate, fetched } = wire();

    component.ngOnInit();
    component.templateObject = { properties: {} };
    component.config = { readOnlyMode: true };

    expect(fetched).toEqual([]);
    expect(translate.instant('Generic.ExpandAll')).toBe('Expand All');
  });
});

/**
 * A configuration value CEE refuses reaches nothing.
 *
 * The check reported these and the reader coerced them anyway, so the console said
 * "Ignored." while the setting took effect. Each case below is one that behaved that
 * way, asserted on the effect rather than on the message: a message is what was
 * already right.
 */
describe('CedarEmbeddableMetadataEditorWrapperComponent invalid configuration values', () => {
  interface Wired {
    component: CedarEmbeddableMetadataEditorWrapperComponent;
    reported: string[];
    integratedSearchUrls: Mock;
    globalSettings: GlobalSettingsContextService;
  }

  const wire = (): Wired => {
    const reported: string[] = [];
    const integratedSearchUrls = vi.fn();
    const messaging = {
      trace: (): void => undefined,
      traceGroup: (): void => undefined,
      error: (message: string): void => {
        reported.push(message);
      },
    };
    const globalSettings = new GlobalSettingsContextService();
    const component = new CedarEmbeddableMetadataEditorWrapperComponent(
      new ElementRef(document.createElement('cedar-embeddable-editor')),
      { setIntegratedSearchUrl: integratedSearchUrls } as unknown as ControlledFieldDataService,
      messaging as unknown as MessageHandlerService,
      { clear: vi.fn() } as unknown as ActiveComponentRegistryService,
      {
        setFallbackLang: vi.fn(),
        use: vi.fn(),
        getLangs: vi.fn(() => []),
        reloadLang: vi.fn(),
        setTranslation: vi.fn(),
        instant: (key: string) => key,
      } as unknown as TranslateService,
      { getTranslation: () => of({}) } as unknown as TranslateLoader,
      globalSettings,
      { reveal: vi.fn() } as unknown as FieldRevealService,
    );
    component.ngOnInit();
    return { component, reported, integratedSearchUrls, globalSettings };
  };

  /**
   * The one that locked a form nobody asked to lock: `Boolean('false')` is true, so
   * the host asking for the opposite of read-only got read-only.
   */
  it('leaves read-only off when the host sends the string "false"', () => {
    const { component, reported } = wire();

    component.config = { readOnlyMode: 'false' } as unknown as CeeConfig;

    expect(component.handlerContext.readOnlyMode).toBe(false);
    expect(reported.join(' ')).toContain('expects a boolean');
  });

  it('installs no terminology endpoint built out of a number', () => {
    const { component, integratedSearchUrls } = wire();

    component.config = { terminologyBaseUrl: 7 } as unknown as CeeConfig;

    expect(integratedSearchUrls, 'CEE built an endpoint from "7"').not.toHaveBeenCalled();
  });

  it('normalizes a missing trailing slash on terminologyBaseUrl and refuses unsafe URLs', () => {
    const normalized = wire();
    normalized.component.config = { terminologyBaseUrl: 'https://terminology.example.org/x' } as unknown as CeeConfig;
    expect(normalized.integratedSearchUrls).toHaveBeenCalledWith(
      'https://terminology.example.org/x/' + INTEGRATED_SEARCH_PATH,
    );

    const rejected = wire();
    rejected.component.config = { terminologyBaseUrl: 'javascript:alert(1)' } as unknown as CeeConfig;
    expect(rejected.integratedSearchUrls).not.toHaveBeenCalled();
    expect(rejected.reported.join(' ')).toContain('http(s) URL or relative path');
  });

  /**
   * Configuration takes one assignment, and something that is not a configuration
   * must not be the one. A host that handed over a string used to be left holding an
   * element it could never configure, its correct second attempt refused as a repeat.
   */
  it('still accepts a configuration after one that was not an object', () => {
    const { component, reported, globalSettings } = wire();

    component.config = 'nonsense' as unknown as CeeConfig;
    expect(reported.join(' ')).toContain('Configuration must be an object');

    component.config = { languageMapPathPrefix: '/languages/' } as unknown as CeeConfig;

    expect(globalSettings.languageMapPathPrefix, 'the second, valid configuration was refused').toBe('/languages/');
    expect(reported.join(' ')).not.toContain('already configured');
  });

  /**
   * An object still spends the assignment, however little of it survives: it asks for
   * the defaults, which is what an empty configuration asks for, and a host must not
   * have to know which of its keys were refused to know whether it may try again.
   */
  it('spends the assignment on an object whose every key was refused', () => {
    const { component, reported } = wire();

    component.config = { readOnlyMode: 'false' } as unknown as CeeConfig;
    component.config = { readOnlyMode: true } as unknown as CeeConfig;

    expect(component.handlerContext.readOnlyMode).toBe(false);
    expect(reported.join(' ')).toContain('already configured');
  });
});
