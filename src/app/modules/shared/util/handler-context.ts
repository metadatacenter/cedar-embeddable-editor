import { Subject } from 'rxjs';
import { MultiComponent } from '../models/component/multi-component.model';
import { DataContext } from './data-context';
import { MultiInstanceObjectHandler } from '../handler/multi-instance-object.handler';
import { OccurrenceSelectors } from '../handler/occurrence-selector';
import { DataObjectBuilderHandler } from '../handler/data-object-builder.handler';
import { FieldComponent } from '../models/component/field-component.model';
import { DataObjectDataValueHandler } from '../handler/data-object-data-value.handler';
import { DataObjectStructureHandler } from '../handler/data-object-structure.handler';
import { MessageHandlerService } from '../service/message-handler.service';
import { FieldDraft, ValidationCoordinator } from '../validation/validation-coordinator';
import { ValidationCode } from '../validation/validation-problem.model';
import { InstanceExtractData } from '../models/instance-extract-data.model';
import { MultiFieldComponent } from '../models/field/multi-field-component.model';
import { InputType } from '../models/input-type.model';
import { InstanceDataAttributeValueFieldName, TermProvenances, TermVersion } from 'cedar-model-typescript-library';
import { NO_TERM_DETAILS, TermDetails } from './term-capture';
import { InstanceNode, isInstanceArray, isInstanceObject } from '../models/instance-node.model';
import { PreviewEditState } from './preview-edit-state';
import { InstanceValueNode } from './instance-value-node';
import type { CeeChangeOperation } from '../../../cee-public-api';
import { Translatable } from '../models/ui/translatable.model';
import { pathKey } from './problem-index';

/** User edits are guarded; host writes and model normalization are explicit. */
export type ValueMutationOrigin = 'user' | 'host' | 'normalization';

export interface InstanceMutation {
  readonly operation: CeeChangeOperation;
  readonly path: string[];
  readonly value: unknown;
}

export class HandlerContext {
  readonly previewEdits = new PreviewEditState();
  readonly scopeChanges$ = new Subject<readonly string[] | 'all'>();
  private readonly scopeBuckets = new Map<string, Set<() => void>>();
  private readonly allScopeListeners = new Set<() => void>();
  private validationListener: (() => void) | null = null;
  private mutationListener: ((mutation: InstanceMutation) => void) | null = null;
  // No `= null` initialisers. The constructor assigns every one of these, so the
  // null was a placeholder that never survived construction — and declaring it
  // made each service nullable at all 45 call sites for a state none of them can
  // observe.
  readonly dataObjectBuilderService: DataObjectBuilderHandler;
  readonly multiInstanceObjectService: MultiInstanceObjectHandler;
  readonly dataObjectManipulationService: DataObjectStructureHandler;
  readonly dataObjectDataValueHandler: DataObjectDataValueHandler;
  readonly validation: ValidationCoordinator;
  readonly dataContext: DataContext;
  readonly messageHandlerService: MessageHandlerService;

  readOnlyMode: boolean = false;

  /**
   * Whether an instance was handed to the editor, as against a template being previewed on its own.
   *
   * It decides whether a declared default may stand in for an empty control. On a template with no
   * instance behind it, showing the default states what an instance will carry unless someone
   * changes it, and there is no recorded value it could be mistaken for. On an instance it would be
   * a fabrication: a field left blank records `{"@value": null}` for a literal and `{}` for an IRI,
   * both of which assert nothing, and rendering the template's default there tells a reader the
   * instance says something it does not. Worse, defaults are edited: an instance saved when the
   * default was "No" would display "Yes" once someone changed the template, with the instance
   * untouched.
   *
   * Set by the wrapper only after a host-supplied instance has been deserialized. Template parsing
   * and rendering deliberately leave it alone, so a template on its own stays the exact case this
   * flag exists to tell apart.
   */
  instanceSupplied: boolean = false;

  /**
   * Whether a control stands in for a specification rather than holding an answer.
   *
   * Read as a form of the template with nothing filled in: the reader wants to know what an
   * acceptable value is, so a widget states the field instead of showing an empty box, and a
   * declared default is presented as the template's default rather than as a recorded value. The
   * two flags were tested together in three places before this named the question.
   */
  get statesSpecification(): boolean {
    return this.readOnlyMode && !this.instanceSupplied;
  }

