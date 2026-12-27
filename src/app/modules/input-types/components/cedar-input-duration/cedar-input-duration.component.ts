import { ChangeDetectionStrategy, Component, Input, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { FormControl } from '@angular/forms';
import { FieldComponent } from '../../../shared/models/component/field-component.model';
import { CedarUIDirective } from '../../../shared/models/ui/cedar-ui-component.model';
import { ActiveComponentRegistryService } from '../../../shared/service/active-component-registry.service';
import { HandlerContext } from '../../../shared/util/handler-context';
import {
  DurationBox,
  displayDuration,
  durationBoxes,
  durationLiteral,
  validPart,
} from '../../../shared/util/duration-entry';
import { FieldValueValidator } from '../../../shared/validation/field-value-validator';
import { describeValidationProblem } from '../../../shared/validation/validation-message';

@Component({
  selector: 'app-cedar-input-duration',
  templateUrl: './cedar-input-duration.component.html',
  styleUrls: ['./cedar-input-duration.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: false,
})
export class CedarInputDurationComponent extends CedarUIDirective {
  private static nextId = 0;
  private readonly instanceId = CedarInputDurationComponent.nextId++;
  private readonly messages = inject(TranslateService);
  private readonly registry = inject(ActiveComponentRegistryService);
  component!: FieldComponent;
  @Input({ required: true }) handlerContext!: HandlerContext;
  boxes: DurationBox[] = [];
  negative = false;
  preserved: string | null = null;
  errors: string[] = [];
  readonly answer = new FormControl<string | null>(null);
  readonly validPart = validPart;

  constructor() {
    super();
  }

  @Input({ required: true }) set componentToRender(field: FieldComponent) {
    this.component = field;
    this.boxes = durationBoxes(field.valueInfo.duration ?? {});
    this.registry.registerComponent(field, this);
  }

  setCurrentValue(current: unknown): void {
    const value = typeof current === 'string' ? current : null;
    this.boxes = durationBoxes(this.component.valueInfo.duration ?? {});
    this.preserved = value !== null && !displayDuration(this.boxes, value) ? value : null;
    this.negative = value?.startsWith('-') ?? false;
    const draft = this.handlerContext.validation.draftFor(this.component);
    if (draft?.code === 'durationType') {
      const state = draft.state as { negative: boolean; values: Record<string, string> };
      this.negative = state.negative;
      for (const box of this.boxes) box.value = state.values[box.unit] ?? '';
    }
    this.answer.reset(value);
    this.validate(value);
  }

  private validate(value: string | null): void {
    const invalid = this.boxes.find((box) => !validPart(box));
    this.errors = invalid
      ? [invalid.decimal ? 'Duration.decimal' : 'Duration.whole']
      : FieldValueValidator.validate(this.component, value, this.component.path).map(
          (problem) => describeValidationProblem(problem, this.component).key,
        );
    this.answer.setErrors(this.errors.length ? { duration: true } : null);
  }

  edit(): void {
    if (this.readOnlyMode) return;
    this.preserved = null;
    const value = durationLiteral(this.boxes, this.negative);
    this.answer.setValue(value);
    this.answer.markAsDirty();
    this.validate(value);
    const invalid = this.boxes.some((box) => !validPart(box));
    this.handlerContext.changeValue(
      this.component,
      value,
      invalid
        ? {
            code: 'durationType',
            message: this.messages.instant(this.errors[0]),
            value: null,
            state: {
              negative: this.negative,
              values: Object.fromEntries(this.boxes.map((box) => [box.unit, box.value])),
            },
          }
        : null,
    );
  }

  unitLabelId(unit: string): string {
    return `cee-duration-${this.instanceId}-${unit}`;
  }

  onFocusOut(event: FocusEvent): void {
    const current = event.currentTarget as HTMLElement | null;
    const next = event.relatedTarget as Node | null;
    if (current && next && current.contains(next)) {
      return;
    }
    this.answer.markAsTouched();
  }

  clearValue(container?: HTMLElement): void {
    if (this.readOnlyMode) return;
    this.negative = false;
    for (const box of this.boxes) box.value = '';
    this.edit();
    container?.querySelector<HTMLInputElement>('input[data-unit]')?.focus();
  }

  get missing(): boolean {
    return (
      this.component.valueInfo.requiredValue &&
      this.answer.value === null &&
      !this.errors.length &&
      !this.readOnlyMode &&
      !this.quietEmptyPreview(null) &&
      (this.answer.dirty || this.answer.touched)
    );
  }

  protected override revealedControls() {
    return [this.answer];
  }
}
