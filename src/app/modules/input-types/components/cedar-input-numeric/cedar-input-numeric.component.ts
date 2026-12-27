import { NumericPolicy } from 'cedar-model-typescript-library';
import {
  Component,
  ElementRef,
  Input,
  OnInit,
  ViewChild,
  ViewEncapsulation,
  ChangeDetectionStrategy,
} from '@angular/core';
import { FieldComponent } from '../../../shared/models/component/field-component.model';
import { AbstractControl, FormBuilder, FormControl, FormGroup, ValidatorFn, Validators } from '@angular/forms';
import { ComponentDataService } from '../../../shared/service/component-data.service';
import { CedarUIDirective } from '../../../shared/models/ui/cedar-ui-component.model';
import { ActiveComponentRegistryService } from '../../../shared/service/active-component-registry.service';
import { HandlerContext } from '../../../shared/util/handler-context';
import { Numbers } from '../../../shared/models/numbers.model';
import { Xsd } from '../../../shared/models/xsd.model';
import { CedarValidators } from '../../../shared/validation/cedar-validators';
import { ValidationCode } from '../../../shared/validation/validation-problem.model';
import { Translatable } from '../../../shared/models/ui/translatable.model';
import { TranslateService } from '@ngx-translate/core';

@Component({
  selector: 'app-cedar-input-numeric',
  templateUrl: './cedar-input-numeric.component.html',
  styleUrls: ['./cedar-input-numeric.component.scss'],
  encapsulation: ViewEncapsulation.Emulated,
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: false,
})
export class CedarInputNumericComponent extends CedarUIDirective implements OnInit {
  @ViewChild('valueBox') valueBox?: ElementRef<HTMLInputElement>;
  component!: FieldComponent;
  /*
   * Both built in `ngOnInit`, because the control's validators come off the
   * component and that arrives as an input. Asserted rather than made optional:
   * Angular runs `ngOnInit` before it first checks the template that binds them,
   * so there is no render in which they are absent. The same shape
   * `AbstractAuthorityInputComponent` already uses.
   */
  options!: FormGroup;
  /** Replaced in `ngOnInit` with one carrying the field's validators. */
  inputValueControl = new FormControl<string | null>(null);
  /** True when the browser's numeric input holds unparseable text (`validity.badInput`). */
  badInput = false;
  unitOfMeasure: string | null = null;
  constraintMinValue: string | number | null = null;
  constraintMaxValue: string | number | null = null;
  patternErrorMessage: Translatable | null = null;
  @Input({ required: true }) handlerContext!: HandlerContext;

  constructor(
    private readonly fb: FormBuilder,
    public cds: ComponentDataService,
    private activeComponentRegistry: ActiveComponentRegistryService,
    private translateService: TranslateService,
  ) {
    super();
  }

  override ngOnInit(): void {
    super.ngOnInit();
    this.unitOfMeasure = this.component.numberInfo.unitOfMeasure;

    const validators: ValidatorFn[] = [];

    this.constraintMinValue =
      this.component.numberInfo.minValue == null || typeof this.component.numberInfo.minValue === 'number'
        ? this.component.numberInfo.minValue
        : String(this.component.numberInfo.minValue);
    this.constraintMaxValue =
      this.component.numberInfo.maxValue == null || typeof this.component.numberInfo.maxValue === 'number'
        ? this.component.numberInfo.maxValue
        : String(this.component.numberInfo.maxValue);

    if (this.component.valueInfo.requiredValue) {
      validators.push(Validators.required);
    }

    // Type patterns, the type's own range, min/max and decimalPlace all come
    // from FieldValueValidator now, so the widget and the data quality report
    // cannot disagree about what a valid number is. The displayed bounds below
    // are still resolved here because the template shows them as hints.
    const numberType = this.component.numberInfo.numberType;
    if (this.constraintMinValue == null || this.constraintMaxValue == null) {
      // A field declaring no numeric type has no implicit bounds to take, so the
      // table is not consulted at all rather than indexed by nothing.
      const implicitBounds =
        numberType == null
          ? undefined
          : {
              [Xsd.int]: [Numbers.NUMBER_INT_MIN, Numbers.NUMBER_INT_MAX],
              [Xsd.long]: [Numbers.NUMBER_LONG_MIN, Numbers.NUMBER_LONG_MAX],
              [Xsd.byte]: [Numbers.NUMBER_BYTE_MIN, Numbers.NUMBER_BYTE_MAX],
              [Xsd.short]: [Numbers.NUMBER_SHORT_MIN, Numbers.NUMBER_SHORT_MAX],
            }[numberType];
      if (implicitBounds) {
        // Display the full type bounds without narrowing xsd:long to a double.
        this.constraintMinValue = this.constraintMinValue ?? displayNumber(String(implicitBounds[0]));
        this.constraintMaxValue = this.constraintMaxValue ?? displayNumber(String(implicitBounds[1]));
      }
    }
    this.patternErrorMessage = CedarValidators.describeNumberType(this.component);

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

  /**
   * Use `type="text"` only when holding a stored non-numeric literal that a numeric input
   * would silently blank out; otherwise keep `type="number"` for numeric stepping and keypads.
   */
  get inputType(): 'number' | 'text' {
    const value = this.inputValueControl.value;
    return typeof value === 'string' && value.length > 0 && !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)
      ? 'text'
      : 'number';
  }

