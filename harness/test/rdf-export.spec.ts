/**
 * What the RDF downloads say, and what they refuse to say.
 *
 * CEDAR's instance JSON is JSON-LD with three conventions the processor does not
 * accept as they stand: `"@id": null` for a node awaiting its identifier, empty
 * fields written as `{}` or `{"@value": null}`, and field names a JSON-LD 1.1
 * processor reads as IRIs. Each is settled before conversion, and each has a case
 * here that would fail if it were settled by dropping data or by inventing it.
 * Past those, the processor runs in safe mode, so the corpus cases below prove that
 * nothing any of them holds is lost on the way.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import jsonld from 'jsonld';
import { Parser, Writer, type Quad } from 'n3';
import { schemaAnnotationGraph, toNQuads, toTurtle } from '@cee/util/rdf-export';
import { InstanceSerializer } from '@cee/util/instance-serializer';
import { CedarTemplate } from '@cee/models/template/cedar-template.model';
import { CeeDriver } from '../src/driver';
import { ceeSuiteCases } from '../src/corpus';

const P = 'https://schema.metadatacenter.org/properties/';
const XSD = 'http://www.w3.org/2001/XMLSchema#';

/**
 * One statement per line, sorted, so two serializations can be compared. A blank node's label is
 * the serialization's own choice, so it reads as `_`.
 */
const term = (node: Quad['subject'] | Quad['object']): string =>
  node.termType === 'BlankNode' ? '_' : `${node.termType}:${node.value}`;
const statements = (quads: Quad[]): string[] =>
  quads.map((q) => `${term(q.subject)} ${q.predicate.value} ${term(q.object)}`).sort();
const fromNQuads = (text: string): Quad[] => new Parser({ format: 'N-Quads' }).parse(text);
const fromTurtle = (text: string): Quad[] => new Parser({ format: 'Turtle' }).parse(text);

/** Preserve blank-node relationships, graph names, literal datatypes and language tags. */
const canonical = async (quads: Quad[]): Promise<string> => {
  const writer = new Writer({ format: 'N-Quads' });
  writer.addQuads(quads);
  const nquads = await new Promise<string>((resolve, reject) =>
    writer.end((error, text) => {
      if (error) reject(error);
      else if (text === undefined) reject(new Error('The writer ended without a document'));
      else resolve(text);
    }),
  );
  // @types/jsonld predates the supported N-Quads input form.
  const canonizeNQuads = jsonld.canonize as unknown as (
    input: string,
    options: {
      inputFormat: string;
      format: string;
      canonizeOptions: { algorithm: string; maxDeepIterations: number };
    },
  ) => Promise<string>;
  return canonizeNQuads(nquads, {
    inputFormat: 'application/n-quads',
    format: 'application/n-quads',
    canonizeOptions: { algorithm: 'RDFC-1.0', maxDeepIterations: 10_000 },
  });
};

const PREFIXES = {
  xsd: XSD,
  schema: 'http://schema.org/',
  pav: 'http://purl.org/pav/',
};

describe('RDF dataset comparison', () => {
  it('ignores blank-node labels while retaining cycles', async () => {
    const a = '_:a <https://example.org/next> _:b .\n_:b <https://example.org/next> _:a .';
    const b = '_:x <https://example.org/next> _:y .\n_:y <https://example.org/next> _:x .';
    expect(await canonical(fromNQuads(a))).toEqual(await canonical(fromNQuads(b)));
  });

  it('distinguishes two separate nodes from a shared node', async () => {
    const a =
      '<https://example.org/s> <https://example.org/a> _:a .\n' +
      '<https://example.org/s> <https://example.org/b> _:b .';
    const b =
      '<https://example.org/s> <https://example.org/a> _:a .\n' +
      '<https://example.org/s> <https://example.org/b> _:a .';
    expect(await canonical(fromNQuads(a))).not.toEqual(await canonical(fromNQuads(b)));
  });

  it('retains datatypes, language tags and graph names', async () => {
    const statement = '<https://example.org/s> <https://example.org/p> ';
    const variants = [
      '"1"',
      '"1"^^<http://www.w3.org/2001/XMLSchema#int>',
      '"1"@en',
      '"1"@fr',
      '"1" <https://example.org/graph>',
    ];
    const normalized = await Promise.all(variants.map((value) => canonical(fromNQuads(statement + value + ' .'))));
    expect(new Set(normalized).size).toBe(variants.length);
  });
});

