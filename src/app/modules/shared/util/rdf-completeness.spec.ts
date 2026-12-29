import type { Quad } from 'n3';
import {
  BioportalTermType,
  CedarBuilders,
  CedarReaders,
  CedarWriters,
  ControlledTermClassBuilder,
  InstanceValidator,
  Iri,
  NumberType,
  TemporalGranularity,
  TemporalType,
  type JsonNode,
  type Template,
} from 'cedar-model-typescript-library';
import { SchemaArtifactValidator } from 'cedar-model-typescript-library/schema';
import { schemaAnnotationGraph, toNQuads, toRdfReady, toTurtle } from './rdf-export';
import { loadRdfRuntime } from './rdf-runtime';

/**
 * Every value an instance can hold reaches RDF, and nothing else does.
 *
 * The template is built with the model library's builders and the instance is read and written by its
 * JSON reader and writer, so the document converted is the one CEE downloads. Both are first judged by
 * the validators the server's verdict is held to. The N-Quads and the Turtle are each compared with
 * one hand-written dataset, quad for quad, with blank nodes matched by canonicalization. A statement
 * the instance does not make, such as one for a static field, an empty field, an attribute name list
 * or a term's provenance, therefore fails the comparison as surely as a missing one.
 */

type Node = Record<string, unknown>;
const record = (value: unknown): Node => value as Node;

type DynamicChild = Parameters<ReturnType<typeof CedarBuilders.templateBuilder>['addChild']>[0] & {
  createDeploymentBuilder(name: string): {
    withIri(iri: string): unknown;
    withMultiInstance?(multi: boolean): unknown;
    withMinItems?(min: number): unknown;
    build(): Parameters<ReturnType<typeof CedarBuilders.templateBuilder>['addChild']>[1];
  };
};

type StaticChild = Parameters<ReturnType<typeof CedarBuilders.templateBuilder>['addChild']>[0] & {
  createDeploymentBuilder(name: string): {
    build(): Parameters<ReturnType<typeof CedarBuilders.templateBuilder>['addChild']>[1];
  };
};

const P = 'https://example.org/properties/';
const XSD = 'http://www.w3.org/2001/XMLSchema#';
const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
const RDFS = 'http://www.w3.org/2000/01/rdf-schema#';
const SKOS = 'http://www.w3.org/2004/02/skos/core#';
const SCHEMA = 'http://schema.org/';
const DOI = 'https://datacite.com/doi';
const COMMENT = `${RDFS}comment`;

const TEMPLATE_ID = 'https://repo.metadatacenter.org/templates/7c0b4d1e-3f2a-4b5c-8d6e-9f0a1b2c3d4e';
const INSTANCE_ID = 'https://repo.metadatacenter.org/template-instances/1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const element = (n: number) =>
  `https://repo.metadatacenter.org/template-element-instances/00000000-0000-4000-8000-00000000000${n}`;
const TYPE_A = 'https://example.org/classes/Study';
const TYPE_B = 'https://example.org/classes/Record';
const TYPE_C = 'https://example.org/classes/Address';
const NEURON = 'http://purl.obolibrary.org/obo/CL_0000540';
const AUTHORITY = {
  ror: 'https://ror.org/00f54p054',
  orcid: 'https://orcid.org/0000-0002-1825-0097',
  pfas: 'https://comptox.epa.gov/dashboard/chemical/details/DTXSID3031864',
  pubmed: 'https://pubmed.ncbi.nlm.nih.gov/12345678',
  rrid: 'https://identifiers.org/RRID:AB_90755',
  grant: 'https://reporter.nih.gov/project-details/10000001',
  doi: 'https://doi.org/10.1234/field',
};

/** A dynamic field's deployment: its name in the instance and the property IRI its value states. */
const deploy = <
  D,
  B extends {
    withIri(iri: string): unknown;
    withMultiInstance?(multi: boolean): unknown;
    withMinItems?(min: number): unknown;
    build(): D;
  },
  F extends { createDeploymentBuilder(name: string): B },
