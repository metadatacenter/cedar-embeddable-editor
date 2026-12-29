import { Component, Input, OnInit, ViewEncapsulation, ChangeDetectionStrategy } from '@angular/core';
import { AbstractControl, FormBuilder, FormControl, FormGroup, ValidatorFn, Validators } from '@angular/forms';
import { CedarUIDirective } from '../../../shared/models/ui/cedar-ui-component.model';
import { FieldComponent } from '../../../shared/models/component/field-component.model';
import { ActiveComponentRegistryService } from '../../../shared/service/active-component-registry.service';
import { HandlerContext } from '../../../shared/util/handler-context';
import { ComponentDataService } from '../../../shared/service/component-data.service';
import { CedarValidators } from '../../../shared/validation/cedar-validators';

@Component({
  selector: 'app-cedar-input-link',
  templateUrl: './cedar-input-link.component.html',
  styleUrls: ['./cedar-input-link.component.scss'],
  encapsulation: ViewEncapsulation.Emulated,
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: false,
})
export class CedarInputLinkComponent extends CedarUIDirective implements OnInit {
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
  linkIconName = 'external';
  @Input({ required: true }) handlerContext!: HandlerContext;

  constructor(
    private readonly fb: FormBuilder,
    public cds: ComponentDataService,
    private activeComponentRegistry: ActiveComponentRegistryService,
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
  }

  @Input({ required: true }) set componentToRender(componentToRender: FieldComponent) {
    this.component = componentToRender;
    this.activeComponentRegistry.registerComponent(this.component, this);
  }

  inputChanged($event: Event): void {
    const typed = ($event.target as HTMLTextAreaElement).value;
    this.handlerContext.changeValue(this.component, typed.length === 0 ? null : typed);
  }

  protected override revealedControls(): AbstractControl[] {
    return [this.options];
  }

  setCurrentValue(currentValue: unknown): void {
    this.inputValueControl.setValue(typeof currentValue === 'string' ? currentValue : null);
  }

  /** A recorded IRI is a value to follow in read-only mode, not an inert input to edit. */
  get showsLinkAsValue(): boolean {
    return this.readOnlyMode && (this.inputValueControl.value?.length ?? 0) > 0;
  }

  /** Only well-formed HTTP(S) addresses become clickable links; malformed IRIs render as plain text. */
  get safeHref(): string | null {
    const value = this.inputValueControl.value?.trim() ?? '';
    return /^https?:\/\//i.test(value) ? value : null;
  }

  clearValue(): void {
    this.setValueUIAndModel(null);
  }

  private setValueUIAndModel(value: string | null): void {
    this.inputValueControl.setValue(value);
    this.handlerContext.changeValue(this.component, value);
  }

  getCharCountHint(): string {
    let len = 0;
    if (this.inputValueControl.value != null) {
      len = this.inputValueControl.value.length;
    }
    return '' + len;
  }
}
