import type { ConstraintLinks } from 'cedar-model-typescript-library';
/**
 * A controlled field's `_valueConstraints`, as CEDAR declares them.
 *
 * The four arrays were `Array<object>`, which said only that entries exist — so
 * `branch['source']` and `ontology['acronym']` type-checked against nothing. Each
 * kind carries its own identifying key, and the BioPortal link built in
 * `cedar-input-controlled` picks a different one per kind, which is the reason the
 * distinction matters here rather than being flattened into one shape.
 *
 * Optional throughout: these come from template JSON that CEE does not author, and
 * a constraint may name a branch without a `maxDepth`, a value set without an
 * acronym, or an ontology without a legacy `uri` (identified by `acronym`/`iri`
 * and optional `sourceSystem`).
 */
export interface OntologyConstraint {
  links?: ConstraintLinks;
  sourceSystem?: string;
  iri?: string;
  version?: { id: string } | 'latest';
  uri?: string;
  acronym?: string;
  name?: string;
  numTerms?: number;
}

export interface BranchConstraint {
  links?: ConstraintLinks;
  sourceSystem?: string;
  iri?: string;
  version?: { id: string } | 'latest';
  uri?: string;
  source?: string;
  acronym?: string;
  name?: string;
  maxDepth?: number;
  /**
   * How the branch selects from its subtree: `is-a`, `descendant-of` or `descendant-leaf`. Absent
   * on a branch that states none, which the terminology server reads as `is-a`.
   */
  operator?: string;
}

export interface ClassConstraint {
  links?: ConstraintLinks;
  sourceSystem?: string;
  iri?: string;
  version?: { id: string } | 'latest';
  uri?: string;
  source?: string;
  label?: string;
  prefLabel?: string;
  type?: string;
}

export interface ValueSetConstraint {
  links?: ConstraintLinks;
  sourceSystem?: string;
  iri?: string;
  version?: { id: string } | 'latest';
  uri?: string;
  vsCollection?: string;
  name?: string;
  numTerms?: number;
}

/**
 * One entry of `_valueConstraints.actions` that CEE sends with a search: a `delete`
 * action, which drops a term from the values a constraint offers.
 *
 * The terminology server applies it, which is why CEE forwards it rather than
 * filtering the results it gets back. A template can also hold a stored `move`,
 * which the server no longer applies and CEE does not send. `to` is the position a
 * stored move names; a `delete` carries none. The keys are optional for the same
 * reason the four source kinds' are.
 */
export interface ActionConstraint {
  action?: string;
  termUri?: string;
  sourceUri?: string;
  source?: string;
  type?: string;
  to?: number;
}

export class ControlledInfo {
  /** Empty for a field constrained by none of that kind, which most fields are. */
  ontologies: OntologyConstraint[] = [];
  valueSets: ValueSetConstraint[] = [];
  classes: ClassConstraint[] = [];
  branches: BranchConstraint[] = [];
  /** The author's arrangement of the offered values, empty for a field with none. */
  actions: ActionConstraint[] = [];
  /**
   * True when the field admits inactive (obsolete or retired) terms. Absent rather than false on
   * every other field, because the search request carries the key only when it is true.
   */
  includeInactive?: boolean;
  /**
   * The composed rules of a field bound to a value constraint, as the library writes them in
   * `_valueConstraints.values`: atomic entries, intersections and references with their resolved
   * snapshots. Such a field leaves the four source arrays empty. Absent on a field without them.
   */
  values?: Array<object>;
  /** The entries a composed field removes from everything `values` admits. Absent when it removes none. */
  exclude?: Array<object>;
}
