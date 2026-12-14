import { Injector, runInInjectionContext } from '@angular/core';
import { Subject, of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthorityTerm } from '../models/authority/authority-search-response.model';
import { FieldComponent } from '../models/component/field-component.model';
import { DataContext } from '../util/data-context';
import { HandlerContext } from '../util/handler-context';
import { CONTEXTUAL_SUGGESTIONS_ACCESS_CONTEXT, ContextualSuggestionService } from './contextual-suggestion.service';
import { ControlledFieldDataService } from './controlled-field-data.service';
import { GlobalSettingsContextService } from './global-settings-context.service';
import { MessageHandlerService } from './message-handler.service';

const TEMPLATE_ID = 'https://example.org/templates/service-spec';
const TISSUE_IRI = 'http://purl.obolibrary.org/obo/UBERON_0002048';
const CELL_IRI = 'http://purl.obolibrary.org/obo/CL_0002063';

function syntheticTemplate() {
  const mkField = (id: string, name: string, acronym: string) => ({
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
    _valueConstraints: {
      requiredValue: false,
      ontologies: [{ uri: `https://data.bioontology.org/ontologies/${acronym}`, acronym, name: acronym }],
      valueSets: [],
      classes: [],
      branches: [],
    },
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
  });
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
    title: 'Service Spec Template',
    description: '',
    _ui: {
      order: ['_tissue', '_cell_type'],
      propertyLabels: { _tissue: 'Tissue', _cell_type: 'Cell type' },
      propertyDescriptions: {},
    },
    properties: {
      '@context': {
        type: 'object',
        properties: {
          xsd: { type: 'string', format: 'uri', enum: ['http://www.w3.org/2001/XMLSchema#'] },
          pav: { type: 'string', format: 'uri', enum: ['http://purl.org/pav/'] },
          schema: { type: 'string', format: 'uri', enum: ['http://schema.org/'] },
          oslc: { type: 'string', format: 'uri', enum: ['http://open-services.net/ns/core#'] },
          _tissue: { enum: ['https://example.org/p/tissue'] },
          _cell_type: { enum: ['https://example.org/p/cell'] },
        },
      },
      '@id': { type: ['string', 'null'], format: 'uri' },
      'schema:isBasedOn': { type: 'string', format: 'uri' },
      'schema:name': { type: 'string' },
      'schema:description': { type: 'string' },
      _tissue: mkField('https://example.org/f/tissue', 'Tissue', 'UBERON'),
      _cell_type: mkField('https://example.org/f/cell', 'Cell type', 'CL'),
    },
    'schema:name': 'Service Spec Template',
    'schema:description': '',
    'pav:version': '1.0.0',
    'bibo:status': 'bibo:published',
    'schema:schemaVersion': '1.6.0',
    $schema: 'http://json-schema.org/draft-04/schema#',
  };
}

function buildContext() {
  const data = new DataContext();
  const handler = new HandlerContext(data, {
    error: vi.fn(),
    trace: vi.fn(),
    traceGroup: vi.fn(),
    valueChanged: vi.fn(),
    ready: vi.fn(),
  } as unknown as MessageHandlerService);
  data.setInputTemplate(syntheticTemplate(), handler, null);
  const children = data.templateRepresentation!.children as FieldComponent[];
  const tissue = children.find((c) => c.name === '_tissue')!;
  const cellType = children.find((c) => c.name === '_cell_type')!;
  handler.changeControlledValue(tissue, TISSUE_IRI, 'lung');
  return { handler, tissue, cellType };
}

describe('ContextualSuggestionService', () => {
  it('propagates AbortSignal to cancel in-flight exact lookup subscriptions and invalidates on endpoint/access-context changes', async () => {
    let access = 'user-1';
    const response$ = new Subject<AuthorityTerm | null>();
    const lookupExactTerm = vi.fn(() => response$);
    const settings = new GlobalSettingsContextService();
    settings.terminologyBaseUrl = 'https://terms.example/';

    const injector = Injector.create({
      providers: [
        { provide: GlobalSettingsContextService, useValue: settings },
        { provide: ControlledFieldDataService, useValue: { lookupExactTerm } },
        { provide: CONTEXTUAL_SUGGESTIONS_ACCESS_CONTEXT, useValue: () => access },
      ],
    });

    const service = runInInjectionContext(injector, () => new ContextualSuggestionService());
    const invalidations = vi.fn();
    service.invalidated$.subscribe(invalidations);

    service.configure({
      rules: [
        {
          id: 'r1',
          binding: { templateId: TEMPLATE_ID, templateVersion: '1.0.0' },
          model: { modelId: 'm', modelVersion: '1', status: 'approved' },
          targetPath: ['_cell_type'],
          allowedContextPaths: [['_tissue']],
          when: [{ path: ['_tissue'], iri: TISSUE_IRI }],
          support: 10,
          candidates: [{ iri: CELL_IRI, score: 1, support: 10 }],
        },
      ],
    });
    expect(service.isConfigured).toBe(true);

    const { handler, cellType } = buildContext();
    expect(service.hasApplicableContext(handler, cellType)).toBe(true);

    const controller = new AbortController();
    const pending = service.suggest(handler, cellType, [], controller.signal);
    await vi.waitFor(() => expect(lookupExactTerm).toHaveBeenCalledOnce());
    expect(response$.observed).toBe(true);

    controller.abort();
    expect(response$.observed).toBe(false);
    expect(await pending).toEqual([]);

    invalidations.mockClear();
    access = 'user-2';
    service.syncContext();
    expect(invalidations).toHaveBeenCalledTimes(1);

    settings.terminologyBaseUrl = 'https://other-terms.example/';
    service.syncContext();
    expect(invalidations).toHaveBeenCalledTimes(2);

    service.resetArtifact();
    expect(invalidations).toHaveBeenCalledTimes(3);

    service.configure(null);
    expect(service.isConfigured).toBe(false);

    injector.destroy();
    expect(service.isConfigured).toBe(false);
  });

  it('resolves synchronous exact lookup and completes cleanly on error/empty', async () => {
    const settings = new GlobalSettingsContextService();
    settings.terminologyBaseUrl = 'https://terms.example/';
    const lookupExactTerm = vi.fn(() => of({ iri: CELL_IRI, label: 'type II pneumocyte' }));
    const injector = Injector.create({
      providers: [
        { provide: GlobalSettingsContextService, useValue: settings },
        { provide: ControlledFieldDataService, useValue: { lookupExactTerm } },
      ],
    });
    const service = runInInjectionContext(injector, () => new ContextualSuggestionService());
    service.configure({
      rules: [
        {
          id: 'r1',
          binding: { templateId: TEMPLATE_ID, templateVersion: '1.0.0' },
          model: { modelId: 'm', modelVersion: '1', status: 'approved' },
          targetPath: ['_cell_type'],
          allowedContextPaths: [['_tissue']],
          when: [{ path: ['_tissue'], iri: TISSUE_IRI }],
          support: 10,
          candidates: [{ iri: CELL_IRI, score: 1, support: 10 }],
        },
      ],
    });
    const { handler, cellType } = buildContext();
    const suggestions = await service.suggest(handler, cellType, [], new AbortController().signal);
    expect(suggestions.map((s) => s.term)).toEqual([{ iri: CELL_IRI, label: 'type II pneumocyte' }]);
    injector.destroy();
  });
});
