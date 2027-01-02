import { AbstractControl } from '@angular/forms';
import { ErrorStateMatcher } from '@angular/material/core';
import { EditedFieldErrorStateMatcher } from '../../../input-types/edited-field-error-state-matcher';
import { ChangeDetectorRef, DestroyRef, Directive, inject, OnDestroy, OnInit } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { merge } from 'rxjs';
import { TranslateService } from '@ngx-translate/core';
import { UserPreferencesService } from '../../service/user-preferences.service';
import { ActiveComponentRegistryService } from '../../service/active-component-registry.service';
import { CedarComponent } from '../component/cedar-component.model';
import type { FieldComponent } from '../component/field-component.model';
import { MultiFieldComponent } from '../field/multi-field-component.model';
import { BasicInfo } from '../info/basic-info.model';
import { InputType } from '../input-type.model';
import { valueIsIri } from '../ext-auth-categories.model';
import { isInstanceArray } from '../instance-node.model';
import { InstanceValueNode } from '../../util/instance-value-node';
import { languageTag, textLanguageOf, uiLanguageOf } from '../../a11y/language-tag';
import { GlobalSettingsContextService } from '../../service/global-settings-context.service';
import { renderingLabelOf } from '../../service/component-data.service';
import type { HandlerContext } from '../../util/handler-context';

@Directive()
export abstract class CedarUIDirective implements OnInit, OnDestroy {
  protected readonly userPreferencesService = inject(UserPreferencesService);
  protected readonly cdr: ChangeDetectorRef = inject(ChangeDetectorRef);
  private readonly componentRegistry = inject(ActiveComponentRegistryService);
  private readonly translate = inject(TranslateService, { optional: true });
  private readonly globalSettings = inject(GlobalSettingsContextService, { optional: true });
  /** Component-scoped teardown signal for subscriptions and delayed UI work. */
  protected readonly destroyRef = inject(DestroyRef);
  abstract component: CedarComponent;
  /**
   * The value the field should now show, as it sits in the instance.
   *
   * `unknown` rather than `any` because it genuinely varies by field: a string for
   * text, link, phone and email; `string[]` for checkbox; an object for
   * attribute-value and controlled terms. There is no one type, and pretending
   * otherwise with `any` meant every implementation silently opted out of checking.
   * Each narrows what it expects instead — several already did.
   */
  abstract setCurrentValue(currentValue: unknown): void;

  /**
   * The `@language` tag the shown value carries, set beside each `setCurrentValue`.
   *
   * A read-only widget marks the value with it, since an instance may hold text in a language other
   * than CEE's own.
   */
  valueLanguage: string | null = null;

  readOnlyMode = false;

  /** The field's label as the form shows it, which every name for one of its controls contains. */
  get fieldLabel(): string {
    return renderingLabelOf(this.component);
  }

  /**
   * The language the field declares for its values, as a `lang` tag, or null where it declares none
   * or declares a tag that is not well formed. A static component declares none.
   */
  get declaredValueLanguage(): string | null {
    const component = this.component;
    return 'basicInfo' in component && component.basicInfo instanceof BasicInfo
      ? languageTag(component.basicInfo.valueLanguage)
      : null;
  }

  /**
   * The `lang` the control showing the value is marked with.
   *
   * Read-only, that is the tag the shown value carries, where it carries one. Otherwise it is the
   * language the field declares, since whatever is typed into the field is a value of it. The tag a
   * stored value carries does not mark an editable box: what the box holds is being typed.
   */
  get valueLanguageMark(): string | null {
    return (this.readOnlyMode ? languageTag(this.valueLanguage) : null) ?? this.declaredValueLanguage;
  }

  /**
   * The language of the text the template wrote for this component, as a `lang` tag, or null where
   * none is declared. That text is its label, its description and, for a choice field, its options.
   */
  get textLanguage(): string | null {
    return textLanguageOf(this.component);
  }

  /**
   * The `lang` an option of the field is marked with. An option is a value of the field and text
   * the template wrote, so it takes the language the field declares for its values, and otherwise
   * the language of the template's text.
   */
  get optionLanguage(): string | null {
    return this.declaredValueLanguage ?? this.textLanguage;
  }

  /**
   * The `lang` CEE's own text takes inside an element marked with the template's language. Where the
   * template declares a language, CEE's text states CEE's language again, since it would otherwise
   * take the template's. Elsewhere it states none and takes CEE's language from the root.
   */
  get uiLanguageMark(): string | null {
    return this.textLanguage === null ? null : this.uiLanguage;
  }

  /**
   * The `lang` CEE's own text takes inside an option, such as the mark that says an option is the
   * default. Where the option states a language, CEE's text states CEE's language again. Elsewhere it
   * states none and takes CEE's language from the root.
   */
  get uiLanguageMarkInOption(): string | null {
    return this.optionLanguage === null ? null : this.uiLanguage;
  }