describe('an instance as RDF', () => {
  it('types literals and IRIs the way the context coerces them', async () => {
    const quads = fromNQuads(
      await toNQuads({
        '@context': {
          ...PREFIXES,
          'schema:isBasedOn': { '@type': '@id' },
          'pav:createdOn': { '@type': 'xsd:dateTime' },
          Count: P + 'count',
        },
        '@id': 'https://repo.metadatacenter.org/template-instances/1',
        'schema:isBasedOn': 'https://repo.metadatacenter.org/templates/1',
        'pav:createdOn': '2026-09-24T10:00:00-07:00',
        Count: { '@value': '3', '@type': 'xsd:int' },
      }),
    );
    const object = (predicate: string): Quad | undefined => quads.find((q) => q.predicate.value === predicate);

    expect(object('http://schema.org/isBasedOn')?.object.termType).toBe('NamedNode');
    expect(object('http://purl.org/pav/createdOn')?.object).toMatchObject({
      termType: 'Literal',
      datatype: { value: XSD + 'dateTime' },
    });
    expect(object(P + 'count')?.object).toMatchObject({ value: '3', datatype: { value: XSD + 'int' } });
  });

  it('links nested and repeated elements through nodes of their own', async () => {
    const quads = fromNQuads(
      await toNQuads({
        '@context': { ...PREFIXES, Sample: P + 'sample' },
        '@id': 'https://repo.metadatacenter.org/template-instances/1',
        Sample: [
          { '@context': { Label: P + 'label' }, '@id': null, Label: { '@value': 'first' } },
          { '@context': { Label: P + 'label' }, '@id': null, Label: { '@value': 'second' } },
        ],
      }),
    );
    const samples = quads.filter((q) => q.predicate.value === P + 'sample').map((q) => q.object);
    const labels = quads.filter((q) => q.predicate.value === P + 'label');

    expect(samples).toHaveLength(2);
    expect(samples.every((node) => node.termType === 'BlankNode')).toBe(true);
    expect(new Set(labels.map((q) => q.subject.value))).toEqual(new Set(samples.map((node) => node.value)));
    expect(labels.map((q) => q.object.value).sort()).toEqual(['first', 'second']);
  });

  it('states attribute values under their own property IRIs, without the list naming them', async () => {
    const quads = fromNQuads(
      await toNQuads({
        '@context': { ...PREFIXES, colour: P + 'colour', size: P + 'size' },
        '@id': 'https://repo.metadatacenter.org/template-instances/1',
        Attributes: ['colour', 'size'],
        colour: { '@value': 'blue' },
        size: { '@value': 'large' },
      }),
    );

    expect(statements(quads)).toEqual([
      `NamedNode:https://repo.metadatacenter.org/template-instances/1 ${P}colour Literal:blue`,
      `NamedNode:https://repo.metadatacenter.org/template-instances/1 ${P}size Literal:large`,
    ]);
  });

  it('states nothing for an empty field, and makes a node awaiting its identifier a blank node', async () => {
    const quads = fromNQuads(
      await toNQuads({
        '@context': {
          ...PREFIXES,
          Title: P + 'title',
          Link: { '@id': P + 'link', '@type': '@id' },
          Notes: P + 'notes',
        },
        '@id': null,
        Title: { '@value': null },
        Link: {},
        Notes: [{ '@value': null }, { '@value': 'kept' }],
      }),
    );

    expect(quads).toHaveLength(1);
    expect(quads[0].subject.termType).toBe('BlankNode');
    expect(quads[0].predicate.value).toBe(P + 'notes');
    expect(quads[0].object.value).toBe('kept');
  });

  it('keeps a field whose name JSON-LD would read as an IRI under the IRI its context gives', async () => {
    const quads = fromNQuads(
      await toNQuads({
        '@context': {
          ...PREFIXES,
          'schema:name': { '@type': 'xsd:string' },
          'Date (month/year)': P + 'date',
          'Time: start': P + 'start',
        },
        '@id': 'https://repo.metadatacenter.org/template-instances/1',
        'schema:name': 'a name',
        'Date (month/year)': { '@value': '2026-09', '@type': 'xsd:gYearMonth' },
        'Time: start': { '@value': '10:00:00', '@type': 'xsd:time' },
      }),
    );

    expect(quads.map((q) => q.predicate.value).sort()).toEqual(['http://schema.org/name', P + 'date', P + 'start']);
    expect(quads.some((q) => q.predicate.value.includes('cee-term'))).toBe(false);
  });

  it('refuses a remote context rather than fetching it', async () => {
    await expect(
      toNQuads({
        '@context': 'https://example.org/context.jsonld',
        '@id': 'https://repo.metadatacenter.org/template-instances/1',
      }),
    ).rejects.toThrow();
  });

  it('refuses a value the context gives no IRI, rather than dropping it', async () => {
    await expect(
      toNQuads({
        '@context': { ...PREFIXES },
        '@id': 'https://repo.metadatacenter.org/template-instances/1',
        Unmapped: { '@value': 'lost' },
      }),
    ).rejects.toThrow('"Unmapped" has no property IRI yet');
  });

  it('waits for the save before stating an attribute the user has just named', async () => {
    await expect(
      toNQuads({
        '@context': { ...PREFIXES },
        '@id': null,
        _attribute: ['colour'],
        colour: { '@value': 'blue' },
      }),
    ).rejects.toThrow('"colour" has no property IRI yet, so RDF cannot state its value.');
  });

  it('writes the Turtle with the prefixes the instance declares', async () => {
    const turtle = await toTurtle({
      '@context': { ...PREFIXES, 'schema:isBasedOn': { '@type': '@id' } },
      '@id': 'https://repo.metadatacenter.org/template-instances/1',
      'schema:isBasedOn': 'https://repo.metadatacenter.org/templates/1',
    });

    expect(turtle).toContain('@prefix schema: <http://schema.org/>.');
    expect(turtle).toContain('schema:isBasedOn <https://repo.metadatacenter.org/templates/1>');
  });
});

