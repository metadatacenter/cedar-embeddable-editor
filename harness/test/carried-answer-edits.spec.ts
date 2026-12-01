/**
 * What a reader keeps when the template they are filling in is replaced by an edit of it.
 *
 * The suites beside `carried-answers.ts` describe the common edits. These hold the rules
 * those edits leave open: which child continues which when keys and property IRIs move
 * independently, the pager of a list the reader never typed in, entries the reader cleared,
 * selections that repeat or no longer apply, element entries a new minimum adds, and the
 * evidence a copied default keeps. `replace` checks every time that the carrying showed the
 * reader no error a fresh form or their own entry did not already have.
 */
import { describe, expect, it } from 'vitest';
import { ChildSpec, FieldSpec, Reader, templateJson, TemplateOptions } from '@cee/util/carried-answers.testing';

const reading = (children: readonly ChildSpec[]): Reader => new Reader().open(templateJson(children));

const replace = (reader: Reader, children: readonly ChildSpec[], options: TemplateOptions = {}): Reader => {
  const before = new Set(reader.errors());
  const template = templateJson(children, options);
  const fresh = new Set(new Reader().open(template).errors());
  reader.open(template);
  expect(reader.errors().filter((error) => !fresh.has(error) && !before.has(error))).toEqual([]);
  expect(reader.error).not.toHaveBeenCalled();
  return reader;
};

const fresh = (children: readonly ChildSpec[]): Reader => new Reader().open(templateJson(children));

const text = (key: string, more: Partial<FieldSpec> = {}): FieldSpec => ({ kind: 'text', key, ...more });
const list = (key: string, more: Partial<FieldSpec> = {}): FieldSpec => ({ kind: 'text', key, multi: true, ...more });
const numbers = (key: string, more: Partial<FieldSpec> = {}): FieldSpec => ({
  kind: 'numeric',
  key,
  multi: true,
  numberType: 'xsd:int',
  ...more,
});
const iri = (name: string): string => `https://schema.metadatacenter.org/properties/${name}`;

describe('which child continues which', () => {
  it('keeps an element by its key when the author gives it a new property IRI', () => {
    const reader = reading([{ key: 'address', iri: iri('old'), element: [text('city')] }]).type(
      ['address', 'city'],
      'Paris',
    );
    replace(reader, [{ key: 'address', iri: iri('new'), element: [text('city')] }]);
    expect(reader.value(['address', 'city'])).toBe('Paris');
  });

  it('does not let a field whose property IRI moved elsewhere continue under its old key too', () => {
    const reader = reading([text('a', { iri: iri('x') })]).type(['a'], 'one');
    replace(reader, [text('b', { iri: iri('x') }), text('a', { iri: iri('y') })]);
    expect(reader.value(['b'])).toBe('one');
    expect(reader.value(['a'])).toBeNull();
  });

  it('follows a property IRI over a key another field held', () => {
    const reader = reading([text('a', { iri: iri('x') }), text('b', { iri: null })])
      .type(['a'], 'one')
      .type(['b'], 'two');
    replace(reader, [text('b', { iri: iri('x') })]);
    expect(reader.value(['b'])).toBe('one');
  });

  it('does not pair two fields only because neither has a property IRI', () => {
    const reader = reading([text('a', { iri: null })]).type(['a'], 'one');
    replace(reader, [text('b', { iri: null })]);
    expect(reader.value(['b'])).toBeNull();
  });

  it('matches elements by key where they share a property IRI', () => {
    const shared = iri('shared');
    const element = (key: string): ChildSpec => ({ key, iri: shared, element: [text('name')] });
    const reader = reading([element('a'), element('b')])
      .type(['a', 'name'], 'one')
      .type(['b', 'name'], 'two');
    replace(reader, [element('b'), element('a')]);
    expect(reader.value(['a', 'name'])).toBe('one');
    expect(reader.value(['b', 'name'])).toBe('two');
  });
});

