import { durationBoxes } from './duration-entry';
import type { ConstraintLinks } from 'cedar-model-typescript-library';
import { FieldComponent } from '../models/component/field-component.model';
import { countKey } from './count-key';
import { ChoiceOption } from '../models/info/choice-option.model';
import { InputType } from '../models/input-type.model';
import { Xsd } from '../models/xsd.model';
import { EXTERNAL_AUTHORITY_INPUT_TYPES } from '../models/ext-auth-categories.model';
import { isAuthorityTerm } from '../models/authority/authority-term.guard';
import { ControlledInfo } from '../models/info/controlled-info.model';
import { termAcronymOf } from './bioportal-term-link';
import {
  BranchConstraint,
  ClassConstraint,
  OntologyConstraint,
  ValueSetConstraint,
} from '../models/info/controlled-info.model';

/**
 * What a field demands of a value, as facts rather than as a widget.
 *
 * A widget says where to type. Read-only with no instance behind it, that is all it says: an empty
 * box carries no information, and for a temporal or controlled-term field it carries the wrong
 * information, because a date picker looks identical whether the template asks for a year or a
 * decimal second, and an autocomplete with no value never names the ontology it would search.
 *
 * The facts are gathered from CEE's parsed field info objects — `basicInfo` for
 * temporal settings, `valueInfo` for pattern and lengths, `numberInfo` (including
 * `unitOfMeasure`), `choiceInfo`, `controlledInfo`, and `multiInfo`.
 *
 * Each fact is a translation key with its parameters, not a formatted string, so the presentation
 * stays in the template and the wording stays translatable.
 *
 * A declared default is not among these. It is stated separately, by `specDefaultFactsOf`, and shown
 * beside the field's name rather than in its box — because the widget has already put it *in* the
 * box, where "Green" reads as a choice somebody made and nothing says otherwise.
 */

/** The translation keys a fact can carry. Named so a typo is a compile error rather than a blank. */
export const SpecFactKey = {
  year: 'Duration.year',
  month: 'Duration.month',
  day: 'Duration.day',
  hour: 'Duration.hour',
  minute: 'Duration.minute',
  second: 'Duration.second',
  decimalPlaces: 'Spec.DecimalPlaces',
  decimalPlacesOne: 'Spec.DecimalPlacesOne',
  defaultValue: 'Spec.DefaultValue',
  excluding: 'Spec.Excluding',
  excludingOne: 'Spec.ExcludingOne',
  intersection: 'Spec.Intersection',
  intersectionOne: 'Spec.IntersectionOne',
  maxLength: 'Spec.MaxLength',
  maxLengthOne: 'Spec.MaxLengthOne',
  maxValue: 'Spec.MaxValue',
  minLength: 'Spec.MinLength',
  minLengthOne: 'Spec.MinLengthOne',
  minValue: 'Spec.MinValue',
  numberTypeInteger: 'Spec.NumberTypeInteger',
  numberTypeNumber: 'Spec.NumberTypeNumber',
  pattern: 'Spec.Pattern',
  notationYear: 'Spec.Notation.year',
  notationMonth: 'Spec.Notation.month',
  notationDay: 'Spec.Notation.day',
  notationHour: 'Spec.Notation.hour',
  notationMinute: 'Spec.Notation.minute',
  notationSecond: 'Spec.Notation.second',
  notationDecimalSecond: 'Spec.Notation.decimalSecond',
  temporalTimeFormat: 'Spec.TemporalTimeFormat',
  temporalZoneOptional: 'Spec.TemporalZoneOptional',
  unitOfMeasure: 'Spec.UnitOfMeasure',
} as const;

export type SpecFactKeyValue = (typeof SpecFactKey)[keyof typeof SpecFactKey];

export type SpecFact = {
  readonly key: SpecFactKeyValue;
  readonly params: Readonly<Record<string, string | number>>;
};