>(
  field: F,
  name: string,
  property: string | null,
  multi = false,
): D => {
  const builder = field.createDeploymentBuilder(name);
  if (property !== null) builder.withIri(P + property);
  if (multi) {
    builder.withMultiInstance?.(true);
    builder.withMinItems?.(0);
  }
  return builder.build();
};

const described = <B extends { withSchemaName(n: string): B; withDescription(d: string): B }>(
  builder: B,
  name: string,
): B => builder.withSchemaName(name).withDescription(`${name} field`);

function buildTemplate(): Template {
  const text = (name: string) => described(CedarBuilders.textFieldBuilder(), name).build();
  const numeric = (name: string, type: NumberType) =>
    described(CedarBuilders.numericFieldBuilder(), name).withNumberType(type).build();
  const temporal = (name: string, type: TemporalType, granularity: TemporalGranularity, zoned: boolean) =>
    described(CedarBuilders.temporalFieldBuilder(), name)
      .withTemporalType(type)
      .withTemporalGranularity(granularity)
      .withTimezoneEnabled(zoned)
      .build();
  const link = (name: string, builder: ReturnType<typeof CedarBuilders.linkFieldBuilder>) =>
    described(builder, name).build();

  const geo = CedarBuilders.templateElementBuilder()
    .withSchemaName('Geo')
    .withDescription('Coordinates')
    .addChild(numeric('Lat', NumberType.DECIMAL), deploy(numeric('Lat', NumberType.DECIMAL), 'Lat', 'lat'))
    .build();
  const extras = described(CedarBuilders.attributeValueFieldBuilder(), 'Extras').build();
  const city = text('City');
  const address = CedarBuilders.templateElementBuilder()
    .withSchemaName('Address')
    .withDescription('An address')
    .addChild(city, deploy(city, 'City', 'city'))
    .addChild(geo, deploy(geo, 'Geo', 'geo'))
    .addChild(extras, deploy(extras, 'Extras', null))
    .build()
    .withChanges({ instanceTypeSpecifications: [TYPE_C] });
  const volume = numeric('Volume', NumberType.DECIMAL);
  const aliquots = CedarBuilders.templateElementBuilder()
    .withSchemaName('Aliquots')
    .withDescription('Aliquots of a sample')
    .addChild(volume, deploy(volume, 'Volume', 'volume'))
    .build();
  const label = text('Label');
  const samples = CedarBuilders.templateElementBuilder()
    .withSchemaName('Samples')
    .withDescription('Samples')
    .addChild(label, deploy(label, 'Label', 'label'))
    .addChild(aliquots, deploy(aliquots, 'Aliquots', 'aliquots', true))
    .build();

  const cell = described(CedarBuilders.controlledTermFieldBuilder(), 'Cell')
    .addClass(
      new ControlledTermClassBuilder()
        .withSource('CL')
        .withUri(new Iri(NEURON))
        .withType(BioportalTermType.ONTOLOGY_CLASS)
        .withPrefLabel('neuron')
        .withLabel('neuron')
        .build(),
    )
    .build();
  const radio = described(CedarBuilders.radioFieldBuilder(), 'Colour')
    .addRadioOption('Red')
    .addRadioOption('Green')
    .build();
  const checkbox = described(CedarBuilders.checkboxFieldBuilder(), 'Toppings')
    .addCheckboxOption('Cheese')
    .addCheckboxOption('Olives')
    .addCheckboxOption('Basil')
    .build();
  const single = described(CedarBuilders.singleChoiceListFieldBuilder(), 'Size')
    .addListOption('Small')
    .addListOption('Large')
    .build();
  const multiple = described(CedarBuilders.multipleChoiceListFieldBuilder(), 'Tags')
    .addListOption('a')
    .addListOption('b')
    .addListOption('c')
    .build();
  const properties = described(CedarBuilders.attributeValueFieldBuilder(), 'Properties').build();

  const dynamic: Array<[DynamicChild, string, string | null, boolean?]> = [
    [text('Text'), 'Text', 'text'],
    [described(CedarBuilders.textAreaBuilder(), 'Notes').build(), 'Notes', 'notes'],
    [numeric('Count', NumberType.INT), 'Count', 'count'],
    [numeric('Ratio', NumberType.DECIMAL), 'Ratio', 'ratio'],
    [numeric('Measure', NumberType.DOUBLE), 'Measure', 'measure'],
    [temporal('Day', TemporalType.DATE, TemporalGranularity.DAY, false), 'Day', 'day'],
    [temporal('Clock', TemporalType.TIME, TemporalGranularity.SECOND, false), 'Clock', 'clock'],
    [temporal('Clock TZ', TemporalType.TIME, TemporalGranularity.SECOND, true), 'Clock TZ', 'clockTz'],
    [temporal('Moment', TemporalType.DATETIME, TemporalGranularity.SECOND, false), 'Moment', 'moment'],
    [temporal('Moment TZ', TemporalType.DATETIME, TemporalGranularity.SECOND, true), 'Moment TZ', 'momentTz'],
    [described(CedarBuilders.durationFieldBuilder(), 'Span').build(), 'Span', 'span'],
    [described(CedarBuilders.booleanFieldBuilder(), 'Yes').build(), 'Yes', 'yes'],
    [described(CedarBuilders.booleanFieldBuilder(), 'No').build(), 'No', 'no'],
    [radio, 'Colour', 'colour'],
    [checkbox, 'Toppings', 'toppings'],
    [single, 'Size', 'size'],
    [multiple, 'Tags', 'tags'],
    [cell, 'Cell', 'cell'],
    [link('Homepage', CedarBuilders.linkFieldBuilder()), 'Homepage', 'homepage'],
    [link('ROR', CedarBuilders.extRorFieldBuilder()), 'ROR', 'ror'],
    [link('ORCID', CedarBuilders.extOrcidFieldBuilder()), 'ORCID', 'orcid'],
    [link('PFAS', CedarBuilders.extPfasFieldBuilder()), 'PFAS', 'pfas'],
    [link('PubMed', CedarBuilders.extPubmedFieldBuilder()), 'PubMed', 'pubmed'],
    [link('RRID', CedarBuilders.extRridFieldBuilder()), 'RRID', 'rrid'],
    [link('Grant', CedarBuilders.extNihGrantIdFieldBuilder()), 'Grant', 'grant'],
    [link('DOI', CedarBuilders.extDoiFieldBuilder()), 'DOI', 'doiField'],
    [text('Date (month/year)'), 'Date (month/year)', 'monthYear'],
    [text('Time: start'), 'Time: start', 'timeStart'],
    [text('Empty text'), 'Empty text', 'emptyText'],
    [link('Empty link', CedarBuilders.linkFieldBuilder()), 'Empty link', 'emptyLink'],
    [properties, 'Properties', null],
    [address, 'Address', 'address'],
    [samples, 'Samples', 'samples', true],
  ];
  const statics: Array<[StaticChild, string]> = [
    [
      described(CedarBuilders.imageFieldBuilder(), 'Picture').withContent('https://example.org/picture.png').build(),
      'Picture',
    ],
    [described(CedarBuilders.youtubeFieldBuilder(), 'Video').withVideoId('dQw4w9WgXcQ').build(), 'Video'],
    [described(CedarBuilders.richTextFieldBuilder(), 'Markup').withContent('<p>Read this.</p>').build(), 'Markup'],
    [described(CedarBuilders.sectionBreakFieldBuilder(), 'Section').build(), 'Section'],
    [described(CedarBuilders.pageBreakFieldBuilder(), 'Page').build(), 'Page'],
  ];
  const builder = CedarBuilders.templateBuilder()
    .withAtId(TEMPLATE_ID)
    .withSchemaName('Completeness')
    .withDescription('Every field type');
  for (const [field, name, property, multi] of dynamic)
    builder.addChild(field, deploy(field, name, property, multi ?? false));
  for (const [field, name] of statics) builder.addChild(field, field.createDeploymentBuilder(name).build());
  return builder.build().withChanges({ instanceTypeSpecifications: [TYPE_A, TYPE_B] });
}

