import { vi } from 'vitest';
import { TermProvenancePolicy, TermProvenances } from 'cedar-model-typescript-library';
import controlledTemplate from '../../../../../visual/fixtures/04-controlled-terms.json';
import controlledInstance from '../../../../../visual/fixtures/04-controlled-terms-instance.json';
import type { CeeJsonObject } from '../../../cee-public-api';
import { MessageHandlerService } from '../service/message-handler.service';
import { AUTHORITY_DESCRIPTORS } from '../models/authority/authority-descriptor.model';
import { FieldComponent } from '../models/component/field-component.model';
import { ArtifactInputCoordinator } from './artifact-input-coordinator';
import { InstanceSerializer } from './instance-serializer';
import { toNQuads, toRdfReady } from './rdf-export';
import { lacksVersion, statedNotation, statedProvenance, termValue, termVersion } from './term-capture';

/*
 * Recording where a chosen term came from.
 *
 * The fixture template predates provenance: its IRI-valued fields declare `skos:notation` but not
 * `sourceSystem`, `sourceIri` or `version`. The validator admits the three keys on such a field, so
 * every case here is also a check that CEE's save decision accepts them on a published template.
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

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const open = (template: CeeJsonObject, instance: CeeJsonObject | null = null) => {
  const error = vi.fn();
  const coordinator = new ArtifactInputCoordinator({
    error,
    trace: vi.fn(),
    warning: vi.fn(),
  } as unknown as MessageHandlerService);
  expect(coordinator.acceptTemplate(template)).toBe(true);
  if (instance !== null) expect(coordinator.acceptInstance(instance)).toBe(true);
  expect(error).not.toHaveBeenCalled();
  const { handlerContext, dataContext } = coordinator.state;
  const representation = dataContext.templateRepresentation!;
  const field = (name: string): FieldComponent =>
    (representation as unknown as { children: FieldComponent[] }).children.find((child) => child.name === name)!;
  const written = (): CeeJsonObject => InstanceSerializer.toJson(dataContext.instanceFullData) as CeeJsonObject;
  const canSave = (): boolean => dataContext.dataQualityReport?.canSave === true;
  return { handlerContext, dataContext, field, written, canSave };
};

const template = controlledTemplate as unknown as CeeJsonObject;

/** The fixture template with `skos:notation` removed from one field's declared value keys. */
const withoutNotation = (name: string): CeeJsonObject => {
  const copy = clone(template) as { properties: Record<string, { properties: Record<string, unknown> }> };
  delete copy.properties[name].properties['skos:notation'];
  return copy as unknown as CeeJsonObject;
};

describe('Choosing a term records where it came from', () => {
  it('writes the notation and provenance after the label, in the order the libraries write them', () => {
    const editor = open(template);

    editor.handlerContext.changeControlledValue(editor.field('_organism'), DOID.iri, DOID.label, 'user', DOID);

    const value = editor.written()['_organism'];
    expect(JSON.stringify(value)).toBe(
      JSON.stringify({
        '@id': DOID.iri,
        'rdfs:label': DOID.label,
        'skos:notation': DOID.notation,
        sourceSystem: 'bioportal',
        sourceIri: 'http://purl.obolibrary.org/obo/doid',
        version: { id: '63ef56df1a2b', effectiveDate: '2026-07-01', declaredVersion: '2026-06-30' },
      }),
    );
    expect(editor.canSave()).toBe(true);
  });

  it('replaces the provenance when another term is chosen, and clears it with the term', () => {
    const editor = open(template);
    const organism = editor.field('_organism');
    editor.handlerContext.changeControlledValue(organism, DOID.iri, DOID.label, 'user', DOID);

    editor.handlerContext.changeControlledValue(organism, 'http://purl.obolibrary.org/obo/DOID_4', 'disease');
    expect(editor.written()['_organism']).toEqual({
      '@id': 'http://purl.obolibrary.org/obo/DOID_4',
      'rdfs:label': 'disease',
    });

    editor.handlerContext.changeControlledValue(organism, DOID.iri, DOID.label, 'user', DOID);
    editor.handlerContext.changeControlledValue(organism, null, null);
    expect(editor.written()['_organism']).toEqual({});
  });

  it('leaves the notation out of a field that does not declare it, keeping the provenance', () => {
    const editor = open(withoutNotation('_organism'));

    editor.handlerContext.changeControlledValue(editor.field('_organism'), DOID.iri, DOID.label, 'user', DOID);

    const value = editor.written()['_organism'] as CeeJsonObject;
    expect(Object.keys(value)).toEqual(['@id', 'rdfs:label', 'sourceSystem', 'sourceIri', 'version']);
    expect(editor.canSave()).toBe(true);
  });

  it('records an authority term with its registry and no version', () => {
    const orcid = AUTHORITY_DESCRIPTORS.find((descriptor) => descriptor.label === 'ORCID')!;
    const editor = open(template);

    editor.handlerContext.changeControlledValue(
      editor.field('_contributor'),
      'https://orcid.org/0000-0002-1825-0097',
      'Josiah Carberry',
      'user',
      { provenance: { sourceSystem: orcid.sourceSystem, sourceIri: orcid.sourceIri, version: null } },
    );

    expect(editor.written()['_contributor']).toEqual({
      '@id': 'https://orcid.org/0000-0002-1825-0097',
      'rdfs:label': 'Josiah Carberry',
      sourceSystem: 'orcid',
      sourceIri: 'https://orcid.org',
    });
    expect(editor.canSave()).toBe(true);
  });

  it.each(AUTHORITY_DESCRIPTORS.map((descriptor) => [descriptor.label, descriptor] as const))(
    'gives %s provenance the libraries accept',
    (_label, descriptor) => {
      expect(() =>
        TermProvenancePolicy.assertValid({
          sourceSystem: descriptor.sourceSystem,
          sourceIri: descriptor.sourceIri,
          version: null,
        }),
      ).not.toThrow();
    },
  );

  it('keeps each value of a multi-value field its own provenance', () => {
    const editor = open(template, controlledInstance as unknown as CeeJsonObject);
    const instance = clone(editor.written()) as Record<string, unknown>;
    (instance['_institution'] as CeeJsonObject[])[0] = {
      ...(instance['_institution'] as CeeJsonObject[])[0],
      sourceSystem: 'ror',
      sourceIri: 'https://ror.org',
    };

    const reopened = open(template, instance as CeeJsonObject);

    expect(reopened.written()['_institution']).toEqual([
      {
        '@id': 'https://ror.org/00f54p054',
        'rdfs:label': 'Stanford University',
        sourceSystem: 'ror',
        sourceIri: 'https://ror.org',
      },
      { '@id': 'https://ror.org/013meh722', 'rdfs:label': 'University of Cambridge' },
    ]);
    expect(reopened.canSave()).toBe(true);
  });

  it('keeps the provenance of a saved term when the instance is reopened', () => {
    const chosen = open(template);
    chosen.handlerContext.changeControlledValue(chosen.field('_organism'), DOID.iri, DOID.label, 'user', DOID);
    const saved = chosen.written();

    const reopened = open(template, clone(saved));

    expect(JSON.stringify(reopened.written()['_organism'])).toBe(JSON.stringify(saved['_organism']));
    expect(reopened.canSave()).toBe(true);
  });

  it('refuses an instance that states provenance on a value holding no term', () => {
    const instance = clone(controlledInstance) as Record<string, unknown>;
    instance['_organism'] = { '@value': 'disease', sourceSystem: 'bioportal' };
    const error = vi.fn();
    const coordinator = new ArtifactInputCoordinator({
      error,
      trace: vi.fn(),
      warning: vi.fn(),
    } as unknown as MessageHandlerService);
    coordinator.acceptTemplate(template);

    expect(coordinator.acceptInstance(instance as CeeJsonObject)).toBe(false);
    expect(error).toHaveBeenCalled();
  });
});

