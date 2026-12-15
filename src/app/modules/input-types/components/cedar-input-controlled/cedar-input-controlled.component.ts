import { LookupContext, retireOptions } from '../../../shared/util/lookup-context';
import {
  AfterViewChecked,
  AfterViewInit,
  Component,
  ElementRef,
  Input,
  OnInit,
  QueryList,
  ViewChild,
  ViewChildren,
  ViewEncapsulation,
  ChangeDetectionStrategy,
  inject,
} from '@angular/core';
import { LiveAnnouncer } from '@angular/cdk/a11y';
import { FieldComponent } from '../../../shared/models/component/field-component.model';
import {
  AbstractControl,
  FormBuilder,
  FormControl,
  FormGroup,
  FormGroupDirective,
  NgForm,
  ValidatorFn,
  Validators,
} from '@angular/forms';
import { ComponentDataService } from '../../../shared/service/component-data.service';
import { AuthoritySearchControl } from '../../../shared/util/authority-search-control';
import { CedarUIDirective } from '../../../shared/models/ui/cedar-ui-component.model';
import { ActiveComponentRegistryService } from '../../../shared/service/active-component-registry.service';
import { HandlerContext } from '../../../shared/util/handler-context';
import { catchLookupFailure } from '../../../shared/util/lookup-failure';
import { WidgetMessage } from '../../../shared/a11y/message-links';
import { ErrorStateMatcher, MatOptionSelectionChange } from '@angular/material/core';
import {
  BehaviorSubject,
  combineLatest,
  fromEvent,
  merge,
  NEVER,
  Observable,
  of,
  Subject,
  Subscription,
  timer,
} from 'rxjs';
import {
  distinctUntilChanged,
  filter,
  map,
  scan,
  startWith,
  switchMap,
  tap,
  finalize,
  take,
  takeUntil,
} from 'rxjs/operators';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthorityTerm } from '../../../shared/models/authority/authority-search-response.model';
import { isAuthorityTerm } from '../../../shared/models/authority/authority-term.guard';
import { ContextualSuggestionService } from '../../../shared/service/contextual-suggestion.service';
import { VerifiedContextualSuggestion } from '../../../shared/util/contextual-suggestion.model';
import { ControlledFieldDataService } from '../../../shared/service/controlled-field-data.service';
import { MessageHandlerService } from '../../../shared/service/message-handler.service';
import { MatAutocompleteTrigger } from '@angular/material/autocomplete';
import { CedarValidators } from '../../../shared/validation/cedar-validators';
import { narrowByQuery } from '../../../shared/util/authority-narrowing';
import { ResourceDescriptionService } from '../../../shared/service/resource-description.service';
import { landingLink } from '../../../shared/models/terminology-resource';
import { holdsConstraintError } from '../../edited-field-error-state-matcher';
export class TextFieldErrorStateMatcher implements ErrorStateMatcher {
  isErrorState(control: FormControl | null, _form: FormGroupDirective | NgForm | null): boolean {
    return !!(control && control.invalid && (control.dirty || control.touched || holdsConstraintError(control)));
  }
}
@Component({
  selector: 'app-cedar-input-controlled',
  templateUrl: './cedar-input-controlled.component.html',
  styleUrls: ['./cedar-input-controlled.component.scss'],
  encapsulation: ViewEncapsulation.Emulated,
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: false,
})
export class CedarInputControlledComponent extends CedarUIDirective implements OnInit, AfterViewInit, AfterViewChecked {
  /**
   * Undefined until the view exists, and permanently in read-only mode — the
   * autocomplete input the trigger reads sits behind an `@if` on it.
   */
  @ViewChild('autoCompleteInput', { static: false, read: MatAutocompleteTrigger }) trigger?: MatAutocompleteTrigger;
  private readonly resources = inject(ResourceDescriptionService, { optional: true });
  private readonly contextualService = inject(ContextualSuggestionService, { optional: true });
  /**
   * What the lookup came to when it found nothing or failed, while the list shows it.
   *
   * The notice is a disabled option, which the list's keyboard handling passes over, so it is
   * announced when it appears and describes the box for as long as the list is open.
   */
  readonly lookupMessage = new WidgetMessage(inject(LiveAnnouncer, { optional: true }));
  @ViewChildren('lookupNotice', { read: ElementRef }) private lookupNotices?: QueryList<ElementRef<HTMLElement>>;
  @ViewChild('autoCompleteInput', { read: ElementRef }) private lookupBox?: ElementRef<HTMLInputElement>;
  selectedData: AuthorityTerm | null = null;