  inputChanged($event: Event): void {
    const target = $event.target as HTMLInputElement;
    if (target.validity?.badInput) {
      this.badInput = true;
      this.inputValueControl.setValue(null, { emitModelToViewChange: false });
      this.inputValueControl.setErrors({ numberType: true });
      this.inputValueControl.markAsTouched();
      this.handlerContext.changeValue(this.component, null, {
        code: ValidationCode.numberType,
        message: this.translateService.instant(
          this.patternErrorMessage?.key ?? 'Validation.Invalid',
          this.patternErrorMessage?.params,
        ),
        value: null,
        state: { badInput: true },
      });
      return;
    }
    this.badInput = false;
    const typed = target.value;
    const value = typed.length === 0 ? null : typed;
    // Judge the text that was typed. Angular's number accessor has already handed
    // the control `parseFloat` of it, so `1.50` in a one-decimal field validated
    // as `1.5` and passed, while the model held `1.50` and the quality report
    // failed it — the widget and the report disagreeing about one value, which is
    // what `CedarValidators` exists to prevent. The box already shows the text,
    // so the view is left alone.
    this.inputValueControl.setValue(value, { emitModelToViewChange: false });
    this.handlerContext.changeValue(this.component, value);
  }

  protected override revealedControls(): AbstractControl[] {
    return [this.options];
  }

  setCurrentValue(currentValue: unknown): void {
    const draft = this.handlerContext.validation?.draftFor(this.component);
    if (draft?.code === ValidationCode.numberType && (draft.state as { badInput?: boolean } | null)?.badInput) {
      this.badInput = true;
      this.inputValueControl.setValue(null, { emitModelToViewChange: false });
      this.inputValueControl.setErrors({ numberType: true });
      return;
    }
    this.badInput = false;
    this.inputValueControl.setValue(typeof currentValue === 'string' ? currentValue : null);
  }

  clearValue(): void {
    this.badInput = false;
    if (this.valueBox) {
      this.valueBox.nativeElement.value = '';
    }
    this.setValueUIAndModel(null);
  }

  private setValueUIAndModel(value: string | null): void {
    this.inputValueControl.setValue(value);
    this.handlerContext.changeValue(this.component, value);
  }

  /**
   * The amount the arrow keys move the value by, the widget drawing no stepper.
   *
   * Derived from what the field declares, because the browser's default is one:
   * right for an integer, and wrong for a field declaring two decimal places,
   * where the arrows stepped past every value the field is for and snapped a
   * typed `1.25` to a whole number. A fractional type declaring no places takes
   * any step, and a field declaring no type at all likewise.
   */
  get step(): string {
    const { numberType, decimalPlace } = this.component.numberInfo;
    if (numberType === Xsd.int || numberType === Xsd.long || numberType === Xsd.byte || numberType === Xsd.short) {
      return '1';
    }
    if (decimalPlace === null || decimalPlace === undefined) {
      return 'any';
    }
    return decimalPlace <= 0 ? '1' : `0.${'0'.repeat(decimalPlace - 1)}1`;
  }

  /**
   * The bounds the template declares, as a hint under the input.
   *
   * Each bound is a translated label rather than an abbreviation assembled
   * here, so the hint reads the way the validation messages beside it do and a
   * language bundle can change it. Only the bounds the template actually
   * declares appear; the implicit range a numeric type carries is resolved in
   * `ngOnInit` for validation and is deliberately not advertised, because a
   * field inherits it whether or not its author thought about it.
   */
  boundsHint(): string {
    const { minValue, maxValue, decimalPlace } = this.component.numberInfo;
    const parts: string[] = [];

    if (minValue != null) {
      parts.push(this.translateService.instant('Hint.Numeric.Minimum', { minValue }));
    }
    if (maxValue != null) {
      parts.push(this.translateService.instant('Hint.Numeric.Maximum', { maxValue }));
    }
    if (decimalPlace != null) {
      parts.push(this.translateService.instant('Hint.Numeric.DecimalPlaces', { decimalPlace }));
    }

    return parts.join(', ');
  }
}

function displayNumber(text: string): number | string {
  const value = NumericPolicy.value(text);
  return typeof value === 'number' ? value : text;
}
