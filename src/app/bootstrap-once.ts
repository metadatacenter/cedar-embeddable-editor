export interface CedarEditorBootstrapState {
  cedarEmbeddableEditorBootstrap?: Promise<unknown>;
  /**
   * The version of the bundle that won the bootstrap slot, published for anyone
   * debugging which copy of CEE a page is actually running. Declared here beside
   * the slot it belongs to, so `main.ts` can set it through the same typed window
   * reference rather than casting to `any` twice.
   */
  cedarEmbeddableEditorVersion?: string;
}

/**
 * Resolve the page's CSP nonce for `<style>` tags installed by standalone bundles.
 *
 * Matches CED and CEVCD: checks `ngCspNonce` on `<body>` or any descendant, then
 * `<meta name="csp-nonce">`, then the `<script>` element that loaded the bundle.
 */
export function resolveCspNonce(
  doc: Document | undefined = typeof document === 'undefined' ? undefined : document,
  scriptNonce: string | null = null,
): string | null {
  if (!doc) return null;
  const nonce =
    doc.body?.getAttribute('ngCspNonce') ||
    doc.body?.querySelector('[ngCspNonce]')?.getAttribute('ngCspNonce') ||
    doc.querySelector('meta[name="csp-nonce"]')?.getAttribute('content') ||
    scriptNonce;
  return nonce ? nonce.trim() || null : null;
}

/**
 * Claim the page-wide CEE bootstrap slot before Angular starts asynchronously.
 *
 * A custom-element lookup alone is not enough here: two copies of the bundle can
 * both run before the first Angular bootstrap has registered the element.
 */
export function bootstrapCedarEditorOnce(
  state: CedarEditorBootstrapState,
  bootstrap: () => Promise<unknown>,
  reportError: (error: unknown) => void,
  alreadyDefined: () => boolean = () => false,
): void {
  if (state.cedarEmbeddableEditorBootstrap || alreadyDefined()) {
    return;
  }

  const bootstrapPromise = bootstrap();
  state.cedarEmbeddableEditorBootstrap = bootstrapPromise;
  void bootstrapPromise.catch(reportError);
}
