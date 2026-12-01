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
import { toNQuads, toTurtle } from '@cee/util/rdf-export';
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
