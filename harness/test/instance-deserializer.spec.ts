/**
 * What `InstanceDeserializer` keeps of a document the library cannot read cleanly.
 *
 * CEE opens such a document so that a person can correct it. Everything around the
 * defect therefore has to arrive as it was stored, and the defect has to stay with the
 * value that carries it while occurrences move around it.
 */
import { describe, expect, it } from 'vitest';
import {
  InstanceDataContainer,
  InstanceDataLinkAtom,
  InstanceDataStringAtom,
  JsonTemplateInstanceWriter,
} from 'cedar-model-typescript-library';
import { InstanceDeserializer } from '@cee/util/instance-deserializer';

const ENVELOPE = {
  '@context': {},
  '@id': null,
  'schema:isBasedOn': 'https://repo.metadatacenter.org/templates/1',
  'schema:name': 'Read',
  'schema:description': '',
};
const occurrence = (children: object = {}, id: string | null = null) => ({ '@context': {}, '@id': id, ...children });

const read = (children: object) => InstanceDeserializer.read({ ...ENVELOPE, ...children });

/** The node CEE holds at a path, written back the way a save writes it. */
const written = (container: InstanceDataContainer, ...path: (string | number)[]) =>
  JsonTemplateInstanceWriter.writeValueNode(at(container, ...path) as never);

const at = (container: InstanceDataContainer, ...path: (string | number)[]) =>
  path.reduce<any>((node, step) => (Array.isArray(node) ? node[step as number] : node.values[step]), container);

describe('an IRI the library refuses', () => {
  const BAD = 'not an iri';
  const DETAIL = {
    '@type': ['https://example.org/T', 'https://example.org/U'],
    '@language': 'en',
    'skos:prefLabel': 'Lung (organ)',
    'skos:notation': 'L1',
    sourceSystem: 'bioportal',
  };

  it.each([
    ['link', DETAIL],
    ['controlled term', { ...DETAIL, 'rdfs:label': 'Lung' }],
  ])('reaches the editor with everything else a %s states', (_kind, detail) => {
    const good = { '@id': 'https://example.org/lung', ...detail };
    expect(written(read({ Value: good }).extract, 'Value')).toEqual(good);
    expect(written(read({ Value: { ...good, '@id': BAD } }).extract, 'Value')).toEqual({ ...good, '@id': BAD });
  });

  it('is restored in the occurrence that holds it, at any depth', () => {
    const { extract } = read({
      Links: [{ '@id': 'https://example.org/1' }, { '@id': BAD }],
      Group: occurrence({ Entries: [occurrence(), occurrence({ Link: { '@id': BAD } })] }),
    });
    expect(written(extract, 'Links', 0)).toEqual({ '@id': 'https://example.org/1' });
    expect(written(extract, 'Links', 1)).toEqual({ '@id': BAD });
    expect(written(extract, 'Group', 'Entries', 1, 'Link')).toEqual({ '@id': BAD });
  });
});

describe('a blank identifier from an older CEDAR', () => {
  it('becomes the null that asks for a new one, wherever the element occurrence is', () => {
    const document = { One: occurrence({}, ''), Many: [occurrence({}, 'https://example.org/e'), occurrence({}, ' ')] };
    const { extract } = read(document);
    expect(at(extract, 'One').id).toBeNull();
    expect(at(extract, 'Many', 0).id).toBe('https://example.org/e');
    expect(at(extract, 'Many', 1).id).toBeNull();
    // The host still owns what it handed over.
    expect(document.One['@id']).toBe('');
    expect(document.Many[1]['@id']).toBe(' ');
  });

  it('is kept on a link, where it is a value to correct', () => {
    expect(at(read({ Link: { '@id': '' } }).extract, 'Link')).toBeInstanceOf(InstanceDataLinkAtom);
    expect(at(read({ Link: { '@id': '' } }).extract, 'Link').id).toBe('');
  });

  it('is refused on the instance itself, which names a stored artifact', () => {
    expect(() => read({ '@id': '' })).toThrow(/@id/);
  });
});

describe('a defect the reader found', () => {
  const NAME = 'a/b~c';
  const DEFECT = { '@id': null, 'rdfs:label': 'Lung' };
  const paths = (full: Parameters<typeof InstanceDeserializer.structuralFindings>[0]) =>
    InstanceDeserializer.structuralFindings(full).map((finding) => finding.path);

  it('is located at its value, with the name escaped', () => {
    expect(paths(read({ [NAME]: DEFECT }).full)).toEqual(['/a~1b~0c/@id']);
    expect(paths(read({ Entries: [occurrence(), occurrence({ [NAME]: DEFECT })] }).full)).toEqual([
      '/Entries/1/a~1b~0c/@id',
    ]);
  });

  it('moves with its occurrence, and goes when the value is replaced', () => {
    const { full, extract } = read({ Entries: [occurrence(), occurrence({ [NAME]: DEFECT })] });
    const [first, second] = at(extract, 'Entries') as InstanceDataContainer[];
    extract.setValue('Entries', [second, first]);
    expect(paths(full)).toEqual(['/Entries/0/a~1b~0c/@id']);
    second.setValue(NAME, new InstanceDataStringAtom('Lung'));
    expect(paths(full)).toEqual([]);
  });

  it('is not reported for a document without one', () => {
    expect(paths(read({ Entries: [occurrence({ [NAME]: { '@value': 'x' } })] }).full)).toEqual([]);
  });
});