const STATIC_NAMES = ['Picture', 'Video', 'Markup', 'Section', 'Page'];

/** The instance as the server stores it, with a property IRI in @context for every child it fills. */
function storedInstance(): Node {
  const context: Node = {
    rdfs: RDFS,
    xsd: XSD,
    pav: 'http://purl.org/pav/',
    schema: SCHEMA,
    oslc: 'http://open-services.net/ns/core#',
    skos: SKOS,
    'rdfs:label': { '@type': 'xsd:string' },
    'schema:isBasedOn': { '@type': '@id' },
    'schema:name': { '@type': 'xsd:string' },
    'schema:description': { '@type': 'xsd:string' },
    'pav:derivedFrom': { '@type': '@id' },
    'pav:createdOn': { '@type': 'xsd:dateTime' },
    'pav:createdBy': { '@type': '@id' },
    'pav:lastUpdatedOn': { '@type': 'xsd:dateTime' },
    'oslc:modifiedBy': { '@type': '@id' },
    'skos:notation': { '@type': 'xsd:string' },
    _annotations: '@nest',
  };
  const mapped: Array<[string, string]> = [
    ['Text', 'text'],
    ['Notes', 'notes'],
    ['Count', 'count'],
    ['Ratio', 'ratio'],
    ['Measure', 'measure'],
    ['Day', 'day'],
    ['Clock', 'clock'],
    ['Clock TZ', 'clockTz'],
    ['Moment', 'moment'],
    ['Moment TZ', 'momentTz'],
    ['Span', 'span'],
    ['Yes', 'yes'],
    ['No', 'no'],
    ['Colour', 'colour'],
    ['Toppings', 'toppings'],
    ['Size', 'size'],
    ['Tags', 'tags'],
    ['Cell', 'cell'],
    ['Homepage', 'homepage'],
    ['ROR', 'ror'],
    ['ORCID', 'orcid'],
    ['PFAS', 'pfas'],
    ['PubMed', 'pubmed'],
    ['RRID', 'rrid'],
    ['Grant', 'grant'],
    ['DOI', 'doiField'],
    ['Date (month/year)', 'monthYear'],
    ['Time: start', 'timeStart'],
    ['Empty text', 'emptyText'],
    ['Empty link', 'emptyLink'],
    ['Hue', 'hue'],
    ['Weight', 'weight'],
    ['Address', 'address'],
    ['Samples', 'samples'],
  ];
  for (const [name, property] of mapped) context[name] = P + property;
  return {
    '@context': context,
    '@id': INSTANCE_ID,
    '@type': [TYPE_A, TYPE_B],
    'schema:isBasedOn': TEMPLATE_ID,
    'schema:name': 'Complete instance',
    'schema:description': 'Every field filled',
    Text: { '@value': 'Plain text' },
    Notes: { '@value': 'Bonjour', '@language': 'fr' },
    Count: { '@value': '42', '@type': 'xsd:int' },
    Ratio: { '@value': '3.14', '@type': 'xsd:decimal' },
    Measure: { '@value': '150.25', '@type': 'xsd:double' },
    Day: { '@value': '2024-03-12', '@type': 'xsd:date' },
    Clock: { '@value': '10:03:57', '@type': 'xsd:time' },
    'Clock TZ': { '@value': '10:03:57-07:00', '@type': 'xsd:time' },
    Moment: { '@value': '2024-03-12T10:03:57', '@type': 'xsd:dateTime' },
    'Moment TZ': { '@value': '2024-03-12T10:03:57-07:00', '@type': 'xsd:dateTime' },
    Span: { '@value': 'P1Y2M3DT4H', '@type': 'xsd:duration' },
    Yes: { '@value': true, '@type': 'xsd:boolean' },
    No: { '@value': false, '@type': 'xsd:boolean' },
    Colour: { '@value': 'Red' },
    Toppings: [{ '@value': 'Cheese' }, { '@value': 'Olives' }],
    Size: { '@value': 'Large' },
    Tags: [{ '@value': 'a' }, { '@value': 'b' }],
    Cell: {
      '@id': NEURON,
      'rdfs:label': 'neuron',
      'skos:notation': 'CL:0000540',
      sourceSystem: 'bioportal',
      sourceIri: 'https://data.bioontology.org/ontologies/CL',
      version: { id: '2024-01-01' },
    },
    Homepage: { '@id': 'https://example.org/home' },
    ROR: { '@id': AUTHORITY.ror, 'rdfs:label': 'Stanford University' },
    ORCID: { '@id': AUTHORITY.orcid },
    PFAS: { '@id': AUTHORITY.pfas },
    PubMed: { '@id': AUTHORITY.pubmed },
    RRID: { '@id': AUTHORITY.rrid },
    Grant: { '@id': AUTHORITY.grant },
    DOI: { '@id': AUTHORITY.doi },
    'Date (month/year)': { '@value': '03/2024' },
    'Time: start': { '@value': '09:00' },
    'Empty text': { '@value': null },
    'Empty link': {},
    Properties: ['Hue', 'Weight'],
    Hue: { '@value': 'blue' },
    Weight: { '@value': '10 kg' },
    Address: {
      '@context': { City: P + 'city', Geo: P + 'geo', Zip: P + 'zip' },
      '@id': element(1),
      '@type': TYPE_C,
      City: { '@value': 'Palo Alto' },
      Geo: { '@context': { Lat: P + 'lat' }, '@id': element(3), Lat: { '@value': '37.4', '@type': 'xsd:decimal' } },
      Extras: ['Zip'],
      Zip: { '@value': '94305' },
    },
    Samples: [
      {
        '@context': { Label: P + 'label', Aliquots: P + 'aliquots' },
        '@id': element(2),
        Label: { '@value': 'First' },
        Aliquots: [
          {
            '@context': { Volume: P + 'volume' },
            '@id': element(4),
            Volume: { '@value': '1.5', '@type': 'xsd:decimal' },
          },
          {
            '@context': { Volume: P + 'volume' },
            '@id': element(5),
            Volume: { '@value': '2', '@type': 'xsd:decimal' },
          },
        ],
      },
      // An occurrence the server has not yet named, which RDF states as a blank node.
      { '@context': { Label: P + 'label', Aliquots: P + 'aliquots' }, Label: { '@value': 'Second' }, Aliquots: [] },
    ],
    _annotations: {
      [DOI]: { '@id': 'https://doi.org/10.1234/example' },
      [COMMENT]: { '@value': 'A comment' },
    },
  };
}

