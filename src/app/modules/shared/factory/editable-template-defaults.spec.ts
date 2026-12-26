import { describe, expect, it } from 'vitest';
import { CedarBuilders, CedarWriters, JsonNode, Template, YamlSourcePolicy } from 'cedar-model-typescript-library';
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
  const part = element.withChild(field, field.createDeploymentBuilder('Colour').build());
  const template = CedarBuilders.templateBuilder().withSchemaName('Study').withSchemaDescription('Study').build();
  return template
    .withChild(field, field.createDeploymentBuilder('Colour').build())
    .withChild(part, part.createDeploymentBuilder('Part').build());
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

it('reads a default that is an option as the reader does', () => {
  for (const write of [json, yaml])
    expect(defaultsOf(opened(write('radio', 'Green')).stored)).toEqual(['Green', 'Green']);
});
