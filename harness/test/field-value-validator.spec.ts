import { ModelDrafts } from 'cedar-model-typescript-library';
/**
 * What `FieldValueValidator` says about one stored node, asked directly.
 *
 * The report reaches these checks through the model library's structural pass as
 * well, which replaces a CEE finding with its own wherever both name the same path
 * and code. So a report can stay correct while this validator is wrong. The carried
 * answers do not go through that pass: when a field changes kind, they ask this
 * validator alone whether the value still fits. These tests hold its answers for each
 * shape a node can take.
 */
import { describe, expect, it } from 'vitest';
import {
  InstanceDataAttributeValueFieldName,
  InstanceDataBooleanAtom,
  InstanceDataContainer,
  InstanceDataControlledAtom,
  InstanceDataEmptyAtom,
  InstanceDataEmptyNode,
  InstanceDataLabelAtom,
  InstanceDataLinkAtom,
  InstanceDataStringAtom,
  InstanceDataTypedAtom,
} from 'cedar-model-typescript-library';
import { FieldValueValidator } from '@cee/validation/field-value-validator';
import type { InstanceNode } from '@cee/models/instance-node.model';
import type { FieldComponent } from '@cee/models/component/field-component.model';
import { BOOLEAN_KIND, FIELD_KINDS } from '../src/axes';
import { buildTemplate } from '../src/generate';
import { CeeDriver } from '../src/driver';

/** A field of this kind, as CEE parses it from a one-field template. */
const fieldOf = (key: string): FieldComponent => {
  const kind = FIELD_KINDS.find((candidate) => candidate.key === key);
  if (kind === undefined) throw new Error(`No field kind ${key}`);
  return new CeeDriver(buildTemplate({ name: `fvv_${key}`, children: [{ kind, name: 'f' }] })).findOrThrow(['_f']);
};

const TEXT = fieldOf('text');
const NUMERIC = fieldOf('numeric');
const LINK = fieldOf('link');
const ORCID = fieldOf('orcid');
const CONTROLLED = fieldOf('controlled');
const ATTRIBUTE = fieldOf('attrValue');
const BOOLEAN = new CeeDriver(
  buildTemplate({ name: 'fvv_boolean', children: [{ kind: BOOLEAN_KIND, name: 'f' }] }),
).findOrThrow(['_f']) as FieldComponent;

/** The code and offending value of each problem, which is what a caller acts on. */
const findings = (field: FieldComponent, node: InstanceNode) =>
  FieldValueValidator.validateNode(field, node, ['_f']).map((problem) => [problem.code, problem.value]);

describe('a node with nothing in it', () => {
  it('reports nothing for an absent node', () => {
    expect(findings(TEXT, new InstanceDataEmptyNode())).toEqual([]);
  });

  it('reports a value the reader had to discard, carrying what it discarded', () => {
    const discarded = { '@value': 1, '@unexpected': true };
    expect(findings(TEXT, new InstanceDataEmptyAtom(discarded))).toEqual([['valueShape', discarded]]);
    expect(findings(LINK, new InstanceDataEmptyAtom(discarded))).toEqual([['valueShape', discarded]]);
  });

  it('reports an empty literal slot as missing its value, and an empty IRI slot as nothing', () => {
    expect(findings(TEXT, new InstanceDataEmptyAtom())).toEqual([['missingProperty', {}]]);
    expect(findings(NUMERIC, new InstanceDataEmptyAtom())).toEqual([['missingProperty', {}]]);
    expect(findings(LINK, new InstanceDataEmptyAtom())).toEqual([]);
    expect(findings(CONTROLLED, new InstanceDataEmptyAtom())).toEqual([]);
  });

  it('treats a null literal as an empty slot, in a literal field and in an IRI field', () => {
    expect(findings(TEXT, new InstanceDataStringAtom(null))).toEqual([]);
    expect(findings(LINK, new InstanceDataStringAtom(null))).toEqual([]);
  });
});

describe('an attribute name', () => {
  it('requires a name that is not blank, and locates the problem at no particular entry', () => {
    const problems = FieldValueValidator.validateNode(ATTRIBUTE, new InstanceDataAttributeValueFieldName('  '), ['_f']);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ code: 'required', value: '  ', occurrences: [], path: ['_f'] });
  });

  it('accepts a named attribute', () => {
    expect(findings(ATTRIBUTE, new InstanceDataAttributeValueFieldName('colour'))).toEqual([]);
  });

  it('is the wrong shape for a field that is not an attribute-value field', () => {
    expect(findings(TEXT, new InstanceDataAttributeValueFieldName('  '))).toEqual([['valueShape', null]]);
  });
});

