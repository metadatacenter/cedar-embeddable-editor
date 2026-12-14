import { Component, ViewChild } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideTranslateService } from '@ngx-translate/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  CeeChangeDetail,
  CeeConfig,
  CeeContextualSuggestionRule,
  CeeJsonObject,
} from '../../../../cee-public-api';
import { SharedModule } from '../../../shared/shared.module';
import { CedarEmbeddableMetadataEditorWrapperComponent } from '../../../shared/components/cedar-embeddable-metadata-editor-wrapper/cedar-embeddable-metadata-editor-wrapper.component';
import { GlobalSettingsContextService } from '../../../shared/service/global-settings-context.service';
import { ContextualSuggestionService } from '../../../shared/service/contextual-suggestion.service';
import { CedarInputControlledComponent } from './cedar-input-controlled.component';

const TEMPLATE_ID = 'https://example.org/templates/coordinator-biosample';
const TEMPLATE_VERSION = '1.0.0';
const UBERON_LUNG = 'http://purl.obolibrary.org/obo/UBERON_0002048';
const UBERON_LIVER = 'http://purl.obolibrary.org/obo/UBERON_0002107';
const CL_ROOT = 'http://purl.obolibrary.org/obo/CL_0000000';
const CL_TYPE_II = 'http://purl.obolibrary.org/obo/CL_0002063';
const CL_TYPE_I = 'http://purl.obolibrary.org/obo/CL_0002062';
const CL_MACROPHAGE = 'http://purl.obolibrary.org/obo/CL_0000583';
const CL_HEPATOCYTE = 'http://purl.obolibrary.org/obo/CL_0000182';
const CL_EXCLUDED = 'http://purl.obolibrary.org/obo/CL_0000999';

function buildField(id: string, name: string, constraints: Record<string, unknown>) {
  return {
    '@id': id,
    '@type': 'https://schema.metadatacenter.org/core/TemplateField',
    '@context': {
      xsd: 'http://www.w3.org/2001/XMLSchema#',
      pav: 'http://purl.org/pav/',
      bibo: 'http://purl.org/ontology/bibo/',
      oslc: 'http://open-services.net/ns/core#',
      schema: 'http://schema.org/',
      skos: 'http://www.w3.org/2004/02/skos/core#',
    },
    type: 'object',
    title: name,
    description: '',
    _ui: { inputType: 'textfield' },
    _valueConstraints: { requiredValue: false, ...constraints },
    properties: {
      '@type': { type: 'string', format: 'uri' },
      '@id': { type: 'string', format: 'uri' },
      'rdfs:label': { type: ['string', 'null'] },
      'skos:notation': { type: ['string', 'null'] },
    },
    'schema:name': name,
    'schema:description': '',
    'pav:version': '0.0.1',
    'bibo:status': 'bibo:draft',
    'schema:schemaVersion': '1.6.0',
    additionalProperties: false,
    $schema: 'http://json-schema.org/draft-04/schema#',
  };
}