/**
 * What an instance states, read from its own contexts rather than through the export.
 *
 * Each field value, label, identifier, type and provenance value becomes one predicate and
 * object, with the predicate the key's context gives it. Nested elements contribute their own
 * statements. An attribute-value field's list of names is structure, as the export documents,
 * and empty fields state nothing. The subject is left out: the unit and contract cases above
 * pin the graph's shape, and this is about content.
 */
const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
type Scope = Record<string, unknown>;

const expandCompact = (value: string, scope: Scope): string => {
  const colon = value.indexOf(':');
  const base = colon > 0 ? scope[value.slice(0, colon)] : undefined;
  return typeof base === 'string' && !value.slice(colon + 1).startsWith('//') ? base + value.slice(colon + 1) : value;
};

const predicateOf = (key: string, scope: Scope): string => {
  const entry = scope[key];
  const mapped = typeof entry === 'string' ? entry : (entry as { '@id'?: unknown } | undefined)?.['@id'];
  const iri = expandCompact(typeof mapped === 'string' ? mapped : key, scope);
  return iri.includes(':') ? iri : `UNMAPPED ${key}`;
};

const statedContent = (node: unknown, outer: Scope = {}, out: string[] = []): string[] => {
  if (Array.isArray(node)) {
    node.forEach((item) => statedContent(item, outer, out));
    return out;
  }
  if (node === null || typeof node !== 'object') return out;
  const record = node as Record<string, unknown>;
  const local = record['@context'];
  const scope: Scope = local !== null && typeof local === 'object' ? { ...outer, ...(local as Scope) } : outer;
  for (const [key, value] of Object.entries(record)) {
    if (key === '@context' || key === '@id' || key === '@value' || key === '@language' || value === null) continue;
    if (key === '@type') {
      if (!('@value' in record)) {
        for (const type of [value].flat()) out.push(`${RDF_TYPE} NamedNode:${expandCompact(String(type), scope)}`);
      }
      continue;
    }
    const names = Array.isArray(value) && value.length > 0 && value.every((n) => typeof n === 'string' && n in record);
    if (names) continue;
    const predicate = predicateOf(key, scope);
    const coerced = (scope[key] as { '@type'?: unknown } | undefined)?.['@type'] === '@id';
    for (const item of [value].flat()) {
      if (typeof item === 'string') {
        if (item !== '') out.push(`${predicate} ${coerced ? 'NamedNode' : 'Literal'}:${item}`);
      } else if (item !== null && typeof item === 'object') {
        const field = item as Record<string, unknown>;
        if (Object.hasOwn(field, '@value')) {
          if (field['@value'] !== null && field['@value'] !== '') out.push(`${predicate} Literal:${field['@value']}`);
        } else if (typeof field['@id'] === 'string') {
          out.push(`${predicate} NamedNode:${field['@id']}`);
        }
        statedContent(field, scope, out);
      }
    }
  }
  return out;
};

