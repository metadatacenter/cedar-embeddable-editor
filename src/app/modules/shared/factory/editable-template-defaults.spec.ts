import { describe, expect, it } from 'vitest';
import {
  BioportalTermType,
  CedarBuilders,
  CedarWriters,
  ControlledTermBranchBuilder,
  ControlledTermClassBuilder,
  ControlledTermDefaultValueBuilder,
  Iri,
  JsonNode,
  ModelCopies,
  Template,
  YamlSourcePolicy,
} from 'cedar-model-typescript-library';
import { FieldComponent } from '../models/component/field-component.model';
import { MultiElementComponent } from '../models/element/multi-element-component.model';
import { SingleElementComponent } from '../models/element/single-element-component.model';
import { StaticFieldComponent } from '../models/static/static-field-component.model';
import { CedarTemplate } from '../models/template/cedar-template.model';
import { HandlerContext } from '../util/handler-context';
import { selectTemplateParser } from './select-template-parser';

/**
 * A stored choice default that is none of its field's options. The readers refuse one, as Java's do,
 * and the editor still opens the template, keeps the value, and reports it beside the field.
 */
const builders = {
  radio: () => CedarBuilders.radioFieldBuilder().addRadioOption('Red').addRadioOption('Green'),
  checkbox: () => CedarBuilders.checkboxFieldBuilder().addCheckboxOption('Red').addCheckboxOption('Green'),
  'single-choice list': () => CedarBuilders.singleChoiceListFieldBuilder().addListOption('Red').addListOption('Green'),
  'multiple-choice list': () =>
    CedarBuilders.multipleChoiceListFieldBuilder().addListOption('Red').addListOption('Green'),
};

/** A template holding the field on its own and inside an element, with no default stated. */
function holding(kind: keyof typeof builders): Template {
  const field = builders[kind]().withSchemaName('Colour').withSchemaDescription('Colour').build();
  const element = CedarBuilders.templateElementBuilder().withSchemaName('Part').withSchemaDescription('Part').build();
  const part = element.withChild(
    field,
    field.createDeploymentBuilder('Colour').withIri('https://example.org/Colour').build(),
  );
  const template = CedarBuilders.templateBuilder().withSchemaName('Study').withSchemaDescription('Study').build();
  return template
    .withChild(field, field.createDeploymentBuilder('Colour').withIri('https://example.org/Colour').build())
    .withChild(part, part.createDeploymentBuilder('Part').withIri('https://example.org/Part').build());
}

function json(kind: keyof typeof builders, value: string): JsonNode {
  const source = CedarWriters.json().getStrict().getTemplateWriter().getAsJsonNode(holding(kind));
  const document = JSON.parse(JSON.stringify(source));
  const fields = [document.properties.Colour, document.properties.Part.properties.Colour];
  for (const field of fields) (field.items ?? field)._valueConstraints.defaultValue = value;
  return document;
}

function yaml(kind: keyof typeof builders, value: string): JsonNode {
  const text = CedarWriters.yaml().getStrict().getTemplateWriter().getAsYamlString(holding(kind));
  const document = YamlSourcePolicy.parse(text);
  const [field, part] = document['children'] as JsonNode[];
  field['default'] = value;
  (part['children'] as JsonNode[])[0]['default'] = value;
  return document;
}

function opened(source: JsonNode): CedarTemplate {
  const template = new CedarTemplate();
  const messageHandlerService = { error: () => undefined, trace: () => undefined, warn: () => undefined };
  selectTemplateParser(source).parse(source, template, { messageHandlerService } as unknown as HandlerContext);
  return template;
}

/** Every default the stored form of an opened template states. */
function defaultsOf(node: unknown): unknown[] {
  if (!node || typeof node !== 'object') return [];
  const own = Object.entries(node).filter(([key]) => key === 'defaultValue');
  return [...own.map(([, value]) => value), ...Object.values(node).flatMap(defaultsOf)];
}

describe.each(Object.keys(builders) as (keyof typeof builders)[])('a %s default outside its options', (kind) => {
  it.each([
    ['JSON', json],
    ['YAML', yaml],
  ] as const)('opens from %s with the value kept, and leaves the host document alone', (_form, write) => {
    const source = write(kind, 'Yellow');
    const before = JSON.stringify(source);
    const template = opened(source);
    expect(template.children).toHaveLength(2);
    expect(defaultsOf(template.stored)).toEqual(['Yellow', 'Yellow']);
    expect(JSON.stringify(source)).toBe(before);
  });
});

