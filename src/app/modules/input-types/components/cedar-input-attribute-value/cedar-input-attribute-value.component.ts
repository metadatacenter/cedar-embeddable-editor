import { Component, ElementRef, Input, ViewChild, ViewEncapsulation, ChangeDetectionStrategy } from '@angular/core';
import { FieldComponent } from '../../../shared/models/component/field-component.model';
import { AbstractControl, FormBuilder, FormControl, FormGroup } from '@angular/forms';
import { CedarUIDirective } from '../../../shared/models/ui/cedar-ui-component.model';
import { ActiveComponentRegistryService } from '../../../shared/service/active-component-registry.service';
import { HandlerContext } from '../../../shared/util/handler-context';
import { Translatable } from '../../../shared/models/ui/translatable.model';

/** The one name/value pair the attribute-value widget displays at a time. */
type AttributeValueView = Record<string, string | null>;

function isAttributeValueView(value: unknown): value is AttributeValueView {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const entries = Object.entries(value);
  return entries.length === 1 && (typeof entries[0][1] === 'string' || entries[0][1] === null);
}

@Component({
  selector: 'app-cedar-input-attribute-value',
  templateUrl: './cedar-input-attribute-value.component.html',
  styleUrls: ['./cedar-input-attribute-value.component.scss'],
  encapsulation: ViewEncapsulation.Emulated,
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: false,
})
export class CedarInputAttributeValueComponent extends CedarUIDirective {
  private static nextId = 0;
  readonly nameLabelId = `cee-attr-name-${CedarInputAttributeValueComponent.nextId}`;
  readonly valueLabelId = `cee-attr-value-${CedarInputAttributeValueComponent.nextId++}`;
  @ViewChild('nameBox') private nameBox?: ElementRef<HTMLElement>;
  @ViewChild('valueBox') private valueBox?: ElementRef<HTMLElement>;
  component!: FieldComponent;
  options: FormGroup;
  nameInputControl = new FormControl<string | null>(null, null);
  valueInputControl = new FormControl<string | null>(null, null);
  attributeNameError: Translatable | null = null;
  @Input({ required: true }) handlerContext!: HandlerContext;

  constructor(
    fb: FormBuilder,
    private activeComponentRegistry: ActiveComponentRegistryService,
  ) {
    super();
    this.options = fb.group({
      nameInputValue: this.nameInputControl,
      valueInputValue: this.valueInputControl,
    });
  }
  @Input({ required: true }) set componentToRender(componentToRender: FieldComponent) {
    this.component = componentToRender;
    this.activeComponentRegistry.registerComponent(this.component, this);
  }

  protected override revealedControls(): AbstractControl[] {
    return [this.options];
  }

  /** Keep floating labels with focused boxes, including inside a host's scrolling shadow tree. */
  revealFocusedPair(pair: HTMLElement): void {
    const boxes = [pair, ...pair.querySelectorAll('mat-label')].map((element) => element.getBoundingClientRect());
    const top = Math.min(...boxes.map((box) => box.top));
    const bottom = Math.max(...boxes.map((box) => box.bottom));
    let clipped = top < 0 || bottom > window.innerHeight;
    const pairRoot = pair.getRootNode();
    let ancestor: Element | null = pair.parentElement ?? (pairRoot instanceof ShadowRoot ? pairRoot.host : null);
    while (ancestor && !clipped) {
      if (/auto|scroll|hidden|clip/.test(getComputedStyle(ancestor).overflowY)) {
        const bounds = ancestor.getBoundingClientRect();
        const visibleTop = bounds.top + ancestor.clientTop;
        clipped = top < visibleTop || bottom > visibleTop + ancestor.clientHeight;
      }
      const root = ancestor.getRootNode();
      ancestor = ancestor.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
    }
    if (clipped) pair.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  /**
   * The name box was typed into or left.
   *
   * Nothing to record while the form is read-only. `readonly` on the input stops
   * keystrokes and nothing else: the blur this is also bound to still arrives,
   * and it used to rewrite the slot — dropping the field's own context term on
   * the way — so tabbing through a read-only form published a change event
   * carrying an instance nobody had edited.
   */
  nameChanged($event: Event): void {
    if (this.readOnlyMode) {
      return;
    }
    let name: string | null;

    if ($event) {
      name = ($event.target as HTMLTextAreaElement).value;
    } else {
      name = this.nameInputControl.value;
    }
    const value = this.valueInputControl.value;
    this.attributeNameError = this.handlerContext.changeAttributeValue(this.component, name, value);
    this.nameInputControl.setErrors(this.attributeNameError === null ? null : { attributeName: true });
    if (this.attributeNameError !== null) {
      this.nameInputControl.markAsTouched();
    }
    if (this.attributeNameError === null) {
      this.activeComponentRegistry.updateViewToModel(this.component, this.handlerContext);
    }
  }

  valueChanged($event: Event): void {
    if (this.readOnlyMode) {
      return;
    }
    const typed = $event ? ($event.target as HTMLTextAreaElement).value : this.valueInputControl.value;

    // Report an emptied box as null, matching the other widgets and this widget's
    // Clear action. `changeAttributeValue` also folds '' to null at the model boundary;
    // keeping both avoids recording {"@value": ""} from either path.
    const value = typed === '' ? null : typed;
    const name = this.nameInputControl.value;
    this.attributeNameError = this.handlerContext.changeAttributeValue(this.component, name, value);
    this.nameInputControl.setErrors(this.attributeNameError === null ? null : { attributeName: true });
    if (this.attributeNameError !== null) {
      this.nameInputControl.markAsTouched();
    }
  }

  /*
   * An attribute-value occurrence arrives as a one-entry view object: the
   * attribute's name is the key and its value is the value. This is deliberately
   * not an `InstanceDataContainer`: the registry has already projected the two
   * pieces the widget needs from the model-library instance.
   */
  setCurrentValue(currentValue: unknown): void {
    const draft = this.handlerContext.validation.draftFor(this.component);
    if (draft?.code === 'attributeName') {
      const state = draft.state as { key: string | null; value: string | null; error: Translatable | null };
      this.nameInputControl.setValue(state.key);
      this.valueInputControl.setValue(state.value);
      this.attributeNameError = state.error;
      this.nameInputControl.setErrors(state.error === null ? null : { attributeName: true });
      return;
    }
    this.attributeNameError = null;
    this.nameInputControl.setErrors(null);
    if (!isAttributeValueView(currentValue)) {
      this.nameInputControl.setValue(null);
      this.valueInputControl.setValue(null);
      return;
    }
    const [name, value] = Object.entries(currentValue)[0];
    this.nameInputControl.setValue(name);
    this.valueInputControl.setValue(value);
  }

  override deleteCurrentValue(): void {
    // Deletion belongs to the coordinator; the box may hold a rejected name belonging to another slot.
    this.attributeNameError = null;
    this.nameInputControl.reset(null);
    this.valueInputControl.reset(null);
  }

  clearName(): void {
    this.nameInputControl.setValue(null);
    this.attributeNameError = this.handlerContext.changeAttributeValue(
      this.component,
      null,
      this.valueInputControl.value,
    );
    this.nameInputControl.setErrors(null);
  }

  focusNameBox(): void {
    this.nameBox?.nativeElement.focus();
  }

  clearValue(): void {
    this.valueInputControl.setValue(null);
    this.handlerContext.changeAttributeValue(this.component, this.nameInputControl.value, null);
  }

  focusValueBox(): void {
    this.valueBox?.nativeElement.focus();
  }
}