describe('every corpus instance', () => {
  const paired = ceeSuiteCases().filter((c) => c.template !== null && c.instance !== null);

  const instanceFor = (id: string) => {
    const c = paired.find((candidate) => candidate.id === id)!;
    const driver = new CeeDriver(c.template as object, { instance: c.instance as object });
    const representation = driver.dataContext.templateRepresentation;
    const template = representation instanceof CedarTemplate ? representation.parsed : null;
    return InstanceSerializer.toJson(driver.dataContext.instanceFullData, template);
  };

  const exported: Array<{ id: string; source: ReturnType<typeof instanceFor> }> = [];
  afterAll(() => {
    // Opt-in evidence for the isolated Java/CEE processor comparison. No production data here.
    const output = process.env.CEDAR_RDF_CORPUS_OUTPUT;
    if (output) writeFileSync(output, JSON.stringify(exported, null, 2) + '\n');
  });

  it.each(paired.map((c) => c.id))('case %s converts, and its Turtle states exactly its N-Quads', async (id) => {
    const instance = instanceFor(id);
    exported.push({ id, source: instance });
    const nquads = await canonical(fromNQuads(await toNQuads(instance)));
    const turtle = await canonical(fromTurtle(await toTurtle(instance)));

    expect(turtle).toEqual(nquads);
    // The Turtle is written from the N-Quads, so the comparison above cannot see a value both
    // downloads lose. Every value the instance holds must be stated, under its own predicate.
    const stated = new Set(
      statements(fromNQuads(await toNQuads(instance))).map((line) => line.slice(line.indexOf(' ') + 1)),
    );
    const expected = statedContent(instance);
    expect(expected.length).toBeGreaterThan(0);
    expect(expected.filter((line) => !stated.has(line))).toEqual([]);
  });
});

// Shared authored contract; expected statements are independent of either implementation.
const rdfCases = JSON.parse(readFileSync(new URL('../fixtures/rdf-corpus.json', import.meta.url), 'utf8')) as {
  id: string;
  source: Parameters<typeof toNQuads>[0];
  template?: Parameters<typeof toNQuads>[1];
  expect: string;
  expectedNquads: string;
}[];
describe('independent RDF contract corpus', () => {
  for (const fixture of rdfCases)
    it(fixture.id, async () => {
      const before = JSON.stringify(fixture.source);
      if (fixture.expect === 'reject') {
        await expect(toNQuads(fixture.source, fixture.template)).rejects.toThrow();
        await expect(toTurtle(fixture.source, fixture.template)).rejects.toThrow();
      } else {
        const expected = await canonical(fromNQuads(fixture.expectedNquads));
        expect(await canonical(fromNQuads(await toNQuads(fixture.source, fixture.template)))).toEqual(expected);
        if (fixture.id === 'named-graph')
          await expect(toTurtle(fixture.source, fixture.template)).rejects.toThrow('named graphs');
        else expect(await canonical(fromTurtle(await toTurtle(fixture.source, fixture.template)))).toEqual(expected);
      }
      expect(JSON.stringify(fixture.source)).toEqual(before);
    });
});