const iri = (value: string) => `<${value}>`;
const literal = (value: string, type?: string) =>
  type === undefined ? JSON.stringify(value) : `${JSON.stringify(value)}^^<${XSD}${type}>`;
const statement = (subject: string, predicate: string, object: string) => `${subject} <${predicate}> ${object} .`;

/** The dataset the instance states, written out by hand. */
function expectedDataset(): string {
  const root = iri(INSTANCE_ID);
  const on = (predicate: string, object: string) => statement(root, predicate, object);
  const blank = '_:second';
  return [
    on(RDF_TYPE, iri(TYPE_A)),
    on(RDF_TYPE, iri(TYPE_B)),
    on(`${SCHEMA}isBasedOn`, iri(TEMPLATE_ID)),
    on(`${SCHEMA}name`, literal('Complete instance')),
    on(`${SCHEMA}description`, literal('Every field filled')),
    on(DOI, iri('https://doi.org/10.1234/example')),
    on(COMMENT, literal('A comment')),
    on(P + 'text', literal('Plain text')),
    on(P + 'notes', '"Bonjour"@fr'),
    on(P + 'count', literal('42', 'int')),
    on(P + 'ratio', literal('3.14', 'decimal')),
    on(P + 'measure', literal('150.25', 'double')),
    on(P + 'day', literal('2024-03-12', 'date')),
    on(P + 'clock', literal('10:03:57', 'time')),
    on(P + 'clockTz', literal('10:03:57-07:00', 'time')),
    on(P + 'moment', literal('2024-03-12T10:03:57', 'dateTime')),
    on(P + 'momentTz', literal('2024-03-12T10:03:57-07:00', 'dateTime')),
    on(P + 'span', literal('P1Y2M3DT4H', 'duration')),
    on(P + 'yes', literal('true', 'boolean')),
    on(P + 'no', literal('false', 'boolean')),
    on(P + 'colour', literal('Red')),
    on(P + 'toppings', literal('Cheese')),
    on(P + 'toppings', literal('Olives')),
    on(P + 'size', literal('Large')),
    on(P + 'tags', literal('a')),
    on(P + 'tags', literal('b')),
    on(P + 'cell', iri(NEURON)),
    statement(iri(NEURON), `${RDFS}label`, literal('neuron')),
    statement(iri(NEURON), `${SKOS}notation`, literal('CL:0000540')),
    on(P + 'homepage', iri('https://example.org/home')),
    on(P + 'ror', iri(AUTHORITY.ror)),
    statement(iri(AUTHORITY.ror), `${RDFS}label`, literal('Stanford University')),
    on(P + 'orcid', iri(AUTHORITY.orcid)),
    on(P + 'pfas', iri(AUTHORITY.pfas)),
    on(P + 'pubmed', iri(AUTHORITY.pubmed)),
    on(P + 'rrid', iri(AUTHORITY.rrid)),
    on(P + 'grant', iri(AUTHORITY.grant)),
    on(P + 'doiField', iri(AUTHORITY.doi)),
    on(P + 'monthYear', literal('03/2024')),
    on(P + 'timeStart', literal('09:00')),
    on(P + 'hue', literal('blue')),
    on(P + 'weight', literal('10 kg')),
    on(P + 'address', iri(element(1))),
    statement(iri(element(1)), RDF_TYPE, iri(TYPE_C)),
    statement(iri(element(1)), P + 'city', literal('Palo Alto')),
    statement(iri(element(1)), P + 'geo', iri(element(3))),
    statement(iri(element(1)), P + 'zip', literal('94305')),
    statement(iri(element(3)), P + 'lat', literal('37.4', 'decimal')),
    on(P + 'samples', iri(element(2))),
    on(P + 'samples', blank),
    statement(iri(element(2)), P + 'label', literal('First')),
    statement(iri(element(2)), P + 'aliquots', iri(element(4))),
    statement(iri(element(2)), P + 'aliquots', iri(element(5))),
    statement(iri(element(4)), P + 'volume', literal('1.5', 'decimal')),
    statement(iri(element(5)), P + 'volume', literal('2', 'decimal')),
    statement(blank, P + 'label', literal('Second')),
  ].join('\n');
}

