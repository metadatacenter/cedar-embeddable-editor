// @vitest-environment jsdom
import { CSP_NONCE, ElementRef, Injector, runInInjectionContext } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { CssVarNamespacer } from '@angular/platform-browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetConstructableStylesheetsCacheForTesting } from '../service/adopted-stylesheets';

class FakeCSSStyleSheet {
  static instances: FakeCSSStyleSheet[] = [];
  cssText = '';
  replaceSync(text: string): void {
    this.cssText = text;
  }
  constructor() {
    FakeCSSStyleSheet.instances.push(this);
  }
}

describe('ShadowRootStyles', () => {
  const origCssStyleSheet = globalThis.CSSStyleSheet;

  afterEach(() => {
    globalThis.CSSStyleSheet = origCssStyleSheet;
    FakeCSSStyleSheet.instances = [];
    resetConstructableStylesheetsCacheForTesting();
    vi.resetModules();
  });

  it('reuses one cached CSSStyleSheet across shadow roots and prepends it before component styles', async () => {
    globalThis.CSSStyleSheet = FakeCSSStyleSheet as unknown as typeof CSSStyleSheet;
    resetConstructableStylesheetsCacheForTesting();
    vi.doMock('./shadow-root-css', () => ({ SHADOW_ROOT_CSS: '.a{color:var(--%NS%c);}' }));
    const { ShadowRootStyles } = await import('./shadow-root-styles.directive');

    const makeHost = (existingSheets: CSSStyleSheet[] = []) => {
      const el = document.createElement('div');
      const shadow = el.attachShadow({ mode: 'open' });
      Object.defineProperty(shadow, 'adoptedStyleSheets', {
        value: existingSheets,
        writable: true,
        configurable: true,
      });
      return { el, shadow };
    };

    const existing = new FakeCSSStyleSheet() as unknown as CSSStyleSheet;
    const h1 = makeHost([existing]);
    const h2 = makeHost();

    for (const h of [h1, h2]) {
      const injector = Injector.create({
        providers: [
          { provide: ElementRef, useValue: new ElementRef(h.el) },
          { provide: DOCUMENT, useValue: document },
          { provide: CssVarNamespacer, useValue: { namespace: (s: string) => s + 'cedar_' } },
        ],
      });
      runInInjectionContext(injector, () => new ShadowRootStyles());
    }

    expect(h1.shadow.adoptedStyleSheets.length).toBe(2);
    expect((h1.shadow.adoptedStyleSheets[0] as unknown as FakeCSSStyleSheet).cssText).toBe('.a{color:var(--cedar_c);}');
    expect(h1.shadow.adoptedStyleSheets[1]).toBe(existing);
    expect(h2.shadow.adoptedStyleSheets[0]).toBe(h1.shadow.adoptedStyleSheets[0]);
    expect(h1.shadow.querySelector('style')).toBeNull();
  });

  it('falls back to a nonce-bearing <style> tag when constructable stylesheets are unavailable', async () => {
    (globalThis as Record<string, unknown>)['CSSStyleSheet'] = undefined;
    resetConstructableStylesheetsCacheForTesting();
    vi.doMock('./shadow-root-css', () => ({ SHADOW_ROOT_CSS: '.b{margin:0;}' }));
    const { ShadowRootStyles } = await import('./shadow-root-styles.directive');

    const el = document.createElement('div');
    const shadow = el.attachShadow({ mode: 'open' });
    const injector = Injector.create({
      providers: [
        { provide: ElementRef, useValue: new ElementRef(el) },
        { provide: DOCUMENT, useValue: document },
        { provide: CSP_NONCE, useValue: 'abc-nonce' },
        { provide: CssVarNamespacer, useValue: { namespace: (s: string) => s } },
      ],
    });
    runInInjectionContext(injector, () => new ShadowRootStyles());

    const styleEl = shadow.querySelector('style');
    expect(styleEl?.textContent).toBe('.b{margin:0;}');
    expect(styleEl?.getAttribute('nonce')).toBe('abc-nonce');
  });
});