describe('the IRIs RDF can state', () => {
  /** An instance whose one field links to `iri`, or names it as its own identifier. */
  const linking = (iri: string) => ({
    '@context': { ...PREFIXES, Link: P + 'link' },
    '@id': 'https://repo.metadatacenter.org/template-instances/1',
    Link: { '@id': iri },
  });
  const linked = async (iri: string) =>
    fromNQuads(await toNQuads(linking(iri))).find((quad) => quad.predicate.value === P + 'link')?.object;

  it.each([
    'https://example.org/a?b=c#d',
    'urn:isbn:0451450523',
    'https://example.org/%41%2f',
    'https://example.org/café',
    'https://example.org/豈ﷰ￯',
    'https://example.org/\u{10000}',
    'https://example.org/\u{e1000}',
    'https://[::1]/x',
    'https://example.org/?q=',
    'https://example.org/?q=\u{f0000}\u{100000}',
  ])('states %s exactly as written', async (iri) => {
    expect(await linked(iri)).toMatchObject({ termType: 'NamedNode', value: iri });
  });

  it.each(['_:b0', '_:a.b', '_:a-b_c'])('states the blank node %s', async (iri) => {
    expect((await linked(iri))?.termType).toBe('BlankNode');
  });

  it.each([
    ['no scheme', 'example.org/a'],
    ['a scheme that starts with a digit', '1http://example.org/a'],
    ['a scheme and nothing after it', 'https:'],
    ['a broken percent escape', 'https://example.org/%4'],
    ['a percent escape that is not hexadecimal', 'https://example.org/%zz'],
    ['two fragments', 'https://example.org/#a#b'],
    ['brackets in the path', 'https://example.org/[x]'],
    ['an authority bracket that is not an IP literal', 'https://[zz]/x'],
    ['a space', 'https://example.org/a b'],
    ['a control character', 'https://example.org/a\u0001'],
    ['the delete character', 'https://example.org/a\u007f'],
    ['an angle bracket', 'https://example.org/a<b'],
    ['a quotation mark', 'https://example.org/a"b'],
    ['a brace', 'https://example.org/a{b'],
    ['a vertical bar', 'https://example.org/a|b'],
    ['a backslash', 'https://example.org/a\\b'],
    ['a caret', 'https://example.org/a^b'],
    ['a backtick', 'https://example.org/a`b'],
    ['a C1 control character', 'https://example.org/a\u0085'],
    ['a noncharacter', 'https://example.org/a﷐'],
    ['a plane-end noncharacter', 'https://example.org/a\u{1fffe}'],
    ['a code point between the character ranges', 'https://example.org/a\u{e0100}'],
    ['a private-use character in the path', 'https://example.org/a'],
    ['a private-use character in the fragment', 'https://example.org/?q#'],
    ['a private-use character after a question mark in the fragment', 'https://example.org/#?'],
    ['a blank node label that starts with a hyphen', '_:-a'],
    ['a blank node label that ends with a dot', '_:a.'],
    ['a blank node label with a space', '_:a b'],
  ])('refuses %s', async (_label, iri) => {
    await expect(toNQuads(linking(iri))).rejects.toThrow();
  });
});

describe('the IRIs RDF can state, at the edges of each character range', () => {
  const linking = (iri: string) => ({
    '@context': { ...PREFIXES, Link: P + 'link' },
    '@id': 'https://repo.metadatacenter.org/template-instances/1',
    Link: { '@id': iri },
  });

  it.each([
    ['the last character before the surrogates', 'https://example.org/\u{d7ff}'],
    ['the last character before the Arabic noncharacters', 'https://example.org/\u{fdcf}'],
    ['the last character of a supplementary plane', 'https://example.org/\u{1fffd}'],
    ['the last character of plane 13', 'https://example.org/\u{dfffd}'],
    ['the last character of plane 14', 'https://example.org/\u{efffd}'],
    ['the last private-use character of the basic plane, in a query', 'https://example.org/?q=\u{f8ff}'],
    ['the last private-use character of plane 15, in a query', 'https://example.org/?q=\u{ffffd}'],
    ['the last private-use character of plane 16, in a query', 'https://example.org/?q=\u{10fffd}'],
  ])('states %s', async (_label, iri) => {
    const quad = fromNQuads(await toNQuads(linking(iri))).find((q) => q.predicate.value === P + 'link');
    expect(quad?.object).toMatchObject({ termType: 'NamedNode', value: iri });
  });

  it.each([
    ['the first C1 control character', 'https://example.org/a\u{80}'],
    ['an opening bracket alone in the path', 'https://example.org/a[b'],
    ['a private-use character of plane 15 in the path', 'https://example.org/a\u{f0000}'],
    ['a noncharacter in a query', 'https://example.org/?q=\u{fdd0}'],
    ['a plane 15 noncharacter in a query', 'https://example.org/?q=\u{ffffe}'],
    ['a plane 16 noncharacter in a query', 'https://example.org/?q=\u{10ffff}'],
  ])('refuses %s', async (_label, iri) => {
    await expect(toNQuads(linking(iri))).rejects.toThrow();
  });
});

