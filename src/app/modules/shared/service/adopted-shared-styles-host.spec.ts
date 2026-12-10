// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { AdoptedSharedStylesHost } from './adopted-shared-styles-host';
import { resetConstructableStylesheetsCacheForTesting } from './adopted-stylesheets';

class FakeCSSStyleSheet {
  static instances: FakeCSSStyleSheet[] = [];
  cssText = '';
  replaceSync(text: string): void {
    if (text.includes('__THROW__')) {
      throw new Error('bad rule');
    }
    this.cssText = text;
  }
  constructor() {
    FakeCSSStyleSheet.instances.push(this);
  }
}

class FakeShadowRoot {
  readonly nodeType = Node.DOCUMENT_FRAGMENT_NODE;
  readonly host = document.createElement('div');
  adoptedStyleSheets: CSSStyleSheet[] = [];
  readonly children: Element[] = [];
  appendChild<T extends Node>(child: T): T {
    this.children.push(child as unknown as Element);
    Object.defineProperty(child, 'parentNode', { value: this, configurable: true });
    return child;
  }
}

describe('AdoptedSharedStylesHost', () => {
  const origCssStyleSheet = globalThis.CSSStyleSheet;
  const origShadowRoot = globalThis.ShadowRoot;

  afterEach(() => {
    globalThis.CSSStyleSheet = origCssStyleSheet;
    globalThis.ShadowRoot = origShadowRoot;
    FakeCSSStyleSheet.instances = [];
    resetConstructableStylesheetsCacheForTesting();
  });

  it('shares a single CSSStyleSheet per style across multiple shadow roots and removes unused styles', () => {
    globalThis.CSSStyleSheet = FakeCSSStyleSheet as unknown as typeof CSSStyleSheet;
    globalThis.ShadowRoot = FakeShadowRoot as unknown as typeof ShadowRoot;
    resetConstructableStylesheetsCacheForTesting();

    const host = new AdoptedSharedStylesHost(document, 'cee');
    const root1 = new FakeShadowRoot();
    const root2 = new FakeShadowRoot();

    host.addHost(root1 as unknown as ShadowRoot);
    host.addStyles(['.a { color: red; }']);
    host.addStyles(['.a { color: red; }']); // second mount reuses sheet
    host.addHost(root2 as unknown as ShadowRoot);

    expect(FakeCSSStyleSheet.instances.length).toBe(2); // 1 probe + 1 style sheet
    expect(root1.adoptedStyleSheets.length).toBe(1);
    expect(root2.adoptedStyleSheets).toEqual(root1.adoptedStyleSheets);
    expect(root1.children.length).toBe(0);

    // One usage remains: style stays attached.
    host.removeStyles(['.a { color: red; }']);
    expect(root1.adoptedStyleSheets.length).toBe(1);
    expect(root2.adoptedStyleSheets.length).toBe(1);

    // Last usage dropped: sheet removed from all shadow roots.
    host.removeStyles(['.a { color: red; }']);
    expect(root1.adoptedStyleSheets.length).toBe(0);
    expect(root2.adoptedStyleSheets.length).toBe(0);

    host.addStyles(['.b { color: blue; }']);
    expect(root1.adoptedStyleSheets.length).toBe(1);
    host.removeHost(root1 as unknown as ShadowRoot);
    expect(root1.adoptedStyleSheets.length).toBe(0);

    host.ngOnDestroy();
  });

  it('falls back to <style> elements with CSP nonce when constructable stylesheets are unavailable', () => {
    (globalThis as Record<string, unknown>)['CSSStyleSheet'] = undefined;
    globalThis.ShadowRoot = FakeShadowRoot as unknown as typeof ShadowRoot;
    resetConstructableStylesheetsCacheForTesting();

    const host = new AdoptedSharedStylesHost(document, 'cee', 'nonce-123');
    const root = document.createElement('div').attachShadow({ mode: 'open' });
    host.addHost(root);
    host.addStyles(['.x { display: block; }']);

    const styleEl = root.querySelector('style');
    expect(styleEl?.textContent).toBe('.x { display: block; }');
    expect(styleEl?.getAttribute('nonce')).toBe('nonce-123');

    host.removeStyles(['.x { display: block; }']);
    expect(root.querySelector('style')).toBeNull();
    host.ngOnDestroy();
  });

  it('falls back per stylesheet if replaceSync rejects a rule and supports external links', () => {
    globalThis.CSSStyleSheet = FakeCSSStyleSheet as unknown as typeof CSSStyleSheet;
    globalThis.ShadowRoot = FakeShadowRoot as unknown as typeof ShadowRoot;
    resetConstructableStylesheetsCacheForTesting();

    const host = new AdoptedSharedStylesHost(document, 'cee', 'n1');
    const root = new FakeShadowRoot();
    host.addHost(root as unknown as ShadowRoot);
    host.addStyles(['/* __THROW__ */'], ['/extra.css']);

    expect(root.children.length).toBe(2);
    expect(root.children[0].tagName).toBe('STYLE');
    expect(root.children[0].getAttribute('nonce')).toBe('n1');
    expect(root.children[1].tagName).toBe('LINK');

    const root2 = new FakeShadowRoot();
    host.addHost(root2 as unknown as ShadowRoot);
    expect(root2.children.length).toBe(2);

    host.removeHost(root2 as unknown as ShadowRoot);
    host.removeStyles(['/* __THROW__ */'], ['/extra.css']);
    host.ngOnDestroy();
  });

  it('tracks fallback inline CSS registered before the first shadow host attaches', () => {
    globalThis.CSSStyleSheet = FakeCSSStyleSheet as unknown as typeof CSSStyleSheet;
    globalThis.ShadowRoot = FakeShadowRoot as unknown as typeof ShadowRoot;
    resetConstructableStylesheetsCacheForTesting();

    const host = new AdoptedSharedStylesHost(document, 'cee', 'n2');
    host.addStyles(['/* __THROW__ */']);
    const root = new FakeShadowRoot();
    host.addHost(root as unknown as ShadowRoot);

    expect(root.children.length).toBe(1);
    expect(root.children[0].tagName).toBe('STYLE');
    expect(root.children[0].getAttribute('nonce')).toBe('n2');

    host.removeStyles(['/* __THROW__ */']);
    host.ngOnDestroy();
  });
});