function buildTemplate(): CeeJsonObject {
  const ctx = {
    xsd: { type: 'string', format: 'uri', enum: ['http://www.w3.org/2001/XMLSchema#'] },
    pav: { type: 'string', format: 'uri', enum: ['http://purl.org/pav/'] },
    schema: { type: 'string', format: 'uri', enum: ['http://schema.org/'] },
    oslc: { type: 'string', format: 'uri', enum: ['http://open-services.net/ns/core#'] },
    rdfs: { type: 'string', format: 'uri', enum: ['http://www.w3.org/2000/01/rdf-schema#'] },
    skos: { type: 'string', format: 'uri', enum: ['http://www.w3.org/2004/02/skos/core#'] },
    _tissue: { enum: ['https://example.org/p/tissue'] },
    _cell_type: { enum: ['https://example.org/p/cell-type'] },
  };
  return {
    '@id': TEMPLATE_ID,
    '@type': 'https://schema.metadatacenter.org/core/Template',
    '@context': {
      xsd: 'http://www.w3.org/2001/XMLSchema#',
      pav: 'http://purl.org/pav/',
      bibo: 'http://purl.org/ontology/bibo/',
      oslc: 'http://open-services.net/ns/core#',
      schema: 'http://schema.org/',
    },
    type: 'object',
    title: 'Coordinator Biosample',
    description: '',
    _ui: {
      order: ['_tissue', '_cell_type'],
      propertyLabels: { _tissue: 'Tissue', _cell_type: 'Cell type' },
      propertyDescriptions: {},
    },
    properties: {
      '@context': { type: 'object', properties: ctx },
      '@id': { type: ['string', 'null'], format: 'uri' },
      'schema:isBasedOn': { type: 'string', format: 'uri' },
      'schema:name': { type: 'string' },
      'schema:description': { type: 'string' },
      _tissue: buildField('https://example.org/f/tissue', 'Tissue', {
        ontologies: [{ uri: 'https://data.bioontology.org/ontologies/UBERON', acronym: 'UBERON', name: 'Uberon' }],
        valueSets: [],
        classes: [],
        branches: [],
      }),
      _cell_type: buildField('https://example.org/f/cell-type', 'Cell type', {
        ontologies: [],
        valueSets: [],
        classes: [],
        branches: [{ uri: CL_ROOT, name: 'cell', acronym: 'CL', source: 'Cell Ontology (CL)', maxDepth: 4 }],
        actions: [{ action: 'delete', termUri: CL_EXCLUDED, source: 'CL', type: 'OntologyClass' }],
      }),
    },
    'schema:name': 'Coordinator Biosample',
    'schema:description': '',
    'pav:version': TEMPLATE_VERSION,
    'bibo:status': 'bibo:published',
    'schema:schemaVersion': '1.6.0',
    $schema: 'http://json-schema.org/draft-04/schema#',
  } as unknown as CeeJsonObject;
}

function buildInstance(tissueIri: string, tissueLabel: string): CeeJsonObject {
  return {
    '@context': {
      rdfs: 'http://www.w3.org/2000/01/rdf-schema#',
      xsd: 'http://www.w3.org/2001/XMLSchema#',
      pav: 'http://purl.org/pav/',
      schema: 'http://schema.org/',
      oslc: 'http://open-services.net/ns/core#',
      skos: 'http://www.w3.org/2004/02/skos/core#',
      _tissue: 'https://example.org/p/tissue',
      _cell_type: 'https://example.org/p/cell-type',
    },
    'schema:isBasedOn': TEMPLATE_ID,
    'schema:name': 'Sample record',
    'schema:description': '',
    _tissue: { '@id': tissueIri, 'rdfs:label': tissueLabel },
    _cell_type: {},
  } as unknown as CeeJsonObject;
}

const RULES: readonly CeeContextualSuggestionRule[] = [
  {
    id: 'lung-rule',
    binding: { templateId: TEMPLATE_ID, templateVersion: TEMPLATE_VERSION },
    model: { modelId: 'synthetic-model', modelVersion: '1.0.0', status: 'approved', minSupport: 5 },
    targetPath: ['_cell_type'],
    allowedContextPaths: [['_tissue']],
    when: [{ path: ['_tissue'], iri: UBERON_LUNG }],
    support: 30,
    candidates: [
      { iri: CL_ROOT, score: 1.0, support: 30 }, // disallowed branch root
      { iri: CL_EXCLUDED, score: 0.99, support: 30 }, // deleted by action
      { iri: CL_TYPE_II, score: 0.9, support: 20 }, // Tier 1 (ordinary options)
      { iri: CL_MACROPHAGE, score: 0.8, support: 15 }, // Tier 3 (exact retrieval)
    ],
  },
  {
    id: 'liver-rule',
    binding: { templateId: TEMPLATE_ID, templateVersion: TEMPLATE_VERSION },
    model: { modelId: 'synthetic-model', modelVersion: '1.0.0', status: 'approved', minSupport: 5 },
    targetPath: ['_cell_type'],
    allowedContextPaths: [['_tissue']],
    when: [{ path: ['_tissue'], iri: UBERON_LIVER }],
    support: 20,
    candidates: [{ iri: CL_HEPATOCYTE, score: 1.0, support: 20 }],
  },
];

async function settleAsync(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    await Promise.resolve();
  }
}

@Component({
  selector: 'app-test-dual-wrapper-host',
  template: `
    <app-cedar-embeddable-metadata-editor-wrapper #first></app-cedar-embeddable-metadata-editor-wrapper>
    <app-cedar-embeddable-metadata-editor-wrapper #second></app-cedar-embeddable-metadata-editor-wrapper>
  `,
  standalone: true,
  imports: [SharedModule],
})
class DualWrapperHostComponent {
  @ViewChild('first', { static: true }) first!: CedarEmbeddableMetadataEditorWrapperComponent;
  @ViewChild('second', { static: true }) second!: CedarEmbeddableMetadataEditorWrapperComponent;
}