/**
 * The word a fact leads with, for the facts that lead with one.
 *
 * A specification reads `min 12 chars · pattern ^HBM… · default HBM386.ZGKG.235`, and those lead-in
 * words are signposts rather than values — so they are set in italics, which means they have to be
 * marked up rather than baked into the fact's own string. The split lives here, beside the facts, so
 * the surfaces that state a fact agree: the heading row and the box that replaces an empty
 * control. It used to live in the box's template
 * and covered four of the seven, so `pattern` and `default` read as values of themselves and the
 * heading row italicized nothing at all.
 *
 * A fact with no entry is a phrase rather than a labelled value — `YYYY-MM-DD`, `time zone
 * optional`, `2 decimal places` — and has nothing to set apart.
 */
const SPEC_FACT_KEYWORD: Partial<Record<SpecFactKeyValue, string>> = {
  [SpecFactKey.minLength]: 'Spec.Keyword.Min',
  [SpecFactKey.minLengthOne]: 'Spec.Keyword.Min',
  [SpecFactKey.maxLength]: 'Spec.Keyword.Max',
  [SpecFactKey.maxLengthOne]: 'Spec.Keyword.Max',
  [SpecFactKey.minValue]: 'Spec.Keyword.Min',
  [SpecFactKey.maxValue]: 'Spec.Keyword.Max',
  [SpecFactKey.unitOfMeasure]: 'Spec.Keyword.Unit',
  [SpecFactKey.pattern]: 'Spec.Keyword.Pattern',
  [SpecFactKey.defaultValue]: 'Spec.Keyword.Default',
};

/** The translation key of a fact's lead-in word, or null where the fact leads with none. */
export function specKeywordOf(fact: SpecFact): string | null {
  return SPEC_FACT_KEYWORD[fact.key] ?? null;
}

/** One authority a controlled-term field draws its values from. */
export type SpecTermSource = {
  readonly links?: ConstraintLinks;
  /** `branch`, `ontology`, `valueSet`, `class` or `value`, which decides how narrow the authority is. */
  readonly kind: 'branch' | 'ontology' | 'valueSet' | 'class' | 'value';
  readonly sourceSystem?: string;
  readonly sourceIri?: string;
  readonly versionId?: string;
  /** What the authority is called: a branch's label, an ontology's or value set's full name. */
  readonly name: string;
  /**
   * What holds it, for a branch or a class: the ontology's own name, spelled out. A reader who does
   * not already know that DOID is the Human Disease Ontology learns nothing from the acronym alone.
   */
  readonly container: string | null;
  /** The acronym or value-set collection, retained for links even when the container already names it. */
  readonly acronym: string | null;
  readonly uri: string | null;
};

const fact = (key: SpecFactKeyValue, params: Record<string, string | number> = {}): SpecFact => ({ key, params });

function textFacts(field: FieldComponent): SpecFact[] {
  const facts: SpecFact[] = [];
  const { minLength, maxLength, regex } = field.valueInfo;
  if (minLength !== null) {
    facts.push(fact(countKey(SpecFactKey.minLength, minLength), { minLength }));
  }
  if (maxLength !== null) {
    facts.push(fact(countKey(SpecFactKey.maxLength, maxLength), { maxLength }));
  }
  if (regex !== null) {
    facts.push(fact(SpecFactKey.pattern, { regex }));
  }
  return facts;
}

/** The XSD types that admit no fractional part, whatever decimal places a field declares. */
const WHOLE_NUMBER_TYPES: ReadonlySet<string> = new Set([Xsd.int, Xsd.long, Xsd.byte, Xsd.short]);