  /**
   * A press has begun on a suggestion, so the blur it causes is not the user
   * leaving the field. The same name and rule the seven authority widgets carry
   * — added here with the blur handling, because a blur that reconciles without
   * this guard clears the very term being clicked.
   */
  private selectionInProgress = false;

  /** Shown once free text has actually been discarded, not before. */
  justReverted = false;
  justCleared = false;
  component!: FieldComponent;
  /*
   * Both built in `ngOnInit`, because the control's validators come off the
   * component and that arrives as an input. Asserted rather than made optional:
   * Angular runs `ngOnInit` before it first checks the template that binds them,
   * so there is no render in which they are absent. The same shape
   * `AbstractAuthorityInputComponent` already uses.
   */
  options!: FormGroup;
  inputValueControl = new FormControl<string | null>(null, null);
  errorStateMatcher = this.previewMatcher(new TextFieldErrorStateMatcher());
  private _handlerContext!: HandlerContext;
  private handlerContextSub: Subscription | null = null;

  @Input({ required: true })
  get handlerContext(): HandlerContext {
    return this._handlerContext;
  }
  set handlerContext(value: HandlerContext) {
    if (this._handlerContext === value) return;
    this._handlerContext = value;
    this.retireContextualSuggestions();
    this.lastEmptyOrdinaryOptions = null;
    this.bindHandlerContext(value);
  }
  model: AuthorityTerm | null = null;
  /**
   * An empty list until `ngOnInit` builds the search pipeline, and for good in
   * read-only mode, where there is no autocomplete to feed. A real observable
   * rather than nothing, so the template's async pipe always has one to read.
   */
  filteredOptions: Observable<AuthorityTerm[]> = of([]);
  loading = false;
  /** Whether the last lookup failed, as opposed to matching nothing. */
  lookupFailed = false;
  /** Up to three verified, explained contextual suggestions shown only on empty focus. */
  contextualSuggestions: readonly VerifiedContextualSuggestion[] = [];
  private contextualPending = false;
  private focused = false;
  private lastEmptyOrdinaryOptions: readonly AuthorityTerm[] | null = null;
  private lastEmptyOrdinaryScope = -1;
  private contextualAbort: AbortController | null = null;
  private contextualRequestSeq = 0;
  private activeContextualKey: string | null = null;

