import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  Injectable,
  Input,
  Optional,
  ViewEncapsulation,
} from '@angular/core';
import { Subscription } from 'rxjs';
import { LiveAnnouncer } from '@angular/cdk/a11y';
import { TranslateService } from '@ngx-translate/core';
import { DataContext } from '../../../shared/util/data-context';
import { HandlerContext } from '../../../shared/util/handler-context';
import { MatPaginatorIntl, PageEvent } from '@angular/material/paginator';
import { MatChipSelectionChange } from '@angular/material/chips';
import { PageBreakPaginatorService } from '../../../shared/service/page-break-paginator.service';
import { MATERIAL_TEXT_LANGUAGE } from '../../../shared/a11y/language-tag';
import { moveChipFocus } from '../../../shared/a11y/chip-listbox-keys';
import { announceChange } from '../../../shared/a11y/message-links';

@Injectable()
export class CustomMatPaginatorIntl extends MatPaginatorIntl {
  override getRangeLabel = (_page: number, _pageSize: number, _length: number) => {
    return '';
  };
}

@Component({
  selector: 'app-cedar-static-page-break',
  templateUrl: './cedar-static-page-break.component.html',
  styleUrls: ['./cedar-static-page-break.component.scss'],
  encapsulation: ViewEncapsulation.Emulated,
  providers: [{ provide: MatPaginatorIntl, useClass: CustomMatPaginatorIntl }],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: false,
})
export class CedarStaticPageBreakComponent {
  @Input({ required: true }) dataContext!: DataContext;
  private _handlerContext: HandlerContext | null = null;
  private scopeSub: Subscription | null = null;
  @Input()
  get handlerContext(): HandlerContext | null {
    return this._handlerContext;
  }
  set handlerContext(context: HandlerContext | null) {
    if (this._handlerContext === context) {
      return;
    }
    this._handlerContext = context;
    this.scopeSub?.unsubscribe();
    this.scopeSub =
      context?.scopeChanges$ && this.cdr ? context.scopeChanges$.subscribe(() => this.cdr?.markForCheck()) : null;
  }
  private _pageBreakPaginatorService!: PageBreakPaginatorService;
  private pageSub: Subscription | null = null;
  @Input({ required: true })
  get pageBreakPaginatorService(): PageBreakPaginatorService {
    return this._pageBreakPaginatorService;
  }
  set pageBreakPaginatorService(service: PageBreakPaginatorService) {
    if (this._pageBreakPaginatorService === service) {
      return;
    }
    this._pageBreakPaginatorService = service;
    this.pageSub?.unsubscribe();
    this.pageSub =
      service?.pageChanged$ && this.cdr ? service.pageChanged$.subscribe(() => this.cdr?.markForCheck()) : null;
  }
  /** The paginator's labels and tooltips are Material's English. */
  readonly materialLanguage = MATERIAL_TEXT_LANGUAGE;
  readonly moveChipFocus = moveChipFocus;

  // The element's own announcer, which speaks through the live region in its shadow root. Both are
  // optional, so a spec can build the component without them.
  constructor(
    @Optional() private readonly translate: TranslateService | null = null,
    @Optional() private readonly announcer: LiveAnnouncer | null = null,
    @Optional() private readonly cdr: ChangeDetectorRef | null = null,
    @Optional() private readonly destroyRef: DestroyRef | null = null,
  ) {
    this.destroyRef?.onDestroy(() => {
      this.pageSub?.unsubscribe();
      this.pageSub = null;
      this.scopeSub?.unsubscribe();
      this.scopeSub = null;
    });
  }

  /**
   * Highest severity of active problems on a non-active page, so users can spot errors or
   * constraint warnings off the current page. Untouched `required` warnings stay quiet to match
   * inline field behavior on unopened pages.
   */
  pageSeverity(pageNumber: number): 'error' | 'warning' | null {
    if (this._handlerContext?.readOnlyMode) {
      return null;
    }
    const problems = this.dataContext?.dataQualityReport?.problems;
    const children = this._pageBreakPaginatorService?.pageBreakChildren?.[pageNumber];
    if (!problems?.length || !children?.length) {
      return null;
    }
    const names = new Set(children.map((c) => c.name));
    let severity: 'error' | 'warning' | null = null;
    for (const problem of problems) {
      if (problem.path.length === 0 || !names.has(problem.path[0])) {
        continue;
      }
      if (problem.severity === 'error') {
        return 'error';
      }
      if (problem.code !== 'required') {
        severity = 'warning';
      }
    }
    return severity;
  }

  /**
   * The page a user picks from the chips, by pointer, Enter or Space.
   *
   * A paged form always has an active page; activating the active chip again keeps it selected
   * rather than leaving zero page chips highlighted.
   */
  pageChipSelected(event: MatChipSelectionChange, pageNumber: number): void {
    if (!event.isUserInput) {
      return;
    }
    if (!event.selected) {
      event.source.select();
      return;
    }
    this.turnTo(pageNumber);
  }

  paginatorChanged(event: PageEvent): void {
    this.turnTo(event.pageIndex);
  }

  /**
   * Turn to a page and say which it is. The form below the chips changes without a word otherwise,
   * and focus stays on the control that turned it.
   */
  private turnTo(pageNumber: number): void {
    const service = this.pageBreakPaginatorService;
    const before = service.currentPageBreakIndex;
    if (
      service.setPageNumberAndGet(pageNumber) !== null &&
      service.currentPageBreakIndex !== before &&
      this.translate
    ) {
      announceChange(
        this.announcer,
        this.translate.instant('Generic.PageOf', { number: pageNumber + 1, count: service.numPages() }),
      );
    }
  }
}