  /**
   * The HTML `autocomplete` attribute for editable inputs in this widget.
   *
   * Defaults to `'off'` so browsers never offer cross-form typed history over generic metadata or
   * fields about other people. Only an explicit host/author declaration for the current user's own
   * personal information (matching path, active occurrences and input type) leaves `'off'`.
   */
  get autocompleteToken(): string {
    if (this.readOnlyMode || !this.component || !('basicInfo' in this.component)) {
      return 'off';
    }
    const handlerContext = (this as { handlerContext?: HandlerContext }).handlerContext;
    return this.userPreferencesService.resolveAutocomplete(this.component as FieldComponent, handlerContext);
  }

  /** The language CEE's own text is in, or null where it cannot be told. */
  private get uiLanguage(): string | null {
    return this.translate === null || this.globalSettings === null
      ? null
      : uiLanguageOf(this.translate, this.globalSettings);
  }

  /**
   * Whether another entry of this repeating field already satisfies its `required` constraint.
   *
   * `DataQualityReportBuilderHandler.countRequirement` requires at least one answered entry per
   * parent container, so an empty additional occurrence must not draw a blocking red `required`
   * error while the report says the field is valid.
   */
  protected requirementSatisfiedElsewhere(): boolean {
    if (!(this.component instanceof MultiFieldComponent) || !this.component.isMultiPage()) {
      return false;
    }
    const handlerContext = (this as { handlerContext?: HandlerContext }).handlerContext;
    const held = handlerContext?.getDataObjectNodeByPath?.(this.component.path);
    if (!isInstanceArray(held) || held.length < 2) {
      return false;
    }
    const inputType = this.component.basicInfo.inputType;
    const iriValued = inputType !== null && valueIsIri(inputType as InputType);
    return held.some((entry) =>
      inputType === InputType.controlled
        ? !!InstanceValueNode.iri(entry)
        : InstanceValueNode.plainValue(entry, iriValued) !== null,
    );
  }

  quietEmptyPreview(value: unknown): boolean {
    const empty = value == null || value === '' || (Array.isArray(value) && value.length === 0);
    if (!empty) {
      return false;
    }
    return this.userPreferencesService.suppressEmptyFieldErrors || this.requirementSatisfiedElsewhere();
  }

  protected previewMatcher(delegate: ErrorStateMatcher): ErrorStateMatcher {
    return {
      isErrorState: (control, form) =>
        !(this.quietEmptyPreview(control?.value) && this.onlyRequiredError(control)) &&
        delegate.isErrorState(control, form),
    };
  }

  private onlyRequiredError(control: AbstractControl | null): boolean {
    const errors = control?.errors;
    return !errors || (Object.keys(errors).length === 1 && Object.hasOwn(errors, 'required'));
  }

  readonly previewErrorStateMatcher = this.previewMatcher(new EditedFieldErrorStateMatcher());

  protected constructor() {}
  ngOnInit() {
    this.userPreferencesService.readOnlyMode$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((mode) => {
      this.readOnlyMode = mode;
      this.onReadOnlyModeChange(mode);
    });
    this.userPreferencesService.inputPurposesChanged$
      ?.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.cdr.markForCheck());
    const handlerContext = (this as { handlerContext?: HandlerContext }).handlerContext;
    if (handlerContext?.subscribeScope && this.component) {
      const unsubscribe = handlerContext.subscribeScope(this.component.path, () => this.cdr.markForCheck());
      this.destroyRef.onDestroy(unsubscribe);
    }
    if (this.translate) {
      merge(this.translate.onLangChange, this.translate.onTranslationChange, this.translate.onFallbackLangChange)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(() => this.cdr.markForCheck());
    }
  }
  ngOnDestroy(): void {
    this.componentRegistry.unregisterComponent(this.component, this);
  }
  markViewDirty(): void {
    this.cdr.markForCheck();
  }
  deleteCurrentValue(): void {
    // do nothing unless overridden
    // used for executing component-specific operations
    // for deleting an instance
  }
  protected onReadOnlyModeChange(_mode: boolean): void {
    this.cdr.markForCheck();
  }

  /**
   * Whether the host has taken the user to this field.
   *
   * An unanswered requirement stays quiet on a form nobody has started, and speaks
   * once the user reaches the field, whether by leaving it or by being taken to it.
   */
  revealed = false;

  /** The user has been taken to this field, so its unanswered requirement speaks. */
  markRevealed(): void {
    this.revealed = true;
    for (const control of this.revealedControls()) {
      control.markAllAsTouched();
    }
    this.cdr.markForCheck();
  }

  /** The controls whose requirement a reveal makes visible. None for a field with nothing to answer. */
  protected revealedControls(): AbstractControl[] {
    return [];
  }
}
