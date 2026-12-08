import { JsonSourcePolicy } from 'cedar-model-typescript-library';
import type { CeeJsonObject, CeeTemplateAndInstance, CeeRecoveryDraft } from '../../../cee-public-api';
import type { TemplateInstance } from 'cedar-model-typescript-library';
import { DataContext } from './data-context';
import { HandlerContext } from './handler-context';
import { InstanceDeserializer } from './instance-deserializer';
import { MessageHandlerService } from '../service/message-handler.service';
import { CedarTemplate } from '../models/template/cedar-template.model';
import type { CapturedFieldDraft } from '../validation/validation-coordinator';
import { carryAnswers } from './carried-answers';

type ArtifactClaim = 'template' | 'instance';

export interface ArtifactEditorState {
  readonly dataContext: DataContext;
  readonly handlerContext: HandlerContext;
  readonly templateJson: CeeJsonObject | null;
  readonly instanceJson: CeeJsonObject | null;
  readonly templateAndInstanceJson: CeeTemplateAndInstance | null;
  readonly revision: number;
}

/**
 * Accepts the overlapping host artifact inputs as atomic editor states.
 *
 * Parsing into a candidate context before publishing it is the important part:
 * a malformed template cannot consume its set-once claim, and a failure halfway
 * through initialization cannot leave the live context half replaced. The inner
 * Angular component receives the completed state and renders it; it never parses
 * the host artifact a second time.
 */
export class ArtifactInputCoordinator {
  private readonly claimed = new Set<ArtifactClaim>();
  private acceptedTemplate: CeeJsonObject | null = null;
  private acceptedInstanceJson: CeeJsonObject | null = null;
  private nextRevision = 0;
  private _instanceInputRejected = false;
  private _state: ArtifactEditorState;

  constructor(private readonly messages: MessageHandlerService) {
    this._state = this.contextOnly(null, false);
  }

  get state(): ArtifactEditorState {
    return this._state;
  }

  get instanceInputRejected(): boolean {
    return this._instanceInputRejected;
  }

  acceptRecovery(value: CeeRecoveryDraft): void {
    if (!this.claimAvailable('restoreDraft', ['template', 'instance'])) {
      throw new Error('CEDAR Embeddable Editor: recovery draft cannot replace an already loaded form.');
    }
    let candidate: ArtifactEditorState | null = null;
    try {
      if (
        !value ||
        typeof value !== 'object' ||
        value.format !== 'cedar-cee-draft' ||
        value.version !== 2 ||
        typeof value.state !== 'string'
      ) {
        throw new Error('Expected a version 2 cedar-cee-draft with an opaque state string.');
      }
      const payload = JsonSourcePolicy.parse(value.state) as {
        template?: unknown;
        metadata?: unknown;
        drafts?: unknown;
      };
      if (
        !payload ||
        typeof payload !== 'object' ||
        !ArtifactInputCoordinator.isJsonObject(payload.template) ||
        !ArtifactInputCoordinator.isJsonObject(payload.metadata)
      ) {
        throw new Error('Recovery draft state is missing a readable template or metadata artifact.');
      }
      const instance = this.readInstance('restoreDraft', payload.metadata);
      if (!instance) {
        throw new Error('Recovery draft metadata could not be parsed.');
      }
      candidate = this.buildCandidate('restoreDraft', payload.template, instance, true);
      if (!candidate) {
        throw new Error('Recovery draft template could not be parsed.');
      }
      candidate.handlerContext.validation.restoreDrafts(instance.dataContainer, payload.drafts as CapturedFieldDraft[]);
      candidate.handlerContext.buildQualityReport();
      this.commit(['template', 'instance']);
      this.acceptedTemplate = payload.template;
      this.acceptedInstanceJson = payload.metadata;
      this._instanceInputRejected = false;
      this._state = this.publish(candidate, null, null, {
        templateObject: payload.template,
        instanceObject: payload.metadata,
      });
    } catch (error) {
      candidate?.handlerContext.validation.dispose();
      const detail = error instanceof Error ? error.message : String(error);
      const message = `CEDAR Embeddable Editor: recovery draft could not be restored: ${detail}`;
      this.messages.error(message);
      throw new Error(message, { cause: error });
    }
  }