function numericFacts(field: FieldComponent): SpecFact[] {
  const facts: SpecFact[] = [];
  // The unit is not among these. It reads last on the line, whatever else the field says, so it is
  // stated separately by `specUnitFactsOf` and appended after everything — see that function.
  const { numberType, minValue, maxValue, decimalPlace } = field.numberInfo;
  if (numberType !== null) {
    // `xsd:decimal` is the template's vocabulary, not a reader's, and the rest of the line already
    // carries what constrains the value: the places, the minimum, the maximum. Two words rather than
    // one, and separate keys rather than an interpolated name, because whole and fractional is the
    // one distinction the rest of the line does not restate — an integer field states no decimal
    // places, and neither does a decimal declaring none.
    facts.push(fact(WHOLE_NUMBER_TYPES.has(numberType) ? SpecFactKey.numberTypeInteger : SpecFactKey.numberTypeNumber));
  }
  if (minValue !== null) {
    facts.push(fact(SpecFactKey.minValue, { minValue: typeof minValue === 'number' ? minValue : String(minValue) }));
  }
  if (maxValue !== null) {
    facts.push(fact(SpecFactKey.maxValue, { maxValue: typeof maxValue === 'number' ? maxValue : String(maxValue) }));
  }
  if (decimalPlace !== null) {
    // Singular and plural as separate keys rather than a formatted count: the interpolation cannot
    // choose between them, and "1 decimal places" is the kind of thing a reader notices.
    facts.push(fact(countKey(SpecFactKey.decimalPlaces, decimalPlace), { decimalPlace }));
  }
  return facts;
}

/**
 * A temporal field stated as the shape of an acceptable value — `YYYY-MM-DD` — rather than as the
 * setting that produces it. "to the day" named the granularity correctly and told a reader nothing:
 * the notation is the same fact in the form they will actually write.
 *
 * Two halves, because the type decides whether a date is recorded and the granularity decides how
 * far the time goes. Spelling out every combination as one string would be twenty-one translations
 * of the same two ideas.
 */
const DATE_NOTATION: Readonly<Record<string, SpecFactKeyValue>> = {
  year: SpecFactKey.notationYear,
  month: SpecFactKey.notationMonth,
  day: SpecFactKey.notationDay,
};

const TIME_NOTATION: Readonly<Record<string, SpecFactKeyValue>> = {
  hour: SpecFactKey.notationHour,
  minute: SpecFactKey.notationMinute,
  second: SpecFactKey.notationSecond,
  decimalSecond: SpecFactKey.notationDecimalSecond,
};

/**
 * The granularity is the whole specification of a temporal field, and it is the fact a form cannot
 * show: the same controls appear whether the template asks for a day or a decimal second.
 *
 * The clock format and the time zone are stated only when a time is actually recorded. A date to the
 * day has no clock to be twelve-hour and no zone to enable, so saying either would state a setting
 * that cannot apply — which is how a specification stops being read.
 */
function temporalFacts(field: FieldComponent): SpecFact[] {
  const facts: SpecFact[] = [];
  const { temporalGranularity, inputTimeFormat, timezoneEnabled } = field.basicInfo;
  const temporalType = field.valueInfo.temporalType;
  if (temporalGranularity === null) {
    return facts;
  }

  // A time-only field records no date, whatever its granularity; anything else does. The granularity
  // caps the date part, so a year-granularity field is `YYYY` and not a truncated `YYYY-MM-DD`.
  const recordsDate = temporalType !== 'xsd:time';
  const recordsTime = TIME_NOTATION[temporalGranularity] !== undefined && temporalType !== 'xsd:date';

  if (recordsDate) {
    facts.push(fact(DATE_NOTATION[temporalGranularity] ?? SpecFactKey.notationDay));
  }
  if (recordsTime) {
    facts.push(fact(TIME_NOTATION[temporalGranularity]));
    if (inputTimeFormat !== null) {
      facts.push(fact(SpecFactKey.temporalTimeFormat, { inputTimeFormat }));
    }
    if (timezoneEnabled) {
      facts.push(fact(SpecFactKey.temporalZoneOptional));
    }
  }
  return facts;
}

