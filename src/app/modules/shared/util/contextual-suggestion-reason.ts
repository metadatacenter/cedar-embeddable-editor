import { FieldComponent } from '../models/component/field-component.model';
import { pathKey } from './problem-index';
import { ContextualReasonDescriptor } from './contextual-suggestion.model';

const MAX_CUSTOM_REASON_LENGTH = 60;
const MAX_FIELD_LABEL_LENGTH = 40;

const hasControlChar = (value: string): boolean => {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
};
const MARKUP_OR_SCRIPT = /[<>]|&(?:lt|gt|amp|quot|#\d+|#x[0-9a-f]+);|javascript:|data:|vbscript:/i;
const URL_OR_IRI = /\b(?:https?|ftp|mailto|urn|file):|www\./i;
const EMAIL_PATTERN = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const ORCID_PATTERN = /\b\d{4}-\d{4}-\d{4}-\d{3}[\dX]\b/i;
const UUID_PATTERN = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;
const IDENTIFIER_PREFIX_PATTERN =
  /\b(?:user|uid|account|patient|donor|subject|record|sample|accession|biosample|samn|samea|srs|gsm|gse)[-_:#\s]*[a-z0-9]{2,}\b/i;
const LONG_HEX_OR_ACCESSION = /\b[a-f0-9]{16,}\b|\b[A-Z]{2,}\d{5,}\b/;
const PHONE_OR_SSN = /\b\d{3}[-.\s]\d{2,4}[-.\s]\d{4}\b/;
const ANY_DIGIT = /\d/;
const PERSONAL_OR_USER_WORD =
  /\b(?:user|users|author|authors|researcher|researchers|curator|curators|patient|patients|donor|donors|subject|subjects|account|accounts|you|your|yours|email|orcid|uid)\b/i;

const collapseWhitespace = (value: string): string => value.replace(/\s+/g, ' ').trim();

/**
 * Screen an optional candidate-supplied reason string for privacy, small counts,
 * identifiers, URLs, and untrusted markup.
 *
 * Returns clean plain text only when every check passes; otherwise returns `null`
 * so the caller falls back to a safe localized template-field reason.
 */
export function screenContextualReason(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  if (hasControlChar(raw)) return null;
  const text = collapseWhitespace(raw);
  if (!text || text.length > MAX_CUSTOM_REASON_LENGTH) return null;
  if (
    MARKUP_OR_SCRIPT.test(text) ||
    URL_OR_IRI.test(text) ||
    EMAIL_PATTERN.test(text) ||
    ORCID_PATTERN.test(text) ||
    UUID_PATTERN.test(text) ||
    IDENTIFIER_PREFIX_PATTERN.test(text) ||
    LONG_HEX_OR_ACCESSION.test(text) ||
    PHONE_OR_SSN.test(text) ||
    ANY_DIGIT.test(text) ||
    PERSONAL_OR_USER_WORD.test(text)
  ) {
    return null;
  }
  return text;
}

/**
 * Screen a sibling field's template label before inserting it into a localized
 * `"Based on {{context}}"` explanation.
 */
export function screenContextFieldLabel(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  if (hasControlChar(raw)) return null;
  const text = collapseWhitespace(raw);
  if (!text || text.length > MAX_FIELD_LABEL_LENGTH) return null;
  if (
    MARKUP_OR_SCRIPT.test(text) ||
    URL_OR_IRI.test(text) ||
    EMAIL_PATTERN.test(text) ||
    ORCID_PATTERN.test(text) ||
    UUID_PATTERN.test(text) ||
    IDENTIFIER_PREFIX_PATTERN.test(text) ||
    LONG_HEX_OR_ACCESSION.test(text) ||
    PHONE_OR_SSN.test(text) ||
    ANY_DIGIT.test(text)
  ) {
    return null;
  }
  return text;
}

function fieldLabelOf(component: FieldComponent): string {
  const info = component.labelInfo;
  return info?.deploymentLabel ?? info?.preferredLabel ?? info?.label ?? component.name ?? '';
}

/**
 * Produce a short, accessible, privacy-screened reason descriptor for one verified suggestion.
 *
 * Never exposes individual or unsuppressed small counts, user identifiers, instance text,
 * URLs, or markup.
 */
export function buildContextualReasonDescriptor(
  matchedContextPaths: readonly (readonly string[])[],
  siblingComponents: ReadonlyMap<string, FieldComponent>,
  candidateReason?: string,
): ContextualReasonDescriptor {
  const screenedCustom = screenContextualReason(candidateReason);
  if (screenedCustom !== null) {
    return { kind: 'custom', text: screenedCustom };
  }

  const labels: string[] = [];
  const seen = new Set<string>();
  for (const contextPath of matchedContextPaths) {
    const sibling = siblingComponents.get(pathKey(contextPath));
    if (!sibling) continue;
    const screenedLabel = screenContextFieldLabel(fieldLabelOf(sibling));
    if (screenedLabel && !seen.has(screenedLabel.toLowerCase())) {
      seen.add(screenedLabel.toLowerCase());
      labels.push(screenedLabel);
    }
  }

  if (labels.length === 1) {
    return {
      kind: 'translation',
      key: 'ContextualSuggestion.BasedOn',
      params: { context: labels[0] },
    };
  }
  if (labels.length === 2) {
    return {
      kind: 'translation',
      key: 'ContextualSuggestion.BasedOnTwo',
      params: { first: labels[0], second: labels[1] },
    };
  }
  return {
    kind: 'translation',
    key: 'ContextualSuggestion.SuggestedForContext',
  };
}