describe('annotation export from schema definitions', () => {
  const context = { _annotations: '@nest' };

  it('keeps an anonymous child as one subject and ignores annotation declarations and empty containers', async () => {
    const graph = schemaAnnotationGraph({
      _annotations: {},
      properties: {
        _annotations: { type: 'object' },
        Repeated: {
          type: 'array',
          items: {
            '@context': context,
            _annotations: { 'urn:note': { '@value': 'reviewed' }, 'urn:link': { '@id': 'urn:target' } },
            properties: {
              Field: { '@context': context, '@id': 'urn:field', _annotations: { 'urn:note': { '@value': 'nested' } } },
            },
          },
        },
      },
    });
    const expected = await canonical(
      fromNQuads(
        '_:child <urn:note> "reviewed" .\n_:child <urn:link> <urn:target> .\n<urn:field> <urn:note> "nested" .',
      ),
    );
    expect(await canonical(fromNQuads(await toNQuads(graph)))).toBe(expected);
    expect(await canonical(fromTurtle(await toTurtle(graph)))).toBe(expected);
    expect(schemaAnnotationGraph({ properties: { _annotations: { type: 'object' } } })).toEqual({});
  });

  it('requires a local nesting context and rejects malformed members of a repeated annotation', () => {
    const element = { _annotations: { 'urn:note': { '@value': 'original' } } };
    expect(() => schemaAnnotationGraph({ '@context': context, properties: { Element: element } })).toThrow(/@nest/);
    expect(() =>
      schemaAnnotationGraph({ '@context': context, _annotations: { 'urn:note': [{ '@value': 'ok' }, 'bad'] } }),
    ).toThrow(/absolute @id or string @value/);
  });
});