/**
 * The facts that occupy the field-name row in read-only rendering.
 *
 * Most empty read-only widgets use a specification box, so putting the same facts beside the name
 * would say them twice. Radio, checkbox and attribute-value fields retain their controls and
 * state their facts on the header row.
 *
 * Kept here rather than in the component that renders the facts because layout also needs to know
 * whether that row is occupied: a repeating field can share an empty row with its occurrence chips,
 * but must give a row carrying facts its full width.
 */
export function specHeaderFactsOf(field: FieldComponent): ReadonlyArray<SpecFact> {
  const inputType = field.basicInfo.inputType;
  const controlStatesSpecification =
    inputType === InputType.text ||
    inputType === InputType.textarea ||
    inputType === InputType.numeric ||
    inputType === InputType.email ||
    inputType === InputType.link ||
    inputType === InputType.phoneNumber ||
    inputType === InputType.controlled ||
    inputType === InputType.list ||
    inputType === InputType.duration ||
    inputType === InputType.temporal ||
    EXTERNAL_AUTHORITY_INPUT_TYPES.has(inputType as InputType);

  if (controlStatesSpecification) {
    return [];
  }

  const optionsCarryDefault =
    inputType === InputType.boolean || inputType === InputType.radio || inputType === InputType.checkbox;
  return [
    ...(optionsCarryDefault ? [] : specDefaultFactsOf(field)),
    ...specValueFactsOf(field),
    ...specUnitFactsOf(field),
  ];
}

/**
 * The value the template supplies when nobody chooses one, whatever shape it takes.
 *
 * Every kind is covered because every kind shows it the same way: the widget puts it in the control.
 * A list arrives pre-selected, a radio pre-checked, a term field pre-filled — and read-only none of
 * them can be told from a choice somebody made, which is the fact this states.
 */
export function specDefaultFactsOf(field: FieldComponent): SpecFact[] {
  const declared = field.valueInfo.defaultValue;
  if (typeof declared === 'string' && declared.length > 0) {
    return [fact(SpecFactKey.defaultValue, { defaultValue: declared })];
  }
  if (typeof declared === 'number' || typeof declared === 'boolean') {
    return [fact(SpecFactKey.defaultValue, { defaultValue: String(declared) })];
  }
  if (isAuthorityTerm(declared)) {
    // A term default is stated by `specDefaultTermOf` instead: it has an identifier and can therefore
    // be a link, which is the same reason the authorities are not facts either.
    return [];
  }
  // An enumeration declares its default by marking its own options. State the selected labels
  // once as a separate default fact, after the list of available values in the summary box.
  const chosen = field.choiceInfo.choices.filter((option) => option.selectedByDefault);
  return chosen.length === 0
    ? []
    : [fact(SpecFactKey.defaultValue, { defaultValue: chosen.map((option) => option.label).join(' · ') })];
}

/**
 * Whether the default `specDefaultFactsOf` states is text in a language: one the template wrote for a
 * text, paragraph, email or phone field, or the labels of a choice field's default options. A number,
 * a date or time, a link and a flag are in no language.
 */
export function specDefaultIsText(field: FieldComponent): boolean {
  const declared = field.valueInfo.defaultValue;
  const inputType = field.basicInfo.inputType;
  return (
    typeof declared !== 'number' &&
    typeof declared !== 'boolean' &&
    inputType !== InputType.numeric &&
    inputType !== InputType.duration &&
    inputType !== InputType.temporal &&
    inputType !== InputType.link
  );
}

/**
 * What an acceptable value looks like. Stated inside the control, where the value itself would be:
 * an empty box in read-only says nothing, and this is the one thing that belongs in that space.
 */
