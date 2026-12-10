import { ModelDrafts } from 'cedar-model-typescript-library';
import { CedarInputTemplate } from '../models/cedar-input-template.model';
import { TemplateComponent } from '../models/template/template-component.model';
import { CedarTemplate } from '../models/template/cedar-template.model';
import { TemplateRepresentationFactory } from '../factory/template-representation.factory';
import { TemplateParser } from '../factory/template-parser';
import { InstanceCardinalityReader } from '../handler/instance-cardinality-reader';
import { CedarArtifactId, TemplateInstance } from 'cedar-model-typescript-library';
import { HandlerContext } from './handler-context';
import { MultiInstanceObjectHandler } from '../handler/multi-instance-object.handler';
import { DataObjectBuilderHandler } from '../handler/data-object-builder.handler';
import { PageBreakPaginatorService } from '../service/page-break-paginator.service';
import { DataQualityReport } from '../models/data-quality-report.model';
import { InstanceNode, InstanceObject } from '../models/instance-node.model';

export class DataContext {
  templateInput: CedarInputTemplate | null = null;
  templateRepresentation: TemplateComponent | null = null;
  /** The instance CEE is editing. A model, not the document it will be written as. */
  instanceFullData: TemplateInstance | null = null;
  dataQualityReport: DataQualityReport | null = null;
  revision = 0;
  instanceRevision = 0;

  bumpRevision(): number {
    return ++this.revision;
  }
  /** Null until a template is saved, and reset to null when one is replaced. */
  savedTemplateID: string | null = null;

  private derivedExtract: InstanceObject | null = null;

  public constructor() {}

  /**
   * The instance with its envelope left off, at every depth.
   *
   * **Derived, not maintained.** `instanceFullData` is the only tree CEE mutates;
   * this getter derives the envelope-free view via `InstanceDeserializer` and caches
   * it until `invalidateDerivedViews()` runs (automatically via `mutate()`).
   */
  get instanceExtractData(): InstanceObject | null {
    if (this.derivedExtract === null && this.instanceFullData !== null) {
      this.derivedExtract = this.instanceFullData.dataContainer;
    }
    return this.derivedExtract;
  }

  /**
   * Change the instance.
   *
   * One tree, so one call — and the building mode is no longer a parameter,
   * because there is no longer a second shape to build. Every mutation goes
   * through here so the derived view cannot go stale behind one.
   */
  mutate(change: (instance: InstanceNode | null) => void): void {
    change(this.instanceFullData?.dataContainer ?? null);
    this.invalidateDerivedViews();
  }

  /** Forget the derived view. Called for any change made outside `mutate`. */
  invalidateDerivedViews(): void {
    this.derivedExtract = null;
    this.instanceRevision++;
    this.revision++;
  }

  setInputTemplate(
    value: object,
    handlerContext: HandlerContext,
    /*
     * Nullable, because it is created by the editor's `handlerContextObject`
     * setter and a caller can legitimately have a handler context without having
     * gone through that setter. Requiring it here would make accepting a template
     * depend on the paginator existing, which is the wrong way round: the
     * paginator is told about the template, not the other way about.
     */
    pageBreakPaginatorService: PageBreakPaginatorService | null,
    // Which parser turns the template into the component tree. Left unset for
    // external templates; a single field supplies its already-read model.
    templateParser?: TemplateParser,
    // Which reader works out occurrence counts from an injected instance.
    instanceReader?: InstanceCardinalityReader,
  ): void {
    this.templateInput = value as CedarInputTemplate;
    this.templateRepresentation = TemplateRepresentationFactory.create(
      this.templateInput,
      handlerContext,
      templateParser,
    );
    pageBreakPaginatorService?.reset(this.templateRepresentation.pageBreakChildren);
    const multiInstanceObjectService: MultiInstanceObjectHandler = handlerContext.multiInstanceObjectService;
    // A host page may have handed us an instance already; otherwise build a
    // skeleton from the template.
    if (this.instanceFullData === null) {
      const dataObjectService: DataObjectBuilderHandler = handlerContext.dataObjectBuilderService;
      this.instanceFullData = dataObjectService.buildNewFullDataObject(this.templateRepresentation);
      this.invalidateDerivedViews();
      multiInstanceObjectService.buildNewOrFromMetadata(
        this.templateRepresentation,
        this.instanceFullData.dataContainer,
        instanceReader,
      );
    } else {
      const templateId =
        this.templateRepresentation instanceof CedarTemplate ? this.templateRepresentation.isBasedOn : null;
      const instanceTemplateId = this.instanceFullData.schema_isBasedOn.getValue();
      if (templateId !== null && instanceTemplateId === null) {
        // A pre-envelope instance, which names no template, is a valid input to
        // CEE, but `schema:isBasedOn` cannot be left for the repository to mint: only the
        // template in hand says what this document is an instance of. Filling
        // that exact IRI is a deterministic repair and turns the common legacy
        // six-warning envelope into a saveable five-warning pre-save envelope.
        ModelDrafts.assign(this.instanceFullData, { schema_isBasedOn: CedarArtifactId.forValue(templateId) });
      } else if (templateId !== null && instanceTemplateId !== null && instanceTemplateId !== templateId) {
        // Unlike an absent link, a different link is not safe to rewrite. The
        // host paired an instance and template that disagree, so surface it
        // before a save can claim the edited data belongs to the wrong schema.
        handlerContext.messageHandlerService.error(
          `Instance schema:isBasedOn is ${instanceTemplateId}, but the loaded template is ${templateId}.`,
        );
      }
      multiInstanceObjectService.buildNewOrFromMetadata(
        this.templateRepresentation,
        this.instanceFullData.dataContainer,
        instanceReader,
      );
    }
    // Every other envelope field belongs to the instance or the repository. A
    // `TemplateInstance` carries those fields wherever it came from, and the
    // writer emits them; only the missing template link above can be recovered
    // from the template CEE was explicitly given.
    this.invalidateDerivedViews();

    this.savedTemplateID = null;
    handlerContext.previewEdits.seed(this.instanceFullData.dataContainer);
    // Built in read-only mode too. The guard used to skip it on the reasoning
    // that nothing can be edited, so validity was uninteresting — but a viewer
    // showing an injected instance is exactly where knowing it is malformed
    // matters. It was also the one path where an instance reached the screen
    // with no validation at any layer, since read-only suppresses the widgets'
    // own errors.
    handlerContext.buildQualityReport();
  }
}