describe('a list the reader never typed in', () => {
  it('keeps its pager on the entry the reader turned to', () => {
    const reader = reading([list('tags', { min: 3 })]).turn(['tags'], 2);
    replace(reader, [list('tags', { min: 3 })], { description: 'Edited' });
    expect(reader.cursor(['tags'])).toBe(2);
  });
});

describe('entries the reader cleared', () => {
  it('keeps the first entry with an answer, passing over a default the reader cleared, when a list becomes single', () => {
    const reader = reading([list('tags', { default: 'x' })])
      .type(['tags', 0], null)
      .add(['tags'])
      .type(['tags', 1], 'b');
    expect(reader.values(['tags'])).toEqual([null, 'b']);
    replace(reader, [text('tags', { default: 'x' })]);
    expect(reader.value(['tags'])).toBe('b');
  });

  it('keeps an emptied list empty, since removing its entries was the reader’s answer', () => {
    const reader = reading([list('tags', { default: 'x' })]).remove(['tags']);
    expect(reader.count(['tags'])).toBe(0);
    replace(reader, [list('tags', { default: 'x' })], { description: 'Edited' });
    expect(reader.count(['tags'])).toBe(0);
  });

  it('keeps an answer through two edits, the second changing the field’s default', () => {
    const reader = reading([text('title', { default: 'd' })]).type(['title'], 'mine');
    replace(reader, [text('title', { default: 'd' })], { description: 'Edited' });
    replace(reader, [text('title', { default: 'e' })]);
    expect(reader.value(['title'])).toBe('mine');
  });
});

describe('a value the changed field refuses', () => {
  it('leaves a single field that becomes a list of numbers as a new form holds it', () => {
    const reader = reading([text('count')]).type(['count'], 'abc');
    replace(reader, [numbers('count')]);
    expect(reader.values(['count'])).toEqual([]);
  });

  it('shows the list’s new default where its only entry is refused', () => {
    const reader = reading([text('count')]).type(['count'], 'abc');
    replace(reader, [numbers('count', { default: 7 })]);
    expect(reader.values(['count'])).toEqual(fresh([numbers('count', { default: 7 })]).values(['count']));
    expect(reader.values(['count'])).toEqual(['7']);
  });

  it('does not make a refused entry an answer, so it follows the next default', () => {
    const reader = reading([list('count')])
      .add(['count'], 2)
      .type(['count', 0], 'abc')
      .type(['count', 1], '5');
    replace(reader, [numbers('count')]);
    expect(reader.values(['count'])).toEqual([null, '5']);
    replace(reader, [numbers('count', { default: 7 })]);
    expect(reader.values(['count'])).toEqual(['7', '5']);
  });
});

describe('selections', () => {
  const colours = (more: Partial<FieldSpec> = {}): FieldSpec => ({
    kind: 'checkbox',
    key: 'colours',
    options: ['red', 'green'],
    ...more,
  });

  it('keeps a value the reader gave twice as one selection', () => {
    const reader = reading([list('colours')])
      .add(['colours'], 2)
      .type(['colours', 0], 'red')
      .type(['colours', 1], 'red');
    replace(reader, [colours()]);
    expect(reader.values(['colours'])).toEqual(['red']);
  });

  it('shows the new default selection when none of the reader’s choices is still offered', () => {
    const reader = reading([colours()]).choose(['colours'], ['red']);
    replace(reader, [colours({ options: ['blue', 'green'], selected: ['green'] })]);
    expect(reader.values(['colours'])).toEqual(['green']);
  });

  it('follows a changed default once the reader chose the old default again', () => {
    const reader = reading([colours({ selected: ['red'] })]).choose(['colours'], ['green']);
    replace(reader, [colours({ selected: ['red'] })], { description: 'Edited' });
    reader.choose(['colours'], ['red']);
    replace(reader, [colours({ selected: ['green'] })]);
    expect(reader.values(['colours'])).toEqual(['green']);
  });

  it('keeps a default selection the reader cleared empty', () => {
    const reader = reading([colours({ selected: ['red'] })]).choose(['colours'], []);
    const cleared = reader.values(['colours']);
    expect(cleared).not.toContain('red');
    replace(reader, [colours({ selected: ['red'] })], { description: 'Edited' });
    expect(reader.values(['colours'])).toEqual(cleared);
  });
});

