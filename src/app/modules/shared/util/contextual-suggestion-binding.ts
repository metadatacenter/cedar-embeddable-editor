import { AbstractContainerArtifact, TemplateField } from 'cedar-model-typescript-library';
import { FieldComponent } from '../models/component/field-component.model';
import { ControlledInfo } from '../models/info/controlled-info.model';
import { InputType } from '../models/input-type.model';
import { CedarTemplate } from '../models/template/cedar-template.model';
import { validAbsoluteFieldIri } from '../validation/absolute-iri';
import { ValidationCode } from '../validation/validation-problem.model';
import { DataContext } from './data-context';
import { pathKey } from './problem-index';
import { ContextualTemplateBinding } from './contextual-suggestion.model';

/** Live identity and constraint digest for one controlled target field in a loaded template. */
export interface LiveTargetBinding {
  readonly templateId: string;
  readonly templateVersion: string | null;
  readonly targetPath: readonly string[];
  readonly targetFieldId: string | null;
  readonly bindingDigest: string;
}

interface RawSchemaNode {
  '@id'?: unknown;
  type?: unknown;
  properties?: Record<string, RawSchemaNode>;
  items?: RawSchemaNode;
  _valueConstraints?: Record<string, unknown>;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98,
  0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8,
  0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819,
  0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
  0xc67178f2,
]);

/** Synchronous, zero-dependency SHA-256 hex digest for canonical binding keys in Node and browser. */
export function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLength = bytes.length * 8;
  const paddedLength = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000), false);
  view.setUint32(paddedLength - 4, bitLength >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7].map((part) => part.toString(16).padStart(8, '0')).join('');
}

/** Deterministic canonical JSON serialization with recursively sorted object keys. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map((item) => (item === undefined ? 'null' : canonicalJson(item))).join(',') + ']';
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return '{' + keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',') + '}';
}

function rawSchemaNodeAt(dataContext: DataContext, path: readonly string[]): RawSchemaNode | null {
  const representation = dataContext.templateRepresentation;
  let current = ((representation instanceof CedarTemplate ? representation.stored : null) ??
    dataContext.templateInput) as RawSchemaNode | null | undefined;
  if (!current || typeof current !== 'object') return null;
  for (const step of path) {
    current = current.properties?.[step];
    if (!current || typeof current !== 'object') return null;
    if (current.type === 'array') {
      current = current.items;
      if (!current || typeof current !== 'object') return null;
    }
  }
  return current;
}

/** Extract the exact template `@id` and `pav:version` from a loaded DataContext. */
export function extractTemplateIdentity(dataContext: DataContext): {
  templateId: string | null;
  templateVersion: string | null;
} {
  const representation = dataContext.templateRepresentation;
  if (!(representation instanceof CedarTemplate)) {
    return { templateId: null, templateVersion: null };
  }
  const templateId = representation.isBasedOn?.trim() || null;
  const parsedVersion = representation.parsed?.pav_version?.getValue()?.trim() || null;
  const storedRawVersion = (representation.stored as Record<string, unknown> | null)?.['pav:version'];
  const storedVersion =
    typeof storedRawVersion === 'string' && storedRawVersion.trim() ? storedRawVersion.trim() : null;
  return {
    templateId,
    templateVersion: parsedVersion ?? storedVersion,
  };
}

/** Extract the exact field `@id` along `path` from the parsed model (JSON/YAML independent) or raw schema. */
export function extractFieldId(dataContext: DataContext, path: readonly string[]): string | null {
  const representation = dataContext.templateRepresentation;
  if (representation instanceof CedarTemplate && representation.parsed) {
    let container: AbstractContainerArtifact = representation.parsed;
    for (let i = 0; i < path.length; i++) {
      const child = container.getChild(path[i]);
      if (child === null) break;
      if (i === path.length - 1) {
        const fieldId = (child as TemplateField).at_id?.getValue()?.trim();
        if (fieldId) return fieldId;
      } else if ('getChild' in child && typeof child.getChild === 'function') {
        container = child as AbstractContainerArtifact;
      } else {
        break;
      }
    }
  }
  const raw = rawSchemaNodeAt(dataContext, path);
  return typeof raw?.['@id'] === 'string' && raw['@id'].trim() ? raw['@id'].trim() : null;
}

/**
 * Compute the deterministic SHA-256 hex binding digest for a target controlled field.
 *
 * Covers template ID, template version, target path, target field ID, and the complete
 * controlled constraints (sources, release pins, branch depths, value sets, classes, actions).
 * Any change to revision, source, pin, depth, exclusion, or action alters the digest.
 */
export function computeContextualBindingDigest(input: {
  readonly templateId: string;
  readonly templateVersion: string | null;
  readonly targetPath: readonly string[];
  readonly targetFieldId: string | null;
  readonly controlledInfo: ControlledInfo;
}): string {
  return sha256Hex(
    canonicalJson({
      v: 1,
      templateId: input.templateId,
      templateVersion: input.templateVersion,
      targetPath: input.targetPath,
      targetFieldId: input.targetFieldId,
      controlledConstraints: {
        ontologies: input.controlledInfo.ontologies ?? [],
        branches: input.controlledInfo.branches ?? [],
        valueSets: input.controlledInfo.valueSets ?? [],
        classes: input.controlledInfo.classes ?? [],
        actions: input.controlledInfo.actions ?? [],
      },
    }),
  );
}

