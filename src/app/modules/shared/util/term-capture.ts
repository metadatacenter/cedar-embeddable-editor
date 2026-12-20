import {
  InstanceDataControlledAtom,
  InstanceDataLinkAtom,
  ModelCopies,
  TermProvenance,
  TermProvenancePolicy,
  TermProvenances,
  TermVersion,
} from 'cedar-model-typescript-library';

/**
 * What CEE records about a chosen term beside its IRI and label: the SKOS notation the source gave
 * it, and where it came from.
 */
export interface TermDetails {
  readonly notation?: string;
  readonly provenance?: TermProvenance;
}

export const NO_TERM_DETAILS: TermDetails = Object.freeze({});

/** The parts of a search hit or authority that can state provenance, as they arrived. */
export interface ProvenanceSource {
  readonly sourceSystem?: unknown;
  readonly sourceIri?: unknown;
  readonly version?: unknown;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Whether `provenance` is one the library would write and read back. */
const acceptable = (provenance: TermProvenance): boolean => {
  try {
    TermProvenancePolicy.assertValid(provenance);
    return true;
  } catch {
    return false;
  }
};

/**
 * The version a server stated, with only the members a version may hold. A member the server sent
 * as null, which the terminology server's `GET /versions/current` does for an unknown label, means
 * the same as an absent one.
 */
export const termVersion = (value: unknown): TermVersion | null => {
  if (!isObject(value) || typeof value['id'] !== 'string') return null;
  const effectiveDate = value['effectiveDate'];
  const declaredVersion = value['declaredVersion'];
  const version: TermVersion = {
    id: value['id'],
    ...(typeof effectiveDate === 'string' ? { effectiveDate } : {}),
    ...(typeof declaredVersion === 'string' ? { declaredVersion } : {}),
  };
  return acceptable({ ...TermProvenancePolicy.NONE, version }) ? version : null;
};

/**
 * The provenance a source states, keeping each part that is well formed and dropping each that is
 * not. A malformed part is the server's defect, and losing it costs less than losing the term: an
 * instance carrying it could not be saved.
 */
export const statedProvenance = (source: ProvenanceSource): TermProvenance | undefined => {
  const text = (key: 'sourceSystem' | 'sourceIri'): string | null => {
    const value = source[key];
    return typeof value === 'string' && acceptable({ ...TermProvenancePolicy.NONE, [key]: value }) ? value : null;
  };
  const provenance: TermProvenance = {
    sourceSystem: text('sourceSystem'),
    sourceIri: text('sourceIri'),
    version: termVersion(source.version),
  };
  return TermProvenancePolicy.isEmpty(provenance) ? undefined : provenance;
};

/** The notation a source states, or undefined when it states none. */
export const statedNotation = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value : undefined;

/**
 * The value an IRI-valued field holds once a term is chosen.
 *
 * The notation is written only where the field declares `skos:notation`. A field published without
 * that declaration refuses the key, and the validator still judges it so, so an instance carrying it
 * could not be saved. Provenance needs no such check: the validator admits it on every IRI-valued
 * field.
 */
export const termValue = (
  iri: string,
  label: string | null,
  details: TermDetails,
  declaresNotation: boolean,
): InstanceDataControlledAtom | InstanceDataLinkAtom => {
  let atom: InstanceDataControlledAtom | InstanceDataLinkAtom =
    label === null || label === '' ? new InstanceDataLinkAtom(iri) : new InstanceDataControlledAtom(iri, label);
  if (declaresNotation && details.notation !== undefined) {
    atom = ModelCopies.withChanges<InstanceDataControlledAtom | InstanceDataLinkAtom>(atom, {
      notation: details.notation,
    });
  }
  return details.provenance === undefined ? atom : TermProvenances.withProvenance(atom, details.provenance);
};

/**
 * Whether a term held in a field still lacks the version its source should have stated, so that
 * asking the terminology server for the source's current release could fill it in.
 */
export const lacksVersion = (node: unknown): boolean =>
  TermProvenances.isCarrier(node) && node.sourceSystem !== null && node.version === null;
