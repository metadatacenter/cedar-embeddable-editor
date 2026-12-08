// @vitest-environment jsdom
import type { NgElementConstructor } from '@angular/elements';
import { CEDAR_CUSTOM_ELEMENT_NAME, defineCustomElementOnce, withPublicMembers } from './custom-element';

describe('defineCustomElementOnce', () => {
  it('does not create or redefine an element that is already registered', () => {
    let createCount = 0;
    let defineCount = 0;
    const existingElement = class extends HTMLElement {};
    const registry = {
      get: () => existingElement,
      define: () => {
        defineCount++;
      },
    } as Pick<CustomElementRegistry, 'define' | 'get'>;

    defineCustomElementOnce(
      CEDAR_CUSTOM_ELEMENT_NAME,
      () => {
        createCount++;
        return class extends HTMLElement {};
      },
      registry,
    );

    expect(createCount).toBe(0);
    expect(defineCount).toBe(0);
  });

  it('defines the element when the name is available', () => {
    const cedarElement = class extends HTMLElement {};
    let definedName: string | undefined;
    let definedElement: CustomElementConstructor | undefined;
    const registry = {
      get: () => undefined,
      define: (name: string, element: CustomElementConstructor) => {
        definedName = name;
        definedElement = element;
      },
    } as Pick<CustomElementRegistry, 'define' | 'get'>;

    defineCustomElementOnce(CEDAR_CUSTOM_ELEMENT_NAME, () => cedarElement, registry);

    expect(definedName).toBe(CEDAR_CUSTOM_ELEMENT_NAME);
    expect(definedElement).toBe(cedarElement);
  });
});

describe('withPublicMembers', () => {
  it('provides safe pre-connect fallbacks, delegates when connected, and prevents overwriting', () => {
    let connected = false;
    class FakeNgElement extends HTMLElement {
      ngElementStrategy = {
        getInputValue: (prop: string) => {
          if (!connected) return undefined;
          if (prop === 'data') return { ok: true };
          if (prop === 'action') return (arg: string) => `ran:${arg}`;
          return undefined;
        },
      };
    }

    const Extended = withPublicMembers(
      FakeNgElement as unknown as NgElementConstructor<unknown>,
      { data: () => ({ ok: false }) },
      { action: () => 'pre-connect' },
    );
    customElements.define('cee-test-extended', Extended);
    const el = document.createElement('cee-test-extended') as HTMLElement & {
      data: { ok: boolean };
      action: (arg: string) => string;
    };

    expect(el.data).toEqual({ ok: false });
    expect(el.action('x')).toBe('pre-connect');

    connected = true;
    expect(el.data).toEqual({ ok: true });
    expect(el.action('x')).toBe('ran:x');

    expect(() => {
      (el as unknown as Record<string, unknown>)['data'] = {};
    }).toThrow();
    expect(() => {
      (el as unknown as Record<string, unknown>)['action'] = () => 'hack';
    }).toThrow();
  });
});
