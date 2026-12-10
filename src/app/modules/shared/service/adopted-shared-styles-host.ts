import { DOCUMENT } from '@angular/common';
import { APP_ID, CSP_NONCE, Inject, Injectable, OnDestroy, Optional, PLATFORM_ID } from '@angular/core';
import { ɵSharedStylesHost } from '@angular/platform-browser';
import {
  isAdoptableShadowRoot,
  supportsConstructableStylesheets,
  tryCreateConstructableStyleSheet,
} from './adopted-stylesheets';

interface InlineSheetRecord {
  usage: number;
  sheet: CSSStyleSheet;
}

interface ShadowFallbackRecord {
  usage: number;
  elements: Map<ShadowRoot, HTMLStyleElement | HTMLLinkElement>;
}

/**
 * Shares compiled component stylesheets across `<cedar-embeddable-editor>` and
 * `<cedar-embeddable-field>` Shadow DOM roots via `shadowRoot.adoptedStyleSheets`
 * instead of cloning `<style>` nodes into every shadow root.
 *
 * Non-ShadowRoot hosts (for example `document.head` or environments without
 * Constructable Stylesheets) keep standard `SharedStylesHost` `<style>` behavior.
 */
@Injectable()
export class AdoptedSharedStylesHost extends ɵSharedStylesHost implements OnDestroy {
  private readonly hostDoc: Document;
  private readonly hostNonce: string | null;
  private readonly shadowHosts = new Set<ShadowRoot>();
  private readonly shadowInline = new Map<string, InlineSheetRecord>();
  private readonly ownedSheetSet = new Set<CSSStyleSheet>();
  private readonly shadowFallbackInline = new Map<string, ShadowFallbackRecord>();
  private readonly shadowExternal = new Map<string, ShadowFallbackRecord>();
  private cachedShadowSheets: CSSStyleSheet[] | null = null;

  constructor(
    @Inject(DOCUMENT) doc: Document,
    @Inject(APP_ID) appId: string,
    @Optional() @Inject(CSP_NONCE) nonce: string | null = null,
    @Inject(PLATFORM_ID) platformId: object = {},
  ) {
    super(doc, appId, nonce, platformId);
    this.hostDoc = doc;
    this.hostNonce = nonce;
  }

  override addStyles(styles: string[], urls?: string[]): void {
    const newSheets: CSSStyleSheet[] = [];
    const fallbackCss: string[] = [];
    const constructable = supportsConstructableStylesheets();

    for (const css of styles) {
      if (constructable) {
        const existing = this.shadowInline.get(css);
        if (existing) {
          existing.usage++;
          continue;
        }
        const sheet = tryCreateConstructableStyleSheet(css);
        if (sheet) {
          this.shadowInline.set(css, { usage: 1, sheet });
          this.ownedSheetSet.add(sheet);
          newSheets.push(sheet);
          continue;
        }
      }
      if (this.shadowHosts.size > 0 || this.shadowFallbackInline.has(css)) {
        fallbackCss.push(css);
      }
    }

    if (newSheets.length > 0) {
      this.cachedShadowSheets = null;
      for (const root of this.shadowHosts) {
        root.adoptedStyleSheets = [...root.adoptedStyleSheets, ...newSheets];
      }
    }

    for (const css of fallbackCss) {
      this.addFallbackUsage(css, this.shadowFallbackInline, (value) => this.createStyleEl(value));
    }

    if (urls?.length) {
      for (const url of urls) {
        this.addFallbackUsage(url, this.shadowExternal, (value) => this.createLinkEl(value));
      }
    }

    super.addStyles(styles, urls);
  }

  override removeStyles(styles: string[], urls?: string[]): void {
    let removedSheets: Set<CSSStyleSheet> | null = null;

    for (const css of styles) {
      const record = this.shadowInline.get(css);
      if (record) {
        record.usage--;
        if (record.usage <= 0) {
          this.shadowInline.delete(css);
          this.ownedSheetSet.delete(record.sheet);
          (removedSheets ??= new Set()).add(record.sheet);
        }
        continue;
      }
      this.removeFallbackUsage(css, this.shadowFallbackInline);
    }

    if (removedSheets) {
      this.cachedShadowSheets = null;
      for (const root of this.shadowHosts) {
        const current = Array.from(root.adoptedStyleSheets);
        if (current.some((sheet) => removedSheets!.has(sheet))) {
          root.adoptedStyleSheets = current.filter((sheet) => !removedSheets!.has(sheet));
        }
      }
    }

    if (urls?.length) {
      for (const url of urls) {
        this.removeFallbackUsage(url, this.shadowExternal);
      }
    }

    super.removeStyles(styles, urls);
  }

