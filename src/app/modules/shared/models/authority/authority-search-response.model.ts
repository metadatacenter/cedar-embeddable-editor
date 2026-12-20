import type { TermProvenance } from 'cedar-model-typescript-library';
import { ConstraintLinks } from '../terminology-resource';
/**
 * One term from an authority lookup: an IRI and the label it is shown by.
 *
 * Replaces seven `*SearchResponseItem` interfaces that declared exactly these
 * two things, and five `*DetailResponse` classes that were byte-identical but
 * for their own name. ORCID's researcher record and ROR's organisation record
 * were the two genuinely different documents, and they went with the detail
 * panels that were their only reader — so every authority is now this shape and
 * nothing extends it.
 *
 * The properties were `@id` and `rdfs:label` until CEE stopped speaking CEDAR's
 * serialization anywhere but at its edges. Nothing about a term from ORCID or
 * ROR is JSON-LD: the authority answers with `results[iri].name`, the value
 * reaches the instance through `changeControlledValue`, and the model library
 * decides how an IRI and a label are written down. Borrowing the two key
 * constants for CEE's own model of a term put that decision in fifteen files.
 *
 * Naming the properties directly (instead of indexing with `JsonSchema.atId`,
 * which is typed `string`) keeps the interface closed and strongly typed.
 */
export interface AuthorityTerm {
  iri: string;
  label: string;
  /** ORCID's search results carry a details URL alongside the term. */
  detailsUrl?: string;
  links?: ConstraintLinks;
  /** Query-matching aliases/identifiers from the authority; never saved into the instance. */
  matchedNames?: readonly string[];
  /**
   * The term's SKOS notation, such as `DOID:9351`, when the source gave one. Saved only into a field
   * whose template declares `skos:notation`.
   */
  notation?: string;
  /**
   * Where the term came from: the system that served it, its vocabulary's IRI and the vocabulary
   * release. Saved with the term when it is chosen, and cleared with it.
   */
  provenance?: TermProvenance;
  /**
   * The terminology server's acronym for the term's source, such as `DOID`. Asked about when a term
   * from a versioned source arrives without its release; never saved into the instance.
   */
  sourceAcronym?: string;
}

export interface AuthoritySearchResponse {
  /**
   * Optional, because it is whatever the authority said. A response that omits
   * it is treated as a hit — every consumer tests `found === false` rather than
   * falsiness, which is what lets a terse endpoint answer with results alone.
   */
  found: boolean | undefined;
  results: Array<AuthorityTerm>;
}

/**
 * What resolving a single identifier returns.
 *
 * Five authorities had a class each for this, identical down to the
 * `fromJSON` — `{found, name, id, requestedId}`. One interface serves them, and
 * `fromJSON` is unnecessary because nothing about the response needed
 * constructing: every use read the three fields straight off it.
 */
export interface AuthorityDetailResponse {
  found: boolean;
  name: string;
  id: string;
  requestedId?: string;
}
