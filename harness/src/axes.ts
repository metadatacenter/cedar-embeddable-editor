/**
 * The axes CEE's template parser actually branches on.
 *
 * This file is the reason the harness is generative rather than a corpus. A
 * pile of real-world templates has *unknown* coverage; an enumeration of the
 * decision space has coverage you can point at. Every entry below maps to a
 * concrete branch in `TemplateRepresentationFactory.wrap()` or one of the
 * handlers, cited inline.
 *
 * When CEE grows a new input type, `test/coverage.spec.ts` fails until this
 * list and the library's builder facade both catch up.
 */
import {
  CedarBuilders,
  ControlledTermOntologyBuilder,
  Iri,
  TemporalGranularity,
  TemporalType,
} from 'cedar-model-typescript-library';

/** How a value gets written into a field of this kind via HandlerContext. */
export type WriteMode = 'value' | 'controlled' | 'attribute' | 'none';

export interface FieldKind<Sample extends string | boolean = string> {
  /** Stable key; also used as the template property name (prefixed with `_`). */
  key: string;
  /** The `_ui.inputType` CEE should end up with. */
  inputType: string;
  /** Builder factory from the model library. */
  make: () => any;
  /** Static content fields never take a value and are not form inputs. */
  isStatic: boolean;
  /** How the driver should write into it. */
  write: WriteMode;
  /** A value valid for this field type, used by the round-trip oracle. */
  sample: Sample;
  /** Extra builder configuration this field type needs to be well-formed. */
  configure?: (builder: any) => any;
}

const f = (
  key: string,
  inputType: string,
  make: () => any,
  sample: string,
  write: WriteMode = 'value',
  isStatic = false,
  configure?: (builder: any) => any,
): FieldKind => ({ key, inputType, make, isStatic, write, sample, configure });

/**
 * A controlled-term field is only *controlled* once it carries a constraint.
 *
 * `TemplateRepresentationFactory.extractValueConstraints` decides the rendered
 * input type by asking `TemplateObjectUtil.hasControlledInfo()` — which checks
 * for a non-empty ontologies/valueSets/classes/branches list. Build one without
 * any of those and CEE renders it as a plain `textfield`, regardless of what
 * the builder was called. Worth knowing: it means an under-specified controlled
 * field degrades silently rather than erroring.
 */
const withOntology = (builder: any) =>
  builder.addOntology(
    new ControlledTermOntologyBuilder()
      .withAcronym('MESH')
      .withName('Medical Subject Headings')
      .withNumTerms(353825)
      .withUri(new Iri('https://data.bioontology.org/ontologies/MESH'))
      .build(),
  );

// String-edit generators supply arbitrary text. Native answers have their own transition matrix.
export const BOOLEAN_KIND: FieldKind<boolean> = {
  key: 'boolean',
  inputType: 'boolean',
  make: () => CedarBuilders.booleanFieldBuilder(),
  sample: false,
  isStatic: false,
  write: 'value',
} as const;

/**
 * All text-driven CEE input types reachable through the model library's builder facade.
 *
 * `list` appears twice on purpose: CEE collapses single- and multiple-choice
 * lists onto one `inputType`, but the library models them as distinct field
 * types with different deployment builders (AlwaysSingle vs AlwaysMultiple).
 * Both paths must be exercised — they produce different instance shapes.
 */
