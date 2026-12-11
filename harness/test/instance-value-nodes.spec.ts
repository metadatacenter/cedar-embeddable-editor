import { ModelDrafts } from 'cedar-model-typescript-library';
/**
 * What CEE shows for a value, which is not the same as what a value is.
 *
 * Every instance node is either a field's value or an element, and CEE asked
 * that question in three places with three different answers: the quality
 * report sniffed `@value`, then `@id`, then `rdfs:label`; the validator checked
 * `@id` and `rdfs:label` independently; and `DataObjectUtil.deleteContext`
 * matched on exact key counts. They agree on the two shapes CEE writes itself
 * and diverge on everything else — which matters, because a host page can
 * inject any valid CEDAR instance, not only one CEE produced.
 *
 * The question now has one answer, from the model library, which decides it
 * while parsing and records it in the node's type — and the library's own suite
 * is where that answer is held. What was here beside these, asserting that
 * `{DocumentKey.atId, 'rdfs:label'}` reads as a value and a container does not, tested the
 * library through a one-line delegation and is gone.
 *
 * What stays is CEE's part: which half of a term a field shows, and whether a
 * term with no label counts as filled. Neither is derivable from the node — the
 * field's own kind decides them — so neither is the library's to answer.
 */
import { describe, expect, it } from 'vitest';
import {
  CedarBuilders,
  ControlledTermOntologyBuilder,
  InstanceDataContainer,
  InstanceDataControlledAtom,
  InstanceDataLabelAtom,
  InstanceDataLinkAtom,
  InstanceDataStringAtom,
  InstanceDataTypedAtom,
  Iri,
} from 'cedar-model-typescript-library';
import type { InstanceNode } from '@cee/models/instance-node.model';
import { FIELD_KINDS, FieldKind } from '../src/axes';
import { buildTemplate } from '../src/generate';
import { CeeDriver } from '../src/driver';
import { emptyNode, instanceWith, linkNode, literalNode, termNode, linkValue, templateIdOf } from '../src/values';
import { InstanceValueNode } from '@cee/util/instance-value-node';
import { valueIsIri } from '@cee/models/ext-auth-categories.model';
import { InputType } from '@cee/models/input-type.model';

/**
 * An instance always names the template it is an instance of; there is no
 * valid CEDAR instance without one. Fixtures that stand in for what a host page
 * injects have to be valid instances too.
 */
const INSTANCE_IRI = 'https://example.org/i/1';

const CONTROLLED: FieldKind = {
  key: 'ct',
  inputType: 'controlled',
  make: () => CedarBuilders.controlledTermFieldBuilder(),
  isStatic: false,
  write: 'controlled',
  sample: 'Term',
  configure: (b: unknown) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (b as any).addOntology(
      new ControlledTermOntologyBuilder()
        .withAcronym('MESH')
        .withName('Medical Subject Headings')
        .withUri(new Iri('https://data.bioontology.org/ontologies/MESH'))
        .build(),
    ),
};

const LINK: FieldKind = {
  key: 'link',
  inputType: 'link',
  make: () => CedarBuilders.linkFieldBuilder(),
  isStatic: false,
  write: 'value',
  sample: 'https://example.org/resource',
};

/**
 * The node still arrives the way a host sends one — as JSON, read into the tree
 * by the deserializer — and only the last step changed. The answer used to be
 * read back out of the report's value tree, and that tree is gone: it was CEE's
 * working view of the instance the host had itself supplied. So the atom is
 * taken from the tree and asked directly, which is the same call the report
 * makes — `extractPlainValue` is `plainValue` under the same `valueIsIri` gate —
 * and the requirement test below holds the report to it at the level someone
 * would notice.
 */
