import { ModelDrafts } from 'cedar-model-typescript-library';
/**
 * Where `DataObjectDataValueHandler` puts a value, and what it does where there is no place.
 *
 * The value and attribute suites write through a form built from a template, which always
 * has a slot ready for each widget. These build the tree by hand, so they can also ask about
 * the places a form never offers: a list with no entries, an element with no occurrence, an
 * attribute name that two slots share, and an attribute field nested beside other fields.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  InstanceDataAttributeValueFieldName,
  InstanceDataContainer,
  TemplateInstance,
} from 'cedar-model-typescript-library';
import { DataObjectDataValueHandler } from '@cee/handler/data-object-data-value.handler';
import { MultiInstanceObjectHandler } from '@cee/handler/multi-instance-object.handler';
import { CedarComponent } from '@cee/models/component/cedar-component.model';
import { AbstractElementComponent } from '@cee/models/element/abstract-element-component.model';
import { MultiElementComponent } from '@cee/models/element/multi-element-component.model';
import { SingleElementComponent } from '@cee/models/element/single-element-component.model';
import { MultiFieldComponent } from '@cee/models/field/multi-field-component.model';
import { SingleFieldComponent } from '@cee/models/field/single-field-component.model';
import { InputType } from '@cee/models/input-type.model';
import { childOf, InstanceNode } from '@cee/models/instance-node.model';
import { StaticFieldComponent } from '@cee/models/static/static-field-component.model';
import { CedarTemplate } from '@cee/models/template/cedar-template.model';
import { MessageHandlerService } from '@cee/service/message-handler.service';
import { DataContext } from '@cee/util/data-context';
import { InstanceValueNode } from '@cee/util/instance-value-node';
import { JsonTemplateInstanceWriter } from 'cedar-model-typescript-library';

const field = <T extends SingleFieldComponent | MultiFieldComponent>(
  component: T,
  path: string[],
  inputType: string,
): T => {
  component.name = path[path.length - 1];
  component.path = path;
  component.basicInfo.inputType = inputType;
  return component;
};

const element = <T extends AbstractElementComponent>(component: T, path: string[], children: CedarComponent[]): T => {
  component.name = path[path.length - 1];
  component.path = path;
  component.children = children;
  return component;
};

/** A handler writing into `root` through `template`, with every error it reports recorded. */
const rig = (template: CedarTemplate, root: InstanceDataContainer) => {
  const dataContext = new DataContext();
  dataContext.templateRepresentation = template;
  dataContext.instanceFullData = { dataContainer: root } as unknown as TemplateInstance;
  const multi = new MultiInstanceObjectHandler();
  multi.setInstanceResolver((path) =>
    path.reduce<InstanceNode | null>((node, step) => childOf(node, step), root as InstanceNode),
  );
  multi.buildNewOrFromMetadata(template, root);
  const messages = new MessageHandlerService();
  const error = vi.spyOn(messages, 'error').mockImplementation(() => undefined);
  return { handler: new DataObjectDataValueHandler(messages), dataContext, multi, error };
};

const templateOf = (...children: CedarComponent[]): CedarTemplate => {
  const template = new CedarTemplate();
  template.children = children;
  return template;
};

const written = (node: InstanceNode | undefined): unknown =>
  node === undefined ? undefined : JsonTemplateInstanceWriter.writeValueNode(node);

describe('an emptied value', () => {
  it('leaves an IRI-valued field an empty IRI slot rather than a literal', () => {
    const link = field(new SingleFieldComponent(), ['homepage'], InputType.link);
    const root = ModelDrafts.create(() => new InstanceDataContainer());
    root.setValue('homepage', InstanceValueNode.iriValue('https://example.org/'));
    const { handler, dataContext, multi } = rig(templateOf(link), root);

    handler.changeValue(dataContext, link, multi, null);

    expect(written(root.values['homepage'])).toEqual(written(InstanceValueNode.emptySlot(true)));
    expect(written(root.values['homepage'])).not.toEqual(written(InstanceValueNode.emptySlot(false)));
  });

  it('leaves a controlled term an empty IRI slot once its term is removed', () => {
    const term = field(new SingleFieldComponent(), ['disease'], InputType.controlled);
    const root = ModelDrafts.create(() => new InstanceDataContainer());
    root.setValue('disease', InstanceValueNode.iriValue('https://example.org/t/1', 'Term'));
    const { handler, dataContext, multi } = rig(templateOf(term), root);

    handler.changeControlledValue(dataContext, term, multi, null, null);

    expect(written(root.values['disease'])).toEqual(written(InstanceValueNode.emptySlot(true)));
  });

  it('records an attribute value emptied by deleting its text as no value', () => {
    const extras = field(new MultiFieldComponent(), ['extras'], InputType.attributeValue);
    const root = ModelDrafts.create(() => new InstanceDataContainer());
    root.setValue('extras', [new InstanceDataAttributeValueFieldName('colour')]);
    root.setValue('colour', InstanceValueNode.literalValue('blue'));
    const { handler, dataContext, multi } = rig(templateOf(extras), root);

    expect(handler.changeAttributeValue(dataContext, extras, multi, 'colour', '')).toBeNull();

    expect(InstanceValueNode.literal(root.values['colour'])).toBeNull();
  });
});

