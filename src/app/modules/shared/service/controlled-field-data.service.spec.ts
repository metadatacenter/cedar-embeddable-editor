import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom, of } from 'rxjs';
import { ControlledFieldDataService } from './controlled-field-data.service';
import { MessageHandlerService } from './message-handler.service';
import { FieldComponent } from '../models/component/field-component.model';
import { narrowByQuery } from '../util/authority-narrowing';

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

  it('lookupExactTerm sends bounded exact-IRI requests with no context and fails closed on obsolete, foreign, labelless, or unsafe responses', async () => {
    const targetIri = 'http://purl.obolibrary.org/obo/CL_0002063';
    const post = vi.fn((_url: string, _body: unknown) =>
      of({
        collection: [
          { '@id': 'http://purl.obolibrary.org/obo/CL_00020630', prefLabel: 'prefix decoy' },
          {
            '@id': targetIri,
            prefLabel: 'type II pneumocyte',
            links: { landingPage: 'https://bioportal.bioontology.org/ontologies/CL', icon: 'javascript:alert(1)' },
          },
        ],
      }),
    );
    const service = new ControlledFieldDataService({ post } as unknown as HttpClient, {} as MessageHandlerService);
    const field = {
      controlledInfo: {
        branches: [{ uri: 'http://purl.obolibrary.org/obo/CL_0000000', acronym: 'CL' }],
        classes: [],
        ontologies: [],
        valueSets: [],
        actions: [],
      },
    } as unknown as FieldComponent;

    // Unconfigured returns null silently with zero HTTP calls.
    expect(await firstValueFrom(service.lookupExactTerm(targetIri, field))).toBeNull();
    expect(post).not.toHaveBeenCalled();

    service.setIntegratedSearchUrl('https://terminology.example/bioportal/integrated-search');
    const verified = await firstValueFrom(service.lookupExactTerm(targetIri, field));
    expect(verified).toEqual({
      iri: targetIri,
      label: 'type II pneumocyte',
      links: { landingPage: 'https://bioportal.bioontology.org/ontologies/CL' },
    });
    const sentBody = post.mock.calls[0][1] as Record<string, unknown>;
    expect(sentBody['inputText']).toBe(targetIri);
    expect(sentBody['limit']).toBe(10);
    expect(sentBody['offset']).toBe(0);
    expect(Object.keys(sentBody).sort()).toEqual(['inputText', 'limit', 'offset', 'valueConstraints']);

    // Obsolete, labelless, foreign, and malformed payloads fail closed to null.
    for (const badResponse of [
      null,
      { collection: [{ '@id': targetIri, prefLabel: 'old', obsolete: true }] },
      { collection: [{ '@id': targetIri, prefLabel: 'old', deprecated: true }] },
      { collection: [{ '@id': targetIri, prefLabel: '   ' }] },
      { collection: [{ '@id': 'http://other.example/CL_0002063', prefLabel: 'type II pneumocyte' }] },
    ]) {
      const badService = new ControlledFieldDataService(
        { post: () => of(badResponse) } as unknown as HttpClient,
        {} as MessageHandlerService,
      );
      badService.setIntegratedSearchUrl('https://terminology.example/bioportal/integrated-search');
      expect(await firstValueFrom(badService.lookupExactTerm(targetIri, field))).toBeNull();
    }
  });
});
