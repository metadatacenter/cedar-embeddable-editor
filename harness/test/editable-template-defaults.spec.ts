/**
 * Which declared defaults the parser holds back from the model library's reader.
 *
 * A default of the right shape can still break its own field's constraints: a date
 * outside the declared granularity, a term outside the declared ontology, a number
 * above the maximum. The reader would refuse such a template, so the parser removes
 * these defaults before reading and restores them afterwards, where the live report
 * can point at them. `withoutCheckedDefaults` decides which defaults those are, and
 * removes nothing else.
 */
import { describe, expect, it } from 'vitest';
import type { JsonNode } from 'cedar-model-typescript-library';
import { withoutCheckedDefaults } from '@cee/factory/editable-template-defaults';

const field = (inputType: string, defaultValue: unknown): JsonNode => ({
  _ui: { inputType },
  _valueConstraints: { defaultValue },
});

/** The default each property still declares once the checked ones are removed. */
const remaining = (properties: Record<string, JsonNode>): Record<string, unknown> => {
  const stripped = withoutCheckedDefaults({ properties });
  const kept = stripped['properties'] as Record<string, JsonNode>;
  return Object.fromEntries(
    Object.entries(kept).map(([name, node]) => [
      name,
      (node['_valueConstraints'] as Record<string, unknown> | undefined)?.['defaultValue'],
    ]),
  );
};

describe('the defaults held back from the reader', () => {
  it('holds back a well-shaped temporal, link, authority, term or numeric default', () => {
    expect(
      remaining({
        date: field('temporal', '2026'),
        link: field('link', 'not an IRI'),
        orcid: field('ext-orcid', 'https://orcid.org/0000-0002-1825-0097'),
        term: field('controlled', { termUri: 'https://example.org/t/1', 'rdfs:label': 'Term' }),
        number: field('numeric', 99),
        decimal: field('numeric', '1.50'),
      }),
    ).toEqual({
      date: undefined,
      link: undefined,
      orcid: undefined,
      term: undefined,
      number: undefined,
      decimal: undefined,
    });
  });

  it('leaves every other default for the reader to judge', () => {
    expect(
      remaining({
        text: field('textfield', 'free text'),
        termWithoutIri: field('controlled', { termUri: '', 'rdfs:label': 'Term' }),
        termWithNumericIri: field('controlled', { termUri: 1, 'rdfs:label': 'Term' }),
        termWithoutLabel: field('controlled', { termUri: 'https://example.org/t/1' }),
        termWithBlankLabel: field('controlled', { termUri: 'https://example.org/t/1', 'rdfs:label': ' ' }),
        termAsList: field('controlled', [{ termUri: 'https://example.org/t/1', 'rdfs:label': 'Term' }]),
        unreadableNumber: field('numeric', 'abc'),
        numberAsFlag: field('numeric', true),
        temporalAsNumber: field('temporal', 2026),
      }),
    ).toEqual({
      text: 'free text',
      termWithoutIri: { termUri: '', 'rdfs:label': 'Term' },
      termWithNumericIri: { termUri: 1, 'rdfs:label': 'Term' },
      termWithoutLabel: { termUri: 'https://example.org/t/1' },
      termWithBlankLabel: { termUri: 'https://example.org/t/1', 'rdfs:label': ' ' },
      termAsList: [{ termUri: 'https://example.org/t/1', 'rdfs:label': 'Term' }],
      unreadableNumber: 'abc',
      numberAsFlag: true,
      temporalAsNumber: 2026,
    });
  });

  it('reaches fields inside elements and inside repeated properties', () => {
    const stripped = withoutCheckedDefaults({
      properties: {
        element: { properties: { date: field('temporal', '2026') } },
        repeated: { type: 'array', items: field('temporal', '2026') },
      },
    });
    const properties = stripped['properties'] as Record<string, JsonNode>;
    const element = (properties['element']['properties'] as Record<string, JsonNode>)['date'];
    const repeated = properties['repeated']['items'] as JsonNode;
    expect(element['_valueConstraints']).toEqual({});
    expect(repeated['_valueConstraints']).toEqual({});
  });

  it('passes over a property that is null or not an object', () => {
    expect(() => withoutCheckedDefaults({ properties: { empty: null, text: 'x', list: [] } })).not.toThrow();
  });

  it('works on a copy, leaving the template it was given alone', () => {
    const source: JsonNode = { properties: { date: field('temporal', '2026') } };
    withoutCheckedDefaults(source);
    expect(source).toEqual({ properties: { date: field('temporal', '2026') } });
  });
});