describe('CEE contextual shortlist in rendered metadata editor wrapper', () => {
  afterEach(() => {
    vi.useRealTimers();
    TestBed.resetTestingModule();
  });

  async function mountWrapper(config: CeeConfig, instance?: CeeJsonObject) {
    const fixture = TestBed.createComponent(CedarEmbeddableMetadataEditorWrapperComponent);
    const changes: CeeChangeDetail[] = [];
    (fixture.nativeElement as HTMLElement).addEventListener('metadataChange', (event) => {
      changes.push((event as CustomEvent<CeeChangeDetail>).detail);
    });
    fixture.componentInstance.config = config as unknown as Record<string, unknown>;
    if (instance) {
      fixture.componentInstance.templateAndInstanceObject = {
        templateObject: buildTemplate(),
        instanceObject: instance,
      };
    } else {
      fixture.componentInstance.templateObject = buildTemplate();
    }
    fixture.detectChanges();
    await settleAsync();
    fixture.detectChanges();
    const controlled = fixture.debugElement
      .queryAll(By.directive(CedarInputControlledComponent))
      .map((de) => de.componentInstance as CedarInputControlledComponent);
    const cellTypeWidget = controlled.find((widget) => widget.component?.name === '_cell_type')!;
    return { fixture, changes, cellTypeWidget };
  }

  it('keeps baseline option order, flat list, and exact request count when contextualSuggestions is omitted', async () => {
    vi.useFakeTimers();
    await TestBed.configureTestingModule({
      imports: [SharedModule],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService()],
    }).compileComponents();

    const http = TestBed.inject(HttpTestingController);
    const { fixture, cellTypeWidget } = await mountWrapper(
      { terminologyBaseUrl: 'https://terms.example/' },
      buildInstance(UBERON_LUNG, 'lung'),
    );

    const cellInput = fixture.debugElement
      .queryAll(By.directive(CedarInputControlledComponent))
      .find((de) => (de.componentInstance as CedarInputControlledComponent).component?.name === '_cell_type')!
      .query(By.css('input')).nativeElement as HTMLInputElement;
    cellInput.focus();
    cellInput.dispatchEvent(new FocusEvent('focus'));
    fixture.detectChanges();

    vi.advanceTimersByTime(400);
    const reqs = http.match('https://terms.example/bioportal/integrated-search');
    expect(reqs).toHaveLength(1);
    expect(reqs[0].request.body.inputText).toBe('');
    reqs[0].flush({
      collection: [
        { '@id': CL_TYPE_I, prefLabel: 'type I pneumocyte' },
        { '@id': CL_TYPE_II, prefLabel: 'type II pneumocyte' },
      ],
    });
    await settleAsync();
    fixture.detectChanges();

    const shadow = fixture.nativeElement.shadowRoot as ShadowRoot;
    expect(shadow.querySelectorAll('mat-optgroup')).toHaveLength(0);
    const optionTexts = [...shadow.querySelectorAll('mat-option')].map((el) => el.textContent?.trim());
    expect(optionTexts).toEqual(['type I pneumocyte', 'type II pneumocyte']);
    expect(cellTypeWidget.contextualSuggestions).toEqual([]);
    expect(cellTypeWidget.contextualSuggestionsActive).toBe(false);
    expect(http.match('https://terms.example/bioportal/integrated-search')).toHaveLength(0);
    fixture.destroy();
  });

  it('renders explained, deduplicated contextual suggestions (en & hu), blocks branch roots/exclusions, and commits explicit choice through normal CEE save flow', async () => {
    vi.useFakeTimers();
    await TestBed.configureTestingModule({
      imports: [SharedModule],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService()],
    }).compileComponents();

    const http = TestBed.inject(HttpTestingController);
    const { fixture, changes, cellTypeWidget } = await mountWrapper(
      {
        terminologyBaseUrl: 'https://terms.example/',
        defaultLanguage: 'en',
        contextualSuggestions: { rules: RULES },
      },
      buildInstance(UBERON_LUNG, 'lung'),
    );

    const cellDe = fixture.debugElement
      .queryAll(By.directive(CedarInputControlledComponent))
      .find((de) => (de.componentInstance as CedarInputControlledComponent).component?.name === '_cell_type')!;
    const cellInput = cellDe.query(By.css('input')).nativeElement as HTMLInputElement;
    cellInput.focus();
    cellInput.dispatchEvent(new FocusEvent('focus'));
    fixture.detectChanges();

    vi.advanceTimersByTime(400);
    const emptySearch = http.expectOne('https://terms.example/bioportal/integrated-search');
    expect(emptySearch.request.body.inputText).toBe('');
    emptySearch.flush({
      collection: [
        { '@id': CL_TYPE_I, prefLabel: 'type I pneumocyte' },
        { '@id': CL_TYPE_II, prefLabel: 'type II pneumocyte' },
      ],
    });
    await settleAsync();

    // Tier 3 exact lookup runs ONLY for CL_MACROPHAGE (branch root and excluded term never queried!).
    const exactLookup = http.expectOne('https://terms.example/bioportal/integrated-search');
    expect(exactLookup.request.body.inputText).toBe(CL_MACROPHAGE);
    expect(JSON.stringify(exactLookup.request.body)).not.toContain(UBERON_LUNG);
    exactLookup.flush({
      collection: [{ '@id': CL_MACROPHAGE, prefLabel: 'alveolar macrophage' }],
    });
    await settleAsync();
    fixture.detectChanges();

    const shadow = fixture.nativeElement.shadowRoot as ShadowRoot;
    const groups = [...shadow.querySelectorAll('mat-optgroup')];
    expect(groups).toHaveLength(2);
    expect(groups[0].textContent).toContain('Suggested');
    expect(groups[0].textContent).toContain('type II pneumocyte');
    expect(groups[0].textContent).toContain('Based on Tissue');
    expect(groups[0].textContent).toContain('alveolar macrophage');
    expect(groups[0].textContent).not.toContain(CL_ROOT);
    expect(groups[0].textContent).not.toContain('30');

    // Ordinary group below deduplicates CL_TYPE_II while keeping CL_TYPE_I.
    expect(groups[1].textContent).toContain('All options');
    expect(groups[1].textContent).toContain('type I pneumocyte');
    expect(groups[1].textContent).not.toContain('type II pneumocyte');

    // Explicit user selection writes through the normal CEE model & metadataChange flow.
    const firstSuggestedOption = groups[0].querySelector('mat-option') as HTMLElement;
    firstSuggestedOption.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    firstSuggestedOption.click();
    fixture.detectChanges();

    const metadata = fixture.componentInstance.currentMetadata as Record<string, unknown>;
    expect(metadata['_cell_type']).toEqual({ '@id': CL_TYPE_II, 'rdfs:label': 'type II pneumocyte' });
    expect(changes.at(-1)?.operation).toBe('valueChanged');
    expect(changes.at(-1)?.path).toEqual(['_cell_type']);
    expect(cellTypeWidget.contextualSuggestions).toEqual([]);

    // Access-context change on wrapper's GlobalSettingsContextService invalidates suggestions immediately.
    cellTypeWidget.clearValue();
    cellInput.focus();
    cellInput.dispatchEvent(new FocusEvent('focus'));
    fixture.detectChanges();
    vi.advanceTimersByTime(400);
    const afterClear = http.expectOne('https://terms.example/bioportal/integrated-search');
    afterClear.flush({
      collection: [
        { '@id': CL_TYPE_I, prefLabel: 'type I pneumocyte' },
        { '@id': CL_TYPE_II, prefLabel: 'type II pneumocyte' },
        { '@id': CL_MACROPHAGE, prefLabel: 'alveolar macrophage' },
      ],
    });
    await settleAsync();
    fixture.detectChanges();
    expect(cellTypeWidget.contextualSuggestions).toHaveLength(2);

    const settings = fixture.debugElement.injector.get(GlobalSettingsContextService);
    const contextual = fixture.debugElement.injector.get(ContextualSuggestionService);
    settings.accessContext = 'switched-session';
    contextual.syncContext();
    fixture.detectChanges();
    expect(cellTypeWidget.contextualSuggestions).toEqual([]);
    fixture.destroy();
  });

  it('localizes contextual group labels and reasons in Hungarian and isolates two concurrent editor wrappers', async () => {
    vi.useFakeTimers();

    await TestBed.configureTestingModule({
      imports: [DualWrapperHostComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService()],
    }).compileComponents();

    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(DualWrapperHostComponent);
    const host = fixture.componentInstance;

    host.first.config = {
      terminologyBaseUrl: 'https://terms-first.example/',
      defaultLanguage: 'hu',
      contextualSuggestions: { rules: RULES },
    } as unknown as Record<string, unknown>;
    host.first.templateAndInstanceObject = {
      templateObject: buildTemplate(),
      instanceObject: buildInstance(UBERON_LIVER, 'liver'),
    };

    host.second.config = {
      terminologyBaseUrl: 'https://terms-second.example/',
      defaultLanguage: 'en',
    } as unknown as Record<string, unknown>;
    host.second.templateAndInstanceObject = {
      templateObject: buildTemplate(),
      instanceObject: buildInstance(UBERON_LIVER, 'liver'),
    };

    fixture.detectChanges();
    await settleAsync();
    fixture.detectChanges();

    const wrapperDes = fixture.debugElement.queryAll(By.directive(CedarEmbeddableMetadataEditorWrapperComponent));
    expect(wrapperDes).toHaveLength(2);
    const [firstWrapperDe, secondWrapperDe] = wrapperDes;

    const firstCellDe = firstWrapperDe
      .queryAll(By.directive(CedarInputControlledComponent))
      .find((de) => (de.componentInstance as CedarInputControlledComponent).component?.name === '_cell_type')!;
    const secondCellDe = secondWrapperDe
      .queryAll(By.directive(CedarInputControlledComponent))
      .find((de) => (de.componentInstance as CedarInputControlledComponent).component?.name === '_cell_type')!;

    const firstWidget = firstCellDe.componentInstance as CedarInputControlledComponent;
    const secondWidget = secondCellDe.componentInstance as CedarInputControlledComponent;
    const firstInput = firstCellDe.query(By.css('input')).nativeElement as HTMLInputElement;
    const secondInput = secondCellDe.query(By.css('input')).nativeElement as HTMLInputElement;
    const firstShadow = firstWrapperDe.nativeElement.shadowRoot as ShadowRoot;
    const secondShadow = secondWrapperDe.nativeElement.shadowRoot as ShadowRoot;

    firstInput.focus();
    firstInput.dispatchEvent(new FocusEvent('focus'));
    fixture.detectChanges();
    vi.advanceTimersByTime(400);
    http.expectOne('https://terms-first.example/bioportal/integrated-search').flush({
      collection: [{ '@id': CL_HEPATOCYTE, prefLabel: 'hepatocyte' }],
    });
    await settleAsync();
    fixture.detectChanges();

    expect(firstShadow.querySelectorAll('mat-optgroup')).toHaveLength(1);
    expect(firstShadow.querySelector('mat-optgroup')!.textContent).toContain('Javasolt');
    expect(firstShadow.querySelector('mat-optgroup')!.textContent).toContain('Ezen alapul: Tissue');

    // Moving focus to the second, unconfigured editor blurs the first (retiring its shortlist)
    // and leaves the second editor completely flat and unaffected.
    secondInput.focus();
    secondInput.dispatchEvent(new FocusEvent('focus'));
    fixture.detectChanges();
    vi.advanceTimersByTime(400);
    http.expectOne('https://terms-second.example/bioportal/integrated-search').flush({
      collection: [{ '@id': CL_HEPATOCYTE, prefLabel: 'hepatocyte' }],
    });
    await settleAsync();
    fixture.detectChanges();

    expect(firstWidget.contextualSuggestions).toEqual([]);
    expect(secondShadow.querySelectorAll('mat-optgroup')).toHaveLength(0);
    expect([...secondShadow.querySelectorAll('mat-option')].map((el) => el.textContent?.trim())).toEqual([
      'hepatocyte',
    ]);
    expect(secondWidget.contextualSuggestions).toEqual([]);

    // Refocusing the first editor restores its Hungarian shortlist without leaking to the second.
    firstInput.focus();
    firstInput.dispatchEvent(new FocusEvent('focus'));
    fixture.detectChanges();
    await settleAsync();
    fixture.detectChanges();
    expect(firstShadow.querySelectorAll('mat-optgroup')).toHaveLength(1);
    expect(firstShadow.querySelector('mat-optgroup')!.textContent).toContain('Javasolt');
    expect(secondWidget.contextualSuggestions).toEqual([]);

    fixture.destroy();
  });
});
