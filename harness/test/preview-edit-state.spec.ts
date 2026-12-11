import { ModelDrafts } from 'cedar-model-typescript-library';
/**
 * Which parts of a form the user has changed, as the editor tracks it.
 *
 * `PreviewEditState` records, for each node of the working tree, the value it started
 * with and whether the user made it what it is. The history follows the node rather
 * than its position, and none of it reaches the exported instance. These tests drive
 * the class directly with the model's own nodes.
 */
import { describe, expect, it } from 'vitest';
import { InstanceDataContainer, InstanceDataStringAtom } from 'cedar-model-typescript-library';
import { PreviewEditState } from '@cee/util/preview-edit-state';
import type { InstanceNode } from '@cee/models/instance-node.model';

const text = (value: string | null) => new InstanceDataStringAtom(value);
const element = (children: Record<string, InstanceNode>) => {
  const container = ModelDrafts.create(() => new InstanceDataContainer());
  for (const [key, child] of Object.entries(children)) container.setValue(key, child);
  return container;
};

describe('a value the user replaces', () => {
  it('counts as edited once it differs from where it started, and not once it is put back', () => {
    const state = new PreviewEditState();
    const original = text('a');
    state.seed(original);
    expect(state.edited(original)).toBe(false);

    const changed = text('b');
    state.write(original, changed, false);
    expect(state.edited(changed)).toBe(true);

    const restored = text('a');
    state.write(changed, restored, false);
    expect(state.edited(restored)).toBe(false);
  });

  it('counts as edited while it holds unfinished input, even when it equals where it started', () => {
    const state = new PreviewEditState();
    const original = text('a');
    state.seed(original);
    const same = text('a');
    state.write(original, same, true);
    expect(state.edited(same)).toBe(true);
  });

  it("keeps the user's ownership through a normalization, and grants none", () => {
    const state = new PreviewEditState();
    const original = text('a');
    state.seed(original);
    const typed = text('c');
    state.write(original, typed, false);
    const normalizedBack = text('a');
    state.write(typed, normalizedBack, false, true);
    expect(state.edited(normalizedBack)).toBe(true);

    const fresh = text('a');
    state.write(null, fresh, false, true);
    expect(state.edited(fresh)).toBe(false);
  });

  it('takes a value with no history as its own starting point', () => {
    const state = new PreviewEditState();
    const fresh = text('b');
    state.write(null, fresh, false);
    expect(state.edited(fresh)).toBe(false);
    expect(state.edited(text('unseen'))).toBe(false);
  });

  it('compares a list of selections with the list it started as', () => {
    const state = new PreviewEditState();
    const original = [text('a'), text('b')];
    state.seed(original);
    const same = [text('a'), text('b')];
    state.write(original, same, false);
    expect(state.edited(same)).toBe(false);
    const other = [text('b')];
    state.write(same, other, false);
    expect(state.edited(other)).toBe(true);
  });
});

describe('a container', () => {
  it('counts as edited when any value inside it is, at any depth', () => {
    const state = new PreviewEditState();
    const inner = text('a');
    const list = [element({ f: inner })];
    const root = element({ list });
    state.seed(root);
    expect(state.edited(root)).toBe(false);
    state.own(inner);
    expect(state.edited(root)).toBe(true);
  });

  it('counts as edited after an occurrence is added or removed', () => {
    const state = new PreviewEditState();
    const list = [element({ f: text('a') })];
    const root = element({ list });
    state.seed(root);
    state.structure(list);
    expect(state.edited(list)).toBe(true);
    expect(state.edited(root)).toBe(true);
  });

  it('ignores an absent node', () => {
    const state = new PreviewEditState();
    expect(() => state.seed(null)).not.toThrow();
    expect(() => state.write(null, null, true)).not.toThrow();
    expect(() => state.structure(null)).not.toThrow();
    expect(() => state.copy(null, text('a'))).not.toThrow();
    expect(() => state.copy(text('a'), null)).not.toThrow();
  });
});

describe('the position an occurrence started at', () => {
  it('is the index it was seeded at, follows a replacement, and is absent for a new occurrence', () => {
    const state = new PreviewEditState();
    const first = text('a');
    const second = text('b');
    state.seed([first, second]);
    expect(state.slot(first)).toBe(0);
    expect(state.slot(second)).toBe(1);

    const replacement = text('c');
    state.write(second, replacement, false);
    expect(state.slot(replacement)).toBe(1);

    const added = text('d');
    state.seed(added, null);
    expect(state.slot(added)).toBeNull();
    expect(state.slot(text('unseen'))).toBeNull();
  });
});

describe('a copied occurrence', () => {
  it('starts with the history of its source at every depth, and keeps it apart afterwards', () => {
    const state = new PreviewEditState();
    const sourceValue = text('a');
    const sourceListValue = text('x');
    const source = element({ f: sourceValue, list: [sourceListValue] });
    state.seed(source);
    state.own(sourceValue);
    state.own(sourceListValue);

    const copiedValue = text('a');
    const copiedListValue = text('x');
    const copy = element({ f: copiedValue, list: [copiedListValue] });
    state.copy(source, copy);
    expect(state.edited(copiedValue)).toBe(true);
    expect(state.edited(copiedListValue)).toBe(true);

    const untouched = text('a');
    state.seed(untouched);
    state.copy(untouched, copiedValue);
    expect(state.edited(copiedValue)).toBe(false);
    expect(state.edited(sourceValue)).toBe(true);
  });
});

describe('a node carried into a new template', () => {
  it('keeps whether the user made it, and takes the new baseline for later edits', () => {
    const previous = new PreviewEditState();
    const owned = text('a');
    previous.seed([owned]);
    previous.own(owned);
    const list = [text('b')];
    previous.seed(list);
    previous.structure(list);

    const next = new PreviewEditState();
    const carried = text('a');
    next.inherit(previous, owned, carried, text('default'));
    expect(next.edited(carried)).toBe(true);
    expect(next.slot(carried)).toBe(0);

    const carriedList = [text('b')];
    next.inherit(previous, list, carriedList, [text('b')]);
    expect(next.edited(carriedList)).toBe(true);

    const fresh = text('default');
    next.inherit(previous, text('never seen'), fresh, text('default'));
    expect(next.edited(fresh)).toBe(false);
    expect(next.slot(fresh)).toBeNull();
    const edited = text('typed');
    next.write(fresh, edited, false);
    expect(next.edited(edited)).toBe(true);
  });
});
