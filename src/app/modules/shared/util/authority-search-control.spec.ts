// @vitest-environment jsdom
/**
 * Presses inside a lookup box's suggestion panel that land on no suggestion.
 *
 * A press on a "No results found" notice or on the panel's padding moved focus out of the box,
 * and the box then discarded the query being typed. `AuthoritySearchControl` names those presses
 * so the fields can cancel them, and leaves suggestions and the scroll bar alone.
 */
import { AuthoritySearchControl } from './authority-search-control';

const PANEL = 'mat-autocomplete-0';

/** The element matching `selector` inside `root`, which the test drew. */
function found(root: ParentNode, selector: string): HTMLElement {
  const element = root.querySelector(selector);
  if (!(element instanceof HTMLElement)) throw new Error(`Nothing matches ${selector}.`);
  return element;
}

/**
 * A panel at the viewport's origin, 200 pixels wide and tall inside its client area, holding one
 * enabled and one disabled option.
 */
function panel(root: Document | ShadowRoot = document): {
  panel: HTMLElement;
  enabled: HTMLElement;
  notice: HTMLElement;
} {
  const element = document.createElement('div');
  element.id = PANEL;
  element.innerHTML =
    '<div role="option" aria-disabled="false"><span>Homo sapiens</span></div>' +
    '<div role="option" aria-disabled="true">No results found</div>';
  Object.defineProperty(element, 'clientWidth', { value: 200 });
  Object.defineProperty(element, 'clientHeight', { value: 200 });
  (root instanceof Document ? root.body : root).append(element);
  return {
    panel: element,
    enabled: found(element, '[aria-disabled="false"]'),
    notice: found(element, '[aria-disabled="true"]'),
  };
}

/** Dispatch a press on `target` at `clientX`, `clientY`, with the primary button unless told otherwise. */
function press(target: EventTarget, { button = 0, clientX = 10, clientY = 10 } = {}): MouseEvent {
  const event = new MouseEvent('mousedown', {
    bubbles: true,
    composed: true,
    cancelable: true,
    button,
    clientX,
    clientY,
  });
  target.dispatchEvent(event);
  return event;
}

/**
 * Whether a press on `target` presses the panel `panelId` off a suggestion. The answer is read while
 * the press is dispatched, as the fields read it: an event's path is empty once dispatch ends.
 */
function offSuggestion(target: EventTarget, panelId = PANEL, options = {}): boolean {
  let answer: boolean | undefined;
  const read = (event: MouseEvent) => (answer = AuthoritySearchControl.pressesPanelOffSuggestion(event, panelId));
  document.addEventListener('mousedown', read, { capture: true, once: true });
  press(target, options);
  if (answer === undefined) throw new Error('The press never reached the document.');
  return answer;
}

describe('a press in a suggestion panel', () => {
  afterEach(() => document.body.replaceChildren());

  it('is held in the box on a notice, or on the panel itself', () => {
    const { panel: element, notice } = panel();
    expect(offSuggestion(notice)).toBe(true);
    expect(offSuggestion(element)).toBe(true);
  });

  it('is left alone on a suggestion, which the selection guard handles', () => {
    const { enabled } = panel();
    expect(offSuggestion(found(enabled, 'span'))).toBe(false);
  });

  it("is left alone on the panel's scroll bar, outside its client area", () => {
    const { panel: element } = panel();
    expect(offSuggestion(element, PANEL, { clientX: 200 })).toBe(false);
    expect(offSuggestion(element, PANEL, { clientY: 205 })).toBe(false);
  });

  it('is left alone outside the panel, with another button, or on another panel', () => {
    const { notice } = panel();
    const outside = document.createElement('button');
    document.body.append(outside);
    expect(offSuggestion(outside)).toBe(false);
    expect(offSuggestion(notice, PANEL, { button: 2 })).toBe(false);
    expect(offSuggestion(notice, 'mat-autocomplete-1')).toBe(false);
  });

  it("is recognized through a shadow root, as the editor's panels are drawn in one", () => {
    const host = document.createElement('div');
    document.body.append(host);
    const { notice } = panel(host.attachShadow({ mode: 'open' }));
    expect(offSuggestion(notice)).toBe(true);
  });

  it('is reported only while the box has focus and its panel is open', () => {
    const { notice } = panel();
    const trigger = { panelOpen: true, autocomplete: { id: PANEL } };
    const box = document.createElement('input');
    document.body.append(box);
    const reported: MouseEvent[] = [];
    const subscription = AuthoritySearchControl.panelPressesOffSuggestions(trigger, box).subscribe((event) =>
      reported.push(event),
    );

    press(notice);
    expect(reported).toHaveLength(0);
    box.dispatchEvent(new FocusEvent('focus'));
    const held = press(notice);
    expect(reported).toEqual([held]);
    trigger.panelOpen = false;
    press(notice);
    expect(reported).toHaveLength(1);
    trigger.panelOpen = true;
    box.dispatchEvent(new FocusEvent('blur'));
    press(notice);
    expect(reported).toHaveLength(1);
    subscription.unsubscribe();
  });

  it("listens at the box's shadow root, where the editor draws its panels", () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = host.attachShadow({ mode: 'open' });
    const { notice } = panel(root);
    const box = document.createElement('input');
    root.append(box);
    const reported: MouseEvent[] = [];
    const subscription = AuthoritySearchControl.panelPressesOffSuggestions(
      { panelOpen: true, autocomplete: { id: PANEL } },
      box,
    ).subscribe((event) => reported.push(event));
    box.dispatchEvent(new FocusEvent('focus'));
    const held = press(notice);
    expect(reported).toEqual([held]);
    subscription.unsubscribe();
  });
});
