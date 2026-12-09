import { AbstractControl } from '@angular/forms';
import { fromEvent, Observable } from 'rxjs';
import { filter, switchMap, takeUntil } from 'rxjs/operators';

/**
 * What to do with a search box when the user leaves it.
 *
 * The external authority widgets — ORCID, ROR, PFAS, PubMed, RRID, NIH Grant,
 * DOI — are search boxes over an authority. The control holds whatever is being
 * typed; a value only exists once a term is picked from the autocomplete, and
 * only the pick reaches the model. So text left behind in the box on blur names
 * nothing, and cannot be saved.
 *
 * Six of the seven widgets left it there. The field then showed text the
 * instance did not contain — worse than an empty field, because it looks filled
 * and reads back blank. ORCID was the only one that reconciled on blur, and the
 * five simplest widgets had never had a blur handler at all; their `mat-error`
 * markup for "not a valid X and has been cleared" was decoration over a code
 * path that did not exist.
 *
 * The rule is here rather than in each component because those six are copies
 * of each other and had already drifted: ROR carried the revert machinery but
 * never bound it to anything, so it was dead in a different way.
 */
export type BlurOutcome = 'unchanged' | 'reverted' | 'cleared';

/** What `panelPressesOffSuggestions` reads of a box's `MatAutocompleteTrigger`. */
export interface LookupPanelTrigger {
  readonly panelOpen: boolean;
  /** The panel's element carries the autocomplete's `id`, which the box names in `aria-controls`. */
  readonly autocomplete: { readonly id: string };
}

export class AuthoritySearchControl {
  /**
   * Reconcile the box with the value behind it.
   *
   * - `unchanged` — the text is the selected term's display text, or the box is
   *   empty and nothing was selected. Nothing to do.
   * - `reverted` — the text was edited away from a term that is still selected,
   *   so the term's display text is restored. The edit named nothing; the value
   *   is untouched.
   * - `cleared` — text with no term behind it. Removed; the widget reports the
   *   discard as a warning while normal validators decide whether empty is an
   *   actual error (for example, when the field is required).
   *
   * @param selectedDisplay what the box reads when the selected term is shown,
   *                        or `''`/null when no term is selected.
   */
  static reconcileOnBlur(control: AbstractControl, selectedDisplay: string | null): BlurOutcome {
    const typed = (control.value ?? '').toString().trim();
    const selected = (selectedDisplay ?? '').trim();

    if (typed === selected) {
      return 'unchanged';
    }
    if (selected) {
      // A term is still selected; the half-typed edit over the top of it goes.
      control.setValue(selectedDisplay, { emitEvent: false });
      return 'reverted';
    }
    if (!typed) {
      return 'unchanged';
    }
    control.setValue('', { emitEvent: true });
    control.markAsTouched();
    return 'cleared';
  }

  /**
   * The presses inside a box's open suggestion panel that land on no suggestion.
   *
   * A press moves focus out of the box before its click arrives. On a suggestion
   * that is expected: `selectionStarting` marks the blur as the user reaching for
   * it, and the selection settles the box. Anywhere else in the panel, on a
   * "Searching…", "No results found" or "Search failed" notice or on the panel's
   * padding, the blur reads as the user leaving. The box then discarded the query
   * being typed, or put back the term it was editing, and the lookup started again
   * on what was left. Cancelling these presses keeps focus in the box, as a press
   * on the panel cannot mean leaving it. A press on the panel's scroll bar keeps
   * the browser's handling.
   *
   * Only listens while the box has focus, so a form of many lookup fields holds one
   * listener at a time. That is also the only time a press can take focus from the
   * box. The listener sits on the box's root, the editor's shadow root, where
   * `CedarOverlayContainer` draws the panels. In the editor's page, Chromium, Firefox
   * and WebKit all ran a capture listener on the document as passive, so there it
   * could not cancel the press.
   */
  static panelPressesOffSuggestions(trigger: LookupPanelTrigger, box: HTMLElement): Observable<MouseEvent> {
    return fromEvent(box, 'focus').pipe(
      switchMap(() =>
        fromEvent<MouseEvent>(box.getRootNode(), 'mousedown', { capture: true }).pipe(
          takeUntil(fromEvent(box, 'blur')),
        ),
      ),
      filter(
        (event) =>
          trigger.panelOpen && AuthoritySearchControl.pressesPanelOffSuggestion(event, trigger.autocomplete.id),
      ),
    );
  }

  /**
   * Whether `event` presses the panel with the id `panelId` somewhere other than an enabled
   * suggestion or the panel's scroll bar. Read while the press is dispatched, as its path is
   * empty afterwards.
   */
  static pressesPanelOffSuggestion(event: MouseEvent, panelId: string): boolean {
    if (event.button !== 0) {
      return false;
    }
    const path = event.composedPath();
    const panel = path.find((node): node is HTMLElement => node instanceof HTMLElement && node.id === panelId);
    if (!panel) {
      return false;
    }
    const option = path.find(
      (node): node is Element => node instanceof Element && node.getAttribute('role') === 'option',
    );
    if (option) {
      return option.getAttribute('aria-disabled') === 'true';
    }
    if (path[0] !== panel) {
      return true;
    }
    // The scroll bar lies outside the client area. The event's offsets are measured from its target
    // as a listener sees it, which a shadow root's boundary can retarget to the host, so the press
    // is measured from the panel's own bounds.
    const bounds = panel.getBoundingClientRect();
    const x = event.clientX - bounds.left - panel.clientLeft;
    const y = event.clientY - bounds.top - panel.clientTop;
    return x < panel.clientWidth && y < panel.clientHeight;
  }
}
