/**
 * Recording where a chosen term came from, at the level of the plain functions that decide it.
 *
 * A hit or an authority states provenance as loose JSON. CEE keeps each well-formed part and drops
 * each malformed one, writes a notation only where the field's stored schema declares it, and asks
 * for a release only when a term from a versioned source arrived without one.
 */
import { describe, expect, it } from 'vitest';
import { InstanceDataControlledAtom, InstanceDataLinkAtom, TermProvenances } from 'cedar-model-typescript-library';
import {
  lacksVersion,
  NO_TERM_DETAILS,
  statedNotation,
  statedProvenance,
  termValue,
  termVersion,
} from '@cee/util/term-capture';
import { declaresNotation, storedFieldSchema } from '@cee/util/stored-field-schema';
import type { DataContext } from '@cee/util/data-context';

const provenance = {
  sourceSystem: 'bioportal',
  sourceIri: 'http://purl.obolibrary.org/obo/doid',
  version: { id: '63ef56df1a2b', effectiveDate: '2026-07-01', declaredVersion: '2026-06-30' },
};

describe('termVersion', () => {
  it('keeps the id and the labels a server states', () => {
    expect(termVersion(provenance.version)).toEqual(provenance.version);
  });

  it('drops a label stated as null or as something other than text', () => {
    expect(termVersion({ id: 'v1', effectiveDate: null, declaredVersion: 140 })).toEqual({ id: 'v1' });
  });

  it.each([null, 'latest', [], { effectiveDate: '2026-07-01' }, { id: 7 }, { id: '' }, { id: '   ' }])(
    'reads %j as no version',
    (value) => {
      expect(termVersion(value)).toBeNull();
    },
  );
});

describe('statedProvenance', () => {
  it('keeps every well-formed part', () => {
    expect(statedProvenance(provenance)).toEqual(provenance);
  });

  it('drops each malformed part and keeps the rest', () => {
    expect(statedProvenance({ sourceSystem: '', sourceIri: 'not an iri', version: provenance.version })).toEqual({
      sourceSystem: null,
      sourceIri: null,
      version: provenance.version,
    });
    expect(statedProvenance({ sourceSystem: 'bioportal', sourceIri: 42, version: { id: ' ' } })).toEqual({
      sourceSystem: 'bioportal',
      sourceIri: null,
      version: null,
    });
  });

  it('states nothing when no part survives', () => {
    expect(statedProvenance({})).toBeUndefined();
    expect(statedProvenance({ sourceSystem: null, sourceIri: '', version: 'latest' })).toBeUndefined();
  });
});

describe('statedNotation', () => {
  it('keeps a notation and reads a blank or absent one as none', () => {
    expect(statedNotation('DOID:9351')).toBe('DOID:9351');
    expect(statedNotation('  ')).toBeUndefined();
    expect(statedNotation(null)).toBeUndefined();
    expect(statedNotation({})).toBeUndefined();
  });
});

describe('termValue', () => {
  const iri = 'http://purl.obolibrary.org/obo/DOID_9351';

  it('writes a labelled term with its notation and provenance where the field declares the notation', () => {
    const atom = termValue(iri, 'diabetes mellitus', { notation: 'DOID:9351', provenance }, true);

    expect(atom).toBeInstanceOf(InstanceDataControlledAtom);
    expect(atom.notation).toBe('DOID:9351');
    expect(TermProvenances.of(atom)).toEqual(provenance);
  });

  it('leaves the notation out where the field does not declare it', () => {
    const atom = termValue(iri, 'diabetes mellitus', { notation: 'DOID:9351', provenance }, false);

    expect(atom.notation).toBeNull();
    expect(TermProvenances.of(atom)).toEqual(provenance);
  });

  it('writes an unlabelled term as a link, provenance and all', () => {
    const atom = termValue(iri, null, { provenance }, true);

    expect(atom).toBeInstanceOf(InstanceDataLinkAtom);
    expect(TermProvenances.of(atom)).toEqual(provenance);
  });

  it('writes a bare term when nothing is known about it', () => {
    const atom = termValue(iri, '', NO_TERM_DETAILS, true);

    expect(atom).toBeInstanceOf(InstanceDataLinkAtom);
    expect(TermProvenances.of(atom)).toEqual({ sourceSystem: null, sourceIri: null, version: null });
  });
});

describe('lacksVersion', () => {
  const iri = 'http://purl.obolibrary.org/obo/DOID_9351';

  it('is true only for a term from a known system that names no release', () => {
    const unversioned = termValue(iri, 'diabetes mellitus', { provenance: { ...provenance, version: null } }, false);
    expect(lacksVersion(unversioned)).toBe(true);
    expect(lacksVersion(termValue(iri, 'diabetes mellitus', { provenance }, false))).toBe(false);
    expect(lacksVersion(termValue(iri, 'diabetes mellitus', NO_TERM_DETAILS, false))).toBe(false);
    expect(lacksVersion(null)).toBe(false);
    expect(lacksVersion({ sourceSystem: 'bioportal', version: null })).toBe(false);
  });
});

describe('storedFieldSchema', () => {
  const template = {
    properties: {
      Disease: { properties: { '@id': {}, 'skos:notation': {} } },
      Species: { type: 'array', items: { properties: { '@id': {} } } },
      Visit: { properties: { Site: { properties: { '@id': {}, 'skos:notation': {} } } } },
    },
  };
  const context = { templateRepresentation: null, templateInput: template } as unknown as DataContext;

  it('finds a field through elements and repeated fields', () => {
    expect(storedFieldSchema(context, ['Disease'])).toBe(template.properties.Disease);
    expect(storedFieldSchema(context, ['Species'])).toBe(template.properties.Species.items);
    expect(storedFieldSchema(context, ['Visit', 'Site'])).toBe(template.properties.Visit.properties.Site);
    expect(storedFieldSchema(context, ['Missing'])).toBeUndefined();
  });

  it('answers nothing when there is no template', () => {
    const empty = { templateRepresentation: null, templateInput: null } as unknown as DataContext;
    expect(storedFieldSchema(empty, ['Disease'])).toBeUndefined();
  });

  it('says whether a field declares skos:notation', () => {
    expect(declaresNotation(storedFieldSchema(context, ['Disease']))).toBe(true);
    expect(declaresNotation(storedFieldSchema(context, ['Species']))).toBe(false);
    expect(declaresNotation(undefined)).toBe(false);
  });
});