describe('a place the form never offers', () => {
  it('reports a value for a list with no entries rather than adding one', () => {
    const tags = field(new MultiFieldComponent(), ['tags'], InputType.text);
    const root = ModelDrafts.create(() => new InstanceDataContainer());
    root.setValue('tags', []);
    const { handler, dataContext, multi, error } = rig(templateOf(tags), root);

    handler.changeValue(dataContext, tags, multi, 'a');

    expect(root.values['tags']).toEqual([]);
    expect(error).toHaveBeenCalledWith('No place to put a value at: tags');
  });

  it('reports a value for an element with no occurrence rather than failing', () => {
    const name = field(new SingleFieldComponent(), ['people', 'name'], InputType.text);
    const people = element(new MultiElementComponent(), ['people'], [name]);
    const root = ModelDrafts.create(() => new InstanceDataContainer());
    root.setValue('people', []);
    const { handler, dataContext, multi, error } = rig(templateOf(people), root);

    expect(() => handler.changeValue(dataContext, name, multi, 'Ada')).not.toThrow();

    expect(root.values['people']).toEqual([]);
    expect(error).toHaveBeenCalledWith('No place to put a value at: people > name');
  });

  it('names nothing for an attribute field that holds no list of names', () => {
    const extras = field(new MultiFieldComponent(), ['extras'], InputType.attributeValue);
    const root = ModelDrafts.create(() => new InstanceDataContainer());
    root.setValue('extras', InstanceValueNode.literalValue('stray'));
    const { handler, dataContext, multi } = rig(templateOf(extras), root);

    expect(handler.changeAttributeValue(dataContext, extras, multi, 'colour', 'blue')).toBeNull();

    expect(root.hasValue('colour')).toBe(false);
  });
});

describe('an attribute name two slots share', () => {
  const shared = () => {
    const extras = field(new MultiFieldComponent(), ['extras'], InputType.attributeValue);
    const root = ModelDrafts.create(() => new InstanceDataContainer());
    root.setValue('extras', [
      new InstanceDataAttributeValueFieldName('colour'),
      new InstanceDataAttributeValueFieldName('colour'),
    ]);
    root.setValue('colour', InstanceValueNode.literalValue('blue'));
    return { extras, root, ...rig(templateOf(extras), root) };
  };

  it('keeps the value while another slot still names it, when one slot’s name is cleared', () => {
    const { extras, root, handler, dataContext, multi } = shared();

    handler.changeAttributeValue(dataContext, extras, multi, null, null);

    expect(InstanceValueNode.literal(root.values['colour'])).toBe('blue');
  });

  it('keeps the value while another slot still names it, when one slot is renamed', () => {
    const { extras, root, handler, dataContext, multi } = shared();

    expect(handler.changeAttributeValue(dataContext, extras, multi, 'hue', 'red')).toBeNull();

    expect(InstanceValueNode.literal(root.values['colour'])).toBe('blue');
    expect(InstanceValueNode.literal(root.values['hue'])).toBe('red');
  });
});

describe('the names an attribute may not take', () => {
  const nested = () => {
    const extras = field(new MultiFieldComponent(), ['person', 'extras'], InputType.attributeValue);
    const name = field(new SingleFieldComponent(), ['person', 'name'], InputType.text);
    const heading = new StaticFieldComponent();
    heading.name = 'heading';
    heading.path = ['person', 'heading'];
    const person = element(new SingleElementComponent(), ['person'], [name, heading, extras]);
    const title = field(new SingleFieldComponent(), ['title'], InputType.text);
    const occurrence = ModelDrafts.create(() => new InstanceDataContainer());
    occurrence.setValue('extras', [new InstanceDataAttributeValueFieldName('')]);
    const root = ModelDrafts.create(() => new InstanceDataContainer());
    root.setValue('person', occurrence);
    return { extras, occurrence, ...rig(templateOf(person, title), root) };
  };

  it('refuses the name of a field beside it, though the instance omits that field', () => {
    const { extras, occurrence, handler, dataContext, multi } = nested();

    expect(handler.changeAttributeValue(dataContext, extras, multi, 'name', 'x')).toMatchObject({
      key: 'Validation.Attribute.NameInUse',
    });
    expect(occurrence.hasValue('name')).toBe(false);
  });

  it('takes the name of a field elsewhere in the template', () => {
    const { extras, occurrence, handler, dataContext, multi } = nested();

    expect(handler.changeAttributeValue(dataContext, extras, multi, 'title', 'x')).toBeNull();
    expect(InstanceValueNode.literal(occurrence.values['title'])).toBe('x');
  });

  it('takes the name of static content beside it, which the instance never holds', () => {
    const { extras, occurrence, handler, dataContext, multi } = nested();

    expect(handler.changeAttributeValue(dataContext, extras, multi, 'heading', 'x')).toBeNull();
    expect(InstanceValueNode.literal(occurrence.values['heading'])).toBe('x');
  });
});