  constructor(
    private readonly fb: FormBuilder,
    public cds: ComponentDataService,
    private activeComponentRegistry: ActiveComponentRegistryService,
    private controlledFieldDataService: ControlledFieldDataService,
    private messageHandlerService: MessageHandlerService,
  ) {
    super();
  }
  override ngOnInit(): void {
    super.ngOnInit();
    const validators: ValidatorFn[] = [];

    if (this.component.valueInfo.requiredValue) {
      validators.push(Validators.required);
    }
    validators.push(CedarValidators.forComponent(this.component));
    this.inputValueControl = new FormControl<string | null>(
      null,
      validators,
      CedarValidators.regexForComponent(this.component, () => this.cdr.markForCheck(), this.destroyRef),
    );
    // Beside the control it holds. Built in the constructor, the group kept the
    // control this line replaces — see `input-control-binding.spec.ts`.
    this.options = this.fb.group({ inputValue: this.inputValueControl });
    this.inputValueControl.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((value) => {
      if ((value ?? '').length > 0) {
        this.retireContextualSuggestions();
        this.cdr.markForCheck();
      }
    });
    this.contextualService?.invalidated$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      this.lastEmptyOrdinaryOptions = null;
      this.retireContextualSuggestions();
      this.cdr.markForCheck();
    });
    if (typeof window !== 'undefined') {
      fromEvent(window, 'beforeunload')
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(() => {
          this.retireContextualSuggestions();
          this.cdr.markForCheck();
        });
    }
    this.destroyRef.onDestroy(() => {
      this.handlerContextSub?.unsubscribe();
      this.handlerContextSub = null;
      this.focused = false;
      this.lastEmptyOrdinaryOptions = null;
      this.retireContextualSuggestions();
    });

    // Unsubscribe while a hidden page cannot use the transport, and re-read the current query on a
    // bfcache return.
    const active =
      typeof window === 'undefined'
        ? of(true)
        : merge(
            fromEvent(window, 'pagehide').pipe(map(() => false)),
            fromEvent<PageTransitionEvent>(window, 'pageshow').pipe(
              filter((event) => event.persisted),
              map(() => true),
            ),
          ).pipe(startWith(true));
    // A field searches only once the person reaches it. Searching at render sent one request per
    // controlled field on the form, all at once, and a field whose request failed in that burst
    // opened on "Search failed".
    const reached = this.activation.pipe(
      filter((activated) => activated),
      take(1),
    );
    this.filteredOptions = combineLatest([
      this.userPreferencesService.readOnlyMode$.pipe(distinctUntilChanged()),
      active,
    ]).pipe(
      switchMap(([readOnly, pageActive]) => {
        if (readOnly || !pageActive) {
          this.focused = false;
          this.lastEmptyOrdinaryOptions = null;
          this.retireContextualSuggestions();
          return of<AuthorityTerm[]>([]);
        }
        return reached.pipe(switchMap(() => this.lookups()));
      }),
      takeUntilDestroyed(this.destroyRef),
    );
  }

  /** Whether contextual suggestions are active or settling, preventing accidental Enter insertion. */
  get contextualSuggestionsActive(): boolean {
    return this.contextualSuggestions.length > 0 || this.contextualPending;
  }

  /** Ordinary options with promoted contextual suggestions deduplicated while keeping order intact. */
  ordinaryOptions(terms: readonly AuthorityTerm[] | null): readonly AuthorityTerm[] {
    if (!terms || terms.length === 0) return [];
    if (this.contextualSuggestions.length === 0) return terms;
    const promoted = new Set(this.contextualSuggestions.map((entry) => entry.term.iri));
    return terms.filter((option) => !promoted.has(option.iri));
  }

  private bindHandlerContext(context: HandlerContext | null | undefined): void {
    this.handlerContextSub?.unsubscribe();
    this.handlerContextSub = null;
    if (!context) return;
    const sources: Observable<unknown>[] = [];
    if (typeof context.mutations$?.subscribe === 'function') sources.push(context.mutations$);
    if (typeof context.scopeChanges$?.subscribe === 'function') sources.push(context.scopeChanges$);
    if (sources.length === 0) return;
    this.handlerContextSub = merge(...sources).subscribe(() => {
      if (this.contextualSuggestions.length > 0 || this.contextualPending || this.activeContextualKey !== null) {
        this.retireContextualSuggestions();
        this.cdr.markForCheck();
      }
    });
  }

  private canOfferContextualSuggestions(): boolean {
    if (!this.focused || this.readOnlyMode || this.lookupFailed || this.loading) return false;
    if (this.selectedData !== null) return false;
    if ((this.inputValueControl.value ?? '').length > 0) return false;
    if (!this.component || !this._handlerContext || !this.contextualService) return false;
    return this.contextualService.hasApplicableContext(this._handlerContext, this.component);
  }

  private contextualEvaluationKey(): string {
    const rev = this._handlerContext?.dataContext?.instanceRevision ?? 0;
    return `${this.scopeRevision}:${this.valueRevision}:${rev}`;
  }

  private requestContextualSuggestions(ordinaryTerms: readonly AuthorityTerm[]): void {
    if (!this.canOfferContextualSuggestions() || !this.contextualService) {
      this.retireContextualSuggestions();
      return;
    }
    const key = this.contextualEvaluationKey();
    if (this.activeContextualKey === key && (this.contextualPending || this.contextualSuggestions.length > 0)) {
      return;
    }
    this.contextualAbort?.abort();
    const controller = new AbortController();
    this.contextualAbort = controller;
    const requestSeq = ++this.contextualRequestSeq;
    this.activeContextualKey = key;
    this.contextualPending = true;
    this.cdr.markForCheck();

    void this.contextualService
      .suggest(this._handlerContext, this.component, ordinaryTerms, controller.signal)
      .then((suggestions) => {
        if (
          controller.signal.aborted ||
          requestSeq !== this.contextualRequestSeq ||
          !this.canOfferContextualSuggestions()
        ) {
          return;
        }
        this.contextualPending = false;
        this.contextualSuggestions = suggestions;
        this.cdr.markForCheck();
      })
      .catch(() => {
        if (requestSeq === this.contextualRequestSeq) {
          this.contextualPending = false;
          this.contextualSuggestions = [];
          this.cdr.markForCheck();
        }
      });
  }

  private retireContextualSuggestions(): void {
    this.contextualRequestSeq++;
    this.activeContextualKey = null;
    if (this.contextualAbort) {
      this.contextualAbort.abort();
      this.contextualAbort = null;
    }
    this.contextualPending = false;
    if (this.contextualSuggestions.length > 0) {
      this.contextualSuggestions = [];
    }
  }

  /** Whether the person has focused this field or opened its list in editable mode. */
  private readonly activation = new BehaviorSubject(false);
  /** Asks the current query again after a failure, when the list reopens. */
  private readonly retries = new Subject<void>();
  private retryRevision = 0;

  /**
   * Bound to the box's focus and to its list opening.
   *
   * The first call starts the field's lookups. A later call asks again when the last lookup
   * failed, so a reopened list does not keep showing a failure nobody has retried.
   */
  activateLookup(): void {
    if (this.readOnlyMode) return;
    this.focused = true;
    if (!this.activation.value) {
      this.activation.next(true);
    } else if (this.lookupFailed && !this.loading) {
      this.retryRevision++;
      this.retries.next();
    } else if (
      !this.loading &&
      !this.lookupFailed &&
      this.lastEmptyOrdinaryOptions !== null &&
      this.lastEmptyOrdinaryScope === this.scopeRevision
    ) {
      this.requestContextualSuggestions(this.lastEmptyOrdinaryOptions);
    }
    this.cdr.markForCheck();
  }

  /** One lookup for each distinct query the box holds from now on. */
  private lookups(): Observable<AuthorityTerm[]> {
    // Full-page navigation does not destroy Angular components before the browser
    // aborts their requests. Unsubscribe while the page still owns the transport;
    // this is cancellation, not a failed search. Keep the query stream alive if
    // navigation is cancelled.
    const departing =
      typeof window === 'undefined'
        ? NEVER
        : fromEvent(window, 'beforeunload').pipe(tap(() => this.retireContextualSuggestions()));
    const retried = this.retries.pipe(map(() => this.inputValueControl.value));
    return merge(this.inputValueControl.valueChanges, retried).pipe(
      startWith(this.inputValueControl.value ?? ''),
      // Identical text can belong to a different occurrence or template.
      // A model-to-view assignment starts a new lookup lifetime too, and so does a retry.
      map((query) => ({
        query,
        revision: this.valueRevision,
        retry: this.retryRevision,
        scope: this.scopeRevision,
      })),
      distinctUntilChanged(
        (before, after) =>
          before.query === after.query && before.revision === after.revision && before.retry === after.retry,
      ),
      scan((previous, next) => ({ ...next, clear: retireOptions(previous, next) }), {
        query: '' as string | null,
        revision: -1,
        retry: -1,
        scope: -1,
        clear: true,
      }),
      // Cancel the previous request immediately; debounce only the new request.
      switchMap(({ query: val, clear, scope }) => {
        this.lookupFailed = false;
        this.loading = true;
        this.retireContextualSuggestions();
        const isEmptyQuery = (val ?? '') === '';
        const lookup = timer(400).pipe(
          switchMap(() => this.filter(val || '')),
          takeUntil(departing),
          tap((terms) => {
            this.loading = false;
            if (isEmptyQuery && !this.readOnlyMode && this.selectedData === null && scope === this.scopeRevision) {
              this.lastEmptyOrdinaryOptions = terms;
              this.lastEmptyOrdinaryScope = scope;
              this.requestContextualSuggestions(terms);
            } else {
              this.retireContextualSuggestions();
            }
          }),
          catchLookupFailure<AuthorityTerm>((error) => {
            this.lookupFailed = true;
            this.lastEmptyOrdinaryOptions = null;
            this.retireContextualSuggestions();
            this.messageHandlerService.errorObject(`terminology lookup failed for "${val}"`, error as object);
          }),
          finalize(() => {
            this.loading = false;
            this.cdr.markForCheck();
          }),
        );
        return clear ? lookup.pipe(startWith<AuthorityTerm[]>([])) : lookup;
      }),
    );
  }

  ngAfterViewChecked(): void {
    const notice = this.trigger?.panelOpen ? (this.lookupNotices?.first?.nativeElement ?? null) : null;
    this.lookupMessage.check(notice, this.lookupBox ? [this.lookupBox.nativeElement] : []);
  }

  override ngOnDestroy(): void {
    this.focused = false;
    this.lastEmptyOrdinaryOptions = null;
    this.retireContextualSuggestions();
    this.handlerContextSub?.unsubscribe();
    this.handlerContextSub = null;
    super.ngOnDestroy();
    this.lookupMessage.clear();
  }

  ngAfterViewInit(): void {
    if (this.trigger && this.lookupBox) {
      AuthoritySearchControl.panelPressesOffSuggestions(this.trigger, this.lookupBox.nativeElement)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe((press) => press.preventDefault());
    }
    this.trigger?.panelClosingActions.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((event) => {
      if (this.readOnlyMode) return;
      const selectionWasInProgress = this.selectionInProgress;
      // `mousedown` set this before the blur. Selection clears it through
      // `onSelectionChange`; an aborted press has no selection event, so the
      // panel close is the one place that can release it. Without this, every
      // later blur declines to reconcile for the lifetime of the widget.
      this.selectionInProgress = false;
      if (event?.source) {
        return;
      }
      this.retireContextualSuggestions();
      if (this.selectedData !== null) {
        this.setCurrentValue(this.selectedData);
        this.cdr.markForCheck();
      } else if (selectionWasInProgress) {
        // The press suppressed its blur, and there is no selected term to put
        // back. Complete that reconciliation here so an unstored query does
        // not remain in an empty field after the user has left it.
        this.onInputBlur();
        this.cdr.markForCheck();
      } else {
        this.cdr.markForCheck();
      }
    });
  }
  /**
   * The offered terms, narrowed to those whose label matches what was typed.
   *
   * The endpoint is inconsistent about honouring the query, so the widget
   * narrows the results itself — through `narrowByQuery`, which is the rule the
   * seven authority widgets apply. This claimed the same rule in a comment while
   * asking whether the label contained the whole query as one substring, so a
   * term named in another order or with a word between was thrown away *after*
   * the server had found it, and the panel then said "No results found".
   */
  filter(val: string): Observable<AuthorityTerm[]> {
    return this.controlledFieldDataService.getData(val, this.component).pipe(map((terms) => narrowByQuery(terms, val)));
  }

  @Input({ required: true }) set componentToRender(componentToRender: FieldComponent) {
    if (this.component !== componentToRender) {
      this.retireContextualSuggestions();
      this.lastEmptyOrdinaryOptions = null;
    }
    this.component = componentToRender;
    this.activeComponentRegistry.registerComponent(this.component, this);
  }

  /**
   * The hint stands until the author next types, picks a term or clears the box, or the widget shows
   * another occurrence, however long reading it takes (WCAG 2.2.1). The authority widgets' does too.
   */
  private showRevertHint(): void {
    this.justReverted = true;
  }

  /**
   * Whether the box holds text to search on.
   *
   * The panel says something different for each of the two ways a lookup comes back
   * empty. A query that matched nothing says something about the query. An empty result
   * for the empty query the field opens with says something about the constraint, which
   * offers no terms at all, and calling that "no results found" would make a claim about
   * a query nobody typed.
   */
  get hasQuery(): boolean {
    return (this.inputValueControl.value?.trim().length ?? 0) > 0;
  }

  /** Bound to the option's `mousedown`, which precedes the blur it causes. */
  selectionStarting(): void {
    this.selectionInProgress = true;
  }

  /**
   * A suggestion the user chose.
   *
   * Material reports through this same output the option it *deselects* when a
   * new one is chosen, and that report arrives after the choice. This widget
   * reopens its panel on a click, so a second pick from a list that still held
   * the first term's option recorded the first term over the second, and the
   * next blur then "reverted" the box to it. `isUserInput` tells a choice from
   * its echo, and is the only thing about the event this needs.
   */
  onSelectionChange(option: AuthorityTerm, { isUserInput }: Pick<MatOptionSelectionChange, 'isUserInput'>): void {
    if (!isUserInput) {
      return;
    }
    this.dismissNotices();
    this.retireContextualSuggestions();
    this.selectionInProgress = false;
    // Material writes the chosen label to the control before the model echoes the selection.
    this.valueRevision++;
    // `|| null` because a term arriving without a label is a state this component
    // already handles — `filter` drops such items from the list — and null is what
    // the model holds for a term whose label is unknown, rather than an empty string.
    this.handlerContext.changeControlledValue(this.component, option.iri, option.label || null);
    if (option) {
      this.selectedData = option;
    }
  }
  inputChanged(event: Event): void {
    this.dismissNotices();
    this.retireContextualSuggestions();
    if (!(event.target as HTMLTextAreaElement).value) {
      this.clearValue();
    }
  }

  /**
   * Reconcile the box with the term behind it when the user leaves.
   *
   * This widget had no blur handling at all, so text naming no term simply
   * stayed in the field over an instance holding nothing — the field looked
   * filled and read back blank. That is the defect the seven external-authority
   * widgets were fixed for; this one searches BioPortal rather than an
   * authority, and was never part of that pass.
   *
   * The rule itself is `AuthoritySearchControl.reconcileOnBlur`, unchanged and
   * shared, so the two families cannot drift apart on what a blur means.
   */
  onInputBlur(): void {
    if (this.readOnlyMode || this.selectionInProgress) {
      return;
    }
    this.focused = false;
    this.retireContextualSuggestions();
    const outcome = AuthoritySearchControl.reconcileOnBlur(
      this.inputValueControl,
      this.editableTermDisplay(this.selectedData),
    );
    if (outcome === 'reverted') {
      this.showRevertHint();
    } else if (outcome === 'cleared') {
      this.selectedData = null;
      this.handlerContext.changeControlledValue(this.component, null, null);
      this.showClearedWarning();
    }
  }

  /** Explain a discarded value without leaving an already-cleared field invalid. It stands as the hint does. */
  private showClearedWarning(): void {
    this.justCleared = true;
  }

  /** Withdraw a notice about the last edit, once the author has done something after it. */
  private dismissNotices(): void {
    this.justCleared = false;
    this.justReverted = false;
  }
  protected override revealedControls(): AbstractControl[] {
    return [this.options];
  }

  private valueRevision = 0;
  private scopeRevision = 0;
  private readonly lookupContext = new LookupContext();

  setCurrentValue(currentValue: unknown): void {
    this.valueRevision++;
    this.retireContextualSuggestions();
    if (this.lookupContext.changed(this.handlerContext, this.component)) {
      this.scopeRevision++;
      this.lastEmptyOrdinaryOptions = null;
      // A notice about the last edit belongs to the occurrence it was made in.
      this.dismissNotices();
    }
    // Remember the term itself, not only its rendering. It is what the BioPortal
    // link is built from, and read-write selection records it the same way.
    const term = isAuthorityTerm(currentValue) ? currentValue : null;
    this.selectedData = term;
    if (this.readOnlyMode) {
      const displayTerm = this.getBioPortalTermDisplayValue(currentValue);
      this.inputValueControl.setValue(displayTerm);
    } else {
      this.inputValueControl.setValue(
        term !== null ? this.editableTermDisplay(term) : typeof currentValue === 'string' ? currentValue : null,
      );
    }
  }

  /** Editable text for a selected term: its label, or its IRI when no label arrived. */
  private editableTermDisplay(term: AuthorityTerm | null): string | null {
    return term?.label?.trim() || term?.iri?.trim() || null;
  }
  /**
   * How a selected term reads in the box: "Label - https://iri".
   *
   * No parentheses around the IRI. This wrapped it — `label - (iri)` — where the
   * seven external-authority fields render `label - iri`, and they are the same
   * kind of value shown in the same kind of box, one row apart. `getCompoundValue`
   * in `abstract-authority-input.component.ts` is the form they use.
   *
   * `unknown`, matching what `setCurrentValue` is handed. A controlled value arrives
   * as a term; anything else — a plain string on a field whose constraint was
   * removed — falls through the last branch and is shown as-is.
   */
  getBioPortalTermDisplayValue(value: unknown): string {
    const term = isAuthorityTerm(value) ? value : { iri: '', label: '' };
    if (term.label && term.iri) {
      return `${term.label} - ${term.iri}`;
    } else return value as string;
  }

  /**
   * Whether to render the term as a value rather than as a control. Same rule as the authority
   * fields: read-only with a term in hand, the identifier belongs in a link, and text inside an
   * `input` cannot be one.
   */
  get showsTermAsValue(): boolean {
    return this.readOnlyMode && this.selectedData !== null;
  }

  /** Existing link slots consume the same provider-independent descriptor. */
  get bioPortalTermLink(): string | null {
    const link = this.authorityPageLink;
    return link === this.selectedData?.iri && !this.authorityPageIcon ? null : link;
  }

  get authorityPageLink(): string | null {
    return this.authorityLink?.landingPage ?? null;
  }

  private get authorityLink() {
    return (
      landingLink(this.selectedData?.links) ??
      this.resources?.termLink(this.component.controlledInfo, this.selectedData?.iri)
    );
  }

  private failedAuthorityIcon?: string;
  get authorityPageIcon(): string | undefined {
    const icon = this.authorityLink?.icon;
    return icon === this.failedAuthorityIcon ? undefined : icon;
  }
  authorityIconFailed(icon: string | undefined): void {
    this.failedAuthorityIcon = icon;
  }

  get authorityPageName(): string {
    const page = this.authorityPageLink;
    return page ? new URL(page).hostname : '';
  }

  clearValue(): void {
    this.dismissNotices();
    this.retireContextualSuggestions();
    this.selectedData = null;
    this.inputValueControl.setValue(null);
    this.handlerContext.changeControlledValue(this.component, null, null);
  }
}
