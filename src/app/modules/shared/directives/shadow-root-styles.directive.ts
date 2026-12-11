import { CSP_NONCE, Directive, ElementRef, inject } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { CssVarNamespacer } from '@angular/platform-browser';
import { isAdoptableShadowRoot, tryCreateConstructableStyleSheet } from '../service/adopted-stylesheets';
import { SHADOW_ROOT_CSS } from './shadow-root-css';

interface CachedShadowRootSheet {
  source: string;
  sheet: CSSStyleSheet;
}

const compiledShadowRootSheets = new WeakMap<Document, Map<string, CachedShadowRootSheet>>();

function getOrCreateShadowRootSheet(doc: Document, prefix: string): CSSStyleSheet | null {
  let byPrefix = compiledShadowRootSheets.get(doc);
  const cached = byPrefix?.get(prefix);
  if (cached && cached.source === SHADOW_ROOT_CSS) {
    return cached.sheet;
  }
  const resolvedCss = SHADOW_ROOT_CSS.replace(/%NS%/g, prefix);
  const sheet = tryCreateConstructableStyleSheet(resolvedCss, doc);
  if (!sheet) {
    return null;
  }
  if (!byPrefix) {
    byPrefix = new Map();
    compiledShadowRootSheets.set(doc, byPrefix);
  }
  byPrefix.set(prefix, { source: SHADOW_ROOT_CSS, sheet });
  return sheet;
}

/**
 * Inserts CEE's stylesheet into the shadow root of the component it is a host directive of.
 *
 * The editor and the single field render into shadow roots of their own, and both roots take the
 * same stylesheet. Declared as each component's own style, it reached the bundle twice, about
 * 82 kB a copy. Angular keeps a component's styles as a string in that component's definition, and
 * shares a string only between components of one file. The stylesheet is now compiled once, before
 * the Angular build, and shared across shadow roots via Constructable Stylesheets when supported
 * (falling back to a nonce-bearing `<style>` element otherwise).
 *
 * Prepending the compiled sheet keeps it ahead of child component styles uniformly across the first
 * and every subsequent editor or field mount.
 *
 * @stylesheet ./shadow-root.scss
 */
@Directive({ standalone: true })
export class ShadowRootStyles {
  constructor() {
    const root = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement.shadowRoot;
    if (!root) throw new Error('ShadowRootStyles is a host directive of a component with ViewEncapsulation.ShadowDom.');
    // An empty stylesheet means a build configuration in `angular.json` lacks the file replacement,
    // and would render every control unstyled.
    if (!SHADOW_ROOT_CSS) throw new Error('CEE was built without its compiled shadow-root stylesheet.');
    // The compiled stylesheet marks each custom property's namespace with `%NS%`, as Angular's
    // compiler does, and Angular's renderer replaces it with the namespace's prefix.
    const prefix = inject(CssVarNamespacer).namespace('--').slice('--'.length);
    const doc = root.ownerDocument ?? inject(DOCUMENT);
    if (isAdoptableShadowRoot(root)) {
      const sheet = getOrCreateShadowRootSheet(doc, prefix);
      if (sheet) {
        try {
          const current = Array.from(root.adoptedStyleSheets);
          if (!current.includes(sheet)) {
            root.adoptedStyleSheets = [sheet, ...current];
          }
          return;
        } catch {
          // Cross-realm or restricted shadow root; fall back to inline <style>.
        }
      }
    }
    const style = doc.createElement('style');
    const nonce = inject(CSP_NONCE, { optional: true });
    if (nonce) style.setAttribute('nonce', nonce);
    style.textContent = SHADOW_ROOT_CSS.replace(/%NS%/g, prefix);
    root.appendChild(style);
  }
}
