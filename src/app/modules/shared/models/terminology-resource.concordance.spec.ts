import {
  BioportalTermType,
  CedarBuilders,
  ControlledTermBranchBuilder,
  ControlledTermClassBuilder,
  ControlledTermField,
  ControlledTermOntologyBuilder,
  ControlledTermVersion,
  Iri,
} from 'cedar-model-typescript-library';
import { describe, expect, it } from 'vitest';
import {
  parseJsonField,
  parseYamlField,
  templateJsonOf,
  templateYamlOf,
} from '../../../../testing/controlled-term-templates';
import { controlledTermSourcesOf } from '../util/field-spec';
import {
  canonicalReferenceKey,
  ConstraintReference,
  ConstraintVersion,
  normalizeConstraintReference,
  sourceReference,
} from './terminology-resource';

/**
 * A template states a constraint under different keys in JSON and in YAML. Both must identify the same
 * resource to the terminology server, so each reference here is taken from a template the model library
 * wrote in both formats.
 */
const SOURCE_SYSTEM = 'example-registry';
const SOURCE_IRI = 'https://example.org/ontology/test';
const PIN: ConstraintVersion = {
  id: 'a'.repeat(64),
  effectiveDate: '2026-10-28',
  declaredVersion: 'release-one',
};

function fieldOfEveryKind(pin: ConstraintVersion | null): ControlledTermField {
  const version = pin && new ControlledTermVersion(pin.id, pin.effectiveDate, pin.declaredVersion);
  const sourceIri = new Iri(SOURCE_IRI);
  return CedarBuilders.controlledTermFieldBuilder()
    .withAtId('https://repo.metadatacenter.org/template-fields/10000000-0000-4000-8000-000000000010')
    .withSchemaName('Every kind')
    .withSchemaDescription('One constraint of each kind.')
    .addOntology(
      new ControlledTermOntologyBuilder()
        .withAcronym('ONT')
        .withName('Test ontology')
        .withSourceSystem(SOURCE_SYSTEM)
        .withIri(sourceIri)
        .withVersion(version)
        .build(),
    )
    .addClass(
      new ControlledTermClassBuilder()
        .withSource('CLS')
        .withUri(new Iri('https://example.org/term/class'))
        .withType(BioportalTermType.ONTOLOGY_CLASS)
        .withPrefLabel('class')
        .withLabel('class')
        .withSourceSystem(SOURCE_SYSTEM)
        .withIri(sourceIri)
        .withVersion(version)
        .build(),
    )
    .addBranch(
      new ControlledTermBranchBuilder()
        .withSource('Test ontology')
        .withAcronym('BRA')
        .withName('branch')
        .withUri(new Iri('https://example.org/term/branch'))
        .withMaxDepth(0)
        .withSourceSystem(SOURCE_SYSTEM)
        .withIri(sourceIri)
        .withVersion(version)
        .build(),
    )
    .build();
}

function expectedReferences(version: ConstraintVersion | null): ConstraintReference[] {
  const source = { sourceSystem: SOURCE_SYSTEM, sourceIri: SOURCE_IRI, ...(version ? { version } : {}) };
  return byType([
    { type: 'ontology', sourceAcronym: 'ONT', ...source },
    { type: 'class', sourceAcronym: 'CLS', ...source, termIri: 'https://example.org/term/class' },
    { type: 'branch', sourceAcronym: 'BRA', ...source, termBaseIri: 'https://example.org/term/branch' },
  ]);
}

/** JSON groups the constraints by kind and YAML lists them, so the order differs between the two. */
const byType = (references: (ConstraintReference | null)[]): ConstraintReference[] =>
  references
    .filter((reference): reference is ConstraintReference => reference !== null)
    .sort((a, b) => a.type.localeCompare(b.type));

/** Map the YAML spelling of a choice and its release to the terminology API's JSON keys. */
type YamlEntry = {
  vocabulary: { version?: ConstraintVersion; acronym: string; iri?: string; system: string };
} & ({ type: 'term'; termIri: string } | { type: 'branch'; termBaseIri: string } | { type: 'ontology' });
const yamlEntries = (field: ControlledTermField): ConstraintReference[] => {
  const template = templateYamlOf(field) as unknown as { children: { values: YamlEntry[] }[] };
  return template.children[0].values.map(({ vocabulary, ...entry }): ConstraintReference => {
    const source = {
      sourceAcronym: vocabulary.acronym,
      sourceIri: vocabulary.iri,
      sourceSystem: vocabulary.system,
      ...(vocabulary.version ? { version: vocabulary.version } : {}),
    };
    return entry.type === 'term' ? { ...entry, type: 'class', ...source } : { ...entry, ...source };
  });
};

describe.each([
  { release: 'an exact pin', pin: PIN },
  { release: 'no pin', pin: null },
])('constraint references with $release', ({ pin }) => {
  const field = fieldOfEveryKind(pin);

  it('identify the same resources from a JSON and a YAML template', () => {
    // CEE asks for a release by its id alone. The other two version keys are display labels.
    const expected = expectedReferences(pin && { id: pin.id });
    for (const component of [parseJsonField(templateJsonOf(field)), parseYamlField(templateYamlOf(field))]) {
      expect(byType(controlledTermSourcesOf(component.controlledInfo).map(sourceReference))).toEqual(expected);
    }
  });

  it('preserve the identifiers and release from YAML entries', () => {
    const entries = yamlEntries(field);
    expect(entries).toHaveLength(3);
    const reduced = byType(entries.map(normalizeConstraintReference));
    expect(reduced).toEqual(expectedReferences(pin));

    const fromJson = parseJsonField(templateJsonOf(field)).controlledInfo;
    const requested = byType(controlledTermSourcesOf(fromJson).map(sourceReference));
    expect(reduced.map(canonicalReferenceKey)).toEqual(requested.map(canonicalReferenceKey));
  });
});
