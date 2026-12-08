import type { NgElement, NgElementConstructor } from '@angular/elements';

export const CEDAR_CUSTOM_ELEMENT_NAME = 'cedar-embeddable-editor';
export const CEDAR_EMBEDDABLE_FIELD_CUSTOM_ELEMENT_NAME = 'cedar-embeddable-field';

type CustomElementRegistryLike = Pick<CustomElementRegistry, 'define' | 'get'>;

/**
 * Attach read-only getters and non-writable methods to an Angular Elements constructor.
 *
 * Exposing getters and methods through `@Input()` puts them in `observedAttributes`, lets
 * class-field methods be overwritten by callers, and leaves them `undefined` before
 * `connectedCallback()`. Subclassing the generated `NgElement` keeps them off
 * `observedAttributes`, non-writable, and safe to read or invoke before connection.
 */
export function withPublicMembers<T>(
  base: NgElementConstructor<T>,
  getters: Readonly<Record<string, () => unknown>>,
  methods: Readonly<Record<string, (...args: unknown[]) => unknown>>,
): CustomElementConstructor {
  class ExtendedElement extends (base as unknown as typeof HTMLElement) {}
  for (const [name, fallback] of Object.entries(getters)) {
    Object.defineProperty(ExtendedElement.prototype, name, {
      get(this: NgElement) {
        const value = this.ngElementStrategy.getInputValue(name);
        return value === undefined ? fallback() : value;
      },
      configurable: true,
      enumerable: true,
    });
  }
  for (const [name, fallback] of Object.entries(methods)) {
    Object.defineProperty(ExtendedElement.prototype, name, {
      value(this: NgElement, ...args: unknown[]) {
        const fn = this.ngElementStrategy.getInputValue(name);
        if (typeof fn === 'function') {
          return (fn as (...callArgs: unknown[]) => unknown)(...args);
        }
        return fallback(...args);
      },
      configurable: true,
      enumerable: false,
      writable: false,
    });
  }
  return ExtendedElement;
}

/**
 * Register one of CEE's elements without replacing a definition supplied by an earlier
 * bundle.
 *
 * The name is a parameter because the bundle registers two elements from one
 * bootstrap: the editor, and the `cedar-embeddable-field` element that renders one of
 * its widgets. Registering them together is what keeps a page from taking the editor
 * from one copy of CEE and the field element from another — they describe values in the
 * same model classes, and two versions of those are not one contract.
 */
export function defineCustomElementOnce(
  name: string,
  createElement: () => CustomElementConstructor,
  registry: CustomElementRegistryLike = customElements,
): void {
  if (registry.get(name)) {
    return;
  }

  registry.define(name, createElement());
}
