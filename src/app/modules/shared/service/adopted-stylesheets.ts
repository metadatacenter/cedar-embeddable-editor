/**
 * Helpers for sharing compiled `CSSStyleSheet` instances across Shadow DOM roots
 * via Constructable Stylesheets (`shadowRoot.adoptedStyleSheets`).
 */

let cachedConstructableSupport: boolean | null = null;

/**
 * Whether this runtime supports constructing synchronous `CSSStyleSheet`
 * instances with `replaceSync`.
 */
export function supportsConstructableStylesheets(): boolean {
  if (cachedConstructableSupport !== null) {
    return cachedConstructableSupport;
  }
  if (typeof CSSStyleSheet === 'undefined' || typeof CSSStyleSheet.prototype?.replaceSync !== 'function') {
    cachedConstructableSupport = false;
    return false;
  }
  try {
    const probe = new CSSStyleSheet();
    probe.replaceSync('');
    cachedConstructableSupport = true;
  } catch {
    cachedConstructableSupport = false;
  }
  return cachedConstructableSupport;
}

/**
 * Clear the constructable stylesheet capability cache (used by unit tests).
 */
export function resetConstructableStylesheetsCacheForTesting(): void {
  cachedConstructableSupport = null;
}

/**
 * Compile `cssText` into a reusable `CSSStyleSheet`, returning `null` when
 * constructable stylesheets are unavailable or reject the stylesheet text.
 */
export function tryCreateConstructableStyleSheet(cssText: string, doc?: Document | null): CSSStyleSheet | null {
  const Ctor = doc?.defaultView?.CSSStyleSheet ?? (typeof CSSStyleSheet !== 'undefined' ? CSSStyleSheet : undefined);
  if (!Ctor || typeof Ctor.prototype?.replaceSync !== 'function') {
    return null;
  }
  if (!doc && !supportsConstructableStylesheets()) {
    return null;
  }
  try {
    const sheet = new Ctor();
    sheet.replaceSync(cssText);
    return sheet;
  } catch {
    return null;
  }
}

/**
 * Whether `node` has a mutable, iterable `adoptedStyleSheets` list (such as a `ShadowRoot`).
 */
export function hasAdoptableStyleSheets(node: object | null | undefined): node is ShadowRoot {
  if (!node || !('adoptedStyleSheets' in node)) {
    return false;
  }
  const adopted = (node as ShadowRoot).adoptedStyleSheets;
  return Boolean(adopted) && typeof (adopted as unknown as Iterable<unknown>)[Symbol.iterator] === 'function';
}

/**
 * Whether `node` is specifically a `ShadowRoot` whose `adoptedStyleSheets` can be updated.
 */
export function isAdoptableShadowRoot(node: Node | null | undefined): node is ShadowRoot {
  if (!node) {
    return false;
  }
  const RealmShadowRoot =
    node.ownerDocument?.defaultView?.ShadowRoot ?? (typeof ShadowRoot !== 'undefined' ? ShadowRoot : undefined);
  const isShadow = RealmShadowRoot
    ? node instanceof RealmShadowRoot
    : 'host' in node && node.nodeType === Node.DOCUMENT_FRAGMENT_NODE;
  return isShadow && hasAdoptableStyleSheets(node);
}