describe('The version fallback', () => {
  const unversioned = { ...DOID, provenance: { ...DOID.provenance, version: null } };

  it('adds the version while the field still holds the term chosen', () => {
    const editor = open(template);
    const organism = editor.field('_organism');
    editor.handlerContext.changeControlledValue(organism, DOID.iri, DOID.label, 'user', unversioned);
    const chosen = editor.handlerContext.getCurrentValueNode(organism);
    expect(lacksVersion(chosen)).toBe(true);

    editor.handlerContext.supplyTermVersion(organism, chosen, DOID.provenance.version);

    expect((editor.written()['_organism'] as CeeJsonObject)['version']).toEqual(DOID.provenance.version);
    expect(lacksVersion(editor.handlerContext.getCurrentValueNode(organism))).toBe(false);
  });

  it('leaves a term changed in the meantime alone', () => {
    const editor = open(template);
    const organism = editor.field('_organism');
    editor.handlerContext.changeControlledValue(organism, DOID.iri, DOID.label, 'user', unversioned);
    const chosen = editor.handlerContext.getCurrentValueNode(organism);
    editor.handlerContext.changeControlledValue(organism, 'http://purl.obolibrary.org/obo/DOID_4', 'disease', 'user', {
      provenance: unversioned.provenance,
    });

    editor.handlerContext.supplyTermVersion(organism, chosen, DOID.provenance.version);

    expect((editor.written()['_organism'] as CeeJsonObject)['version']).toBeUndefined();
  });
});

describe('Term capture helpers', () => {
  it('drops null labels from a version and refuses one without an id', () => {
    expect(termVersion({ id: 'v1', effectiveDate: null, declaredVersion: '1.40' })).toEqual({
      id: 'v1',
      declaredVersion: '1.40',
    });
    expect(termVersion({ effectiveDate: '2026-07-01' })).toBeNull();
    expect(termVersion('latest')).toBeNull();
  });

  it('states no provenance for an empty source', () => {
    expect(statedProvenance({})).toBeUndefined();
    expect(statedProvenance({ sourceSystem: '' })).toBeUndefined();
    expect(statedNotation('')).toBeUndefined();
    expect(statedNotation(null)).toBeUndefined();
  });

  it('puts provenance on a term that has no label', () => {
    const atom = termValue('https://orcid.org/0000-0002-1825-0097', null, DOID, true);

    expect(TermProvenances.of(atom)).toEqual(DOID.provenance);
    expect(atom.notation).toBe(DOID.notation);
  });
});

describe('RDF export of provenance', () => {
  it('drops the provenance keys, which no context maps', async () => {
    const editor = open(template);
    editor.handlerContext.changeControlledValue(editor.field('_organism'), DOID.iri, DOID.label, 'user', DOID);
    const instance = editor.written();

    const ready = toRdfReady(clone(instance) as never, clone(template) as never) as Record<string, unknown>;
    expect(Object.keys(ready['_organism'] as object)).toEqual(['@id', 'rdfs:label', 'skos:notation']);

    const quads = await toNQuads(instance as never, template as never);
    expect(quads).toContain('<http://purl.obolibrary.org/obo/DOID_9351>');
    expect(quads).not.toContain('63ef56df1a2b');
  });
});
