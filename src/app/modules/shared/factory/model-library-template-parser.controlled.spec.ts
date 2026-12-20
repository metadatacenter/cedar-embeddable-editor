import { describe, expect, it } from 'vitest';
import {
  APPROVED_ID,
  boundComposedField,
  composedRegistry,
  flatField,
  parseJsonField,
  parseResolvedYamlField,
  parseYamlField,
  templateJsonOf,
  templateYamlOf,
  WITHDRAWN_ID,
} from '../../../../testing/controlled-term-templates';
import { controlledTermSourcesOf } from '../util/field-spec';
import { termAcronymOf } from '../util/bioportal-term-link';
import { termReference } from '../models/terminology-resource';

/**
 * The composed rules as the template stores them in `_valueConstraints`, written out here so that a
 * change to the library's wire form fails this suite rather than passing through it unseen.
 */
const COMPOSED_VALUES = [
  {
    type: 'intersection',
    of: [
      {
        type: 'branch',
        sourceAcronym: 'CL',
        sourceName: 'Cell Ontology',
        termBaseIri: 'http://purl.obolibrary.org/obo/CL_0000066',
        termBaseLabel: 'epithelial cell',
        termMaxDepth: 0,
        operator: 'descendant-of',
      },
      {
        type: 'reference',
        id: APPROVED_ID,
        version: '2.0.0',
        resolved: {
          includeInactive: true,
          values: [
            {
              type: 'class',
              sourceAcronym: 'CL',
              termIri: 'http://purl.obolibrary.org/obo/CL_0000082',
              termType: 'class',
              termLabel: 'epithelial cell of lung',
            },
          ],
        },
      },
    ],
  },
  {
    type: 'class',
    sourceAcronym: 'CL',
    termIri: 'http://purl.obolibrary.org/obo/CL_0000540',
    termType: 'class',
    termLabel: 'neuron',
  },
];

const COMPOSED_EXCLUDE = [
  {
    type: 'reference',
    id: WITHDRAWN_ID,
    version: '1.1.0',
    resolved: {
      includeInactive: false,
      values: [
        {
          type: 'class',
          sourceAcronym: 'CL',
          termIri: 'http://purl.obolibrary.org/obo/CL_0000099',
          termType: 'class',
          termLabel: 'interneuron',
        },
      ],
    },
  },
];

describe('ModelLibraryTemplateParser reads a controlled field’s inactive-term and composed rules', () => {
  it('adds no includeInactive, values or exclude to a flat field that admits no inactive terms', () => {
    for (const fc of [
      parseJsonField(templateJsonOf(flatField(false))),
      parseYamlField(templateYamlOf(flatField(false))),
    ]) {
      expect(Object.keys(fc.controlledInfo).sort()).toEqual([
        'actions',
        'branches',
        'classes',
        'ontologies',
        'valueSets',
      ]);
      expect(fc.controlledInfo.branches).toHaveLength(1);
      expect(fc.controlledInfo.branches[0]).not.toHaveProperty('operator');
      expect(fc.controlledInfo.ontologies).toMatchObject([{ acronym: 'DOID' }]);
    }
  });

  it('keeps a flat field’s includeInactive and its branch operator', () => {
    const field = flatField(true, 'descendant-leaf');
    for (const fc of [parseJsonField(templateJsonOf(field)), parseYamlField(templateYamlOf(field))]) {
      expect(fc.controlledInfo.includeInactive).toBe(true);
      expect(fc.controlledInfo.branches).toEqual([
        {
          source: 'Cell Ontology',
          acronym: 'CL',
          name: 'epithelial cell',
          uri: 'http://purl.obolibrary.org/obo/CL_0000066',
          maxDepth: 0,
          operator: 'descendant-leaf',
        },
      ]);
      expect(fc.controlledInfo).not.toHaveProperty('values');
      expect(fc.controlledInfo).not.toHaveProperty('exclude');
    }
  });

  it('reads a bound composed field from JSON as the library writes its values and exclude', () => {
    const fc = parseJsonField(templateJsonOf(boundComposedField()));
    expect(fc.controlledInfo.values).toEqual(COMPOSED_VALUES);
    expect(fc.controlledInfo.exclude).toEqual(COMPOSED_EXCLUDE);
    expect(fc.controlledInfo.includeInactive).toBe(true);
    for (const kind of ['ontologies', 'valueSets', 'classes', 'branches', 'actions'] as const) {
      expect(fc.controlledInfo[kind]).toEqual([]);
    }
  });

  it('refuses a bound composed field in YAML until it is resolved, then reads the same rules as from JSON', () => {
    const yaml = templateYamlOf(boundComposedField());
    expect(() => parseYamlField(yaml)).toThrow(/unresolved value constraint/);
    const fromYaml = parseResolvedYamlField(yaml, composedRegistry());
    const fromJson = parseJsonField(templateJsonOf(boundComposedField()));
    expect(fromYaml.controlledInfo).toEqual(fromJson.controlledInfo);
    expect(fromYaml.controlledInfo.values).toEqual(COMPOSED_VALUES);
    expect(fromYaml.controlledInfo.exclude).toEqual(COMPOSED_EXCLUDE);
  });

  it('omits exclude from a composed field that removes nothing', () => {
    const json = templateJsonOf(boundComposedField());
    const field = (json['properties'] as Record<string, Record<string, unknown>>)['cellType'];
    delete (field['_valueConstraints'] as Record<string, unknown>)['exclude'];
    const fc = parseJsonField(json);
    expect(fc.controlledInfo.values).toEqual(COMPOSED_VALUES);
    expect(fc.controlledInfo).not.toHaveProperty('exclude');
  });
});

describe('a bound composed field in the specification box and term links', () => {
  // A composed field states its rules in `values`, which no flat source list can express honestly:
  // listing the branch of an intersection as a source would admit terms the intersection removes.
  // The helpers read the empty grouped arrays and settle on no source rather than a wrong one.
  const controlled = parseJsonField(templateJsonOf(boundComposedField())).controlledInfo;
  const neuron = 'http://purl.obolibrary.org/obo/CL_0000540';

  it('lists no flat sources', () => {
    expect(controlledTermSourcesOf(controlled)).toEqual([]);
  });

  it('attributes a selected term to no ontology and describes no term reference', () => {
    expect(termAcronymOf(controlled, neuron)).toBeNull();
    expect(termReference(controlled, neuron)).toBeNull();
  });
});