it.each(['radio', 'single-choice list'] as const)(
  'opens YAML whose %s default is not the selected option, with both kept',
  (kind) => {
    const source = yaml(kind, 'Green');
    const [field, part] = source['children'] as JsonNode[];
    for (const choice of [field, (part['children'] as JsonNode[])[0]])
      (choice['values'] as JsonNode[])[0]['selected'] = true;
    const stored = opened(source).stored;
    expect(defaultsOf(stored)).toEqual(['Green', 'Green']);
    expect(JSON.stringify(stored).match(/"label":"Red","selectedByDefault":true/g)).toHaveLength(2);
  },
);

it('reads a default that is an option as the reader does', () => {
  for (const write of [json, yaml])
    expect(defaultsOf(opened(write('radio', 'Green')).stored)).toEqual(['Green', 'Green']);
});

/**
 * Text and numeric rules that contradict each other, or that the default breaks. The strict readers refuse
 * a field that states them. The editor still opens the template with every rule kept.
 */
describe('a field whose rules conflict', () => {
  const YAML_NAMES: Record<string, string> = {
    defaultValue: 'default',
    decimalPlace: 'decimalPlaces',
    numberType: 'datatype',
  };
  const fields = {
    text: () => CedarBuilders.textFieldBuilder(),
    'text area': () => CedarBuilders.textAreaBuilder(),
    numeric: () => CedarBuilders.numericFieldBuilder(),
  };
  type Settings = Record<string, string | number>;

  function documents(kind: keyof typeof fields, settings: Settings): [string, JsonNode][] {
    const field = fields[kind]().withSchemaName('F').withSchemaDescription('F').build();
    const element = CedarBuilders.templateElementBuilder().withSchemaName('P').withSchemaDescription('P').build();
    const part = element.withChild(field, field.createDeploymentBuilder('F').withIri('https://example.org/F').build());
    const template = CedarBuilders.templateBuilder()
      .withSchemaName('T')
      .withSchemaDescription('T')
      .build()
      .withChild(field, field.createDeploymentBuilder('F').withIri('https://example.org/F').build())
      .withChild(part, part.createDeploymentBuilder('P').withIri('https://example.org/P').build());
    const json = JSON.parse(CedarWriters.json().getStrict().getTemplateWriter().getAsJsonString(template));
    for (const node of [json.properties.F, json.properties.P.properties.F])
      Object.assign(node._valueConstraints, settings);
    const yaml = YamlSourcePolicy.parse(
      CedarWriters.yaml().getStrict().getTemplateWriter().getAsYamlString(template),
    ) as unknown as { children: [JsonNode, { children: [JsonNode] }] };
    const named = Object.fromEntries(Object.entries(settings).map(([key, value]) => [YAML_NAMES[key] ?? key, value]));
    for (const node of [yaml.children[0], yaml.children[1].children[0]]) Object.assign(node, named);
    return [
      ['JSON', json],
      ['YAML', yaml as unknown as JsonNode],
    ];
  }

  it.each<[string, keyof typeof fields, Settings]>([
    ['a default shorter than the minimum', 'text', { defaultValue: 'abc', minLength: 5 }],
    ['a default longer than the maximum', 'text area', { defaultValue: 'abc', maxLength: 1 }],
    ['a default the pattern does not match', 'text', { defaultValue: 'abc', regex: '[0-9]+' }],
    ['a pattern that is not one', 'text', { regex: '([' }],
    ['a minimum length above the maximum', 'text', { minLength: 5, maxLength: 2 }],
    ['a negative length', 'text area', { minLength: -1 }],
    ['a default with too many decimal places', 'numeric', { defaultValue: 1.25, decimalPlace: 1 }],
    ['a negative number of decimal places', 'numeric', { decimalPlace: -1 }],
    ['a bound with too many decimal places', 'numeric', { minValue: 1.25, decimalPlace: 1 }],
    ['a bound outside its datatype', 'numeric', { numberType: 'xsd:byte', maxValue: 300 }],
  ])('opens with %s', (_what, kind, settings) => {
    for (const [form, source] of documents(kind, settings)) {
      const before = JSON.stringify(source);
      // The writer states a numeric default as text, which is the form a YAML template takes when it is stored.
      const { defaultValue } = settings;
      const written = form === 'YAML' && defaultValue !== undefined ? { defaultValue: String(defaultValue) } : {};
      const held = { properties: { F: { _valueConstraints: { ...settings, ...written } } } };
      expect(opened(source).stored, form).toMatchObject({
        properties: { ...held.properties, P: held },
      });
      expect(JSON.stringify(source)).toBe(before);
    }
  });

  it.each<[string, Settings]>([
    ['bounds that cross', { minValue: 5, maxValue: 2 }],
    ['decimal places on an integer', { numberType: 'xsd:int', decimalPlace: 2 }],
  ])('is still refused for %s, as it always has been', (_what, settings) => {
    for (const [, source] of documents('numeric', settings)) expect(() => opened(source)).toThrow();
  });

  it('is still refused in YAML for a bound written as text, or a pattern on a field that takes none', () => {
    const inYaml = (kind: keyof typeof fields, settings: Settings) => documents(kind, settings)[1][1];
    expect(() => opened(inYaml('numeric', { minValue: '2' }))).toThrow('minValue');
    expect(() => opened(inYaml('text area', { regex: '[0-9]+' }))).toThrow('regex');
  });
});