describe('what an instance must be to convert', () => {
  const ID = 'https://repo.metadatacenter.org/template-instances/1';

  it('refuses a document that is not a JSON object', async () => {
    await expect(toNQuads([{ '@id': ID }] as never)).rejects.toThrow('An instance is a JSON object');
  });

  it('refuses a value JSON cannot state', async () => {
    await expect(toNQuads({ '@context': { ...PREFIXES }, '@id': ID, f: (() => 1) as never })).rejects.toThrow(
      'which JSON cannot state',
    );
  });

  it('states booleans and numbers as the literals JSON-LD gives them', async () => {
    const quads = fromNQuads(
      await toNQuads({
        '@context': { ...PREFIXES, Flag: P + 'flag', Count: P + 'count' },
        '@id': ID,
        Flag: { '@value': true },
        Count: { '@value': 3 },
      }),
    );
    const object = (predicate: string) => quads.find((q) => q.predicate.value === predicate)?.object;
    expect(object(P + 'flag')).toMatchObject({ value: 'true', datatype: { value: XSD + 'boolean' } });
    expect(object(P + 'count')).toMatchObject({ value: '3', datatype: { value: XSD + 'integer' } });
  });

  it.each([
    [1e-8, '1.0E-8'],
    [-1e-7, '-1.0E-7'],
    [-1e21, '-1.0E21'],
    [123.45678901234565, '1.234567890123456E2'],
  ] as const)('retains %s as a double', async (value, expected) => {
    const [quad] = fromNQuads(
      await toNQuads({ '@context': { Count: P + 'count' }, '@id': ID, Count: { '@value': value } }),
    );
    expect(quad.object).toMatchObject({ value: expected, datatype: { value: XSD + 'double' } });
  });

  it('preserves an explicit float datatype on an integral number', async () => {
    const [quad] = fromNQuads(
      await toNQuads({
        '@context': { ...PREFIXES, Count: P + 'count' },
        '@id': ID,
        Count: { '@value': 120, '@type': 'xsd:float' },
      }),
    );
    expect(quad.object).toMatchObject({ value: '120', datatype: { value: XSD + 'float' } });
  });

  it('refuses an explicit null language on a populated string', async () => {
    await expect(
      toNQuads({ '@context': { Title: P + 'title' }, '@id': ID, Title: { '@value': 'text', '@language': null } }),
    ).rejects.toThrow('@language');
  });

  it('states nothing for an empty literal that names a language', async () => {
    expect(
      await toNQuads({
        '@context': { ...PREFIXES, Title: P + 'title' },
        '@id': ID,
        Title: { '@value': null, '@language': 'en' },
      }),
    ).toBe('');
  });

  it('refuses a number whose datatype is not an absolute IRI', async () => {
    await expect(
      toNQuads({
        '@context': { ...PREFIXES, Count: P + 'count' },
        '@id': ID,
        Count: { '@value': 3, '@type': 'count' },
      }),
    ).rejects.toThrow();
  });

  it('refuses a literal with a base direction, which RDF cannot keep', async () => {
    await expect(
      toNQuads({
        '@context': { ...PREFIXES, Title: P + 'title' },
        '@id': ID,
        Title: { '@value': 'a', '@language': 'ar', '@direction': 'rtl' },
      }),
    ).rejects.toThrow('cannot preserve @direction');
  });

  it('refuses a remote context because CEE does not fetch it, not because loading it failed', async () => {
    const reason = 'CEE does not fetch remote JSON-LD contexts; the instance names https://example.org/context.jsonld';
    await expect(toNQuads({ '@context': 'https://example.org/context.jsonld', '@id': ID })).rejects.toThrow(reason);
    await expect(
      toNQuads({ '@context': 'https://example.org/context.jsonld', '@id': ID, 'https://example.org/p': 'v' }),
    ).rejects.toThrow(reason);
    await expect(
      toTurtle({ '@context': 'https://example.org/context.jsonld', '@id': ID, 'https://example.org/p': 'v' }),
    ).rejects.toThrow(reason);
  });
});

describe('an instance that states nothing', () => {
  it('converts to no statements when it holds only its identifier', async () => {
    expect(await toNQuads({ '@context': { ...PREFIXES }, '@id': 'https://repo.metadatacenter.org/i/1' })).toBe('');
    expect(await toNQuads({ '@context': { ...PREFIXES }, '@id': null })).toBe('');
  });

  it('refuses an identifier that is not an IRI even when there is nothing else', async () => {
    await expect(toNQuads({ '@context': { ...PREFIXES }, '@id': 'not an iri' })).rejects.toThrow();
  });
});

