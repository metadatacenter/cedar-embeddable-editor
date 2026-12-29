import { describe, expect, it } from 'vitest';
import {
  canonicalReferenceKey,
  isPinnedConstraintReference,
  landingLink,
  normalizeConstraintReference,
  sanitizeResourceDescription,
  sourceReference,
  termReference,
  ConstraintLinks,
  ConstraintReference,
} from '@cee/models/terminology-resource';
import { ControlledInfo } from '@cee/models/info/controlled-info.model';
import { controlledTermAttributionSourcesOf, controlledTermSourcesOf } from '@cee/util/field-spec';
import { termAcronymOf } from '@cee/util/bioportal-term-link';

const page = (href: string): ConstraintLinks => ({ landingPage: href });

describe('generic terminology descriptions', () => {
  it('uses the supplied landing page independently of the identifier or provider', () => {
    expect(landingLink(page('https://unknown.example/record/123'))?.landingPage).toBe(
      'https://unknown.example/record/123',
    );
  });
  it.each(['javascript:alert(1)', 'data:text/html,hello', '/relative', 'https://user:password@example.org/'])(
    'rejects unsafe link %s',
    (href) => {
      expect(landingLink(page(href))).toBeNull();
    },
  );
  it('keeps absent metadata and resources with no landing page unlinked', () => {
    expect(landingLink(null)).toBeNull();
    expect(landingLink({})).toBeNull();
  });
  it.each(['epa', 'bioportal', 'capabilities', 'description', 'resourceIri'])(
    'rejects the additional links keyword %s',
    (key) => {
      expect(landingLink({ ...page('https://example.org'), [key]: 'custom' } as ConstraintLinks)).toBeNull();
    },
  );
  it('preserves each set reference, source identity and exact pin', () => {
    for (const uri of ['urn:set:one', 'urn:set:two']) {
      expect(
        sourceReference({
          kind: 'valueSet',
          acronym: 'X',
          name: 'Set',
          container: null,
          uri,
          sourceSystem: 'future',
          sourceIri: 'urn:source:x',
          versionId: 'hash-1',
        }),
      ).toEqual({
        type: 'valueSet',
        sourceAcronym: 'X',
        sourceSystem: 'future',
        sourceIri: 'urn:source:x',
        termBaseIri: uri,
        version: { id: 'hash-1' },
      });
    }
  });
  it('resolves a selected term across two sets from one collection without combining the sets', () => {
    const controlled = Object.assign(new ControlledInfo(), {
      valueSets: ['one', 'two'].map((id) => ({
        uri: 'urn:set:' + id,
        vsCollection: 'X',
        sourceSystem: 'future',
        version: { id: 'hash-1' },
      })),
    });
    expect(termReference(controlled, 'urn:term:3')).toEqual({
      type: 'class',
      sourceAcronym: 'X',
      sourceSystem: 'future',
      version: { id: 'hash-1' },
      termIri: 'urn:term:3',
    });
    expect(controlled.valueSets).toHaveLength(2);
  });
  it('does not guess between sources or different pins of the same source', () => {
    const controlled = Object.assign(new ControlledInfo(), {
      branches: [
        { acronym: 'X', version: { id: 'one' } },
        { acronym: 'X', version: { id: 'two' } },
      ],
    });
    expect(termReference(controlled, 'urn:term:3')).toBeNull();
  });
  it('stays ambiguous when a field mixes an identified source with an unidentified one', () => {
    const controlled = Object.assign(new ControlledInfo(), {
      ontologies: [{ acronym: 'DOID' }],
      valueSets: [{ name: 'Unidentified local list', uri: 'urn:local:set' }],
    });
    expect(termReference(controlled, 'urn:term:3')).toBeNull();
  });
  it('uses an explicit class source ahead of an ambiguous field-wide source', () => {
    const controlled = Object.assign(new ControlledInfo(), {
      classes: [{ uri: 'urn:term:3', source: 'X' }],
      ontologies: [{ acronym: 'Y' }],
    });
    expect(termReference(controlled, 'urn:term:3')?.sourceAcronym).toBe('X');
  });
  it('deduplicates differently ordered references while separating pins, aliases, and reference kinds', () => {
    const orderedA: ConstraintReference = {
      type: 'class',
      sourceSystem: 'bioportal',
      sourceAcronym: 'DOID',
      sourceIri: 'http://purl.obolibrary.org/obo/doid',
      termIri: 'http://purl.obolibrary.org/obo/DOID_4',
      version: { id: 'hash-1', declaredVersion: '2025-01-01' },
    };
    const orderedB = {
      version: { id: 'hash-1' },
      termIri: 'http://purl.obolibrary.org/obo/DOID_4',
      sourceIri: 'http://purl.obolibrary.org/obo/doid',
      sourceAcronym: 'DOID',
      sourceSystem: 'bioportal',
      type: 'class',
    } as ConstraintReference;
    const differentPin: ConstraintReference = { ...orderedA, version: { id: 'hash-2' } };
    const latestAlias: ConstraintReference = { ...orderedA, version: 'latest' };
    const omittedVersion: ConstraintReference = {
      type: 'class',
      sourceSystem: 'bioportal',
      sourceAcronym: 'DOID',
      sourceIri: 'http://purl.obolibrary.org/obo/doid',
      termIri: 'http://purl.obolibrary.org/obo/DOID_4',
    };
    const branchSameIri: ConstraintReference = {
      type: 'branch',
      sourceSystem: 'bioportal',
      sourceAcronym: 'DOID',
      sourceIri: 'http://purl.obolibrary.org/obo/doid',
      termBaseIri: 'http://purl.obolibrary.org/obo/DOID_4',
      version: { id: 'hash-1' },
    };

    expect(canonicalReferenceKey(orderedA)).toBe(canonicalReferenceKey(orderedB));
    expect(canonicalReferenceKey(latestAlias)).toBe(canonicalReferenceKey(omittedVersion));
    expect(canonicalReferenceKey(orderedA)).not.toBe(canonicalReferenceKey(differentPin));
    expect(canonicalReferenceKey(orderedA)).not.toBe(canonicalReferenceKey(latestAlias));
    expect(canonicalReferenceKey(orderedA)).not.toBe(canonicalReferenceKey(branchSameIri));
    expect(isPinnedConstraintReference(orderedA)).toBe(true);
    expect(isPinnedConstraintReference(latestAlias)).toBe(false);
    expect(isPinnedConstraintReference(omittedVersion)).toBe(false);
    expect(isPinnedConstraintReference({ ...orderedA, version: { id: 'latest' } })).toBe(false);
  });
  it('rejects blank pins on normalization and strips unsafe or malformed links on sanitization', () => {
    expect(
      normalizeConstraintReference({
        type: 'ontology',
        sourceAcronym: 'DOID',
        version: { id: '   ' },
      }),
    ).toBeNull();
    const expected: ConstraintReference = {
      type: 'class',
      sourceSystem: 'bioportal',
      sourceAcronym: 'DOID',
      termIri: 'urn:term:1',
    };
    expect(
      sanitizeResourceDescription(
        {
          constraint: expected,
          links: { landingPage: 'javascript:alert(1)', error: 'nope' },
        },
        expected,
      ),
    ).toEqual({ constraint: expected });
    expect(
      sanitizeResourceDescription(
        {
          constraint: { type: 'branch', sourceAcronym: 'DOID', termBaseIri: 'urn:term:1' },
          links: { landingPage: 'https://example.org/ok' },
        },
        expected,
      ),
    ).toBeNull();
  });

  it('extracts composed branch, ontology, class, value, reference, and intersection sources accurately', () => {
    const composed = Object.assign(new ControlledInfo(), {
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
            { type: 'unknown' },
          ],
        },
        null as unknown as Record<string, unknown>,
      ],
    });
    expect(controlledTermSourcesOf(composed).map((s) => [s.kind, s.name, s.acronym])).toEqual([
      ['branch', 'Mammalia', 'NCIT'],
      ['ontology', 'Human Disease Ontology', 'DOID'],
      ['class', 'heart', 'UBERON'],
      ['value', 'Female', 'CEDARVS'],
      ['branch', 'Capillary malformation', 'ISSVA'],
    ]);
    expect(controlledTermAttributionSourcesOf(composed)).toHaveLength(6);

    const intersectionOnly = Object.assign(new ControlledInfo(), {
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
    expect(termReference(intersectionOnly, 'http://issva/3')?.sourceAcronym).toBe('ISSVA');
  });
});