describe('the shape a field requires', () => {
  it('refuses an IRI or a lone label in a literal field', () => {
    expect(findings(TEXT, new InstanceDataLinkAtom('https://example.org/1'))).toEqual([
      ['valueShape', { '@id': 'https://example.org/1' }],
    ]);
    expect(findings(TEXT, new InstanceDataLabelAtom('Label'))).toEqual([['valueShape', { 'rdfs:label': 'Label' }]]);
  });

  it('refuses a literal in an IRI field', () => {
    expect(findings(LINK, new InstanceDataStringAtom('https://example.org/1'))).toEqual([
      ['valueShape', { '@value': 'https://example.org/1' }],
    ]);
    expect(findings(CONTROLLED, new InstanceDataStringAtom('term'))).toEqual([['valueShape', { '@value': 'term' }]]);
  });

  it('refuses an element where a value belongs, without echoing the element', () => {
    expect(
      findings(
        TEXT,
        ModelDrafts.create(() => new InstanceDataContainer()),
      ),
    ).toEqual([['valueShape', null]]);
    expect(
      findings(
        CONTROLLED,
        ModelDrafts.create(() => new InstanceDataContainer()),
      ),
    ).toEqual([['valueShape', null]]);
  });

  it('counts a lone label in a link or authority field as an unfilled slot', () => {
    expect(findings(LINK, new InstanceDataLabelAtom('Label'))).toEqual([]);
    expect(findings(ORCID, new InstanceDataLabelAtom('Label'))).toEqual([]);
  });

  it('reports a stored IRI that is empty in a link or authority field', () => {
    for (const field of [LINK, ORCID]) {
      for (const id of ['', null]) {
        expect(findings(field, InstanceDataLinkAtom.fromParsedNode(id))).toEqual([['iriMalformed', null]]);
      }
    }
  });

  it('accepts a well-formed value of the right shape', () => {
    expect(findings(LINK, new InstanceDataLinkAtom('https://example.org/1'))).toEqual([]);
    expect(findings(TEXT, new InstanceDataStringAtom('text'))).toEqual([]);
  });

  it('reports a numeric literal that does not declare its number type', () => {
    expect(findings(NUMERIC, new InstanceDataStringAtom('1'))).toEqual([['valueType', { '@value': '1' }]]);
    expect(findings(NUMERIC, new InstanceDataTypedAtom('1', 'xsd:string'))).toEqual([
      ['valueType', { '@value': '1', '@type': 'xsd:string' }],
    ]);
  });
});

describe('a Boolean answer', () => {
  it('accepts true, false and an unanswered field', () => {
    for (const value of [true, false, null]) expect(findings(BOOLEAN, new InstanceDataBooleanAtom(value))).toEqual([]);
  });

  it('refuses the word for a Boolean, which the server does not store as one', () => {
    expect(findings(BOOLEAN, new InstanceDataStringAtom('true'))).toEqual([
      ['valueType', { '@value': 'true' }],
      ['valueShape', { '@value': 'true' }],
    ]);
  });
});

describe('a controlled term', () => {
  it('reports a label whose term has no identifier, whether the identifier is absent or empty', () => {
    expect(findings(CONTROLLED, new InstanceDataLabelAtom('Label'))).toEqual([
      ['controlledStructure', { 'rdfs:label': 'Label' }],
    ]);
    expect(findings(CONTROLLED, InstanceDataControlledAtom.fromParsedNode('', 'Label'))).toEqual([
      ['controlledStructure', { '@id': '', 'rdfs:label': 'Label' }],
    ]);
  });

  it('reports a malformed identifier, carrying the identifier', () => {
    expect(findings(CONTROLLED, new InstanceDataControlledAtom('banana', 'Banana'))).toEqual([
      ['iriMalformed', 'banana'],
    ]);
  });

  it('accepts a well-formed identifier, with or without its label', () => {
    expect(findings(CONTROLLED, new InstanceDataControlledAtom('https://example.org/t/1', 'Term'))).toEqual([]);
    expect(findings(CONTROLLED, new InstanceDataLinkAtom('https://example.org/t/1'))).toEqual([]);
  });

  it('finds nothing in a node with neither an identifier nor a label', () => {
    const check = (node: InstanceNode) => FieldValueValidator.validateControlledNode(CONTROLLED, node, ['_f']);
    expect(check(new InstanceDataEmptyAtom())).toEqual([]);
    expect(check(InstanceDataControlledAtom.fromParsedNode('', ''))).toEqual([]);
    expect(check(new InstanceDataLabelAtom(''))).toEqual([]);
  });

  it('applies no controlled-term check to a field of another kind', () => {
    expect(
      FieldValueValidator.validateControlledNode(TEXT, new InstanceDataControlledAtom('banana', 'Banana'), ['_f']),
    ).toEqual([]);
  });
});
