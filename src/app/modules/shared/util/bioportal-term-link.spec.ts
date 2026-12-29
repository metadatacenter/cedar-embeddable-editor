import { describe, expect, it } from 'vitest';
import { ControlledInfo } from '../models/info/controlled-info.model';
import { termAcronymOf } from './bioportal-term-link';
import { controlledTermAttributionSourcesOf, controlledTermSourcesOf } from './field-spec';
const HRAVS_TERM = 'https://purl.humanatlas.io/vocab/hravs#HRAVS_0000123';
const constraints = (shape: Partial<ControlledInfo>): ControlledInfo => Object.assign(new ControlledInfo(), shape);

describe('termAcronymOf', () => {
  it('names the ontology of a field whose branch is its only source', () => {
    const controlled = constraints({
      branches: [{ uri: 'https://purl.humanatlas.io/vocab/hravs#datasets', acronym: 'HRAVS' }],
    });
    expect(termAcronymOf(controlled, HRAVS_TERM)).toBe('HRAVS');
  });

  it('names the ontology every source agrees on', () => {
    const controlled = constraints({
      ontologies: [{ acronym: 'DOID' }],
      branches: [{ acronym: 'DOID', uri: 'http://purl.obolibrary.org/obo/DOID_4' }],
    });
    expect(termAcronymOf(controlled, 'http://purl.obolibrary.org/obo/DOID_2841')).toBe('DOID');
  });

  it('names the ontology of a class that lists the term, among several ontologies', () => {
    const controlled = constraints({
      ontologies: [{ acronym: 'NCIT' }],
      classes: [{ uri: 'http://purl.obolibrary.org/obo/DOID_2841', source: 'DOID', prefLabel: 'asthma' }],
    });
    expect(termAcronymOf(controlled, 'http://purl.obolibrary.org/obo/DOID_2841')).toBe('DOID');
  });

  it('names none when the sources span several ontologies or add a value set', () => {
    const several = constraints({ ontologies: [{ acronym: 'NCIT' }, { acronym: 'DOID' }] });
    const withValueSet = constraints({ ontologies: [{ acronym: 'NCIT' }], valueSets: [{ vsCollection: 'CADSR-VS' }] });
    const none = constraints({ ontologies: [{ uri: 'https://data.bioontology.org/ontologies/X' }] });
    expect(termAcronymOf(several, HRAVS_TERM)).toBeNull();
    expect(termAcronymOf(withValueSet, HRAVS_TERM)).toBeNull();
    expect(termAcronymOf(none, HRAVS_TERM)).toBeNull();
  });

  it('extracts composed branch, ontology, class, value, reference, and intersection sources accurately', () => {
    const composed = constraints({
      values: [
        {
          type: 'branch',
          sourceSystem: 'bioportal',
          sourceAcronym: 'NCIT',
          sourceName: 'NCI Thesaurus',
          sourceIri: 'http://ncit.example/ont',
          termBaseIri: 'http://ncit.example/C14234',
          termBaseLabel: 'Mammalia',
          version: { id: 'hash-1' },
          links: { landingPage: 'https://example.org/ncit' },
        },
        {
          type: 'ontology',
          sourceAcronym: 'DOID',
          sourceName: 'Human Disease Ontology',
          sourceUri: 'https://data.bioontology.org/ontologies/DOID',
        },
        {
          type: 'class',
          sourceAcronym: 'UBERON',
          termIri: 'http://purl.obolibrary.org/obo/UBERON_0000948',
          termLabel: 'heart',
          termType: 'class',
        },
        {
          type: 'class',
          sourceAcronym: 'CEDARVS',
          termIri: 'http://example.org/v1',
          termDisplayLabel: 'Female',
          termType: 'value',
        },
        {
          type: 'reference',
          id: 'https://repo.metadatacenter.org/value-constraints/ref-1',
          version: '1.0.0',
          resolved: {
            values: [
              {
                type: 'branch',
                sourceAcronym: 'ISSVA',
                termBaseIri: 'http://purl.bioontology.org/ontology/ISSVA/ISSVA_036',
                termBaseLabel: 'Capillary malformation',
              },
            ],
          },
        },
        {
          type: 'intersection',
          of: [
            {
              type: 'branch',
              sourceAcronym: 'ISSVA',
              termBaseIri: 'http://purl.bioontology.org/ontology/ISSVA/ISSVA_135',
              termBaseLabel: 'Simple vascular malformation',
            },
            {
              type: 'unknown',
            },
          ],
        },
        null as unknown as Record<string, unknown>,
      ],
    });

    const specSources = controlledTermSourcesOf(composed);
    expect(specSources.map((s) => [s.kind, s.name, s.acronym])).toEqual([
      ['branch', 'Mammalia', 'NCIT'],
      ['ontology', 'Human Disease Ontology', 'DOID'],
      ['class', 'heart', 'UBERON'],
      ['value', 'Female', 'CEDARVS'],
      ['branch', 'Capillary malformation', 'ISSVA'],
    ]);
    expect(specSources[0]).toMatchObject({
      sourceSystem: 'bioportal',
      sourceIri: 'http://ncit.example/ont',
      versionId: 'hash-1',
      container: 'NCI Thesaurus',
    });

    const attribution = controlledTermAttributionSourcesOf(composed);
    expect(attribution).toHaveLength(6);
    expect(attribution[5]).toMatchObject({ kind: 'branch', name: 'Simple vascular malformation', acronym: 'ISSVA' });

    const intersectionOnly = constraints({
      values: [
        {
          type: 'intersection',
          of: [
            { type: 'branch', sourceAcronym: 'ISSVA', termBaseIri: 'http://issva/1', termBaseLabel: 'A' },
            { type: 'branch', sourceAcronym: 'ISSVA', termBaseIri: 'http://issva/2', termBaseLabel: 'B' },
          ],
        },
      ],
    });
    expect(controlledTermSourcesOf(intersectionOnly)).toEqual([]);
    expect(termAcronymOf(intersectionOnly, 'http://issva/3')).toBe('ISSVA');
  });
});