describe('the terms a context gives', () => {
  const ID = 'https://repo.metadatacenter.org/template-instances/1';
  const predicates = async (instance: Parameters<typeof toNQuads>[0], schema?: Parameters<typeof toNQuads>[1]) =>
    statements(fromNQuads(await toNQuads(instance, schema))).map((line) => line.split(' ').slice(1).join(' '));

  it('renames a term that is an absolute IRI, though its scheme is a declared prefix', async () => {
    expect(
      await predicates({
        '@context': { https: 'https://example.org/ns/', 'https://example.org/a': P + 'a' },
        '@id': ID,
        'https://example.org/a': { '@value': 'v' },
      }),
    ).toEqual([`${P}a Literal:v`]);
  });

  it('renames a term whose prefix is a term but not a namespace', async () => {
    expect(
      await predicates({
        '@context': { Link: P + 'link', 'Link:start': P + 'start' },
        '@id': ID,
        Link: { '@value': 'l' },
        'Link:start': { '@value': 's' },
      }),
    ).toEqual([`${P}link Literal:l`, `${P}start Literal:s`]);
  });

  it('renames a term whose prefix is an object definition that is not marked as a prefix', async () => {
    expect(
      await predicates({
        '@context': { Link: { '@id': P + 'link' }, 'Link:start': P + 'start' },
        '@id': ID,
        'Link:start': { '@value': 's' },
      }),
    ).toEqual([`${P}start Literal:s`]);
  });

  it('stops renaming a term once a nested context declares its prefix', async () => {
    expect(
      await predicates({
        '@context': { 'ex:a': P + 'outer', Part: P + 'part' },
        '@id': ID,
        Part: {
          '@context': { ex: 'https://example.org/ns/', 'ex:a': 'https://example.org/ns/a' },
          '@id': null,
          'ex:a': { '@value': 'v' },
        },
      }),
    ).toContain('https://example.org/ns/a Literal:v');
  });

  it('forgets every renamed term under a context reset by null', async () => {
    expect(
      await predicates({
        '@context': { 'https://example.org/a': P + 'a', Part: P + 'part' },
        '@id': ID,
        Part: { '@context': null, '@id': null, 'https://example.org/a': { '@value': 'v' } },
      }),
    ).toContain('https://example.org/a Literal:v');
  });

  it('chooses a new name no nested object uses, however deep in a list it sits', async () => {
    expect(
      (
        await predicates({
          '@context': { Items: P + 'items' },
          '@id': ID,
          Items: [
            {
              '@context': { 'cee-term-0': P + 'other', Inner: P + 'inner' },
              '@id': null,
              Inner: {
                '@context': { 'Date (a/b)': P + 'date' },
                '@id': null,
                'cee-term-0': { '@value': 'other' },
                'Date (a/b)': { '@value': 'date' },
              },
            },
          ],
        })
      ).filter((line) => line.endsWith('Literal:other') || line.endsWith('Literal:date')),
    ).toEqual([`${P}date Literal:date`, `${P}other Literal:other`]);
  });

  it('states a list of strings under the vocabulary, though they name sibling keys', async () => {
    expect(
      await predicates({
        '@context': { '@vocab': 'https://example.org/v/' },
        '@id': ID,
        tags: ['note'],
        note: { '@value': 'n' },
      }),
    ).toEqual(['https://example.org/v/note Literal:n', 'https://example.org/v/tags Literal:note']);
  });

  it('states a list of names that are not all keys of the object, and so refuses it unmapped', async () => {
    await expect(
      toNQuads({
        '@context': { colour: P + 'colour' },
        '@id': ID,
        Attributes: ['colour', 'ghost'],
        colour: { '@value': 'blue' },
      }),
    ).rejects.toThrow('"Attributes" has no property IRI yet');
  });

  it('drops the names of an attribute-value field the schema declares as a list, though the field has an IRI', async () => {
    expect(
      await predicates(
        {
          '@context': { Attributes: P + 'group', colour: P + 'colour' },
          '@id': ID,
          Attributes: ['colour'],
          colour: { '@value': 'blue' },
        },
        { properties: { Attributes: { type: 'array', items: { _ui: { inputType: 'attribute-value' } } } } },
      ),
    ).toEqual([`${P}colour Literal:blue`]);
  });
});

describe('the prefixes a Turtle download declares', () => {
  const ID = 'https://repo.metadatacenter.org/template-instances/1';

  it('declares only the context terms that name a namespace and can be written as a prefix', async () => {
    const turtle = await toTurtle({
      '@context': {
        ex: 'https://example.org/ns/',
        Link: P + 'link',
        '1ns': 'https://example.org/one/',
        'my ns': 'https://example.org/two/',
      },
      '@id': ID,
      Link: { '@value': 'l' },
      'ex:a': { '@value': 'a' },
    });
    expect(turtle).toContain('@prefix ex: <https://example.org/ns/>.');
    expect(turtle).not.toContain('@prefix Link:');
    expect(turtle).not.toContain('1ns');
    expect(turtle).not.toContain('my ns');
  });

  it('writes an instance with no context of its own', async () => {
    const turtle = await toTurtle({ '@id': ID, 'https://example.org/p/a': { '@value': 'v' } });
    expect(turtle).toContain('<https://example.org/p/a> "v"');
  });
});
