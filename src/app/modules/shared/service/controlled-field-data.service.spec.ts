import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom, of } from 'rxjs';
import { ControlledFieldDataService } from './controlled-field-data.service';
import { MessageHandlerService } from './message-handler.service';
import { FieldComponent } from '../models/component/field-component.model';
import { narrowByQuery } from '../util/authority-narrowing';
import {
  boundComposedField,
  composedRegistry,
  flatField,
  parseJsonField,
  parseResolvedYamlField,
  parseYamlField,
  templateJsonOf,
  templateYamlOf,
} from '../../../../testing/controlled-term-templates';

describe('terminology alias matches reach the controlled-term picker', () => {
  afterEach(() => vi.useRealTimers());

  const iri = 'http://purl.bioontology.org/ontology/NCBITAXON/9606';
  const human = { '@id': iri, id: iri, prefLabel: 'Homo sapiens', matchedSynonyms: [] };
  async function lookup(response: unknown, query = '9606') {
    const http = { post: () => of(response) } as unknown as HttpClient;
    const service = new ControlledFieldDataService(http, { errorObject: vi.fn() } as unknown as MessageHandlerService);
    service.setIntegratedSearchUrl('https://terminology.example/bioportal/integrated-search');
    const field = { controlledInfo: {} } as FieldComponent;
    return narrowByQuery(await firstValueFrom(service.getData(query, field)), query);
  }

  it.each(['9606', 'NCBITaxon:9606', iri])('retains the exact identifier %s without a matching synonym', async (q) => {
    const mouse = { ...human, '@id': iri.replace('9606', '10090'), id: '10090', prefLabel: 'Mus musculus' };
    expect(await lookup({ collection: [mouse, human] }, q)).toMatchObject([{ label: 'Homo sapiens', iri }]);
  });

  it('recognizes a separate short identifier and an OBO compact identifier, but not the wrong prefix', async () => {
    const hit = { ...human, '@id': 'http://purl.obolibrary.org/obo/NCBITaxon_9606', id: 'taxon-human' };
    const response = { collection: [hit] };
    expect(await lookup(response, 'taxon-human')).toHaveLength(1);
    expect(await lookup(response, 'NCBITaxon:9606')).toHaveLength(1);
    expect(await lookup(response, 'Other:9606')).toEqual([]);
    expect(await lookup(response, '960')).toEqual([]);
  });

  it('distinguishes an empty result from a malformed search response', async () => {
    expect(await lookup({ collection: [] })).toEqual([]);
    for (const bad of [
      null,
      { error: 'failed' },
      { collection: {} },
      { collection: [null] },
      { collection: [{ prefLabel: 'missing id' }] },
      { collection: [{ ...human, matchedSynonyms: [42] }] },
    ]) {
      await expect(lookup(bad)).rejects.toThrow(/terminology/i);
    }
  });

  it.each(['PFOA', '335-67-1', 'DTXSID8031865'])('keeps the server result for %s', async (query) => {
    vi.useFakeTimers();
    const iri = 'https://comptox.epa.gov/dashboard/chemical/details/DTXSID8031865';
    const post = vi.fn(() =>
      of({ collection: [{ '@id': iri, prefLabel: 'Perfluorooctanoic acid', matchedSynonyms: [query] }] }),
    );
    const service = new ControlledFieldDataService({ post } as unknown as HttpClient, {} as MessageHandlerService);
    service.setIntegratedSearchUrl('https://terminology.example/bioportal/integrated-search');
    const field = {
      controlledInfo: { valueSets: [{ vsCollection: 'EX', uri: 'urn:example:method' }] },
    } as unknown as FieldComponent;
    const response = firstValueFrom(service.getData(query.toLowerCase(), field));
    await vi.runAllTimersAsync();
    const results = narrowByQuery(await response, query.toLowerCase());
    expect(results).toEqual([{ iri, label: 'Perfluorooctanoic acid', matchedNames: [query] }]);
    expect(post).toHaveBeenCalledOnce();
  });

  it('asks for the first page by limit and offset', async () => {
    vi.useFakeTimers();
    const post = vi.fn((_url: string, _body: unknown) => of({ collection: [] }));
    const service = new ControlledFieldDataService({ post } as unknown as HttpClient, {} as MessageHandlerService);
    service.setIntegratedSearchUrl('https://terminology.example/bioportal/integrated-search');
    const field = { controlledInfo: { ontologies: [{ acronym: 'DOID' }] } } as unknown as FieldComponent;
    const response = firstValueFrom(service.getData('melanoma', field));
    await vi.runAllTimersAsync();
    await response;
    const body = post.mock.calls[0][1] as Record<string, unknown>;
    expect(body['offset']).toBe(0);
    expect(body['limit']).toBe(50);
    expect(body['inputText']).toBe('melanoma');
    expect(body['valueConstraints']).toBeDefined();
    expect(body).not.toHaveProperty('parameterObject');
    expect(body).not.toHaveProperty('page');
    expect(body).not.toHaveProperty('pageSize');
  });
});

