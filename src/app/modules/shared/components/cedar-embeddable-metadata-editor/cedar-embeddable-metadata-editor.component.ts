import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  Input,
  OnDestroy,
  Optional,
  ViewChild,
  ViewEncapsulation,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { merge, Subscription } from 'rxjs';
import { TranslateService } from '@ngx-translate/core';
import { MultiElementComponent } from '../../models/element/multi-element-component.model';
import { SingleElementComponent } from '../../models/element/single-element-component.model';
import { CedarComponent } from '../../models/component/cedar-component.model';
import { CedarTemplate } from '../../models/template/cedar-template.model';
import { NullTemplate } from '../../models/template/null-template.model';
import { DataContext } from '../../util/data-context';
import { HandlerContext } from '../../util/handler-context';
import { PageBreakPaginatorService } from '../../service/page-break-paginator.service';
import { ActiveComponentRegistryService } from '../../service/active-component-registry.service';
import { ExternalAuthorityLookupService } from '../../service/external-authority-lookup.service';
import { TemplateTrustService } from '../../service/template-trust.service';
import { UserPreferencesService } from '../../service/user-preferences.service';
import { MessageHandlerService } from '../../service/message-handler.service';
import { CEE_VERSION_LABEL } from '../../../../version-label';
import { DOWNLOAD_ITEMS, DownloadItemId } from '../../models/ui/download-item.model';
import { downloadContentFor, downloadFilenameFor } from '../../util/download-content';
import { triggerDownload } from '../../util/trigger-download';
import { formatQualityReport } from '../cedar-embeddable-metadata-editor-wrapper/cedar-embeddable-metadata-editor-wrapper.component';
import { CEE_CONFIG_KEY, CeeConfig, configFlag, configInputPurposes } from '../../util/config-reader';
import { RenderSchedulerService } from '../../service/render-scheduler.service';
import { WidgetConfigCoordinator } from '../../util/widget-config-coordinator';
import { FieldRevealService } from '../../service/field-reveal.service';
import { PrintCopyService } from '../../service/print-copy.service';
import { textLanguageOf } from '../../a11y/language-tag';

@Component({
  selector: 'app-cedar-embeddable-metadata-editor',
  templateUrl: './cedar-embeddable-metadata-editor.component.html',
  styleUrls: ['./cedar-embeddable-metadata-editor.component.scss'],
  encapsulation: ViewEncapsulation.Emulated,
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: false,
})
export class CedarEmbeddableMetadataEditorComponent implements OnDestroy {
  private static INNER_VERSION = '2026-12-28 18:51 d4c45fb0';

  dataContext: DataContext | null = null;
  handlerContext: HandlerContext | null = null;

  pageBreakPaginatorService: PageBreakPaginatorService | null = null;

  /**
   * Whether the download menu exists.
   *
   * One key where there were sixteen: eight `show…` panels and their eight
   * `expanded…` partners, each rendering a dump under the form. The host decides
   * whether the menu is offered; what it offers is fixed.
   */
  showDownloadMenu = false;
  previewMode = false;
  wrapFieldNames = false;

  /**
   * Whether Expand All and Collapse All are offered.
   *
   * Defaults to true, which is how CEE has always rendered: a host turns them off
   * rather than having to ask for them.
   */
  showExpandCollapseAll = true;

  showTemplateDescription: boolean = false;
  readOnlyMode: boolean = false;

  /**
   * Whether every value on screen is one the template declared rather than one an instance recorded.
   *
   * With no instance behind the form, a control holds a value only because a default put it there —
   * a list arrives pre-selected, a term field pre-filled. Shown in the 0.87 black of recorded data it
   * claims to be an answer; in the 0.54 of a placeholder it sits at the weight of the specification
   * beside it, which names it as the default it is.
   */
  get declaredValuesOnly(): boolean {
    return this.readOnlyMode && this.handlerContext !== null && !this.handlerContext.instanceSupplied;
  }

  /**
   * Where the bridge server is, which only the host knows.
   *
   * No default, because every candidate is wrong somewhere: this held a `.orgx`
   * hostname for a year, which resolved nowhere outside the machine it was
   * written on, and then the production bridge, which a `.orgx` stack reached
   * without asking. Unset means the lookups are off and CEE says so, rather than
   * a deployment quietly talking to another one.
   */
  bridgeBaseUrl: string | null = null;

  allExpanded = true;
  expandRevision = 0;
  ceeVersion: string;

  private readonly widgetConfig: WidgetConfigCoordinator;
  private pageSub: Subscription | null = null;
  private scopeSub: Subscription | null = null;

  /** Where the copy for paper goes, which only a print shows. See `PrintCopyService`. */
  @ViewChild('printCopy') private readonly printCopyHost?: ElementRef<HTMLElement>;
  /** In preview the template's description opens the form. Otherwise the header states it. */
  @ViewChild('descriptionInForm') private readonly descriptionInForm?: ElementRef<HTMLElement>;

