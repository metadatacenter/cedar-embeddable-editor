import { ControlledInfo } from './info/controlled-info.model';
import { SpecTermSource, controlledTermAttributionSourcesOf } from '../util/field-spec';
import type {
  ConstraintReference,
  ConstraintLinks,
  ConstraintVersion,
  ResourceDescription,
} from './generated/terminology-links';
export type {
  ConstraintReference,
  ConstraintLinks,
  ConstraintVersion,
  ResourceDescription,
} from './generated/terminology-links';

import { readConstraintLinks } from 'cedar-model-typescript-library';

export interface BatchResourceDescriptionItem {
  readonly key: string;
  readonly reference: ConstraintReference;
}

export interface BatchResourceDescriptionRequest {
  readonly items: readonly BatchResourceDescriptionItem[];
}

export interface ResourceDescriptionError {
  readonly status?: string;
  readonly statusCode?: number;
  readonly message?: string;
  readonly errorId?: string | null;
  readonly errorKey?: string | null;
}

export interface BatchResourceDescriptionResult {
  readonly key: string;
  readonly description?: ResourceDescription;
  readonly error?: ResourceDescriptionError;
}

export interface BatchResourceDescriptionResponse {
  readonly results: readonly BatchResourceDescriptionResult[];
}

/**
 * Media type of the revision extension of `POST /resources/describe`. Listing it in `Accept` asks
 * for a validator with each description and the revision of each source. Sending it as the request
 * content type lets each item carry the validator the client holds.
 */
export const RESOURCE_REVISION_MEDIA_TYPE = 'application/vnd.cedar.resource-revision+json';

/**
 * `Accept` header of every batch request. A server with the extension answers in its media type; an
 * older server answers in plain JSON, which the header also accepts.
 */
export const RESOURCE_REVISION_ACCEPT = `${RESOURCE_REVISION_MEDIA_TYPE}, application/json;q=0.9`;

const REVISION_TOKEN = /^[A-Za-z0-9._-]{1,64}$/;

/** Whether a value has the shape of a validator or source revision a server issues. */
export function isRevisionToken(value: unknown): value is string {
  return typeof value === 'string' && REVISION_TOKEN.test(value);
}

/** A batch item in a revalidation request. */
export interface BatchResourceRevalidationItem extends BatchResourceDescriptionItem {
  /** Validator of the description the client holds for this reference. */
  readonly ifNoneMatch?: string;
}

export interface BatchResourceRevalidationRequest {
  readonly items: readonly BatchResourceRevalidationItem[];
}

/** One outcome of the revision extension: a description, a confirmation that it is unchanged, or an error. */
export interface BatchResourceRevisionResult extends BatchResourceDescriptionResult {
  /** True when the reference resolved again to exactly the description the sent validator names. */
  readonly unchanged?: true;
  /** Validator of the current description for this reference. */
  readonly validator?: string;
}

export interface BatchResourceRevisionResponse {
  readonly results: readonly BatchResourceRevisionResult[];
  /** Source acronym to opaque source revision, for the sources the request named. */
  readonly sources: Readonly<Record<string, string>>;
}

/** The answer to `GET /resources/revision`. */
export interface ResourceRevisionSignal {
  readonly sources: Readonly<Record<string, string>>;
}

/**
 * Reads the source revisions a server reported for the acronyms a request named. A value that is not
 * a well-formed token is ignored, so a malformed revision never stands for a source.
 */
export function readSourceRevisions(raw: unknown, requested: Iterable<string>): Map<string, string> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const sources = raw as Record<string, unknown>;
  const out = new Map<string, string>();
  for (const acronym of requested) {
    if (!Object.prototype.hasOwnProperty.call(sources, acronym)) continue;
    const revision = sources[acronym];
    if (isRevisionToken(revision)) out.set(acronym, revision);
  }
  return out;
}

const VALID_TYPES = new Set(['class', 'property', 'branch', 'valueSet', 'ontology']);

const nonBlank = (value: unknown): string | null =>
  typeof value === 'string' && value.trim().length > 0 ? value : null;

/** Runtime shape validation comes from the shared CEDAR model. */
export function landingLink(links: ConstraintLinks | null | undefined): ConstraintLinks | null {
  if (links == null) return null;
  try {
    return readConstraintLinks(links);
  } catch {
    return null;
  }
}

/** Whether a constraint reference explicitly pins a non-floating release identity rather than latest. */
export function isPinnedConstraintReference(ref: ConstraintReference): boolean {
  const version = ref.version;
  if (!version || typeof version !== 'object') return false;
  const id = nonBlank(version.id);
  return id !== null && id.trim().toLowerCase() !== 'latest';
}

/**
 * Validates and builds a clean, deterministic-key-order copy of a constraint reference without
 * mutating the input. Never substitutes a blank or missing pin with `latest`.
 */
export function normalizeConstraintReference(ref: ConstraintReference | null | undefined): ConstraintReference | null {
  if (!ref || typeof ref !== 'object' || !VALID_TYPES.has(ref.type)) return null;
  const sourceAcronym = nonBlank(ref.sourceAcronym);
  if (!sourceAcronym) return null;
  const sourceSystem = nonBlank(ref.sourceSystem);
  const sourceIri = nonBlank(ref.sourceIri);

  let version: ConstraintVersion | undefined;
  if (ref.version !== undefined && ref.version !== 'latest') {
    if (typeof ref.version !== 'object' || ref.version === null) return null;
    const versionId = nonBlank(ref.version.id);
    if (!versionId) return null;
    if (versionId.trim().toLowerCase() !== 'latest') {
      version = {
        id: versionId,
        ...(typeof ref.version.effectiveDate === 'string' ? { effectiveDate: ref.version.effectiveDate } : {}),
        ...(typeof ref.version.declaredVersion === 'string' ? { declaredVersion: ref.version.declaredVersion } : {}),
      };
    }
  }

  const common = {
    ...(sourceSystem ? { sourceSystem } : {}),
    sourceAcronym,
    ...(sourceIri ? { sourceIri } : {}),
    ...(version ? { version } : {}),
  };

  if (ref.type === 'class' || ref.type === 'property') {
    const termIri = nonBlank(ref.termIri);
    if (!termIri) return null;
    return { type: ref.type, ...common, termIri };
  }
  if (ref.type === 'branch' || ref.type === 'valueSet') {
    const termBaseIri = nonBlank(ref.termBaseIri);
    if (!termBaseIri) return null;
    return { type: ref.type, ...common, termBaseIri };
  }
  return { type: 'ontology', ...common };
}