export const FIELD_KINDS: FieldKind[] = [
  f('text', 'textfield', () => CedarBuilders.textFieldBuilder(), 'some text'),
  f('textarea', 'textarea', () => CedarBuilders.textAreaBuilder(), 'a longer\nblock of text'),
  f('duration', 'duration', () => CedarBuilders.durationFieldBuilder(), 'P1DT2H'),
  f('numeric', 'numeric', () => CedarBuilders.numericFieldBuilder(), '42'),
  f('email', 'email', () => CedarBuilders.emailFieldBuilder(), 'someone@example.org'),
  f('phone', 'phone-number', () => CedarBuilders.phoneNumberFieldBuilder(), '+1-650-555-0100'),
  f(
    'temporal',
    'temporal',
    () => CedarBuilders.temporalFieldBuilder(),
    '2026-08-01',
    'value',
    false,
    (builder) => builder.withTemporalType(TemporalType.DATE).withTemporalGranularity(TemporalGranularity.DAY),
  ),
  f('link', 'link', () => CedarBuilders.linkFieldBuilder(), 'https://example.org/thing'),
  f('orcid', 'ext-orcid', () => CedarBuilders.extOrcidFieldBuilder(), 'https://orcid.org/0000-0002-1825-0097'),
  f('ror', 'ext-ror', () => CedarBuilders.extRorFieldBuilder(), 'https://ror.org/00f54p054'),
  f(
    'pfas',
    'ext-pfas',
    () => CedarBuilders.extPfasFieldBuilder(),
    'https://comptox.epa.gov/dashboard/chemical/details/DTXSID3031860',
  ),
  f('pubmed', 'ext-pubmed', () => CedarBuilders.extPubmedFieldBuilder(), 'https://pubmed.ncbi.nlm.nih.gov/28715478'),
  f('rrid', 'ext-rrid', () => CedarBuilders.extRridFieldBuilder(), 'https://scicrunch.org/resolver/RRID:AB_2298772'),
  f(
    'nihGrant',
    'ext-nih-grant-id',
    () => CedarBuilders.extNihGrantIdFieldBuilder(),
    'https://reporter.nih.gov/project-details/10361054',
  ),
  f('doi', 'ext-doi', () => CedarBuilders.extDoiFieldBuilder(), 'https://doi.org/10.1038/s41597-019-0056-z'),
  f('radio', 'radio', () => CedarBuilders.radioFieldBuilder(), 'Option A'),
  f('checkbox', 'checkbox', () => CedarBuilders.checkboxFieldBuilder(), 'Option A'),
  f('listSingle', 'list', () => CedarBuilders.singleChoiceListFieldBuilder(), 'Option A'),
  f('listMulti', 'list', () => CedarBuilders.multipleChoiceListFieldBuilder(), 'Option A'),
  f(
    'controlled',
    'controlled',
    () => CedarBuilders.controlledTermFieldBuilder(),
    'Homo sapiens',
    'controlled',
    false,
    withOntology,
  ),
  f('attrValue', 'attribute-value', () => CedarBuilders.attributeValueFieldBuilder(), 'attr value', 'attribute'),
  // Static content — rendered, never valued. Exercises the collapse logic.
  f('image', 'image', () => CedarBuilders.imageFieldBuilder(), '', 'none', true),
  f('youtube', 'youtube', () => CedarBuilders.youtubeFieldBuilder(), '', 'none', true),
  f('richText', 'richtext', () => CedarBuilders.richTextFieldBuilder(), '', 'none', true),
  f('sectionBreak', 'section-break', () => CedarBuilders.sectionBreakFieldBuilder(), '', 'none', true),
  f('pageBreak', 'page-break', () => CedarBuilders.pageBreakFieldBuilder(), '', 'none', true),
];

/**
 * CEE input types with no builder in the model library's facade.
 *
 * Empty because all 24 CEE input types can be generated. Keep this list and
 * its assertions in `test/coverage.spec.ts` so adding a new input type without
 * a matching builder fails immediately.
 */
export const UNCOVERED_INPUT_TYPES: readonly string[] = [] as const;

/** Cardinality axis — `type: 'object'` vs `type: 'array'` in the template. */
export const CARDINALITIES = ['single', 'multi'] as const;
export type Cardinality = (typeof CARDINALITIES)[number];

/**
 * The minimum a repeating field of this kind may state, given the one a sweep
 * wants.
 *
 * Whoever fills in an attribute-value field names its attributes, so no
 * template can require some: the model library refuses a minimum above 0 for
 * that kind, and a sweep that gave every kind the same floor would build a
 * template nothing can read. Every other kind keeps the floor asked for.
 */
export const repeatingMinimum = (kind: FieldKind, wanted: number): number => (kind.key === 'attrValue' ? 0 : wanted);

/**
 * Nesting axis. Each position resolves paths differently in
 * `DataObjectStructureHandler.getDataPathNodeRecursively` — the multi-element
 * case is the one that consults `currentIndex`, so it is the only position
 * where path resolution is order-dependent.
 */
export const NESTINGS = ['root', 'inElement', 'inMultiElement'] as const;

/**
 * Every element-placement shape used by the saveability population matrix.
 *
 * The one-level cases exercise a field directly inside a single- or
 * multi-instance element.  The four two-level cases are the full Cartesian
 * product of outer and inner element cardinality.  Keeping those four explicit
 * matters: every multi ancestor contributes an independent occurrence cursor,
 * and the production failure that motivated this matrix occurred in all five
 * root/wrapper placements of the same field kind.
 */
export const POPULATION_NESTINGS = [
  ...NESTINGS,
  'inNestedElements',
  'inNestedInnerMultiElement',
  'inNestedOuterMultiElement',
  'inNestedMultiElements',
] as const;

export type Nesting = (typeof POPULATION_NESTINGS)[number];
