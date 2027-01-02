import type { NormalizedInputPurposeRule } from '../a11y/input-purpose';

/**
 * Typed accessors for host-supplied configuration.
 *
 * Host configs are validated and filtered by `checkCeeConfig` before reaching these
 * helpers; `Boolean()` and `String()` coerce defensively so callers always receive
 * typed values with explicit defaults.
 */
export type CeeConfig = Record<string, unknown>;

/** The one runtime spelling of every host configuration key. */
export const CEE_CONFIG_KEY = {
  showTemplateDescription: 'showTemplateDescription',
  previewMode: 'previewMode',
  wrapFieldNames: 'wrapFieldNames',
  showFieldType: 'showFieldType',
  suppressEmptyFieldErrors: 'suppressEmptyFieldErrors',
  required: 'required',
  readOnlyMode: 'readOnlyMode',
  trustTemplateRichText: 'trustTemplateRichText',
  showDownloadMenu: 'showDownloadMenu',
  showExpandCollapseAll: 'showExpandCollapseAll',
  inputPurposes: 'inputPurposes',
  inputPurpose: 'inputPurpose',
  terminologyBaseUrl: 'terminologyBaseUrl',
  bridgeBaseUrl: 'bridgeBaseUrl',
  defaultLanguage: 'defaultLanguage',
  fallbackLanguage: 'fallbackLanguage',
  languageMapPathPrefix: 'languageMapPathPrefix',
} as const;

export function configFlag(config: CeeConfig, key: string, current: boolean): boolean {
  return config != null && Object.hasOwn(config, key) ? Boolean(config[key]) : current;
}

export function configText(config: CeeConfig, key: string, current: string): string {
  return config != null && Object.hasOwn(config, key) ? String(config[key]) : current;
}

export function configInputPurposes(config: CeeConfig, key: string): readonly NormalizedInputPurposeRule[] {
  if (config == null || !Object.hasOwn(config, key)) {
    return [];
  }
  const value = config[key];
  return Array.isArray(value) ? (value as readonly NormalizedInputPurposeRule[]) : [];
}

export function configInputPurpose(config: CeeConfig, key: string): string | null {
  const value = configText(config, key, '');
  return value === '' ? null : value;
}

/**
 * Where a CEDAR service is, or nothing.
 *
 * The two keys naming a server — `bridgeBaseUrl` and `terminologyBaseUrl` —
 * have no default, because CEE cannot know which deployment it is embedded in.
 * Null is what "the host named no server" reads as downstream, and the empty
 * string is folded into it: a host that sets the key to `""` has named no server
 * either, and prepending it would turn every endpoint into a relative URL
 * addressed at the host's own origin.
 */
export function baseUrl(config: CeeConfig, key: string): string | null {
  const value = configText(config, key, '');
  return value === '' ? null : value;
}