export function specValueFactsOf(field: FieldComponent): SpecFact[] {
  const inputType = field.basicInfo.inputType;
  const facts: SpecFact[] = [];

  switch (inputType) {
    case InputType.text:
    case InputType.textarea:
      facts.push(...textFacts(field));
      break;
    case InputType.numeric:
      facts.push(...numericFacts(field));
      break;
    case InputType.duration: {
      const rules = field.valueInfo.duration;
      if (!rules) break;
      for (const box of durationBoxes(rules)) facts.push(fact(SpecFactKey[box.unit]));
      if (rules.minValue) facts.push(fact(SpecFactKey.minValue, { minValue: rules.minValue }));
      if (rules.maxValue) facts.push(fact(SpecFactKey.maxValue, { maxValue: rules.maxValue }));
      break;
    }
    case InputType.temporal:
      facts.push(...temporalFacts(field));
      break;
    default:
      // Every other kind states its constraint through its permissible values or its term sources,
      // which are listed separately, or through its type alone — a link, an email, an ORCID.
      break;
  }

  if (field.basicInfo.inputType === InputType.controlled) {
    const values = field.controlledInfo.values ?? [];
    const intersections = values.filter(
      (entry) => entry && typeof entry === 'object' && (entry as Record<string, unknown>)['type'] === 'intersection',
    ).length;
    if (intersections > 0) {
      facts.push(fact(countKey(SpecFactKey.intersection, intersections), { count: intersections }));
    }
    const excluded = field.controlledInfo.exclude?.length ?? 0;
    if (excluded > 0) {
      facts.push(fact(countKey(SpecFactKey.excluding, excluded), { count: excluded }));
    }
  }

  return facts;
}

/**
 * The permissible values of a field whose control conceals them.
 *
 * Only the list widgets qualify. A radio group and a checkbox group draw every option on screen, so
 * stating them again says nothing a reader cannot already see — and a specification that repeats the
 * form is worse than one that omits it, because it teaches the reader to skip the block. A closed
 * dropdown shows one value out of however many, which is where the enumeration is the only place the
 * rest of them appear.
 */
export function specOptionsOf(field: FieldComponent): ReadonlyArray<ChoiceOption> {
  return field.basicInfo.inputType === InputType.list ? field.choiceInfo.choices : [];
}

/**
 * The ontology's spelled-out name from a branch's `source`, or null when it holds none.
 *
 * `source` is a display name rather than a key, and templates write it three ways. Sometimes the name
 * alone, `"Human Disease Ontology"`. Sometimes the name with its acronym, `"Medical Subject Headings
 * (MESH)"`, which is why the acronym is not appended again — that gave "(MESH) (MESH)".
 *
 * And sometimes no name at all: 497 of the 504 branch constraints across the HuBMAP corpus carry the
 * literal `"undefined (HRAVS)"`, a JavaScript `undefined` written in by whatever produced them. There
 * is nothing to spell out there, so the acronym stands alone — CEE showing "of the undefined" would
 * be repeating somebody else's bug at the reader.
 */
const spelledOutName = (source: string | undefined, acronym: string | undefined): string | null => {
  if (source === undefined || source === '') {
    return null;
  }
  const withoutAcronym = acronym === undefined ? source : source.replace(`(${acronym})`, '');
  const name = withoutAcronym.trim();
  return name === '' || name === 'undefined' ? null : source;
};

/** Empty labels carry no display information; keep the next available label or identifier. */
const sourceName = (...candidates: (string | undefined)[]): string =>
  candidates.find((candidate) => candidate?.trim()) ?? '';

const branchSource = (branch: BranchConstraint): SpecTermSource => {
  const container = spelledOutName(branch.source, branch.acronym);
  return {
    kind: 'branch',
    ...(branch.links ? { links: branch.links } : {}),
    ...(branch.sourceSystem ? { sourceSystem: branch.sourceSystem } : {}),
    ...(branch.iri ? { sourceIri: branch.iri } : {}),
    ...(typeof branch.version === 'object' ? { versionId: branch.version.id } : {}),
    name: sourceName(branch.name, branch.uri),
    container,
    acronym: branch.acronym ?? null,
    uri: branch.uri ?? null,
  };
};