/**
 * A JSON template, element or field whose language its reader refuses. The editor still opens the
 * template with the language kept. What shows it drops a tag that is not well formed.
 */
describe('a language the reader refuses', () => {
  type Languages = { template?: string; field?: string; element?: string; inner?: string };
  type Stated = { '@context': JsonNode; items?: Stated; properties: Record<string, Stated> };

  /** A template holding a field and a repeated element with a field, each stating the language given for it. */
  function stating(languages: Languages): JsonNode {
    const field = CedarBuilders.textFieldBuilder().withSchemaName('F').withSchemaDescription('F').build();
    const placed = field.createDeploymentBuilder('F').withIri('https://example.org/F').build();
    const part = CedarBuilders.templateElementBuilder()
      .withSchemaName('P')
      .withSchemaDescription('P')
      .build()
      .withChild(field, placed);
    const template = CedarBuilders.templateBuilder()
      .withSchemaName('T')
      .withSchemaDescription('T')
      .build()
      .withChild(field, placed)
      .withChild(
        part,
        part.createDeploymentBuilder('P').withIri('https://example.org/P').withMultiInstance(true).build(),
      );
    const json = JSON.parse(CedarWriters.json().getStrict().getTemplateWriter().getAsJsonString(template)) as Stated;
    const element = json.properties['P'].items!;
    const artifacts = { template: json, field: json.properties['F'], element, inner: element.properties['F'] };
    for (const [name, language] of Object.entries(languages))
      artifacts[name as keyof Languages]['@context']['@language'] = language;
    return json as unknown as JsonNode;
  }

  /** The language of the template's text, of the element's text, and of the values of each field. */
  function languagesOf(template: CedarTemplate) {
    const [field, element] = template.children as [FieldComponent, MultiElementComponent];
    return {
      template: template.labelInfo.language,
      field: field.basicInfo.valueLanguage,
      element: element.labelInfo.language,
      inner: (element.children[0] as FieldComponent).basicInfo.valueLanguage,
    };
  }

  it('is kept at every level, and the document the caller holds is not changed', () => {
    const languages = { template: 'a b', field: 'not a tag', element: 'c d', inner: '<fr>' };
    const source = stating(languages);
    const before = JSON.stringify(source);
    expect(languagesOf(opened(source))).toEqual(languages);
    expect(JSON.stringify(source)).toBe(before);
  });

  it("does not leave an element's text in the template's language", () => {
    expect(languagesOf(opened(stating({ template: 'fr', element: 'not a tag' }))).element).toBe('not a tag');
    expect(languagesOf(opened(stating({ template: 'fr' }))).element).toBe('fr');
  });

  it('is the only one held back, so any other text is read as the reader reads it', () => {
    const languages = { template: 'en', field: 'english', element: 'de-CH', inner: 'x_y' };
    expect(languagesOf(opened(stating(languages)))).toEqual(languages);
  });
});

/**
 * A prefixed name, such as `schema:name`, where a template states the IRI of a property, a term or a
 * class. The strict readers refuse one, and the editor still shows the form of such a template.
 */
