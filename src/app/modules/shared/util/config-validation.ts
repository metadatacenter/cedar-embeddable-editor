/**
 * What CEE will say about a configuration a host handed it, and what it will read.
 *
 * The declarations the package ships describe this surface, and a TypeScript host
 * gets a compile error for a misspelled key or a wrong value. A JavaScript host has
 * no such protection, and used to be answered with silence — an unknown key is
 * simply never read, which looks exactly like a key that works.
 *
 * Both answers come from one pass, because for a while they disagreed. This said
 * "Ignored." and meant it as a description of the reader downstream, which coerces
 * instead: `readOnlyMode: 'false'` locked the form, since a non-empty string is
 * truthy; `terminologyBaseUrl: 7` built the endpoint `7bioportal/integrated-search`;
 * and a base URL missing its slash produced `…/terminologybioportal/…` and was used.
 * A message that says a value was ignored while the value takes effect is worse than
 * no message, so the check now decides what CEE reads rather than describing what it
 * hoped the reader did.
 *
 * One bad key still costs only that key. Refusing a whole configuration over one of
 * them would take an editor a host had configured acceptably and leave it with none,
 * and configuration is applied once, so there is nothing to fall back to.
 */

import { CEE_CONFIG_KEY } from './config-reader';
import { checkContextualSuggestionsConfig } from './contextual-suggestion.model';

/** What a key's value has to be. */
export type ExpectedConfigType = 'boolean' | 'string' | 'object';

/** Shared configuration keys accepted by both `<cedar-embeddable-editor>` and `<cedar-embeddable-field>`. */
export const CEE_COMMON_CONFIG_SCHEMA: Readonly<Record<string, ExpectedConfigType>> = {
  [CEE_CONFIG_KEY.previewMode]: 'boolean',
  [CEE_CONFIG_KEY.suppressEmptyFieldErrors]: 'boolean',
  [CEE_CONFIG_KEY.readOnlyMode]: 'boolean',
  [CEE_CONFIG_KEY.trustTemplateRichText]: 'boolean',
  [CEE_CONFIG_KEY.terminologyBaseUrl]: 'string',
  [CEE_CONFIG_KEY.bridgeBaseUrl]: 'string',
  [CEE_CONFIG_KEY.defaultLanguage]: 'string',
  [CEE_CONFIG_KEY.fallbackLanguage]: 'string',
  [CEE_CONFIG_KEY.languageMapPathPrefix]: 'string',
};

/** Configuration keys accepted by `<cedar-embeddable-editor>`. */
export const CEE_CONFIG_SCHEMA: Readonly<Record<string, ExpectedConfigType>> = {
  ...CEE_COMMON_CONFIG_SCHEMA,
  [CEE_CONFIG_KEY.showTemplateDescription]: 'boolean',
  [CEE_CONFIG_KEY.wrapFieldNames]: 'boolean',
  [CEE_CONFIG_KEY.showDownloadMenu]: 'boolean',
  [CEE_CONFIG_KEY.showExpandCollapseAll]: 'boolean',
  [CEE_CONFIG_KEY.contextualSuggestions]: 'object',
};

/** Configuration keys accepted by `<cedar-embeddable-field>`. */
export const CEF_CONFIG_SCHEMA: Readonly<Record<string, ExpectedConfigType>> = {
  ...CEE_COMMON_CONFIG_SCHEMA,
  [CEE_CONFIG_KEY.showFieldType]: 'boolean',
  [CEE_CONFIG_KEY.required]: 'boolean',
};

/**
 * Union of every key either element reads, and what it expects.
 *
 * `cee-public-api.spec.ts` holds `CEE_CONFIG_SCHEMA` and `CEF_CONFIG_SCHEMA`
 * against `CeeConfig`, `CedarEmbeddableFieldConfig`, and their runtime readers.
 */
export const CONFIG_SCHEMA: Readonly<Record<string, ExpectedConfigType>> = {
  ...CEE_CONFIG_SCHEMA,
  ...CEF_CONFIG_SCHEMA,
};

/** Levenshtein distance, capped: only used to suggest a key the host probably meant. */
const distance = (a: string, b: string): number => {
  const previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const candidate = Math.min(previous[j] + 1, previous[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = previous[j];
      previous[j] = candidate;
    }
  }
  return previous[b.length];
};

/** The known key closest to an unknown one, when there is a plausible candidate. */
const didYouMean = (key: string, schema: Readonly<Record<string, ExpectedConfigType>>): string | null => {
  const known = Object.keys(schema);
  let best: string | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const candidate of known) {
    const d = distance(key.toLowerCase(), candidate.toLowerCase());
    if (d < bestDistance) {
      bestDistance = d;
      best = candidate;
    }
  }
  // A third of the key's length, so a long key tolerates a bigger slip than a short
  // one and nothing unrelated is offered as a suggestion.
  return best !== null && bestDistance <= Math.max(2, Math.floor(key.length / 3)) ? best : null;
};

