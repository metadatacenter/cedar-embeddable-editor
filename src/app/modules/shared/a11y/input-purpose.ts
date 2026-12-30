import { FieldComponent } from '../models/component/field-component.model';
import { InputType } from '../models/input-type.model';
import { componentsAlong, occurrencesOnScreen } from '../util/component-location';
import { pathKey } from '../util/problem-index';
import type { HandlerContext } from '../util/handler-context';

/** One validated, immutable input-purpose rule for `<cedar-embeddable-editor>`. */
export interface NormalizedInputPurposeRule {
  readonly path: readonly string[];
  readonly occurrences: readonly number[];
  readonly autocomplete: string;
}

const SECTION_TOKEN = /^section-[a-z0-9._-]+$/;
const GROUP_TOKENS = new Set(['shipping', 'billing']);
const CONTACT_MODIFIERS = new Set(['home', 'work', 'mobile', 'fax', 'pager']);

/** Contact-capable tokens in WCAG 2.2 Section 7 / HTML autofill. */
const CONTACT_TOKENS = new Set(
  'tel tel-country-code tel-national tel-area-code tel-local tel-local-prefix tel-local-suffix tel-extension email impp'.split(
    ' ',
  ),
);

/** Non-contact tokens in WCAG 2.2 Section 7 / HTML autofill. */
const NON_CONTACT_TOKENS = new Set(
  'name honorific-prefix given-name additional-name family-name honorific-suffix nickname username new-password current-password one-time-code organization-title organization street-address address-line1 address-line2 address-line3 address-level4 address-level3 address-level2 address-level1 country country-name postal-code cc-name cc-given-name cc-additional-name cc-family-name cc-number cc-exp cc-exp-month cc-exp-year cc-csc cc-type transaction-currency transaction-amount language bday bday-day bday-month bday-year sex url photo'.split(
    ' ',
  ),
);

const NUMERIC_PURPOSE_TOKENS = new Set([
  'bday-day',
  'bday-month',
  'bday-year',
  'cc-exp-month',
  'cc-exp-year',
  'transaction-amount',
]);

const LINK_PURPOSE_TOKENS = new Set(['url', 'impp', 'photo']);

/**
 * Validate and normalize an HTML / WCAG 2.2 Section 7 autocomplete token sequence.
 *
 * Accepts `[section-*] [shipping|billing] [home|work|mobile|fax|pager] <contact-token>` or
 * `[section-*] [shipping|billing] <non-contact-token>`, matching WHATWG HTML autofill grammar.
 * Rejects `'on'`, `'off'`, `'webauthn'`, unknown tokens, and contact modifiers on non-contact
 * fields so only explicit, scoped personal-information purposes leave `'off'`.
 */
export function normalizeInputPurpose(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === '') {
    return null;
  }
  const tokens = trimmed.split(/\s+/);
  let i = 0;

  if (tokens[i]?.startsWith('section-')) {
    if (!SECTION_TOKEN.test(tokens[i])) {
      return null;
    }
    i++;
  }
  if (tokens[i] !== undefined && GROUP_TOKENS.has(tokens[i])) {
    i++;
  }
  let hasContactModifier = false;
  if (tokens[i] !== undefined && CONTACT_MODIFIERS.has(tokens[i])) {
    hasContactModifier = true;
    i++;
  }

  const fieldToken = tokens[i];
  if (fieldToken === undefined || i !== tokens.length - 1) {
    return null;
  }
  if (CONTACT_TOKENS.has(fieldToken)) {
    return tokens.join(' ');
  }
  if (!hasContactModifier && NON_CONTACT_TOKENS.has(fieldToken)) {
    return tokens.join(' ');
  }
  return null;
}

/** The final field token of a normalized autocomplete sequence (e.g. `'work email'` -> `'email'`). */
export function inputPurposeFieldToken(normalized: string): string {
  const space = normalized.lastIndexOf(' ');
  return space < 0 ? normalized : normalized.slice(space + 1);
}

/** Whether `normalized` is valid for a CEDAR field of `inputType`. */
export function isPurposeCompatibleWithInputType(normalized: string, inputType: string | null): boolean {
  const token = inputPurposeFieldToken(normalized);
  switch (inputType) {
    case InputType.text:
    case InputType.textarea:
      return true;
    case InputType.email:
      return token === 'email';
    case InputType.phoneNumber:
      return token === 'tel' || token.startsWith('tel-');
    case InputType.link:
      return LINK_PURPOSE_TOKENS.has(token);
    case InputType.numeric:
      return NUMERIC_PURPOSE_TOKENS.has(token);
    default:
      return false;
  }
}

/** Index normalized rules by component path for O(1) widget lookup. */
export function indexInputPurposeRules(
  rules: readonly NormalizedInputPurposeRule[],
): ReadonlyMap<string, readonly NormalizedInputPurposeRule[]> {
  const index = new Map<string, NormalizedInputPurposeRule[]>();
  for (const rule of rules) {
    const key = pathKey(rule.path);
    const bucket = index.get(key);
    if (bucket) {
      bucket.push(rule);
    } else {
      index.set(key, [rule]);
    }
  }
  return index;
}

const sameOccurrences = (a: readonly number[], b: readonly number[]): boolean =>
  a.length === b.length && a.every((entry, idx) => entry === b[idx]);

/**
 * Resolve the effective HTML `autocomplete` attribute for `component`.
 *
 * Returns `'off'` unless a validated rule matches the field's path, its active occurrence vector
 * (so personal autofill never bleeds into other entries of a repeating element or field), and its
 * CEDAR input type.
 */
export function resolveInputPurpose(
  rulesByPath: ReadonlyMap<string, readonly NormalizedInputPurposeRule[]>,
  component: FieldComponent,
  handlerContext: HandlerContext | undefined,
): string {
  const candidates = rulesByPath.get(pathKey(component.path));
  if (!candidates || candidates.length === 0) {
    return 'off';
  }
  const template = handlerContext?.dataContext?.templateRepresentation ?? null;
  const entries = handlerContext?.multiInstanceObjectService;
  if (!template || !entries) {
    return 'off';
  }
  const chain = componentsAlong(template, component.path);
  if (!chain) {
    return 'off';
  }
  const active = occurrencesOnScreen(chain, entries);
  if (active.some((index) => index < 0)) {
    return 'off';
  }
  const match = candidates.find((rule) => sameOccurrences(rule.occurrences, active));
  if (!match) {
    return 'off';
  }
  return isPurposeCompatibleWithInputType(match.autocomplete, component.basicInfo.inputType)
    ? match.autocomplete
    : 'off';
}