  isElementComponent(component: CedarComponent): boolean {
    return component instanceof SingleElementComponent || component instanceof MultiElementComponent;
  }

  /**
   * The template's own version and where it is in its lifecycle, which the header states beside its
   * name.
   *
   * Not CEE's version, which is the stamp under the logo and says nothing about the artifact on
   * screen. A reader looking at a form wants to know which revision of the template produced it and
   * whether that revision is settled: a draft can still change under them, a published one cannot.
   * A template that declares neither, such as the one a host wraps an element in to preview it,
   * states nothing here rather than the defaults the model fills in.
   */
  get templateVersion(): string | null {
    return this.shownTemplate()?.version ?? null;
  }

  get templateStatus(): string | null {
    return this.shownTemplate()?.status ?? null;
  }

  /** The language the template declares for its title and description, as a `lang` tag, or null. */
  get templateTextLanguage(): string | null {
    return textLanguageOf(this.dataContext?.templateRepresentation);
  }

  private shownTemplate(): CedarTemplate | null {
    const representation = this.dataContext?.templateRepresentation;
    return representation instanceof CedarTemplate ? representation : null;
  }

  constructor(
    private activeComponentRegistry: ActiveComponentRegistryService,
    private externalAuthorityLookupService: ExternalAuthorityLookupService,
    private messageHandlerService: MessageHandlerService,
    private templateTrustService: TemplateTrustService,
    private userPreferencesService: UserPreferencesService,
    private renderScheduler: RenderSchedulerService,
    // Optional, and null by default, for the specs that build an editor by hand.
    @Optional() private fieldReveal: FieldRevealService | null = null,
    @Optional() private readonly cdr: ChangeDetectorRef | null = null,
    @Optional() private readonly destroyRef: DestroyRef | null = null,
    @Optional() private readonly translate: TranslateService | null = null,
    @Optional() private readonly printCopy: PrintCopyService | null = null,
  ) {
    this.widgetConfig = new WidgetConfigCoordinator(
      this.externalAuthorityLookupService,
      this.templateTrustService,
      this.userPreferencesService,
    );
    this.ceeVersion = CEE_VERSION_LABEL;
    this.messageHandlerService.trace('CEDAR Embeddable Editor ' + CedarEmbeddableMetadataEditorComponent.INNER_VERSION);
    if (this.cdr && this.destroyRef) {
      this.userPreferencesService.readOnlyMode$
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(() => this.cdr?.markForCheck());
      if (this.translate) {
        merge(this.translate.onLangChange, this.translate.onTranslationChange, this.translate.onFallbackLangChange)
          .pipe(takeUntilDestroyed(this.destroyRef))
          .subscribe(() => this.cdr?.markForCheck());
      }
    }
  }

  /**
   * Save one of CEE's views of the artifact as a file.
   *
   * Traced rather than silent: a page-initiated download can be refused by a
   * sandboxed host with no event to observe, so a developer seeing the trace and
   * no file knows where to look. A view that cannot be produced, such as RDF from
   * an instance whose context the processor refuses, is reported as an error and
   * saves nothing, rather than a file that silently lacks what it failed on.
   */
  async download(id: DownloadItemId): Promise<void> {
    const { dataContext } = this;
    if (dataContext === null) {
      return;
    }
    const filename = downloadFilenameFor(id, dataContext);
    const item = DOWNLOAD_ITEMS.find((candidate) => candidate.id === id);
    if (item === undefined) {
      return;
    }
    this.messageHandlerService.trace('CEDAR Embeddable Editor: downloading ' + filename);
    let content: string;
    try {
      if (id === 'dataQuality') {
        this.handlerContext?.validation.refreshSemantic();
        const report = this.translate
          ? formatQualityReport(dataContext, this.translate)
          : dataContext.dataQualityReport;
        content = await downloadContentFor(id, dataContext, report);
      } else {
        content = await downloadContentFor(id, dataContext);
      }
    } catch (error) {
      this.messageHandlerService.error(
        'CEDAR Embeddable Editor: could not produce ' +
          filename +
          ': ' +
          (error instanceof Error ? error.message : String(error)),
      );
      return;
    }
    triggerDownload(filename, item.mediaType, content);
  }

  ngOnDestroy(): void {
    this.pageSub?.unsubscribe();
    this.scopeSub?.unsubscribe();
    this.activeComponentRegistry.clear();
  }

  @Input() set dataContextObject(dataContext: DataContext | null) {
    this.dataContext = dataContext;
    this.cdr?.markForCheck();
  }