describe('what CEE reads a node as', () => {
  const reportValue = (kind: FieldKind, node: InstanceNode) => {
    const template = buildTemplate({ name: `ivn_${kind.key}`, children: [{ kind, name: 'f' }] });
    const driver = new CeeDriver(template, {
      // Only `_f` is written by hand: the node under test is supplied by the caller,
      // including shapes the library would not write.
      instance: { ...instanceWith(templateIdOf(template), {}, INSTANCE_IRI), _f: node },
    });
    const stored = driver.extract.values['_f'] ?? null;
    return InstanceValueNode.plainValue(stored, valueIsIri(kind.inputType as InputType));
  };

  it('reads a controlled term by its label', () => {
    expect(reportValue(CONTROLLED, termNode('https://x/1', 'One'))).toBe('One');
  });

  /**
   * The template is what settles this one. `{@id, rdfs:label}` is a term to be
   * shown by its label on a controlled field and a resource to be shown by its
   * IRI on a link, and the instance carries nothing that distinguishes them.
   */
  it('reads a link by its IRI even when a label came with it', () => {
    expect(reportValue(LINK, termNode('https://x/1', 'One'))).toBe('https://x/1');
  });

  /**
   * BEHAVIOUR CHANGE: a controlled term with no label used to read as empty —
   * the report looked up `rdfs:label`, found nothing, and returned null, so a
   * required field holding a perfectly good IRI could never be satisfied. It
   * now reads as that IRI. Nine such nodes exist across the 21 corpus
   * instances against 45 carrying labels, so this is not a hypothetical shape.
   */
  it('reads a labelless controlled term by its IRI rather than as empty', () => {
    expect(reportValue(CONTROLLED, linkNode('https://x/1'))).toBe('https://x/1');
  });

  it('reads a literal by its value', () => {
    expect(reportValue(LINK, literalNode('plain'))).toBe('plain');
  });

  /**
   * `emptyNode()` rather than an IRI of `''`, which is what this used to pass.
   * An IRI-valued field with nothing in it is written `{}`; the library refuses
   * to build the other shape, so nothing can produce it and no test should
   * describe CEE's behaviour on it.
   */
  it('reads an empty value as nothing', () => {
    expect(reportValue(CONTROLLED, emptyNode())).toBeNull();
    expect(reportValue(LINK, literalNode(''))).toBeNull();
  });

  it('distinguishes an unfilled slot from values a read-only field must preserve', () => {
    expect(InstanceValueNode.holdsValue(InstanceValueNode.emptySlot(true))).toBe(false);
    expect(InstanceValueNode.holdsValue(InstanceValueNode.literalValue(''))).toBe(false);
    expect(InstanceValueNode.holdsValue(InstanceValueNode.literalValue('0'))).toBe(true);
    expect(InstanceValueNode.holdsValue(InstanceValueNode.iriValue('https://x/1'))).toBe(true);
    expect(InstanceValueNode.holdsValue(InstanceValueNode.iriValue('https://x/1', 'One'))).toBe(true);
  });
});

describe('a labelless controlled term satisfies a requirement', () => {
  /**
   * The consequence of the change above, at the level someone would notice:
   * the instance is reported valid instead of permanently invalid.
   */
  it('counts as filled', () => {
    const template = buildTemplate({
      name: 'ivn_req',
      children: [{ kind: CONTROLLED, name: 'f', required: true }],
    });
    const driver = new CeeDriver(template, {
      instance: instanceWith(templateIdOf(template), { _f: linkValue('https://x/1') }, INSTANCE_IRI),
    });
    driver.handlerContext.buildQualityReport();

    expect(driver.qualityReport.requiredFieldValueCount).toBe(1);
    expect(driver.qualityReport.nonNullRequiredFieldValueCount).toBe(1);
  });
});

/**
 * The language a text value is tagged with, which a read-only form marks on the value it shows.
 *
 * The tag arrives as JSON-LD's `@language` and is the reader's to keep. These hold CEE's part:
 * only plain text carries one, and a list shows one only where every entry agrees.
 */