const ontologySource = (ontology: OntologyConstraint): SpecTermSource => ({
  kind: 'ontology',
  ...(ontology.links ? { links: ontology.links } : {}),
  ...(ontology.sourceSystem ? { sourceSystem: ontology.sourceSystem } : {}),
  ...(ontology.iri ? { sourceIri: ontology.iri } : {}),
  ...(typeof ontology.version === 'object' ? { versionId: ontology.version.id } : {}),
  name: sourceName(ontology.name, ontology.uri, ontology.iri, ontology.acronym),
  container: null,
  acronym: ontology.acronym ?? null,
  uri: ontology.uri ?? null,
});

const valueSetSource = (valueSet: ValueSetConstraint): SpecTermSource => ({
  kind: 'valueSet',
  ...(valueSet.links ? { links: valueSet.links } : {}),
  ...(valueSet.sourceSystem ? { sourceSystem: valueSet.sourceSystem } : {}),
  ...(valueSet.iri ? { sourceIri: valueSet.iri } : {}),
  ...(typeof valueSet.version === 'object' ? { versionId: valueSet.version.id } : {}),
  name: sourceName(valueSet.name, valueSet.uri),
  container: null,
  acronym: valueSet.vsCollection ?? null,
  uri: valueSet.uri ?? null,
});

const classSource = (entry: ClassConstraint): SpecTermSource => ({
  // Some producers use the classes array for a fixed value. Preserve that distinction in the label
  // while treating an absent type as the ontology class shape the model names.
  kind: entry.type === 'Value' ? 'value' : 'class',
  ...(entry.links ? { links: entry.links } : {}),
  ...(entry.sourceSystem ? { sourceSystem: entry.sourceSystem } : {}),
  ...(entry.iri ? { sourceIri: entry.iri } : {}),
  ...(typeof entry.version === 'object' ? { versionId: entry.version.id } : {}),
  name: sourceName(entry.prefLabel, entry.label, entry.uri),
  // A class names its ontology by acronym in `source`, where a branch names it in full. Reading it as
  // a container produced "class asthma of the DOID": an acronym in the slot for a spelled-out name.
  container: null,
  acronym: entry.source ?? null,
  uri: entry.uri ?? null,
});

/**
 * Where a controlled-term field takes its values from, narrowest authority first: a branch names a
 * subtree, an ontology the whole of one, a value set a curated list, a class a single term.
 */
export function specTermSourcesOf(field: FieldComponent): ReadonlyArray<SpecTermSource> {
  if (field.basicInfo.inputType !== InputType.controlled) {
    return [];
  }
  return controlledTermSourcesOf(field.controlledInfo);
}

const str = (entry: Record<string, unknown>, key: string): string | undefined =>
  typeof entry[key] === 'string' && entry[key] ? (entry[key] as string) : undefined;

const composedAtomSource = (entry: Record<string, unknown>): SpecTermSource | null => {
  const type = entry['type'];
  const ver = entry['version'] as { id?: unknown } | undefined;
  const links = entry['links'] && typeof entry['links'] === 'object' ? (entry['links'] as ConstraintLinks) : undefined;
  const sourceSystem = str(entry, 'sourceSystem');
  const sourceIri = str(entry, 'sourceIri');
  const versionId = typeof ver?.id === 'string' && ver.id ? ver.id : undefined;
  const acronym = str(entry, 'sourceAcronym') ?? null;
  const common = {
    ...(links ? { links } : {}),
    ...(sourceSystem ? { sourceSystem } : {}),
    ...(sourceIri ? { sourceIri } : {}),
    ...(versionId ? { versionId } : {}),
  };
  if (type === 'branch') {
    const uri = str(entry, 'termBaseIri') ?? null;
    return {
      kind: 'branch',
      ...common,
      name: sourceName(str(entry, 'termBaseLabel'), uri ?? undefined),
      container: spelledOutName(str(entry, 'sourceName'), acronym ?? undefined),
      acronym,
      uri,
    };
  }
  if (type === 'ontology') {
    const uri = str(entry, 'sourceUri') ?? null;
    return {
      kind: 'ontology',
      ...common,
      name: sourceName(str(entry, 'sourceName'), uri ?? undefined, sourceIri, acronym ?? undefined),
      container: null,
      acronym,
      uri,
    };
  }
  if (type === 'class') {
    const uri = str(entry, 'termIri') ?? null;
    return {
      kind: str(entry, 'termType')?.toLowerCase() === 'value' ? 'value' : 'class',
      ...common,
      name: sourceName(str(entry, 'termLabel'), str(entry, 'termDisplayLabel'), uri ?? undefined),
      container: null,
      acronym,
      uri,
    };
  }
  return null;
};

