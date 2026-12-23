/**
 * How many values `ModelLibraryInstanceReader` reports for each slot of an instance.
 *
 * The pager is built from these counts, so a slot that is missing here has no page and a
 * wrong count shows the wrong number of them.
 */
import { describe, expect, it } from 'vitest';
import {
  InstanceDataAttributeValueField,
  InstanceDataContainer,
  InstanceDataEmptyNode,
  InstanceDataLinkAtom,
  InstanceDataStringAtom,
  ModelDrafts,
} from 'cedar-model-typescript-library';
import { ModelLibraryInstanceReader } from '@cee/handler/model-library-instance-reader';

const element = (children: Record<string, unknown> = {}) => {
  const container = ModelDrafts.create(() => new InstanceDataContainer());
  for (const [name, value] of Object.entries(children)) container.setValue(name, value as never);
  return container;
};
const text = (value: string) => new InstanceDataStringAtom(value);

/** Every count reported, in the order it was reported. */
const counts = (instance: InstanceDataContainer) => {
  const reported: [string, number][] = [];
  new ModelLibraryInstanceReader().read(instance, (path, count) => reported.push([path.join('/'), count]));
  return reported;
};

describe('the counts an instance reports', () => {
  it('is one for a value of any kind, and none for a slot with nothing in it', () => {
    expect(
      counts(
        element({
          title: text('A'),
          site: new InstanceDataLinkAtom('https://example.org/1'),
          absent: new InstanceDataEmptyNode(),
        }),
      ),
    ).toEqual([
      ['title', 1],
      ['site', 1],
      ['absent', 0],
    ]);
  });

  it('is the length of a list, which for an empty one is none', () => {
    expect(counts(element({ names: [text('A'), text('B')], none: [] }))).toEqual([
      ['names', 2],
      ['none', 0],
    ]);
  });

  it('names the occurrence each nested value is in, and gives a single element no count of its own', () => {
    expect(
      counts(
        element({
          authors: [element({ name: text('A') }), element({ name: text('B') })],
          address: element({ city: text('C') }),
        }),
      ),
    ).toEqual([
      ['authors', 2],
      ['authors/@#index[0]#@/name', 1],
      ['authors/@#index[1]#@/name', 1],
      ['address/@#index[0]#@/city', 1],
    ]);
  });

  it('counts the names of an attribute-value field, and each attribute beside the field', () => {
    const attributes = ModelDrafts.create(() => new InstanceDataAttributeValueField('extra'));
    attributes.values['colour'] = text('red');
    attributes.values['size'] = text('large');
    expect(counts(element({ group: element({ extra: attributes }) }))).toEqual([
      ['group/@#index[0]#@/extra', 2],
      ['group/@#index[0]#@/colour', 1],
      ['group/@#index[0]#@/size', 1],
    ]);
  });
});