describe('repeating elements', () => {
  const people = (more: { min?: number; multi?: boolean } = {}): ChildSpec[] => [
    { key: 'person', multi: true, ...more, element: [text('name')] },
  ];

  it('gives an element the reader never touched the entries a new minimum asks for', () => {
    const form = (min: number): ChildSpec[] => [text('title'), ...people({ min })];
    const reader = reading(form(1)).type(['title'], 'Ada');
    replace(reader, form(3));
    expect(reader.count(['person'])).toBe(3);
    expect(reader.value(['title'])).toBe('Ada');
  });

  it('fills an element the reader answered up to a new minimum, keeping the answer first', () => {
    const reader = reading(people({ min: 1 })).type(['person', 0, 'name'], 'Ada');
    replace(reader, people({ min: 3 }));
    expect(reader.count(['person'])).toBe(3);
    expect(reader.value(['person', 0, 'name'])).toBe('Ada');
    expect(reader.value(['person', 2, 'name'])).toBeNull();
  });

  it('counts an entry as answered when any entry of a list inside it holds an answer', () => {
    const element = (multi: boolean): ChildSpec[] => [
      { key: 'person', multi, element: [text('name'), list('emails')] },
    ];
    const reader = reading(element(true))
      .add(['person'], 2)
      .add(['person', 0, 'emails'], 2)
      .type(['person', 0, 'emails', 0], 'a@example.org')
      .type(['person', 1, 'name'], 'Grace');
    replace(reader, element(false));
    expect(reader.values(['person', 'emails'])).toEqual(['a@example.org', null]);
    expect(reader.value(['person', 'name'])).toBeNull();
  });

  it('keeps a default a new entry shows, though its own limit refuses it', () => {
    const element = (code: FieldSpec): ChildSpec[] => [
      { key: 'person', multi: true, min: 1, element: [text('name'), code] },
    ];
    const reader = reading(element(text('code', { default: 'abcd', minLength: 3 }))).type(
      ['person', 0, 'name'],
      'Ada',
    );
    replace(reader, element(text('code', { default: 'ab', minLength: 3 })));
    expect(reader.value(['person', 0, 'name'])).toBe('Ada');
    expect(reader.value(['person', 0, 'code'])).toBe('ab');
  });
});

describe('how many entries survive', () => {
  it('cuts a list to a maximum the author lowered', () => {
    const reader = reading([list('tags', { max: 3 })])
      .add(['tags'], 3)
      .type(['tags', 0], 'a')
      .type(['tags', 1], 'b')
      .type(['tags', 2], 'c');
    replace(reader, [list('tags', { max: 2 })]);
    expect(reader.values(['tags'])).toEqual(['a', 'b']);
  });
});

describe('the entry each pager stands on', () => {
  it('moves to the nearest earlier entry, not the last, when the one on screen is dropped', () => {
    const reader = reading([list('tags')])
      .add(['tags'], 4)
      .type(['tags', 0], 'a')
      .type(['tags', 1], 'b')
      .type(['tags', 3], 'd');
    reader.turn(['tags'], 2);
    replace(reader, [list('tags', { max: 3 })]);
    expect(reader.values(['tags'])).toEqual(['a', 'b', 'd']);
    expect(reader.cursor(['tags'])).toBe(1);
  });
});

describe('attributes a reader names', () => {
  it('keeps the property IRI a stored attribute carries', () => {
    const stored = 'https://example.org/properties/colour';
    const reader = reading([{ kind: 'attribute', key: 'extra' }])
      .add(['extra'])
      .attribute(['extra', 0], 'colour', 'red');
    reader.coordinator.state.dataContext.instanceFullData!.dataContainer.setIri('colour', stored);
    replace(reader, [{ kind: 'attribute', key: 'extra' }], { description: 'Edited' });
    expect(reader.value(['colour'])).toBe('red');
    expect(reader.coordinator.state.dataContext.instanceFullData!.dataContainer.iris['colour']).toBe(stored);
  });
});
