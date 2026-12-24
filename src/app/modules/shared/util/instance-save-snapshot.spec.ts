import { ModelDrafts } from 'cedar-model-typescript-library';
import { InstanceDataContainer, InstanceDataLinkAtom } from 'cedar-model-typescript-library';
import { captureInstanceSave } from './instance-save-snapshot';
import { CeeJsonObject } from '../../../cee-public-api';

describe('repository identity acknowledgement', () => {
  function fixture() {
    const root = ModelDrafts.create(() => new InstanceDataContainer());
    const first = ModelDrafts.create(() => new InstanceDataContainer());
    const second = ModelDrafts.create(() => new InstanceDataContainer());
    const nested = ModelDrafts.create(() => new InstanceDataContainer());
    first.setValue('Nested', nested);
    const link = InstanceDataLinkAtom.fromParsedNode('https://example.org/link', null);
    first.setValue('Link', link);
    root.setValue('Entries', [first, second]);
    // Every element occurrence carries its `@context`, as a written and a stored one do.
    const metadata: CeeJsonObject = {
      Entries: [
        {
          '@context': {},
          '@id': null,
          Nested: { '@context': {}, '@id': null },
          Link: { '@id': 'https://example.org/link' },
        },
        { '@context': {}, '@id': null },
      ],
    };
    const stored: CeeJsonObject = {
      Entries: [
        {
          '@context': {},
          '@id': 'urn:first',
          Nested: { '@context': {}, '@id': 'urn:nested' },
          Link: { '@id': 'https://example.org/link' },
        },
        { '@context': {}, '@id': 'urn:second' },
      ],
    };
    let current: InstanceDataContainer | null = root;
    let invalidated = 0;
    const snapshot = captureInstanceSave(
      metadata,
      root,
      () => current,
      () => invalidated++,
    );
    return {
      root,
      first,
      second,
      nested,
      link,
      metadata,
      stored,
      snapshot,
      replaceRoot: () => {
        current = ModelDrafts.create(() => new InstanceDataContainer());
      },
      invalidated: () => invalidated,
    };
  }

  it('acknowledges submitted objects after reordering, without giving new entries old IDs', () => {
    const f = fixture();
    const added = ModelDrafts.create(() => new InstanceDataContainer());
    f.root.setValue('Entries', [f.second, added, f.first]);
    f.first.setValue(
      'Later',
      ModelDrafts.create(() => new InstanceDataContainer()),
    );
    const baseline = f.snapshot.acknowledge(f.stored);
    expect(f.snapshot.needsElementIds).toBe(true);
    expect([f.first.id, f.second.id, f.nested.id, added.id]).toEqual(['urn:first', 'urn:second', 'urn:nested', null]);
    expect((f.first.values['Later'] as InstanceDataContainer).id).toBeNull();
    expect(f.first.values['Link']).toBe(f.link);
    expect(baseline).toEqual(f.stored);
    expect(f.metadata['Entries']).toEqual(f.snapshot.metadata['Entries']);
    expect(f.invalidated()).toBe(1);
    expect(() => f.snapshot.acknowledge(f.stored)).toThrow();
  });

  it('does not resurrect a removed occurrence', () => {
    const f = fixture();
    f.root.setValue('Entries', [f.second]);
    f.snapshot.acknowledge(f.stored);
    expect(f.first.id).toBeNull();
    expect(f.nested.id).toBeNull();
    expect(f.second.id).toBe('urn:second');
  });

  it.each([
    {},
    {
      Entries: [
        { '@context': {}, '@id': 'urn:first' },
        { '@context': {}, '@id': 'urn:second' },
      ],
    },
    {
      Entries: [
        { '@context': {}, '@id': 'urn:first', Nested: { '@context': {}, '@id': 'urn:nested' } },
        { '@context': {}, '@id': '' },
      ],
    },
  ])('rejects incomplete identities atomically', (stored) => {
    const f = fixture();
    expect(() => f.snapshot.acknowledge(stored as CeeJsonObject)).toThrow();
    expect([f.first.id, f.second.id, f.nested.id]).toEqual([null, null, null]);
    expect(f.invalidated()).toBe(0);
  });

  it('rejects acknowledgements for a replaced form', () => {
    const f = fixture();
    f.replaceRoot();
    expect(() => f.snapshot.acknowledge(f.stored)).toThrow();
    expect(f.first.id).toBeNull();
  });

  it('does not partially apply identities when serialization omitted a container', () => {
    const f = fixture();
    const snapshot = captureInstanceSave(
      { Entries: [{ '@context': {}, Nested: {} }] },
      f.root,
      () => f.root,
      () => {},
    );
    expect(() => snapshot.acknowledge(f.stored)).toThrow();
    expect([f.first.id, f.second.id, f.nested.id]).toEqual([null, null, null]);
  });

  it('requires existing identities to remain unchanged', () => {
    const f = fixture();
    f.first.id = 'urn:existing';
    const snapshot = captureInstanceSave(
      f.metadata,
      f.root,
      () => f.root,
      () => {},
    );
    expect(() => snapshot.acknowledge(f.stored)).toThrow();
    expect(f.first.id).toBe('urn:existing');
    expect(f.second.id).toBeNull();
  });

  it('asks for element identities while any element lacks one', () => {
    const f = fixture();
    const needs = () =>
      captureInstanceSave(
        f.metadata,
        f.root,
        () => f.root,
        () => {},
      ).needsElementIds;
    f.first.id = 'urn:first';
    f.second.id = 'urn:second';
    expect(needs()).toBe(true);
    f.nested.id = 'urn:nested';
    expect(needs()).toBe(false);
  });

  it('acknowledges a save once, even when it changes no identity', () => {
    const f = fixture();
    f.first.id = 'urn:first';
    f.second.id = 'urn:second';
    f.nested.id = 'urn:nested';
    const invalidate = vi.fn();
    const snapshot = captureInstanceSave(f.metadata, f.root, () => f.root, invalidate);
    expect(snapshot.acknowledge(f.stored)).toEqual(f.stored);
    expect(() => snapshot.acknowledge(f.stored)).toThrow('no longer current');
    expect(invalidate).toHaveBeenCalledOnce();
  });

  it('refuses to overwrite an identity an element gained during the save', () => {
    const f = fixture();
    f.second.id = 'urn:gained';
    expect(() => f.snapshot.acknowledge(f.stored)).toThrow('changed during save');
    expect([f.first.id, f.second.id, f.nested.id]).toEqual([null, 'urn:gained', null]);
    expect(f.invalidated()).toBe(0);
  });

  it.each([
    ['nothing where the elements were', { Entries: null }, 'missing a submitted element'],
    ['text where the elements were', { Entries: 'gone' }, 'missing a submitted element'],
    ['text in place of an element', { Entries: ['gone', 'gone'] }, 'invalid element'],
    ['a list in place of an element', { Entries: [[], []] }, 'invalid element'],
    ['nothing in place of an element', { Entries: [null, null] }, 'invalid element'],
  ])('says what is wrong with a stored instance that has %s', (_case, stored, message) => {
    const f = fixture();
    expect(() => f.snapshot.acknowledge(stored as CeeJsonObject)).toThrow(message);
    expect([f.first.id, f.second.id, f.nested.id]).toEqual([null, null, null]);
  });
});