  public constructor(dataContext: DataContext, messageHandlerService: MessageHandlerService) {
    this.dataObjectBuilderService = new DataObjectBuilderHandler();
    this.multiInstanceObjectService = new MultiInstanceObjectHandler();
    this.dataObjectManipulationService = new DataObjectStructureHandler(
      this.dataObjectBuilderService,
      messageHandlerService,
    );
    this.dataObjectDataValueHandler = new DataObjectDataValueHandler(messageHandlerService);
    this.validation = new ValidationCoordinator(this);
    this.dataContext = dataContext;
    this.messageHandlerService = messageHandlerService;
    // How many occurrences a multi component has is a fact about the instance,
    // not a number to be maintained beside it. This is what lets
    // `MultiInstanceObjectInfo.currentCount` read the document — see that class.
    this.multiInstanceObjectService.setInstanceResolver((path) => this.getDataObjectNodeByPath(path));
  }

  setValidationListener(listener: () => void): void {
    this.validationListener = listener;
  }
  /**
   * Subscribe `callback` to scope updates targeting `path`, any ancestor prefix of `path`, or `'all'`.
   * Routing by path prefix keeps per-keystroke notifications O(1) instead of scanning all N fields.
   */
  subscribeScope(path: readonly string[], callback: () => void): () => void {
    const keys: string[] = [];
    for (let i = 0; i <= path.length; i++) {
      const key = pathKey(path.slice(0, i));
      keys.push(key);
      let bucket = this.scopeBuckets.get(key);
      if (!bucket) {
        bucket = new Set();
        this.scopeBuckets.set(key, bucket);
      }
      bucket.add(callback);
    }
    this.allScopeListeners.add(callback);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      this.allScopeListeners.delete(callback);
      for (const key of keys) {
        const bucket = this.scopeBuckets.get(key);
        if (!bucket) continue;
        bucket.delete(callback);
        if (bucket.size === 0) {
          this.scopeBuckets.delete(key);
        }
      }
    };
  }

  emitScopeChange(scope: readonly string[] | 'all'): void {
    this.scopeChanges$.next(scope);
    if (scope === 'all') {
      for (const listener of [...this.allScopeListeners]) {
        listener();
      }
      return;
    }
    const bucket = this.scopeBuckets.get(pathKey(scope));
    if (!bucket) return;
    for (const listener of [...bucket]) {
      listener();
    }
  }

  validationChanged(): void {
    this.emitScopeChange('all');
    this.validationListener?.();
  }

  /** Install the wrapper-owned bridge from model mutations to the host contract. */
  setMutationListener(listener: (mutation: InstanceMutation) => void): void {
    this.mutationListener = listener;
  }

  private reportMutation(
    operation: CeeChangeOperation,
    component: FieldComponent | MultiComponent,
    value: unknown,
  ): void {
    this.mutationListener?.({ operation, path: [...component.path], value });
  }

  /**
   * Cardinality bounds are a model invariant, enforced here rather than only by
   * the pager disabling its buttons.
   *
   * Value writes stay permissive on purpose — reaching `10` in a field with
   * `minValue: 10` means passing through `1`, so intermediate states must be
   * allowed and the report judges the result. Structural operations have no
   * such transient: there is no legitimate moment at which an element holds
   * more instances than `maxItems` allows.
   *
   * Refusal is a no-op plus a trace, not an exception. The pager already
   * disables the control at the bound, so a call arriving here is a caller bug
   * rather than a user action, and throwing would take the editor down over
   * something recoverable.
   */
  private withinAddBound(component: MultiComponent): boolean {
    const maxItems = component.multiInfo?.maxItems;
    if (maxItems == null) {
      return true;
    }
    const currentCount = this.multiInstanceObjectService.getMultiInstanceInfoForComponent(component)?.currentCount ?? 0;
    if (currentCount < maxItems) {
      return true;
    }
    this.messageHandlerService.trace(
      `refused to add past maxItems (${maxItems}) for ${component.path?.join('/') ?? component.name}`,
    );
    return false;
  }

  private withinDeleteBound(component: MultiComponent): boolean {
    const minItems = component.multiInfo?.minItems;
    const currentCount = this.multiInstanceObjectService.getMultiInstanceInfoForComponent(component)?.currentCount ?? 0;
    if (currentCount === 0) {
      return false;
    }
    if (minItems == null || currentCount > minItems) {
      return true;
    }
    this.messageHandlerService.trace(
      `refused to delete below minItems (${minItems}) for ${component.path?.join('/') ?? component.name}`,
    );
    return false;
  }

  /** @returns whether an instance was added. */
  addMultiInstance(component: MultiComponent): boolean {
    if (this.readOnlyMode || !this.withinAddBound(component)) {
      return false;
    }
    this.dataObjectManipulationService.multiInstanceItemAdd(
      this.dataContext,
      component,
      this.multiInstanceObjectService,
    );
    this.multiInstanceObjectService.multiInstanceItemAdd(component);
    this.emitScopeChange(component.path);
    const addedSlots = this.getDataObjectNodeByPath(component.path);
    const addedIndex = this.multiInstanceObjectService.getMultiInstanceInfoForComponent(component)?.currentIndex ?? -1;
    if (isInstanceArray(addedSlots)) this.previewEdits.seed(addedSlots[addedIndex] ?? null, null);
    this.previewEdits.structure(addedSlots);
    this.buildQualityReport();
    this.reportMutation('multiInstanceAdded', component, {
      count: this.multiInstanceObjectService.getMultiInstanceInfoForComponent(component)?.currentCount ?? 0,
    });
    return true;
  }

  /** @returns whether an instance was added. */
  copyMultiInstance(component: MultiComponent): boolean {
    const multiInfo = this.multiInstanceObjectService.getMultiInstanceInfoForComponent(component);

    // nothing to copy from, create new — and a component the info tree has no node
    // for has nothing to copy either.
    if (multiInfo === null || multiInfo.currentIndex < 0) {
      return this.addMultiInstance(component);
    }
    if (this.readOnlyMode || !this.withinAddBound(component)) {
      return false;
    }
    const sourceSlots = this.getDataObjectNodeByPath(component.path);
    const sourceNode = isInstanceArray(sourceSlots) ? sourceSlots[multiInfo.currentIndex] : null;
    let attributeToCopy: { name: string; value: string | null } | null = null;
    let attributeFieldToCopy: MultiFieldComponent | null = null;
    if (component instanceof MultiFieldComponent && component.basicInfo.inputType === InputType.attributeValue) {
      const slots = this.getDataObjectNodeByPath(component.path);
      const parent = this.getParentDataObjectNodeByPath(component.path);
      const slot = isInstanceArray(slots) ? slots[multiInfo.currentIndex] : null;
      if (slot instanceof InstanceDataAttributeValueFieldName && slot.name !== '' && isInstanceObject(parent)) {
        attributeFieldToCopy = component;
        attributeToCopy = {
          name: slot.name,
          value: InstanceValueNode.text(parent.values[slot.name]),
        };
      }
    }
    this.dataObjectManipulationService.multiInstanceItemCopy(
      this.dataContext,
      component,
      this.multiInstanceObjectService,
    );
    this.multiInstanceObjectService.multiInstanceItemCopy(component);
    this.emitScopeChange(component.path);

    if (attributeToCopy !== null && attributeFieldToCopy !== null) {
      let copyNumber = 1;
      let validationError: Translatable | null;
      do {
        const suffix = copyNumber === 1 ? ' copy' : ` copy ${copyNumber}`;
        validationError = this.dataObjectDataValueHandler.changeAttributeValue(
          this.dataContext,
          attributeFieldToCopy,
          this.multiInstanceObjectService,
          `${attributeToCopy.name}${suffix}`,
          attributeToCopy.value,
        );
        copyNumber++;
      } while (validationError !== null && copyNumber <= 1000);

      if (validationError !== null) {
        this.dataObjectDataValueHandler.changeAttributeValue(
          this.dataContext,
          attributeFieldToCopy,
          this.multiInstanceObjectService,
          null,
          attributeToCopy.value,
        );
        this.messageHandlerService.error(`Unable to find a unique name for a copy of "${attributeToCopy.name}".`);
      }
    }
    const copiedSlots = this.getDataObjectNodeByPath(component.path);
    this.previewEdits.copy(sourceNode, isInstanceArray(copiedSlots) ? copiedSlots[multiInfo.currentIndex] : null);
    this.previewEdits.structure(copiedSlots);
    this.validation.copyDrafts(sourceNode, isInstanceArray(copiedSlots) ? copiedSlots[multiInfo.currentIndex] : null);
    this.buildQualityReport();
    this.reportMutation('multiInstanceCopied', component, {
      count: this.multiInstanceObjectService.getMultiInstanceInfoForComponent(component)?.currentCount ?? 0,
    });
    return true;
  }

  /** @returns whether an instance was removed. */
  deleteMultiInstance(component: MultiComponent): boolean {
    if (this.readOnlyMode || !this.withinDeleteBound(component)) {
      return false;
    }
    const slots = this.getDataObjectNodeByPath(component.path);
    const index = this.multiInstanceObjectService.getMultiInstanceInfoForComponent(component)?.currentIndex ?? -1;
    const slot = isInstanceArray(slots) ? slots[index] : null;
    const parent = this.getParentDataObjectNodeByPath(component.path);
    const attributeName =
      component instanceof MultiFieldComponent &&
      component.basicInfo.inputType === InputType.attributeValue &&
      slot instanceof InstanceDataAttributeValueFieldName
        ? slot.name
        : null;
    this.dataObjectManipulationService.multiInstanceItemDelete(
      this.dataContext,
      component,
      this.multiInstanceObjectService,
    );
    this.multiInstanceObjectService.multiInstanceItemDelete(component, index);
    this.emitScopeChange(component.path);
    this.previewEdits.structure(slots);
    if (attributeName && isInstanceObject(parent)) {
      const stillReferenced = Object.values(parent.values).some(
        (held) =>
          isInstanceArray(held) &&
          held.some((node) => node instanceof InstanceDataAttributeValueFieldName && node.name === attributeName),
      );
      if (!stillReferenced) parent.removeValue(attributeName);
      this.dataContext.invalidateDerivedViews();
    }
    this.buildQualityReport();
    this.reportMutation('multiInstanceDeleted', component, {
      count: this.multiInstanceObjectService.getMultiInstanceInfoForComponent(component)?.currentCount ?? 0,
    });
    return true;
  }

  /** Clear every occurrence, parent entry, and draft held by an attribute-value field (e.g. host reset). */
  clearAttributeValues(component: MultiFieldComponent): void {
    this.validation.setDraft(component, null);
    const slots = this.getDataObjectNodeByPath(component.path);
    const parent = this.getParentDataObjectNodeByPath(component.path);
    if (isInstanceArray(slots)) {
      const names = new Set<string>();
      for (const slot of slots) {
        if (slot instanceof InstanceDataAttributeValueFieldName && slot.name !== '') {
          names.add(slot.name);
        }
      }
      slots.length = 0;
      if (isInstanceObject(parent)) {
        for (const name of names) {
          const stillReferenced = Object.values(parent.values).some(
            (held) =>
              isInstanceArray(held) &&
              held.some((node) => node instanceof InstanceDataAttributeValueFieldName && node.name === name),
          );
          if (!stillReferenced) parent.removeValue(name);
        }
      }
    }
    const info = this.multiInstanceObjectService.getMultiInstanceInfoForComponent(component);
    if (info) {
      info.currentCount = 0;
      info.currentIndex = -1;
    }
    this.emitScopeChange(component.path);
    this.dataContext.invalidateDerivedViews();
    this.buildQualityReport();
  }

  /**
   * The node at this path, in whichever occurrences the user is looking at.
   *
   * Cursor-dependent, and now says so: two calls with a page turn between them
   * return different nodes. That is what the widgets and the pager want — they
   * act on the visible form — but it makes every caller order-dependent on a
   * mutation, so anything that wants a *particular* occurrence should say which
   * with `getDataObjectNodeAt`.
   */
  getDataObjectNodeByPath(path: string[]): InstanceExtractData {
    const representation = this.dataContext.templateRepresentation;
    if (representation === null) {
      return null;
    }
    return this.dataObjectManipulationService.getDataPathNodeRecursively(
      this.dataContext.instanceFullData?.dataContainer ?? null,
      representation,
      path,
      OccurrenceSelectors.fromCursor(this.multiInstanceObjectService),
    );
  }

  /**
   * The node at this path, in the occurrences named — outermost multi ancestor
   * first.
   *
   * The same walk with the cursor taken out of it. Same arguments, same node,
   * whatever the user has since paged to.
   */
  getDataObjectNodeAt(path: string[], occurrences: ReadonlyArray<number>): InstanceExtractData {
    const representation = this.dataContext.templateRepresentation;
    if (representation === null) {
      return null;
    }
    return this.dataObjectManipulationService.getDataPathNodeRecursively(
      this.dataContext.instanceFullData?.dataContainer ?? null,
      representation,
      path,
      OccurrenceSelectors.at(occurrences),
    );
  }

  /** The enclosing object at this path, in the occurrences on screen. */
  getParentDataObjectNodeByPath(path: string[]): InstanceExtractData {
    const representation = this.dataContext.templateRepresentation;
    if (representation === null) {
      return null;
    }
    return this.dataObjectManipulationService.getParentDataPathNodeRecursively(
      this.dataContext.instanceFullData?.dataContainer ?? null,
      null,
      representation,
      path,
      OccurrenceSelectors.fromCursor(this.multiInstanceObjectService),
    );
  }

  /** The enclosing object at this path, in the occurrences named. */
  getParentDataObjectNodeAt(path: string[], occurrences: ReadonlyArray<number>): InstanceExtractData {
    const representation = this.dataContext.templateRepresentation;
    if (representation === null) {
      return null;
    }
    return this.dataObjectManipulationService.getParentDataPathNodeRecursively(
      this.dataContext.instanceFullData?.dataContainer ?? null,
      null,
      representation,
      path,
      OccurrenceSelectors.at(occurrences),
    );
  }

  setCurrentIndex(component: MultiComponent, idx: number): void {
    this.multiInstanceObjectService.setCurrentIndex(component, idx);
    this.emitScopeChange(component.path);
  }

  /*
   * All four take null, because clearing a field is how null gets here: the
   * widgets call these with null on a clear, and always have. The declarations
   * said `string` and were the half that was wrong.
   */
  changeValue(
    component: FieldComponent,
    value: string | boolean | null,
    draft: FieldDraft | null = null,
    origin: ValueMutationOrigin = 'user',
  ): void {
    if (this.readOnlyMode && origin === 'user') return;
    const previous = this.getCurrentValueNode(component);
    this.dataObjectDataValueHandler.changeValue(this.dataContext, component, this.multiInstanceObjectService, value);
    this.validation.setDraft(component, draft);
    this.previewEdits.write(previous, this.getCurrentValueNode(component), draft !== null, origin === 'normalization');
    const extraPaths = this.validation.validate();
    this.emitChangedPaths(origin !== 'user' ? component.path : null, extraPaths);
    this.reportMutation('valueChanged', component, value);
  }

  changeListValue(component: FieldComponent, value: string[] | null, origin: ValueMutationOrigin = 'user'): void {
    if (this.readOnlyMode && origin === 'user') return;
    const previous = this.getCurrentValueNode(component);
    this.dataObjectDataValueHandler.changeListValue(
      this.dataContext,
      component,
      this.multiInstanceObjectService,
      value,
    );
    this.previewEdits.write(previous, this.getCurrentValueNode(component), false, origin === 'normalization');
    const extraPaths = this.validation.validate();
    this.emitChangedPaths(origin !== 'user' ? component.path : null, extraPaths);
    this.reportMutation('valueChanged', component, value);
  }

  changeAttributeValue(component: FieldComponent, key: string | null, value: string | null): Translatable | null {
    if (this.readOnlyMode) return null;
    const previous = this.getCurrentValueNode(component);
    const validationError = this.dataObjectDataValueHandler.changeAttributeValue(
      this.dataContext,
      component,
      this.multiInstanceObjectService,
      key,
      value,
    );
    this.validation.setDraft(
      component,
      validationError !== null || (!key && value !== null && value !== '')
        ? {
            code: ValidationCode.attributeName,
            message: 'An attribute needs a valid, unique name before its value can be saved.',
            value: { key, value },
            state: { key, value, error: validationError },
          }
        : null,
    );
    this.previewEdits.write(
      previous,
      this.getCurrentValueNode(component),
      this.validation.draftFor(component) !== null,
    );
    const extraPaths = this.validation.validate();
    this.emitChangedPaths(null, extraPaths);
    this.reportMutation('valueChanged', component, { key, value });
    return validationError;
  }

  deleteAttributeValue(component: FieldComponent, key: string | null): void {
    if (this.readOnlyMode) return;
    const previous = this.getCurrentValueNode(component);
    this.dataObjectDataValueHandler.deleteAttributeValue(
      this.dataContext,
      component,
      this.multiInstanceObjectService,
      key,
    );
    this.previewEdits.write(previous, this.getCurrentValueNode(component), false);
    const extraPaths = this.validation.validate();
    this.emitChangedPaths(null, extraPaths);
    this.reportMutation('valueChanged', component, { key, value: null });
  }

  /**
   * Put a term in a field, or clear it with a null `atId`.
   *
   * `details` carries the notation and provenance of the term chosen. The term replaces the whole
   * value, so choosing another term, or clearing the field, also replaces or clears what was recorded
   * about the previous one.
   */
  changeControlledValue(
    component: FieldComponent,
    atId: string | null,
    prefLabel: string | null,
    origin: ValueMutationOrigin = 'user',
    details: TermDetails = NO_TERM_DETAILS,
  ): void {
    if (this.readOnlyMode && origin === 'user') return;
    const previous = this.getCurrentValueNode(component);
    this.dataObjectDataValueHandler.changeControlledValue(
      this.dataContext,
      component,
      this.multiInstanceObjectService,
      atId,
      prefLabel,
      details,
    );
    this.previewEdits.write(previous, this.getCurrentValueNode(component), false, origin === 'normalization');
    const extraPaths = this.validation.validate();
    this.emitChangedPaths(origin !== 'user' ? component.path : null, extraPaths);
    this.reportMutation('valueChanged', component, { iri: atId, label: prefLabel });
  }

  /**
   * Add the release a chosen term came from, once the terminology server has named it.
   *
   * `chosen` is the value the choice wrote. The version is added only while the field still holds
   * exactly that value: a term changed, cleared or paged away from in the meantime is left alone. The
   * write is a normalization, so it neither counts as an edit nor reaches the host as one.
   */
  supplyTermVersion(component: FieldComponent, chosen: InstanceNode | null, version: TermVersion): void {
    const current = this.getCurrentValueNode(component);
    if (current === null || current !== chosen || !TermProvenances.isCarrier(current) || current.version !== null) {
      return;
    }
    const supplied = TermProvenances.withProvenance(current, { ...TermProvenances.of(current), version });
    this.dataObjectDataValueHandler.writeValueNode(
      this.dataContext,
      component,
      this.multiInstanceObjectService,
      supplied,
    );
    this.previewEdits.write(current, this.getCurrentValueNode(component), false, true);
    const extraPaths = this.validation.validate();
    this.emitChangedPaths(component.path, extraPaths);
  }

  /** The actual occurrence, independent of whether its field stores one value or a selection. */
  getCurrentValueNode(component: FieldComponent): InstanceNode | null {
    const held = this.getDataObjectNodeByPath(component.path);
    if (component instanceof MultiFieldComponent && component.isMultiPage() && isInstanceArray(held)) {
      const index = this.multiInstanceObjectService.getMultiInstanceInfoForComponent(component)?.currentIndex ?? -1;
      return held[index] ?? null;
    }
    return held;
  }

  buildQualityReport() {
    const changedPaths = this.validation.validate();
    for (const p of changedPaths) {
      this.emitScopeChange(p);
    }
  }

  private emitChangedPaths(primary: readonly string[] | null, extra: readonly (readonly string[])[]): void {
    if (primary) this.emitScopeChange(primary);
    const primaryKey = primary ? pathKey(primary) : undefined;
    for (const p of extra) {
      if (primaryKey !== undefined && pathKey(p) === primaryKey) continue;
      this.emitScopeChange(p);
    }
  }

  enableReadOnlyMode() {
    this.readOnlyMode = true;
    this.emitScopeChange('all');
  }
}