describe('the language a text value carries', () => {
  const TEXT = FIELD_KINDS.find((kind) => kind.key === 'text')!;

  const read = (node: unknown): InstanceNode | null => {
    const template = buildTemplate({ name: 'ivn_language', children: [{ kind: TEXT, name: 'f' }] });
    const driver = new CeeDriver(template, {
      instance: { ...instanceWith(templateIdOf(template), {}, INSTANCE_IRI), _f: node },
    });
    return driver.extract.values['_f'] ?? null;
  };

  it('is read from a tagged text literal, and is absent from an untagged one', () => {
    expect(InstanceValueNode.language(read({ '@value': 'Guten Tag', '@language': 'de' }))).toBe('de');
    expect(InstanceValueNode.language(read(literalNode('Hello')))).toBeNull();
  });

  it('is never read from a typed literal, an IRI or nothing', () => {
    expect(InstanceValueNode.language(read(literalNode('3', 'xsd:int')))).toBeNull();
    expect(InstanceValueNode.language(read(linkNode('https://x/1')))).toBeNull();
    expect(InstanceValueNode.language(null)).toBeNull();
  });

  it('is shared by a list only where every entry carries the same one', () => {
    const german = read({ '@value': 'eins', '@language': 'de' });
    const french = read({ '@value': 'un', '@language': 'fr' });
    const untagged = read(literalNode('one'));
    expect(InstanceValueNode.sharedLanguage([german, read({ '@value': 'zwei', '@language': 'de' })])).toBe('de');
    expect(InstanceValueNode.sharedLanguage([german, french])).toBeNull();
    expect(InstanceValueNode.sharedLanguage([german, untagged])).toBeNull();
    expect(InstanceValueNode.sharedLanguage([])).toBeNull();
  });
});

describe('what a node holds, asked of the node alone', () => {
  it('treats an element and a list as holders of values rather than values', () => {
    expect(InstanceValueNode.isValue(ModelDrafts.create(() => new InstanceDataContainer()))).toBe(false);
    expect(InstanceValueNode.isValue([])).toBe(false);
    expect(InstanceValueNode.isValue(new InstanceDataStringAtom('x'))).toBe(true);
  });

  it('reads no IRI from an element, even one that carries its own identifier', () => {
    const element = ModelDrafts.create(() => new InstanceDataContainer());
    element.id = 'https://example.org/element/1';
    expect(InstanceValueNode.iri(element)).toBeUndefined();
  });

  it('reads no label from a typed literal that carries one', () => {
    expect(InstanceValueNode.label(new InstanceDataTypedAtom('3', 'xsd:int', 'three'))).toBeUndefined();
  });

  it('counts a list as holding a value when any occurrence holds one', () => {
    expect(InstanceValueNode.holdsValue([new InstanceDataStringAtom(null), new InstanceDataStringAtom('x')])).toBe(
      true,
    );
    expect(InstanceValueNode.holdsValue([new InstanceDataStringAtom(null), new InstanceDataStringAtom('')])).toBe(
      false,
    );
    expect(InstanceValueNode.holdsValue([])).toBe(false);
  });

  it('does not count a null literal as a value', () => {
    expect(InstanceValueNode.holdsValue(new InstanceDataStringAtom(null))).toBe(false);
    expect(InstanceValueNode.holdsValue(new InstanceDataTypedAtom(null, 'xsd:int'))).toBe(false);
  });

  it('reads a lone label as text for a field whose value is not its IRI, and as nothing otherwise', () => {
    const label = new InstanceDataLabelAtom('Homo sapiens');
    expect(InstanceValueNode.plainValue(label, false)).toBe('Homo sapiens');
    expect(InstanceValueNode.plainValue(label, true)).toBeNull();
    expect(InstanceValueNode.plainValue(new InstanceDataLabelAtom(''), false)).toBeNull();
  });

  it('builds a link, not a controlled term, for an IRI with no label', () => {
    for (const label of [undefined, null, '']) {
      const node = InstanceValueNode.iriValue('https://example.org/t/1', label);
      expect(node, String(label)).toBeInstanceOf(InstanceDataLinkAtom);
    }
    expect(InstanceValueNode.iriValue('https://example.org/t/1', 'Term')).toBeInstanceOf(InstanceDataControlledAtom);
  });
});