  acceptTemplate(template: CeeJsonObject): boolean {
    if (!this.mayAcceptTemplate()) {
      return false;
    }
    const snapshot = this.snapshot('templateObject', template);
    if (snapshot === null) return false;
    template = snapshot;
    // An instance accepted before its template is already the live waiting
    // state. Re-read the accepted snapshot for the candidate so template building
    // cannot mutate that live model before the whole transaction succeeds.
    const instance =
      this.acceptedInstanceJson === null ? null : this.readInstance('instanceObject', this.acceptedInstanceJson);
    if (this.acceptedInstanceJson !== null && instance === null) {
      this._instanceInputRejected = true;
      return false;
    }
    let candidate = this.buildCandidate('templateObject', template, instance, instance !== null);
    if (candidate === null) {
      return false;
    }
    if (instance === null && !this.carryAnswers(candidate)) {
      // A form whose carried answers could not be made sound is rebuilt rather than shown.
      candidate.handlerContext.validation.dispose();
      candidate = this.buildCandidate('templateObject', template, null, false);
      if (candidate === null) {
        return false;
      }
    }
    this.commit(['template']);
    this.acceptedTemplate = template;
    this._state = this.publish(candidate, template, this._state.instanceJson, null);
    return true;
  }

  acceptInstance(instance: CeeJsonObject): boolean {
    if (!this.claimAvailable('instanceObject', ['instance'])) {
      return false;
    }
    const snapshot = this.snapshot('instanceObject', instance);
    if (snapshot === null) {
      this._instanceInputRejected = true;
      return false;
    }
    instance = snapshot;
    const parsed = this.readInstance('instanceObject', instance);
    if (parsed === null) {
      this._instanceInputRejected = true;
      return false;
    }
    const candidate =
      this.acceptedTemplate === null
        ? this.contextOnly(parsed, true)
        : this.buildCandidate('instanceObject', this.acceptedTemplate, parsed, true);
    if (candidate === null) {
      this._instanceInputRejected = true;
      return false;
    }
    this._instanceInputRejected = false;
    this.commit(['instance']);
    this.acceptedInstanceJson = instance;
    this._state = this.publish(candidate, this._state.templateJson, instance, null);
    return true;
  }

  acceptCombined(value: CeeTemplateAndInstance): boolean {
    if (!this.claimAvailable('templateAndInstanceObject', ['template', 'instance'])) {
      return false;
    }
    const snapshot = this.snapshot('templateAndInstanceObject', value);
    if (snapshot === null) return false;
    value = snapshot;
    const { templateObject, instanceObject } = value;
    if (!ArtifactInputCoordinator.isJsonObject(templateObject)) {
      this.messages.error('Template Object is missing.');
      return false;
    }
    if (!ArtifactInputCoordinator.isJsonObject(instanceObject)) {
      this.messages.error('Instance Object is missing.');
      return false;
    }
    const parsed = this.readInstance('templateAndInstanceObject.instanceObject', instanceObject);
    if (parsed === null) {
      this._instanceInputRejected = true;
      return false;
    }
    const candidate = this.buildCandidate('templateAndInstanceObject.templateObject', templateObject, parsed, true);
    if (candidate === null) {
      return false;
    }
    this._instanceInputRejected = false;
    this.commit(['template', 'instance']);
    this.acceptedTemplate = templateObject;
    this._state = this.publish(candidate, null, null, value);
    return true;
  }

  /** Take ownership before parsing or retaining any part of a host document. */
  private snapshot<T>(input: string, value: T): T | null {
    try {
      return JsonSourcePolicy.clone(value);
    } catch {
      this.messages.error(`CEDAR Embeddable Editor: "${input}" rejected because it cannot be copied as JSON data.`);
      return null;
    }
  }

  private buildCandidate(
    input: string,
    template: CeeJsonObject,
    instance: TemplateInstance | null,
    instanceSupplied: boolean,
  ): ArtifactEditorState | null {
    const candidate = this.contextOnly(instance, instanceSupplied);
    try {
      candidate.dataContext.setInputTemplate(template, candidate.handlerContext, null);
      return candidate;
    } catch (error) {
      candidate.handlerContext.validation.dispose();
      const detail = error instanceof Error ? error.message : String(error);
      this.messages.error(
        `CEDAR Embeddable Editor: "${input}" rejected because it is not a readable CEDAR template: ${detail}`,
      );
      return null;
    }
  }

  private contextOnly(instance: TemplateInstance | null, instanceSupplied: boolean): ArtifactEditorState {
    const dataContext = new DataContext();
    dataContext.instanceFullData = instance;
    dataContext.invalidateDerivedViews();
    const handlerContext = new HandlerContext(dataContext, this.messages);
    handlerContext.instanceSupplied = instanceSupplied;
    return {
      dataContext,
      handlerContext,
      templateJson: null,
      instanceJson: null,
      templateAndInstanceJson: null,
      revision: this.nextRevision,
    };
  }