const walkComposedSources = (entries: ReadonlyArray<unknown>, includeIntersections: boolean): SpecTermSource[] => {
  const out: SpecTermSource[] = [];
  for (const raw of entries) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const entry = raw as Record<string, unknown>;
    if (entry['type'] === 'intersection') {
      if (includeIntersections && Array.isArray(entry['of'])) {
        out.push(...walkComposedSources(entry['of'], true));
      }
      continue;
    }
    if (entry['type'] === 'reference') {
      const resolved = entry['resolved'] as { values?: unknown[] } | undefined;
      if (Array.isArray(resolved?.values)) {
        out.push(...walkComposedSources(resolved.values, includeIntersections));
      }
      continue;
    }
    const atom = composedAtomSource(entry);
    if (atom) out.push(atom);
  }
  return out;
};

const termSources = (controlled: ControlledInfo, includeIntersections: boolean): ReadonlyArray<SpecTermSource> => {
  const grouped = [
    ...controlled.branches.map(branchSource),
    ...controlled.ontologies.map(ontologySource),
    ...controlled.valueSets.map(valueSetSource),
    ...controlled.classes.map(classSource),
  ];
  return grouped.length > 0 || !controlled.values?.length
    ? grouped
    : walkComposedSources(controlled.values, includeIntersections);
};

export const controlledTermSourcesOf = (controlled: ControlledInfo): ReadonlyArray<SpecTermSource> =>
  termSources(controlled, false);

/**
 * Every atomic terminology source named anywhere in a field's rules — including inside composed
 * intersections and resolved references — used to attribute an already-selected term to its ontology
 * for external links and acronym display.
 */
export const controlledTermAttributionSourcesOf = (controlled: ControlledInfo): ReadonlyArray<SpecTermSource> =>
  termSources(controlled, true);

/** A controlled field's declared default term. */
export type SpecDefaultTerm = {
  readonly label: string;
  readonly uri: string;
  /**
   * The ontology the term is from, by acronym, stated after it as a branch's is after the branch. Null
   * when the field's constraints do not settle which ontology that is.
   */
  readonly acronym: string | null;
};

/**
 * A controlled field's declared default, as a term rather than as text.
 *
 * Separate from the other defaults because this one identifies something: a reader who wants to know
 * what "asthma" means can be shown, and a fact rendered as a string cannot carry the link. Null for
 * every other kind of default, whose value is text and has nowhere to point.
 */
export function specDefaultTermOf(field: FieldComponent): SpecDefaultTerm | null {
  const declared = field.valueInfo.defaultValue;
  return isAuthorityTerm(declared)
    ? { label: declared.label, uri: declared.iri, acronym: termAcronymOf(field.controlledInfo, declared.iri) }
    : null;
}

/**
 * The unit a value is measured in, stated last on the line.
 *
 * Last because it qualifies the whole value rather than constraining it: `xsd:decimal · min 1 ·
 * 3 decimal places` are rules a value must satisfy, and `unit mm` says what the number then means.
 * Read in the middle it separated the type from its bounds, which belong together.
 */
export function specUnitFactsOf(field: FieldComponent): SpecFact[] {
  const unit = field.numberInfo.unitOfMeasure;
  return unit === null ? [] : [fact(SpecFactKey.unitOfMeasure, { unitOfMeasure: unit })];
}
