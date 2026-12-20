import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  DoCheck,
  Input,
  OnInit,
  Optional,
  ViewEncapsulation,
} from '@angular/core';
import { CedarComponent } from '../../models/component/cedar-component.model';
import { FieldComponent } from '../../models/component/field-component.model';
import { InputType } from '../../models/input-type.model';
import { HandlerContext } from '../../util/handler-context';
import { decideFieldWidget, FieldWidgetDecision } from '../cedar-component-renderer/component-render-decision';

/**
 * Routes one field to its value control, static content or read-only specification.
 * The shared CedarFieldPresentationComponent supplies the label and description in CEE
 * and read-only CEF. Editable CEF uses this bare control directly.
 */
@Component({
  selector: 'app-cedar-field-widget',
  templateUrl: './cedar-field-widget.component.html',
  encapsulation: ViewEncapsulation.Emulated,
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: false,
})
export class CedarFieldWidgetComponent implements OnInit, DoCheck {
  widgetDecision: FieldWidgetDecision = { kind: 'none' };
  private activeComponent: CedarComponent | null = null;

  /**
   * Whether the control is standing in for a statement of what the field will accept.
   *
   * Held rather than asked for in the template, and the difference is not tidiness.
   * Angular checks a binding twice in development — once to render and once to prove
   * nothing moved — and this answer depends on whether a host has supplied an instance,
   * which a host assigning one changes between the two. Computed in `ngDoCheck`, which
   * the verifying pass does not re-run, it is one answer per cycle instead of two that
   * can disagree.
   */
  showsSpecification = false;

  @Input({ required: true }) handlerContext!: HandlerContext;

  private scopeUnsubscribe: (() => void) | null = null;

  constructor(
    @Optional() private readonly cdr: ChangeDetectorRef | null = null,
    @Optional() private readonly destroyRef: DestroyRef | null = null,
  ) {}

  ngOnInit(): void {
    this.resubscribeScope();
    this.destroyRef?.onDestroy(() => {
      this.scopeUnsubscribe?.();
      this.scopeUnsubscribe = null;
    });
  }

  private resubscribeScope(): void {
    this.scopeUnsubscribe?.();
    this.scopeUnsubscribe = null;
    if (this.handlerContext?.subscribeScope && this.cdr && this.activeComponent) {
      this.scopeUnsubscribe = this.handlerContext.subscribeScope(this.activeComponent.path, () =>
        this.cdr?.markForCheck(),
      );
    }
  }

  @Input({ required: true }) set componentToRender(componentToRender: CedarComponent) {
    this.activeComponent = componentToRender;
    this.widgetDecision = decideFieldWidget(componentToRender);
    this.resubscribeScope();
  }

  ngDoCheck(): void {
    const next = this.widgetDecision.kind === 'field' && this.showSpecInsteadOfControl(this.widgetDecision.component);
    if (next !== this.showsSpecification) {
      this.showsSpecification = next;
      this.cdr?.markForCheck();
    }
  }

  /**
   * Whether to state the specification in place of the control.
   *
   * Reading a template with no instance behind it, there is nothing to hold, so the box says what a
   * value must be instead. It has to replace the control rather than annotate it: a native
   * placeholder is one indivisible string, so it cannot italicize just `min`, `max`, `unit`, and the
   * other specification keywords.
   *
   * A read-only instance keeps every value widget, filled or not. An instance page shows what was
   * recorded, and an empty box already says that nothing was. The specification in its place read
   * as a recorded value: an unfilled controlled-term field listed each class its constraint permits,
   * in the box where a chosen term would appear.
   *
   * Three widgets keep theirs even when stating the specification: a radio or checkbox group is its
   * own set of options, which is the form a reader wants to see, and an attribute-value field is a
   * container rather than one value that can be summarized in this box.
   */
  private showSpecInsteadOfControl(fieldComponent: FieldComponent): boolean {
    if (!this.handlerContext.statesSpecification) {
      return false;
    }
    const inputType = fieldComponent.basicInfo.inputType;
    return (
      inputType !== InputType.boolean &&
      inputType !== InputType.radio &&
      inputType !== InputType.checkbox &&
      inputType !== InputType.attributeValue
    );
  }
}
