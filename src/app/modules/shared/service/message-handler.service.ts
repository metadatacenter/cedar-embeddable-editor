import { Injectable } from '@angular/core';
import { CeeEventHandler } from '../../../cee-public-api';

/**
 * Routes CEE diagnostics and lifecycle callbacks (`trace`, `error`, `valueChanged`,
 * and `ready`) to the console and to an optional host-supplied `CeeEventHandler`.
 *
 * A handler is invoked only for the methods it defines, so `{ error }` on its own
 * is valid and will not receive traces.
 */
@Injectable({
  providedIn: 'root',
})
export class MessageHandlerService {
  private eventHandler: CeeEventHandler | null = null;
  private readyEmitted = false;

  constructor() {}

  /**
   * Install the host's handler, replacing any handler already installed.
   *
   * Replaceable on purpose, unlike the inputs that decide what the editor is — the
   * reasoning is on `eventHandler` in the public API. Traced *after* the swap, so the
   * message reaches the handler now listening rather than the one just displaced: a
   * page whose diagnostics stopped arriving can see that something took the slot,
   * which is the only symptom a silent replacement leaves.
   */
  injectEventHandler(value: CeeEventHandler | null): void {
    const replaced = this.eventHandler !== null;
    this.eventHandler = value;
    if (replaced && value !== null) {
      this.trace('CEDAR Embeddable Editor: "eventHandler" replaced; this handler receives from now on.');
    }
  }

  /**
   * Hand a message to the host's handler, if it wants this kind.
   *
   * Wrapped, because a handler is someone else's code running inside CEE's call stack:
   * a host that throws from it would otherwise take out whatever CEE was doing —
   * reading an instance, building a report — and the failure would present as a CEE
   * bug. The throw is reported on the console rather than swallowed, since a broken
   * handler is worth knowing about and this is the only place that can say so.
   */
  private emit(kind: 'trace' | 'error', label: string, value: object | null = null): void {
    const handler = this.eventHandler;
    const method = handler?.[kind];
    if (typeof method !== 'function') {
      return;
    }
    try {
      // `.call`, not `method(...)`: a handler may be a class instance whose
      // method reads `this`, and detaching it from the object would break that.
      method.call(handler, label, value);
    } catch (e) {
      console.error('CEE ERROR: the injected eventHandler threw from ' + kind + '()');
      console.error(e);
    }
  }

  trace(label: string): void {
    this.emit('trace', label);
  }

  traceGroup(group: string, label: string): void {
    this.emit('trace', group + ' : ' + label);
  }

  traceObject(label: string, value: object): void {
    this.emit('trace', label, value);
  }

  error(label: string): void {
    console.error('CEE ERROR: ' + label);
    this.emit('error', label);
  }

  errorObject(label: string, value: object): void {
    console.error('CEE ERROR: ' + label);
    console.error(value);
    this.emit('error', label, value);
  }

  /** Tell a listening host that a field mutation changed the serialized instance. */
  valueChanged(path: string[], value: unknown): void {
    const handler = this.eventHandler;
    const method = handler?.valueChanged;
    if (typeof method !== 'function') {
      return;
    }
    try {
      method.call(handler, [...path], value);
    } catch (e) {
      console.error('CEE ERROR: the injected eventHandler threw from valueChanged()');
      console.error(e);
    }
  }

  /** Tell a listening host that this element's first form render completed. */
  ready(): void {
    if (this.readyEmitted) {
      return;
    }
    this.readyEmitted = true;
    const handler = this.eventHandler;
    const method = handler?.ready;
    if (typeof method !== 'function') {
      return;
    }
    try {
      method.call(handler);
    } catch (e) {
      console.error('CEE ERROR: the injected eventHandler threw from ready()');
      console.error(e);
    }
  }
}