const describe = (value: unknown): string => (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value);

/** What a value that failed the check reads as, which is the same as never sending it. */
const IGNORED = 'Ignored, and the key reads as unset.';

/**
 * Normalize an endpoint base URL or path to end in exactly one slash, matching CED and CETP.
 *
 * Accepts absolute `http(s)` URLs or root/dot-relative paths (`/…`, `./…`, `../…`).
 * Rejects other schemes (`javascript:`, `data:`, `file:`), protocol-relative `//host`,
 * embedded credentials, queries, fragments, backslashes, and control characters/whitespace in paths.
 */
export function normalizeEndpointUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/[?#\\]/.test(trimmed)) return null;
  const slashed = `${trimmed.replace(/\/+$/, '')}/`;
  if (/^(\/(?!\/)|\.\.?\/)/.test(trimmed)) {
    return /\s/.test(trimmed) || [...trimmed].some((ch) => ch.charCodeAt(0) < 0x20) ? null : slashed;
  }
  if (!/^https?:\/\//i.test(trimmed) || /^https?:\/\/[^/]*@/i.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username !== '' || parsed.password !== '') return null;
  return `${parsed.href.replace(/\/+$/, '')}/`;
}

/**
 * A checked configuration: what to tell the host, and what CEE may read.
 *
 * `usable` is null only when the host handed over something that is not a
 * configuration at all. An object always yields one, possibly empty — a
 * configuration whose every key was refused still says "I want the defaults", which
 * is what an empty one says too.
 */
export interface CheckedCeeConfig {
  problems: string[];
  usable: Record<string, unknown> | null;
}

/**
 * Everything wrong with a configuration, and the part of it the element will read.
 *
 * Returns both rather than reporting anything, so the rules can be tested without a
 * message handler and the caller decides how loud to be.
 */
export const checkCeeConfig = (
  config: unknown,
  schema: Readonly<Record<string, ExpectedConfigType>> = CEE_CONFIG_SCHEMA,
): CheckedCeeConfig => {
  if (config === null || typeof config !== 'object' || Array.isArray(config)) {
    return { problems: [`Configuration must be an object, but was ${describe(config)}. Ignored.`], usable: null };
  }

  const problems: string[] = [];
  const usable: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(config as Record<string, unknown>)) {
    if (value === undefined) {
      continue;
    }
    const expected = schema[key];
    if (expected === undefined) {
      if (Object.hasOwn(CONFIG_SCHEMA, key)) {
        const owner = Object.hasOwn(CEF_CONFIG_SCHEMA, key) ? 'cedar-embeddable-field' : 'cedar-embeddable-editor';
        problems.push(`Configuration key "${key}" applies only to <${owner}>. It has no effect here.`);
      } else {
        const suggestion = didYouMean(key, schema);
        problems.push(
          `Unknown configuration key "${key}". It has no effect.` +
            (suggestion ? ` Did you mean "${suggestion}"?` : ''),
        );
      }
      continue;
    }

    if (expected === 'object') {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        problems.push(`Configuration key "${key}" expects an object, but was ${describe(value)}. ${IGNORED}`);
        continue;
      }
      if (key === CEE_CONFIG_KEY.contextualSuggestions) {
        const checked = checkContextualSuggestionsConfig(value);
        if (checked.normalized === null) {
          problems.push(...checked.problems);
          continue;
        }
        usable[key] = checked.normalized;
        continue;
      }
    } else if (typeof value !== expected) {
      problems.push(`Configuration key "${key}" expects a ${expected}, but was ${describe(value)}. ${IGNORED}`);
      continue;
    }

    usable[key] = value;
  }

  // Run over the survivors, so a key already refused for its type is not refused
  // twice for its shape.
  problems.push(...normalizeBaseUrls(usable));
  return { problems, usable };
};

const BASE_URL_KEYS = [
  CEE_CONFIG_KEY.bridgeBaseUrl,
  CEE_CONFIG_KEY.terminologyBaseUrl,
  CEE_CONFIG_KEY.languageMapPathPrefix,
] as const;

/**
 * Validate and normalize service and language-map base URLs.
 *
 * Matches CED and CETP: missing trailing slashes are normalized to a single `/`,
 * blank strings fold to unset (`""`), and unsafe schemes, credentials, queries, or
 * fragments are rejected and dropped.
 */
const normalizeBaseUrls = (usable: Record<string, unknown>): string[] => {
  const problems: string[] = [];

  for (const key of BASE_URL_KEYS) {
    const base = usable[key];
    if (typeof base !== 'string') continue;
    const normalized = normalizeEndpointUrl(base);
    if (normalized === null) {
      problems.push(
        `Configuration key "${key}" must be an http(s) URL or relative path without credentials, a query or a fragment, but was "${base}". ${IGNORED}`,
      );
      delete usable[key];
    } else {
      usable[key] = normalized;
    }
  }

  return problems;
};