/**
 * Canonical deduplication and cache key for a constraint reference, invariant to object property
 * insertion order and display-only version labels while distinguishing reference kind, canonical
 * source identity, resource IRI, and pinned vs floating release identity.
 */
export function canonicalReferenceKey(ref: ConstraintReference): string {
  const termIri = ref.type === 'class' || ref.type === 'property' ? ref.termIri : '';
  const termBaseIri = ref.type === 'branch' || ref.type === 'valueSet' ? ref.termBaseIri : '';
  let versionIdentity = 'alias:latest';
  if (ref.version && typeof ref.version === 'object') {
    const id = ref.version.id;
    versionIdentity = id.trim().toLowerCase() === 'latest' ? 'alias:latest' : `pin:${id}`;
  }
  return JSON.stringify([
    ref.type,
    ref.sourceSystem ?? '',
    ref.sourceAcronym,
    ref.sourceIri ?? '',
    termIri,
    termBaseIri,
    versionIdentity,
  ]);
}

/** The source acronym of a key {@link canonicalReferenceKey} produced, or null for any other string. */
export function referenceKeyAcronym(key: string): string | null {
  try {
    const parts: unknown = JSON.parse(key);
    return Array.isArray(parts) && parts.length === 7 && typeof parts[2] === 'string' ? parts[2] : null;
  } catch {
    return null;
  }
}

/** Validates an incoming descriptor payload and strips unsafe or malformed links. */
export function sanitizeResourceDescription(raw: unknown, expected: ConstraintReference): ResourceDescription | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const candidate = raw as Record<string, unknown>;
  const constraint = normalizeConstraintReference(candidate['constraint'] as ConstraintReference | undefined);
  if (!constraint) return null;
  if (constraint.type !== expected.type || constraint.sourceAcronym !== expected.sourceAcronym) return null;
  if (
    (expected.type === 'class' || expected.type === 'property') &&
    (constraint.type !== expected.type || constraint.termIri !== expected.termIri)
  ) {
    return null;
  }
  if (
    (expected.type === 'branch' || expected.type === 'valueSet') &&
    (constraint.type !== expected.type || constraint.termBaseIri !== expected.termBaseIri)
  ) {
    return null;
  }
  if (expected.sourceSystem && constraint.sourceSystem !== expected.sourceSystem) {
    return null;
  }
  if (expected.sourceIri && constraint.sourceIri !== expected.sourceIri) {
    return null;
  }
  // An exact pin must come back unchanged. A tag or date can resolve to its content hash.
  if (expected.version && typeof expected.version === 'object' && isPinnedConstraintReference(expected)) {
    if (!constraint.version || typeof constraint.version !== 'object') return null;
    const requested = expected.version.id;
    const resolved = constraint.version.id;
    const hash = /^[a-f0-9]{64}$/i;
    if (requested !== resolved && (hash.test(requested) || !hash.test(resolved))) return null;
  }
  const rawLinks = candidate['links'];
  if (rawLinks === undefined) {
    return { constraint };
  }
  const validLinks = landingLink(rawLinks as ConstraintLinks);
  return validLinks ? { constraint, links: validLinks } : { constraint };
}

export function sourceReference(source: SpecTermSource): ConstraintReference | null {
  if (!source.acronym) return null;
  const common = {
    sourceAcronym: source.acronym,
    ...(source.sourceSystem ? { sourceSystem: source.sourceSystem } : {}),
    ...(source.sourceIri ? { sourceIri: source.sourceIri } : {}),
    ...(source.versionId ? { version: { id: source.versionId } } : {}),
  };
  switch (source.kind) {
    case 'ontology':
      return { type: 'ontology', ...common };
    case 'branch':
    case 'valueSet':
      return source.uri ? { type: source.kind, ...common, termBaseIri: source.uri } : null;
    case 'class':
    case 'value':
      return source.uri ? { type: 'class', ...common, termIri: source.uri } : null;
    default:
      return null;
  }
}

/** The instance has an identifier and label; its template supplies source and version context. */
export function termReference(controlled: ControlledInfo, iri: string | null | undefined): ConstraintReference | null {
  if (!iri) return null;
  const all = controlledTermAttributionSourcesOf(controlled);
  const exact = all.filter((source) => ['class', 'value'].includes(source.kind) && source.uri === iri);
  const candidates = exact.length ? exact : all;
  if (candidates.length === 0 || candidates.some((source) => !source.acronym)) return null;
  const refs = candidates.map((source): ConstraintReference => ({
    type: 'class',
    sourceAcronym: source.acronym!,
    termIri: iri,
    ...(source.sourceSystem ? { sourceSystem: source.sourceSystem } : {}),
    ...(source.sourceIri ? { sourceIri: source.sourceIri } : {}),
    ...(source.versionId ? { version: { id: source.versionId } } : {}),
  }));
  const unique = new Map(refs.map((ref) => [canonicalReferenceKey(ref), ref]));
  return unique.size === 1 ? [...unique.values()][0] : null;
}
