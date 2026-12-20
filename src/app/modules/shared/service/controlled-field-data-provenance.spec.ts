import { vi } from 'vitest';
import { firstValueFrom, of, throwError } from 'rxjs';
import { HttpClient } from '@angular/common/http';
import { FieldComponent } from '../models/component/field-component.model';
import { ControlledFieldDataService } from './controlled-field-data.service';
import { MessageHandlerService } from './message-handler.service';

/*
 * What the terminology server says about where a term came from, as the controlled-term lookup reads it.
 */

const DOID = {
  iri: 'http://purl.obolibrary.org/obo/DOID_9351',
  label: 'diabetes mellitus',
  notation: 'DOID:9351',
  provenance: {
    sourceSystem: 'bioportal',
    sourceIri: 'http://purl.obolibrary.org/obo/doid',
    version: { id: '63ef56df1a2b', effectiveDate: '2026-07-01', declaredVersion: '2026-06-30' },
  },
} as const;

describe('The current release of a source', () => {
  it('asks the terminology server once per source and reads every failure as no version', async () => {
    const get = vi
      .fn()
      .mockReturnValueOnce(of({ id: 'abc', effectiveDate: '2026-07-01', declaredVersion: null }))
      .mockReturnValueOnce(throwError(() => new Error('401')));
    const service = new ControlledFieldDataService(
      { get } as unknown as HttpClient,
      {
        error: vi.fn(),
      } as unknown as MessageHandlerService,
    );
    service.setCurrentVersionUrl('https://terminology.example.org/versions/current');

    expect(await firstValueFrom(service.currentVersion('bioportal', 'DOID'))).toEqual({
      id: 'abc',
      effectiveDate: '2026-07-01',
    });
    expect(await firstValueFrom(service.currentVersion('bioportal', 'DOID'))).toEqual({
      id: 'abc',
      effectiveDate: '2026-07-01',
    });
    expect(await firstValueFrom(service.currentVersion('bioportal', 'NCBITAXON'))).toBeNull();
    expect(get).toHaveBeenCalledTimes(2);
    expect(get).toHaveBeenCalledWith('https://terminology.example.org/versions/current', {
      params: { source_acronym: 'DOID', source_system: 'bioportal' },
    });
  });

  it('makes no request when no terminology server is configured', async () => {
    const get = vi.fn();
    const service = new ControlledFieldDataService(
      { get } as unknown as HttpClient,
      {
        error: vi.fn(),
      } as unknown as MessageHandlerService,
    );

    expect(await firstValueFrom(service.currentVersion('bioportal', 'DOID'))).toBeNull();
    expect(get).not.toHaveBeenCalled();
  });
});

describe('Reading provenance from a search hit', () => {
  const search = (hit: Record<string, unknown>) => {
    const post = vi.fn().mockReturnValue(of({ collection: [hit] }));
    const service = new ControlledFieldDataService(
      { post } as unknown as HttpClient,
      {
        error: vi.fn(),
      } as unknown as MessageHandlerService,
    );
    service.setIntegratedSearchUrl('https://terminology.example.org/bioportal/integrated-search');
    const field = { controlledInfo: {} } as unknown as FieldComponent;
    return firstValueFrom(service.getData('diabetes', field));
  };
  const hit = {
    '@id': DOID.iri,
    id: 'DOID_9351',
    type: 'OntologyClass',
    prefLabel: DOID.label,
    notation: DOID.notation,
    definition: null,
    source: 'DOID',
    sourceSystem: 'bioportal',
    matchedSynonyms: [],
    sourceIri: 'http://purl.obolibrary.org/obo/doid',
    version: DOID.provenance.version,
  };

  it('keeps the notation, provenance and source a local hit states', async () => {
    const [term] = await search(hit);

    expect(term.notation).toBe(DOID.notation);
    expect(term.provenance).toEqual(DOID.provenance);
    expect(term.sourceAcronym).toBe('DOID');
  });

  it('reads a proxied hit, which states only its system, as unversioned', async () => {
    const [term] = await search({ ...hit, notation: null, sourceIri: undefined, version: undefined });

    expect(term.notation).toBeUndefined();
    expect(term.provenance).toEqual({ sourceSystem: 'bioportal', sourceIri: null, version: null });
  });

  it('keeps the term and drops a malformed part of its provenance', async () => {
    const [term] = await search({ ...hit, sourceIri: 'not an iri', version: { id: '  ' } });

    expect(term.iri).toBe(DOID.iri);
    expect(term.provenance).toEqual({ sourceSystem: 'bioportal', sourceIri: null, version: null });
  });

  it('records nothing for a hit that states no provenance', async () => {
    const [term] = await search({ '@id': DOID.iri, id: 'DOID_9351', prefLabel: DOID.label });

    expect(term.provenance).toBeUndefined();
    expect(term.notation).toBeUndefined();
  });
});