  private publish(
    candidate: ArtifactEditorState,
    templateJson: CeeJsonObject | null,
    instanceJson: CeeJsonObject | null,
    templateAndInstanceJson: CeeTemplateAndInstance | null,
  ): ArtifactEditorState {
    this._state.handlerContext.validation.dispose();
    this.nextRevision += 1;
    return { ...candidate, templateJson, instanceJson, templateAndInstanceJson, revision: this.nextRevision };
  }

  /**
   * Give the form replacing the reader's what they have entered, when the new template is
   * an edit of the one it replaces.
   *
   * An edit keeps the template's identifier. A host that shows a different artifact in the
   * same element starts its reader on an empty form, as it always has: answers matched to
   * it by key would be answers to questions nobody asked. `carryAnswers` decides which
   * answers move, and puts each pager back on the entry the reader was looking at.
   *
   * The synchronizer moves compatible drafts and occurrence history as well as values.
   * Validation evidence follows each moved node, including through renames and pruning.
   * Unexpected value errors are repaired at that occurrence; a configuration defect in
   * an added optional branch removes the smallest removable containing occurrence.
   * Only an unrecoverable failure rebuilds the whole candidate. All recovery is silent.
   *
   * False when the candidate has to be built again from nothing.
   */
  private carryAnswers(candidate: ArtifactEditorState): boolean {
    const previous = this._state;
    const next = candidate.dataContext;
    const before = previous.dataContext.templateRepresentation;
    const after = next.templateRepresentation;
    const answered = previous.dataContext.instanceFullData;
    const instance = next.instanceFullData;
    if (!(before instanceof CedarTemplate) || !(after instanceof CedarTemplate)) {
      return true;
    }
    if (answered === null || instance === null) {
      return true;
    }
    if (after.isBasedOn === null || after.isBasedOn !== before.isBasedOn) {
      return true;
    }
    try {
      const sound = carryAnswers(
        { template: before, instance: answered },
        { template: after, instance },
        previous.handlerContext,
        candidate.handlerContext,
      );
      if (!sound) {
        this.messages.trace('CEDAR Embeddable Editor: answers not carried, because the new form would flag them.');
      }
      return sound;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.messages.trace(`CEDAR Embeddable Editor: answers not carried to the new template: ${detail}`);
      return false;
    }
  }

  private readInstance(input: string, instance: CeeJsonObject): TemplateInstance | null {
    try {
      return InstanceDeserializer.read(instance, (message) => this.messages.error(message)).full;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.messages.error(
        `CEDAR Embeddable Editor: "${input}" rejected because it is not a readable CEDAR instance: ${detail}`,
      );
      return null;
    }
  }

  /**
   * Whether a template may be accepted, which a template already accepted does not settle.
   *
   * A second template is ambiguous only when someone is filling the form in: the answers in front
   * of them were recorded against the template being taken away, and there is no good answer to
   * what becomes of them. That is the case set-once exists for, and it still refuses.
   *
   * With no instance supplied, the host is driving a live view of a template it is itself
   * editing — a designer previewing its own work — and is replacing a rendering rather than
   * swapping an artifact out from under anyone. Making it discard the element and start a whole
   * editor for each edit costs a second of bootstrapping to show a form that differs by a word.
   * Each accepted template still builds a fresh context. What a reader trying the form has
   * entered is moved into it by `carryAnswers`, and nothing else of the previous form survives.
   */
  private mayAcceptTemplate(): boolean {
    if (!this.claimed.has('template') || !this.claimed.has('instance')) {
      return true;
    }
    this.messages.error(
      'CEDAR Embeddable Editor: "templateObject" ignored, because an instance is loaded against the template it ' +
        'would replace. Create a new editor element to load a different artifact.',
    );
    return false;
  }

  private claimAvailable(input: string, parts: readonly ArtifactClaim[]): boolean {
    const spent = parts.filter((part) => this.claimed.has(part));
    if (spent.length === 0) {
      return true;
    }
    const subject = spent.length > 1 ? 'template and instance are' : `${spent[0]} is`;
    this.messages.error(
      `CEDAR Embeddable Editor: "${input}" ignored, because the ${subject} already set. Each input takes ` +
        'one assignment; create a new editor element to load a different artifact.',
    );
    return false;
  }

  private commit(parts: readonly ArtifactClaim[]): void {
    parts.forEach((part) => this.claimed.add(part));
  }

  private static isJsonObject(value: unknown): value is CeeJsonObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }
}