/** Resolve the live binding identity of a target field, or null if the template has no `@id`. */
export function resolveLiveTargetBinding(dataContext: DataContext, target: FieldComponent): LiveTargetBinding | null {
  const { templateId, templateVersion } = extractTemplateIdentity(dataContext);
  if (!templateId) return null;
  const targetFieldId = extractFieldId(dataContext, target.path);
  const bindingDigest = computeContextualBindingDigest({
    templateId,
    templateVersion,
    targetPath: target.path,
    targetFieldId,
    controlledInfo: target.controlledInfo,
  });
  return {
    templateId,
    templateVersion,
    targetPath: [...target.path],
    targetFieldId,
    bindingDigest,
  };
}

/**
 * Exact binding check. Requires matching `templateId`, at least one of `templateVersion`
 * or `bindingDigest`, and exact match on every declared binding attribute.
 */
export function matchesTemplateBinding(binding: ContextualTemplateBinding, live: LiveTargetBinding): boolean {
  if (binding.templateId !== live.templateId) return false;
  const hasVersion = binding.templateVersion !== undefined;
  const hasDigest = binding.bindingDigest !== undefined;
  if (!hasVersion && !hasDigest) return false;
  if (hasVersion && binding.templateVersion !== live.templateVersion) return false;
  if (hasDigest && binding.bindingDigest!.toLowerCase() !== live.bindingDigest.toLowerCase()) return false;
  return true;
}

export function pathsEqual(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((segment, index) => segment === b[index]);
}

export function isSupportedVersion(version: unknown): boolean {
  if (version === undefined) return true;
  if (version === 'latest') return true;
  if (version !== null && typeof version === 'object' && !Array.isArray(version)) {
    const keys = Object.keys(version as Record<string, unknown>);
    const id = (version as Record<string, unknown>)['id'];
    if (typeof id !== 'string' || id.trim().length === 0) return false;
    const allowedKeys = new Set(['id', 'effectiveDate', 'declaredVersion']);
    return keys.every((key) => allowedKeys.has(key));
  }
  return false;
}

/** True only when every declared constraint source on the field pins an exact immutable release. */
export function isFullyPinnedConstraint(controlledInfo: ControlledInfo): boolean {
  const all = [
    ...(controlledInfo.ontologies ?? []),
    ...(controlledInfo.branches ?? []),
    ...(controlledInfo.valueSets ?? []),
    ...(controlledInfo.classes ?? []),
  ];
  return all.length > 0 && all.every((entry) => entry.version !== undefined && entry.version !== 'latest');
}

const KNOWN_VALUE_CONSTRAINT_KEYS = new Set([
  'requiredValue',
  'multipleChoice',
  'defaultValue',
  'valueRecommendationEnabled',
  'ontologies',
  'valueSets',
  'classes',
  'branches',
  'actions',
  'literals',
  'minLength',
  'maxLength',
  'regex',
  'numberType',
  'unitOfMeasure',
  'minValue',
  'maxValue',
  'decimalPlace',
  'temporalType',
  'timezoneEnabled',
  'inputTimeFormat',
  'temporalGranularity',
]);

/**
 * Check whether the target field is eligible and all of its declared controlled
 * constraint semantics are understood. Fails closed on hidden, non-controlled,
 * unconstrained, invalid, or unknown/unsupported constraint shapes.
 */
