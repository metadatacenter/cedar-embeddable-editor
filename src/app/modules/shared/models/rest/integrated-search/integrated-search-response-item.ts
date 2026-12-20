import { ConstraintLinks } from '../../terminology-resource';
/**
 * One term as the terminology server's integrated search sends it.
 *
 * The wire document, not CEE's model of a term: `ControlledFieldDataService`
 * converts these to `AuthorityTerm` on arrival and nothing downstream sees this
 * shape. An interface rather than a class, for the reason given on
 * `IntegratedSearchResponse` — these are cast from JSON, never built.
 */
export interface IntegratedSearchResponseItem {
  links?: ConstraintLinks;
  /**
   * The term's IRI. Only this and the preferred label become the instance value;
   * descriptions and matching names are transient lookup metadata.
   *
   * One of the two places CEE names a JSON-LD key on purpose, and it names it as
   * the wire format it is rather than through the model library's constants: the
   * terminology server chose this spelling, and CEDAR's own serialization has no
   * say in it. `id` alongside is not the same value — the server sends a short
   * identifier there for a term reached through a value constraint, and the full
   * URI here.
   */
  '@id': string;
  id: string;
  type: string;
  /**
   * Optional for the same reason as `collection`: the search component tests each
   * item for a label and drops the ones without, so an item arriving without one
   * is a state the code already handles rather than one it assumes away.
   */
  prefLabel?: string;
  matchedSynonyms?: string[];
  /** The term's SKOS notation, or null when it has none. */
  notation?: string | null;
  definition: string;
  source: string;
  /** The system that served the term, such as `bioportal`. Absent when the server does not know it. */
  sourceSystem?: string;
  /** The IRI the catalog records for the term's vocabulary. Absent when the server does not know it. */
  sourceIri?: string;
  /**
   * The vocabulary release that answered. Every hit from a locally served source carries it; a hit the
   * server proxied from BioPortal never does.
   */
  version?: {
    id: string;
    effectiveDate?: string;
    declaredVersion?: string;
  };
}