describe('a prefixed name the reader refuses', () => {
  const FULL = 'https://example.org/x/';
  const iri = (name: string) => new Iri(FULL + name);

  /** A template that states an IRI in every position the rule covers, its repeated element's included. */
  function naming(): Template {
    const terms = CedarBuilders.controlledTermFieldBuilder()
      .withSchemaName('Terms')
      .withSchemaDescription('Terms')
      .addClass(
        new ControlledTermClassBuilder()
          .withUri(iri('class'))
          .withSource('DOID')
          .withLabel('Class')
          .withPrefLabel('Class')
          .withType(BioportalTermType.ONTOLOGY_CLASS)
          .build(),
      )
      .addBranch(
        new ControlledTermBranchBuilder()
          .withUri(iri('branch'))
          .withSource('DOID')
          .withAcronym('DOID')
          .withName('Branch')
          .withMaxDepth(0)
          .build(),
      )
      .withDefaultValue(
        new ControlledTermDefaultValueBuilder().withTermUri(iri('default')).withRdfsLabel('Default').build(),
      )
      .build();
    const placed = terms
      .createDeploymentBuilder('Terms')
      .withIri(FULL + 'terms')
      .build();
    const part = ModelCopies.withChanges(
      CedarBuilders.templateElementBuilder().withSchemaName('P').withSchemaDescription('P').build(),
      { instanceTypeSpecifications: [FULL + 'Part'] },
    ).withChild(terms, placed);
    return ModelCopies.withChanges(
      CedarBuilders.templateBuilder().withSchemaName('T').withSchemaDescription('T').build(),
      { instanceTypeSpecifications: [FULL + 'Root', FULL + 'Other'] },
    )
      .withChild(terms, placed)
      .withChild(
        part,
        part
          .createDeploymentBuilder('P')
          .withIri(FULL + 'part')
          .withMultiInstance(true)
          .build(),
      );
  }

  const prefixed = (document: string) => document.replaceAll(FULL, 'ex:');
  const inJson = (template: Template) => CedarWriters.json().getStrict().getTemplateWriter().getAsJsonString(template);
  const inYaml = (template: Template) => CedarWriters.yaml().getStrict().getTemplateWriter().getAsYamlString(template);

  it.each<[string, string, (document: string) => JsonNode]>([
    ['JSON', inJson(naming()), (document) => JSON.parse(document) as JsonNode],
    ['YAML', inYaml(naming()), (document) => YamlSourcePolicy.parse(document)],
  ])('is kept in %s, and the document the caller holds is not changed', (_form, document, parse) => {
    const source = parse(prefixed(document));
    const before = JSON.stringify(source);
    const template = opened(source);
    // The same template as with each IRI in full, and the names in their place.
    const full = opened(parse(document));
    expect(template.stored).toEqual(JSON.parse(prefixed(JSON.stringify(full.stored))));
    expect(JSON.parse(inJson(template.parsed!))).toEqual(JSON.parse(prefixed(inJson(full.parsed!))));
    expect(inJson(template.parsed!)).toContain('ex:default');
    expect(JSON.stringify(source)).toBe(before);
  });
});

/**
 * A static image field whose address is refused by the strict readers (for example a `javascript:`
 * or `data:` URL). The editor still opens the template so the image widget renders its explicit
 * refusal notice rather than failing to open the form.
 */
describe('a static image address the reader refuses', () => {
  const imageField = () =>
    CedarBuilders.imageFieldBuilder()
      .withSchemaName('Photo')
      .withSchemaDescription('Photo')
      .withContent('https://example.org/photo.png')
      .build();

  function templateWithImage(): Template {
    const image = imageField();
    const placed = image.createDeploymentBuilder('Photo').build();
    const part = CedarBuilders.templateElementBuilder()
      .withSchemaName('Part')
      .withSchemaDescription('Part')
      .build()
      .withChild(image, placed);
    return CedarBuilders.templateBuilder()
      .withSchemaName('T')
      .withSchemaDescription('T')
      .build()
      .withChild(image, placed)
      .withChild(part, part.createDeploymentBuilder('Part').withIri('https://example.org/Part').build());
  }

  it.each(['javascript:window.__staticMarkupRan = true', 'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg=='])(
    'keeps %s in JSON and YAML without mutating the input',
    (badUrl) => {
      const jsonDoc = JSON.parse(
        CedarWriters.json().getStrict().getTemplateWriter().getAsJsonString(templateWithImage()),
      ) as JsonNode;
      ((jsonDoc['properties'] as JsonNode)['Photo'] as JsonNode)['_ui'] = { inputType: 'image', _content: badUrl };
      (((jsonDoc['properties'] as JsonNode)['Part'] as JsonNode)['properties'] as JsonNode)['Photo'] = {
        ...((((jsonDoc['properties'] as JsonNode)['Part'] as JsonNode)['properties'] as JsonNode)['Photo'] as JsonNode),
        _ui: { inputType: 'image', _content: badUrl },
      };

      const yamlDoc = YamlSourcePolicy.parse(
        CedarWriters.yaml().getStrict().getTemplateWriter().getAsYamlString(templateWithImage()),
      );
      const [topImage, part] = yamlDoc['children'] as JsonNode[];
      topImage['content'] = badUrl;
      (part['children'] as JsonNode[])[0]['content'] = badUrl;

      for (const source of [jsonDoc, yamlDoc]) {
        const before = JSON.stringify(source);
        const template = opened(source);
        const top = template.children[0] as StaticFieldComponent;
        const nested = (template.children[1] as SingleElementComponent).children[0] as StaticFieldComponent;
        expect(top.contentInfo.content).toBe(badUrl);
        expect(nested.contentInfo.content).toBe(badUrl);
        expect(JSON.stringify(source)).toBe(before);
      }
    },
  );
});