export function isTargetFieldEligible(dataContext: DataContext, target: FieldComponent): boolean {
  if (target.hidden || target.hiddenInTemplate) return false;
  if (target.basicInfo?.inputType !== InputType.controlled) return false;

  const info = target.controlledInfo;
  if (!info) return false;

  const ontologies = info.ontologies ?? [];
  const branches = info.branches ?? [];
  const valueSets = info.valueSets ?? [];
  const classes = info.classes ?? [];
  const actions = info.actions ?? [];

  if (ontologies.length === 0 && branches.length === 0 && valueSets.length === 0 && classes.length === 0) {
    return false;
  }

  // Fail closed if validation already recorded an invalid template constraint on this field.
  const targetKey = pathKey(target.path);
  const hasTemplateConstraintProblem = dataContext.dataQualityReport?.problems?.some(
    (problem) => problem.code === ValidationCode.templateConstraint && pathKey(problem.path) === targetKey,
  );
  if (hasTemplateConstraintProblem) return false;

  for (const ontology of ontologies) {
    if (!isSupportedVersion(ontology.version)) return false;
    if (!ontology.acronym?.trim() && !ontology.uri?.trim() && !ontology.iri?.trim()) return false;
  }

  for (const branch of branches) {
    if (!isSupportedVersion(branch.version)) return false;
    if (!branch.uri?.trim() || !validAbsoluteFieldIri(branch.uri)) return false;
    if (
      branch.maxDepth !== undefined &&
      (typeof branch.maxDepth !== 'number' || !Number.isInteger(branch.maxDepth) || branch.maxDepth < 0)
    ) {
      return false;
    }
  }

  for (const valueSet of valueSets) {
    if (!isSupportedVersion(valueSet.version)) return false;
    if (!valueSet.uri?.trim() && !valueSet.vsCollection?.trim()) return false;
  }

  for (const cls of classes) {
    if (!isSupportedVersion(cls.version)) return false;
    if (!cls.uri?.trim() || !validAbsoluteFieldIri(cls.uri)) return false;
  }

  for (const action of actions) {
    if (action.action !== 'delete' && action.action !== 'move') return false;
    if (!action.termUri?.trim()) return false;
    if (action.action === 'move' && (typeof action.to !== 'number' || !Number.isInteger(action.to))) return false;
  }

  // Inspect raw template `_valueConstraints` when available to fail closed on unknown
  // constraint keys or dropped/unsupported action kinds that the parser omitted.
  const rawNode = rawSchemaNodeAt(dataContext, target.path);
  const rawConstraints = rawNode?._valueConstraints;
  if (rawConstraints && typeof rawConstraints === 'object' && !Array.isArray(rawConstraints)) {
    for (const key of Object.keys(rawConstraints)) {
      if (!KNOWN_VALUE_CONSTRAINT_KEYS.has(key)) {
        return false;
      }
    }
    const rawActions = rawConstraints['actions'];
    if (rawActions !== undefined) {
      if (!Array.isArray(rawActions)) return false;
      for (const rawAction of rawActions) {
        if (!rawAction || typeof rawAction !== 'object' || Array.isArray(rawAction)) return false;
        const kind = (rawAction as Record<string, unknown>)['action'];
        if (kind !== 'delete' && kind !== 'move') return false;
      }
    }
    for (const sourceKey of ['ontologies', 'branches', 'valueSets', 'classes'] as const) {
      const entries = rawConstraints[sourceKey];
      if (entries === undefined) continue;
      if (!Array.isArray(entries)) return false;
      for (const entry of entries) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
        if (!isSupportedVersion((entry as Record<string, unknown>)['version'])) return false;
      }
    }
  }

  return true;
}

/** True when `iri` is excluded by any `delete` action on the field. */
export function isExcludedByAction(controlledInfo: ControlledInfo, iri: string): boolean {
  return (controlledInfo.actions ?? []).some((action) => action.action === 'delete' && action.termUri === iri);
}

/**
 * True when `iri` is a branch root that the picker would not offer on a branch-only field.
 *
 * CEDAR's branch retrieval (`DESCENDANTS`) omits the branch root unless it is explicitly
 * enumerated in `classes` (or supplied by an ontology/value set source).
 */
export function isDisallowedBranchRoot(controlledInfo: ControlledInfo, iri: string): boolean {
  const branches = controlledInfo.branches ?? [];
  const matchesBranchRoot = branches.some((branch) => branch.uri === iri);
  if (!matchesBranchRoot) return false;

  const explicitlyListedClass = (controlledInfo.classes ?? []).some((cls) => cls.uri === iri);
  if (explicitlyListedClass) return false;

  const hasOtherExpandableSources =
    (controlledInfo.ontologies?.length ?? 0) > 0 || (controlledInfo.valueSets?.length ?? 0) > 0;
  return !hasOtherExpandableSources;
}

/**
 * Locally provable explicit class match: only unpinned explicit classes (`version` omitted
 * or `'latest'`) with an exact matching `uri`, non-empty trusted label, and no `delete` action.
 *
 * Pinned explicit classes must be verified against the terminology server because a pinned
 * release may omit an enumerated class.
 */
export function findLocallyProvableClass(
  controlledInfo: ControlledInfo,
  iri: string,
): { iri: string; label: string; links?: { landingPage?: string; icon?: string } } | null {
  if (isExcludedByAction(controlledInfo, iri)) return null;
  for (const entry of controlledInfo.classes ?? []) {
    if (entry.uri !== iri) continue;
    // Pinned classes are not locally provable — the pinned release may omit them.
    if (entry.version !== undefined && entry.version !== 'latest') continue;
    const label = (entry.prefLabel?.trim() || entry.label?.trim() || '').trim();
    if (!label) continue;
    const links = sanitizeLinks(entry.links);
    return {
      iri,
      label,
      ...(links ? { links } : {}),
    };
  }
  return null;
}

const isSafeHttpUrl = (value: unknown): value is string => {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
};

/** Keep only safe http(s) link fields; reject javascript:/data:/untrusted URLs. */
export function sanitizeLinks(links: unknown): { landingPage?: string; icon?: string } | undefined {
  if (!links || typeof links !== 'object' || Array.isArray(links)) return undefined;
  const record = links as Record<string, unknown>;
  const landingPage = isSafeHttpUrl(record['landingPage']) ? record['landingPage'].trim() : undefined;
  const icon = isSafeHttpUrl(record['icon']) ? record['icon'].trim() : undefined;
  if (!landingPage && !icon) return undefined;
  return {
    ...(landingPage ? { landingPage } : {}),
    ...(icon ? { icon } : {}),
  };
}
