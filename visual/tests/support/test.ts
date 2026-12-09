import { test as base } from '@playwright/test';

export * from '@playwright/test';

/**
 * Gives WebKit on Linux the pointer focus of Safari on macOS, where people use it.
 *
 * Safari focuses no button, checkbox or radio button that a pointer presses. The control that had
 * focus loses it to the nearest focusable element around the pressed one, such as a dialog or an
 * element with a `tabindex`, or to the page when there is none. WebKit on Linux focuses the pressed
 * control, as Chromium and Firefox do, so a component that acts when focus leaves it passes there
 * and fails in Safari. CI and the reactor run this suite in a Linux container, and only this script
 * lets them see the difference.
 *
 * The script cancels the engine's handling of the press, which is what focuses the control, and
 * moves focus itself once the page's own listeners have run. The page still sees a press nobody
 * cancelled, as it would in Safari, so code that tells a cancelled press from a pointer press keeps
 * working. When the page cancels the press itself, focus stays where it was, as in every browser.
 *
 * Links and anything draggable are left alone, because cancelling a press on one also cancels
 * dragging it. A label whose text is pressed moves focus as Safari does, and the engine then
 * focuses its control, which Safari would not. Both cases still fail a component that acts on that
 * first move. Workspace's browser suite carries the same script.
 */
function safariPointerFocus() {
  const control =
    'button, input[type="checkbox"], input[type="radio"], input[type="button"], input[type="submit"], input[type="reset"]';
  const focusable = "[tabindex], a[href], [contenteditable=''], [contenteditable='true'], dialog";
  const parent = (node: Element): Element | null => {
    if (node.parentElement) return node.parentElement;
    const root = node.getRootNode();
    return root instanceof ShadowRoot ? root.host : null;
  };
  /** The focused element itself, inside any shadow roots, where `document.activeElement` is their host. */
  const focused = (): Element | null => {
    let active = document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    return active;
  };
  // Presses this script cancelled, and those among them the page cancelled as well.
  const ours = new WeakSet<Event>();
  const theirs = new WeakSet<Event>();
  const prevent = Event.prototype.preventDefault;
  const prevented = Object.getOwnPropertyDescriptor(Event.prototype, 'defaultPrevented')?.get;
  if (!prevented) return;
  Event.prototype.preventDefault = function (this: Event) {
    if (ours.has(this)) theirs.add(this);
    return prevent.call(this);
  };
  Object.defineProperty(Event.prototype, 'defaultPrevented', {
    configurable: true,
    enumerable: true,
    get(this: Event) {
      return ours.has(this) ? theirs.has(this) : prevented.call(this);
    },
  });
  let pending: { event: MouseEvent; control: Element } | undefined;
  const settle = () => {
    const press = pending;
    pending = undefined;
    if (!press || theirs.has(press.event)) return;
    let around = parent(press.control);
    while (around && !around.matches(focusable)) around = parent(around);
    if (around instanceof HTMLElement || around instanceof SVGElement) around.focus({ preventScroll: true });
    else {
      const active = focused();
      if (active instanceof HTMLElement || active instanceof SVGElement) active.blur();
    }
  };
  window.addEventListener(
    'mousedown',
    (event) => {
      settle();
      const path = event.composedPath();
      const pressed = path.find((node): node is Element => node instanceof Element && node.matches(control));
      if (event.button !== 0 || !pressed || pressed.matches(':disabled')) return;
      if (path.some((node) => node instanceof Element && node.getAttribute('draggable') === 'true')) return;
      ours.add(event);
      prevent.call(event);
      pending = { event, control: pressed };
    },
    { capture: true },
  );
  // The page's listeners have run once the press reaches the window again. A press whose
  // propagation the page stopped moves focus before the button's release instead.
  window.addEventListener('mousedown', (event) => {
    if (pending?.event === event) settle();
  });
  window.addEventListener('mouseup', settle, { capture: true });
}

/** Every spec's `test`: Playwright's own, whose page gives WebKit on Linux Safari's pointer focus. */
export const test = base.extend({
  page: async ({ page, browserName }, use) => {
    if (process.platform !== 'darwin' && browserName === 'webkit') await page.addInitScript(safariPointerFocus);
    await use(page);
  },
});