  @Input() set handlerContextObject(handlerContext: HandlerContext | null) {
    this.handlerContext = handlerContext;
    this.pageSub?.unsubscribe();
    this.scopeSub?.unsubscribe();
    this.pageBreakPaginatorService =
      handlerContext === null
        ? null
        : new PageBreakPaginatorService(this.activeComponentRegistry, handlerContext, this.renderScheduler);
    if (this.pageBreakPaginatorService && this.cdr) {
      this.pageSub = this.pageBreakPaginatorService.pageChanged$.subscribe(() => this.cdr?.markForCheck());
    }
    if (handlerContext && this.cdr) {
      this.scopeSub = handlerContext.scopeChanges$.subscribe((scope) => {
        if (scope === 'all') this.cdr?.markForCheck();
      });
    }
    const representation = handlerContext?.dataContext.templateRepresentation;
    if (representation !== null && representation !== undefined) {
      this.pageBreakPaginatorService?.reset(representation.pageBreakChildren);
    }
    this.fieldReveal?.usePaginator(this.pageBreakPaginatorService);
    this.cdr?.markForCheck();
  }

  @Input() set config(value: CeeConfig | null) {
    if (value != null) {
      this.previewMode = configFlag(value, CEE_CONFIG_KEY.previewMode, this.previewMode);
      this.wrapFieldNames = configFlag(value, CEE_CONFIG_KEY.wrapFieldNames, this.wrapFieldNames);
      this.showDownloadMenu = configFlag(value, CEE_CONFIG_KEY.showDownloadMenu, this.showDownloadMenu);
      this.showExpandCollapseAll = configFlag(value, CEE_CONFIG_KEY.showExpandCollapseAll, this.showExpandCollapseAll);
      this.showTemplateDescription = configFlag(
        value,
        CEE_CONFIG_KEY.showTemplateDescription,
        this.showTemplateDescription,
      );

      /*
       * Apply the widget-level settings through the coordinator shared with
       * `cedar-embeddable-field` so a form and a lone field stay in sync.
       */
      const widgets = this.widgetConfig.apply(value, this.readOnlyMode);
      this.bridgeBaseUrl = widgets.bridgeBaseUrl;
      this.readOnlyMode = widgets.readOnlyMode;
      this.userPreferencesService.setInputPurposes(configInputPurposes(value, CEE_CONFIG_KEY.inputPurposes));
      this.cdr?.markForCheck();
    }
  }

  /** A completed wrapper transaction is ready to render; parsing is already done. */
  @Input() set artifactRevision(revision: number) {
    if (revision <= 0 || this.handlerContext === null || this.dataContext === null) {
      return;
    }
    this.scheduleRender(`artifact revision ${revision}`);
  }

  /** Push the accepted model to widgets after Angular renders that model. */
  private scheduleRender(input: string): void {
    void this.renderScheduler
      .schedule(() => this.syncRenderedInstance(), 'render')
      .then((rendered) => {
        if (rendered) {
          this.messageHandlerService.ready();
        }
      })
      .catch((error) => this.reportArtifactError(input, error));
  }

  private reportArtifactError(input: string, error: unknown): void {
    const detail = error instanceof Error ? error.message : String(error);
    this.messageHandlerService.error(`CEDAR Embeddable Editor: "${input}" could not be loaded: ${detail}`);
  }

  private syncRenderedInstance(): void {
    const representation = this.dataContext?.templateRepresentation;
    const handlerContext = this.handlerContext;
    if (representation == null || representation.children == null || handlerContext == null) {
      return;
    }
    for (const childComponent of representation.children) {
      this.activeComponentRegistry.updateViewToModel(childComponent, handlerContext);
    }
  }

  dataAvailableForRender(): boolean {
    return (
      this.dataContext != null &&
      this.dataContext.templateRepresentation != null &&
      !(this.dataContext.templateRepresentation instanceof NullTemplate) &&
      this.handlerContext != null &&
      this.handlerContext.multiInstanceObjectService.isInitialized()
    );
  }

  /**
   * Lay out every page and every entry before the browser takes its print.
   *
   * Reading only. Turning an editable form through its entries would disturb what the user is
   * typing, and an unfinished form is not what anyone keeps on paper.
   */
  @HostListener('window:beforeprint')
  preparePrint(): void {
    const { handlerContext, pageBreakPaginatorService: paginator, printCopy, cdr } = this;
    const host = this.printCopyHost?.nativeElement;
    if (!this.readOnlyMode || !handlerContext || !paginator || !printCopy || !cdr || !host) {
      return;
    }
    const description = this.descriptionInForm?.nativeElement.cloneNode(true);
    host.replaceChildren(
      ...(description ? [description] : []),
      ...printCopy.copy({ handlerContext, paginator, draw: () => cdr.detectChanges() }),
    );
  }

  @HostListener('window:afterprint')
  finishPrint(): void {
    this.printCopyHost?.nativeElement.replaceChildren();
  }

  openAll(): void {
    this.allExpanded = true;
    this.expandRevision++;
    this.cdr?.markForCheck();
  }

  closeAll(): void {
    this.allExpanded = false;
    this.expandRevision++;
    this.cdr?.markForCheck();
  }
}