const canonical = async (quads: Quad[]): Promise<string[]> => {
  const { jsonld, Writer } = await loadRdfRuntime();
  const writer = new Writer({ format: 'N-Quads' });
  writer.addQuads(quads);
  const nquads = await new Promise<string>((resolve, reject) =>
    writer.end((error, text) =>
      error ? reject(error) : text === undefined ? reject(new Error('No document')) : resolve(text),
    ),
  );
  // @types/jsonld predates the N-Quads input form.
  const canonize = jsonld.canonize as unknown as (
    input: string,
    options: { inputFormat: string; format: string; canonizeOptions: { algorithm: string; maxDeepIterations: number } },
  ) => Promise<string>;
  const text = await canonize(nquads, {
    inputFormat: 'application/n-quads',
    format: 'application/n-quads',
    canonizeOptions: { algorithm: 'RDFC-1.0', maxDeepIterations: 10_000 },
  });
  return text.split('\n').filter((line) => line.length > 0);
};

const parse = async (text: string, format: 'N-Quads' | 'Turtle'): Promise<Quad[]> => {
  const { Parser } = await loadRdfRuntime();
  return new Parser({ format, blankNodePrefix: '' }).parse(text);
};

describe('RDF graph completeness', () => {
  const template = buildTemplate();
  const templateJson = CedarWriters.json().getStrict().getTemplateWriter().getAsJsonNode(template) as JsonNode;
  const reader = CedarReaders.json().getStrict().getTemplateInstanceReader();
  const writer = CedarWriters.json().getStrict().getTemplateInstanceWriter();
  const read = (document: Node) => reader.readFromObject(document as JsonNode).instance;
  /** The instance as CEE writes it for a download. */
  const written = (document: Node = storedInstance()): Node =>
    structuredClone(writer.getAsJsonNode(read(document))) as Node;

  it('builds a template and an instance the validators accept', () => {
    expect(SchemaArtifactValidator.validate(templateJson).findings).toEqual([]);
    const report = InstanceValidator.validateReport(read(storedInstance()), template, templateJson);
    // Whether a term or an authority identifier exists is left to the server, and reported as unchecked.
    expect(report.findings.filter((finding) => finding.category !== 'verification')).toEqual([]);
    expect(report.canSave).toBe(true);
    // The written form is what CEE saves, and the server must store it too.
    expect(InstanceValidator.validateReport(read(written()), template, templateJson).canSave).toBe(true);
  });

  it('states schema annotations on their own subjects without emitting JSON Schema', async () => {
    const context = { _annotations: '@nest' };
    const child = {
      '@id': 'urn:element',
      '@context': context,
      _annotations: { 'urn:link': { '@id': 'urn:target' } },
      properties: {
        Static: { '@id': 'urn:field', '@context': context, _annotations: { 'urn:note': { '@value': 'field' } } },
      },
    };
    const schema = {
      '@id': 'urn:template',
      '@context': { ...context, '@language': 'fr' },
      _annotations: { 'urn:note': { '@value': 'root' } },
      properties: { _annotations: { type: 'object' }, properties: { type: 'array', items: child } },
    };
    const graph = schemaAnnotationGraph(schema);
    const expected = [
      '<urn:element> <urn:link> <urn:target> .',
      '<urn:field> <urn:note> "field" .',
      '<urn:template> <urn:note> "root" .',
    ];
    expect(await canonical(await parse(await toNQuads(graph), 'N-Quads'))).toEqual(expected);
    expect(await canonical(await parse(await toTurtle(graph), 'Turtle'))).toEqual(expected);
    Reflect.deleteProperty(child, '@context');
    expect(() => schemaAnnotationGraph(schema)).toThrow(/must map _annotations to @nest/);
  });

  it('writes the annotations nested, and no static field into the instance', () => {
    const json = written();
    const ctx = record(json['@context']);
    const keys = Object.keys(ctx);
    expect(ctx._annotations).toBe('@nest');
    expect(keys.indexOf('_annotations')).toBe(keys.indexOf('skos:notation') + 1);
    for (const name of STATIC_NAMES) {
      expect(record(templateJson).properties).toHaveProperty([name]);
      expect(json).not.toHaveProperty([name]);
      expect(ctx).not.toHaveProperty([name]);
    }
  });

  it('states exactly the expected quads as N-Quads', async () => {
    const actual = await canonical(await parse(await toNQuads(written() as JsonNode, templateJson), 'N-Quads'));
    expect(actual).toEqual(await canonical(await parse(expectedDataset(), 'N-Quads')));
    expect(actual).toHaveLength(56);
    expect(expectedDataset().split('\n')).toHaveLength(56);
  });

  it('states exactly the same quads as Turtle', async () => {
    const actual = await canonical(await parse(await toTurtle(written() as JsonNode, templateJson), 'Turtle'));
    expect(actual).toEqual(await canonical(await parse(expectedDataset(), 'N-Quads')));
  });

  it("states a term's skos:prefLabel, which a controlled-term field's schema does not declare", async () => {
    // The field the library writes declares rdfs:label and skos:notation only, so the validators refuse
    // a stored value with skos:prefLabel. Its conversion is still exact for an instance that carries one.
    const json = written();
    json.Cell = { ...record(json.Cell), 'skos:prefLabel': 'nerve cell' };
    expect(InstanceValidator.validateReport(read(json), template, templateJson).findings).toContainEqual(
      expect.objectContaining({ code: 'valueShape', path: '/Cell/skos:prefLabel' }),
    );
    const actual = await canonical(await parse(await toNQuads(json as JsonNode, templateJson), 'N-Quads'));
    const expected = `${expectedDataset()}\n${statement(iri(NEURON), `${SKOS}prefLabel`, literal('nerve cell'))}`;
    expect(actual).toEqual(await canonical(await parse(expected, 'N-Quads')));
  });

  it('states nothing for an empty field, an attribute name list or a term provenance key', async () => {
    const nquads = await toNQuads(written() as JsonNode, templateJson);
    for (const absent of [
      'emptyText',
      'emptyLink',
      'Properties',
      'Extras',
      'sourceSystem',
      'sourceIri',
      'version',
      '"Hue"',
      '"Zip"',
    ]) {
      expect(nquads).not.toContain(absent);
    }
  });

  it('adds no @nest mapping of its own', () => {
    const json = written();
    delete record(json['@context'])._annotations;
    expect(() => toRdfReady(json as never)).toThrow(
      'An instance with annotations must map _annotations to @nest in its @context.',
    );
  });

  describe('refuses', () => {
    it('a blank context term even when it maps a populated answer to an IRI', async () => {
      const json = written();
      record(json['@context'])[' '] = P + 'blank';
      json[' '] = { '@value': 'text' };
      await expect(toNQuads(json as JsonNode)).rejects.toThrow('An RDF context term cannot be blank.');
      await expect(toTurtle(json as JsonNode, templateJson)).rejects.toThrow('An RDF context term cannot be blank.');
    });

    it('a child whose property IRI the instance does not map', async () => {
      const json = written();
      delete record(json['@context']).Text;
      await expect(toNQuads(json as JsonNode, templateJson)).rejects.toThrow('"Text" has no property IRI yet');
    });

    it('an attribute named before the save gave it an IRI, at the top and in an element', async () => {
      const top = storedInstance();
      delete record(top['@context']).Weight;
      await expect(toNQuads(written(top) as JsonNode, templateJson)).rejects.toThrow(
        '"Weight" has no property IRI yet',
      );
      const nested = storedInstance();
      delete record(record(nested['Address'])['@context']).Zip;
      await expect(toNQuads(written(nested) as JsonNode, templateJson)).rejects.toThrow(
        '"Zip" has no property IRI yet',
      );
    });

    it('annotations whose @context does not map _annotations to @nest', async () => {
      const stored = storedInstance();
      delete record(stored['@context'])._annotations;
      // The validator refuses the stored document, and the converter refuses it too.
      expect(InstanceValidator.validateReport(read(stored), template, templateJson).findings).toContainEqual(
        expect.objectContaining({ code: 'valueShape', path: '/@context/_annotations' }),
      );
      await expect(toNQuads(stored as JsonNode, templateJson)).rejects.toThrow(/must map _annotations to @nest/);
      for (const nest of ['@id', '@set', null]) {
        const wrong = written();
        record(wrong['@context'])._annotations = nest;
        await expect(toNQuads(wrong as JsonNode, templateJson)).rejects.toThrow(/must map _annotations to @nest/);
      }
    });

    it.each(['note', 'terms/note', 'https://example.org/a b', ''])(
      'the annotation key %j, even where the context maps it',
      async (key) => {
        const json = written();
        json._annotations = { [key]: { '@value': 'A note' } };
        await expect(toNQuads(json as JsonNode, templateJson)).rejects.toThrow('is not an absolute IRI');
        if (key !== '') record(json['@context'])[key] = 'https://example.org/note';
        await expect(toNQuads(json as JsonNode, templateJson)).rejects.toThrow('is not an absolute IRI');
        // The model library refuses to read it at all.
        expect(() => read(json)).toThrow(/An annotation key must be an absolute IRI/);
      },
    );
  });
});