  override addHost(hostNode: Node): void {
    if (!supportsConstructableStylesheets() || !isAdoptableShadowRoot(hostNode)) {
      super.addHost(hostNode);
      return;
    }
    if (this.shadowHosts.has(hostNode)) {
      return;
    }
    this.shadowHosts.add(hostNode);

    const sheets = this.getActiveShadowSheets();
    if (sheets.length > 0) {
      const existing = Array.from(hostNode.adoptedStyleSheets);
      hostNode.adoptedStyleSheets =
        existing.length === 0 ? sheets : [...existing, ...sheets.filter((s) => !existing.includes(s))];
    }

    for (const [css, record] of this.shadowFallbackInline) {
      const el = this.appendToShadowHost(hostNode, this.createStyleEl(css));
      record.elements.set(hostNode, el);
    }
    for (const [url, record] of this.shadowExternal) {
      const el = this.appendToShadowHost(hostNode, this.createLinkEl(url));
      record.elements.set(hostNode, el);
    }
  }

  override removeHost(hostNode: Node): void {
    if (!isAdoptableShadowRoot(hostNode) || !this.shadowHosts.delete(hostNode)) {
      super.removeHost(hostNode);
      return;
    }

    if (this.ownedSheetSet.size > 0 && hostNode.adoptedStyleSheets.length > 0) {
      const current = Array.from(hostNode.adoptedStyleSheets);
      if (current.some((sheet) => this.ownedSheetSet.has(sheet))) {
        hostNode.adoptedStyleSheets = current.filter((sheet) => !this.ownedSheetSet.has(sheet));
      }
    }

    for (const record of [...this.shadowFallbackInline.values(), ...this.shadowExternal.values()]) {
      const el = record.elements.get(hostNode);
      if (el) {
        el.remove();
        record.elements.delete(hostNode);
      }
    }
  }

  override ngOnDestroy(): void {
    for (const hostNode of [...this.shadowHosts]) {
      this.removeHost(hostNode);
    }
    this.shadowInline.clear();
    this.ownedSheetSet.clear();
    this.shadowFallbackInline.clear();
    this.shadowExternal.clear();
    this.cachedShadowSheets = null;
    super.ngOnDestroy();
  }

  private getActiveShadowSheets(): CSSStyleSheet[] {
    if (this.cachedShadowSheets === null) {
      this.cachedShadowSheets = Array.from(this.shadowInline.values(), (record) => record.sheet);
    }
    return this.cachedShadowSheets;
  }

  private addFallbackUsage(
    key: string,
    records: Map<string, ShadowFallbackRecord>,
    createEl: (value: string) => HTMLStyleElement | HTMLLinkElement,
  ): void {
    const existing = records.get(key);
    if (existing) {
      existing.usage++;
      return;
    }
    const elements = new Map<ShadowRoot, HTMLStyleElement | HTMLLinkElement>();
    for (const root of this.shadowHosts) {
      elements.set(root, this.appendToShadowHost(root, createEl(key)));
    }
    records.set(key, { usage: 1, elements });
  }

  private removeFallbackUsage(key: string, records: Map<string, ShadowFallbackRecord>): void {
    const record = records.get(key);
    if (!record) {
      return;
    }
    record.usage--;
    if (record.usage <= 0) {
      for (const el of record.elements.values()) {
        el.remove();
      }
      records.delete(key);
    }
  }

  private appendToShadowHost<T extends HTMLStyleElement | HTMLLinkElement>(root: ShadowRoot, el: T): T {
    if (this.hostNonce) {
      el.setAttribute('nonce', this.hostNonce);
    }
    return root.appendChild(el);
  }

  private createStyleEl(cssText: string): HTMLStyleElement {
    const style = this.hostDoc.createElement('style');
    style.textContent = cssText;
    return style;
  }

  private createLinkEl(url: string): HTMLLinkElement {
    const link = this.hostDoc.createElement('link');
    link.setAttribute('rel', 'stylesheet');
    link.setAttribute('href', url);
    return link;
  }
}
