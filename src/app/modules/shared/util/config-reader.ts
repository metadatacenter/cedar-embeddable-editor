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
  contextualSuggestions: 'contextualSuggestions',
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

export function configObject<T>(config: CeeConfig, key: string): T | null {
  if (config == null || !Object.hasOwn(config, key)) return null;
  const value = config[key];
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as T) : null;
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