describe('the integrated-search request carries a field’s inactive-term and composed rules', () => {
  afterEach(() => vi.useRealTimers());

  /** The `valueConstraints` of the body `getData` posts for `field`. */
  async function requestConstraints(field: FieldComponent): Promise<Record<string, unknown>> {
    vi.useFakeTimers();
    const post = vi.fn((_url: string, _body: unknown) => of({ collection: [] }));
    const service = new ControlledFieldDataService({ post } as unknown as HttpClient, {} as MessageHandlerService);
    service.setIntegratedSearchUrl('https://terminology.example/bioportal/integrated-search');
    const response = firstValueFrom(service.getData('epithelial', field));
    await vi.runAllTimersAsync();
    await response;
    expect(post).toHaveBeenCalledOnce();
    // Through JSON, as the request travels, so an undefined key cannot pass for an absent one.
    const body = JSON.parse(JSON.stringify(post.mock.calls[0][1])) as Record<string, unknown>;
    return body['valueConstraints'] as Record<string, unknown>;
  }

  it('sends a flat field that admits no inactive terms with exactly the five grouped keys', async () => {
    for (const fc of [
      parseJsonField(templateJsonOf(flatField(false))),
      parseYamlField(templateYamlOf(flatField(false))),
    ]) {
      const constraints = await requestConstraints(fc);
      expect(Object.keys(constraints).sort()).toEqual(['actions', 'branches', 'classes', 'ontologies', 'valueSets']);
    }
  });

  it('sends a flat field’s includeInactive and its branch operator', async () => {
    const field = flatField(true, 'descendant-leaf');
    for (const fc of [parseJsonField(templateJsonOf(field)), parseYamlField(templateYamlOf(field))]) {
      const constraints = await requestConstraints(fc);
      expect(constraints['includeInactive']).toBe(true);
      expect(constraints['branches']).toMatchObject([{ acronym: 'CL', operator: 'descendant-leaf' }]);
      expect(Object.keys(constraints).sort()).toEqual([
        'actions',
        'branches',
        'classes',
        'includeInactive',
        'ontologies',
        'valueSets',
      ]);
    }
  });

  it('forwards a bound composed field’s values, exclude and includeInactive verbatim from JSON and YAML', async () => {
    const fromJson = parseJsonField(templateJsonOf(boundComposedField()));
    const fromYaml = parseResolvedYamlField(templateYamlOf(boundComposedField()), composedRegistry());
    for (const fc of [fromJson, fromYaml]) {
      const constraints = await requestConstraints(fc);
      expect(constraints['values']).toEqual(fc.controlledInfo.values);
      expect(constraints['exclude']).toEqual(fc.controlledInfo.exclude);
      expect(constraints['includeInactive']).toBe(true);
      expect(constraints).toMatchObject({ ontologies: [], valueSets: [], classes: [], branches: [], actions: [] });
      const [intersection] = constraints['values'] as Record<string, unknown>[];
      expect(intersection['type']).toBe('intersection');
      expect((intersection['of'] as Record<string, unknown>[])[1]).toHaveProperty('resolved.values');
      expect((constraints['exclude'] as Record<string, unknown>[])[0]).toHaveProperty(
        'resolved.includeInactive',
        false,
      );
    }
  });

  it('omits includeInactive when false and values or exclude when empty', async () => {
    const field = {
      controlledInfo: {
        ontologies: [{ acronym: 'DOID' }],
        valueSets: [],
        classes: [],
        branches: [],
        actions: [],
        includeInactive: false,
        values: [],
        exclude: [],
      },
    } as unknown as FieldComponent;
    const constraints = await requestConstraints(field);
    expect(Object.keys(constraints).sort()).toEqual(['actions', 'branches', 'classes', 'ontologies', 'valueSets']);
  });
});
