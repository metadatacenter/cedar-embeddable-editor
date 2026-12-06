import { ChangeDetectorRef, Injector, runInInjectionContext } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import { of } from 'rxjs';
import { InstanceDataStringAtom } from 'cedar-model-typescript-library';
import { describe, expect, it, vi } from 'vitest';
import { FieldComponent } from '../../../shared/models/component/field-component.model';
import { TranslateService } from '@ngx-translate/core';
import { BasicInfo } from '../../../shared/models/info/basic-info.model';
import { ChoiceOption } from '../../../shared/models/info/choice-option.model';
import { LabelInfo } from '../../../shared/models/info/label-info.model';
import { GlobalSettingsContextService } from '../../../shared/service/global-settings-context.service';
import { ActiveComponentRegistryService } from '../../../shared/service/active-component-registry.service';
import { UserPreferencesService } from '../../../shared/service/user-preferences.service';
import { HandlerContext } from '../../../shared/util/handler-context';
import { CedarInputCheckboxComponent } from './cedar-input-checkbox.component';

/**
 * The checkbox group, driven the way a browser drives it.
 *
 * Every check here goes through `inputChanged` with a real event rather than
 * calling `setInput` directly, because the defects these cover live in the step
 * between the option a user clicks and the control that records it — a step the
 * component's own API hides.
 */
describe('CedarInputCheckboxComponent', () => {
  interface Harness {
    component: CedarInputCheckboxComponent;
    written: (string[] | null)[];
  }

  const makeComponent = (
    labels: string[],
    defaults: string[] = [],
    stored: string[] | null = null,
    requiredValue = false,
  ): Harness => {
    const registry = {
      registerComponent: vi.fn(),
      unregisterComponent: vi.fn(),
    } as unknown as ActiveComponentRegistryService;
    const injector = Injector.create({
      providers: [
        { provide: ActiveComponentRegistryService, useValue: registry },
        { provide: UserPreferencesService, useValue: { readOnlyMode$: of(false) } },
        { provide: ChangeDetectorRef, useValue: { markForCheck: vi.fn() } },
      ],
    });
    const component = runInInjectionContext(
      injector,
      () => new CedarInputCheckboxComponent(new FormBuilder(), registry),
    );
    component.component = {
      path: ['field'],
      choiceInfo: { multipleChoice: true, choices: labels.map((l) => new ChoiceOption(l, defaults.includes(l))) },
      valueInfo: { requiredValue },
    } as unknown as FieldComponent;

    const written: (string[] | null)[] = [];
    component.handlerContext = {
      getDataObjectNodeByPath: () => (stored === null ? null : stored.map((v) => new InstanceDataStringAtom(v))),
      changeListValue: (_c: FieldComponent, value: string[] | null) => written.push(value),
    } as unknown as HandlerContext;
    return { component, written };
  };

  /**
   * What the browser sends when someone clicks an option: the label, and the new
   * state. Material's own accessor has marked the option's control dirty by then,
   * during the click, before the `input` event this widget reads.
   */
  const click = (harness: Harness, label: string, checked: boolean): void => {
    const index = harness.component.component.choiceInfo.choices.findIndex((choice) => choice.label === label);
    harness.component.options.get(harness.component.controlNameFor(index))?.markAsDirty();
    const target = { value: label, checked } as HTMLInputElement;
    harness.component.inputChanged({ target } as unknown as Event);
  };

  /** What Material does when a box loses focus: marks its control touched. */
  const leave = (harness: Harness, label: string): void => {
    const index = harness.component.component.choiceInfo.choices.findIndex((choice) => choice.label === label);
    harness.component.options.get(harness.component.controlNameFor(index))?.markAsTouched();
  };

  it('records a ticked option whose label contains a period', () => {
    // `Dr.`, `Mr.` and `Ms.` are real CEDAR option labels. A control name derived
    // from the label put a dot in it, and Angular reads a dot in `FormGroup.get`
    // as a path separator, so the lookup missed and the write threw before the
    // value could reach the instance.
    const harness = makeComponent(['Dr.', 'Prof.']);
    harness.component.ngOnInit();

    expect(() => click(harness, 'Dr.', true)).not.toThrow();

    expect(harness.written.at(-1)).toEqual(['Dr.']);
  });

  it('applies a declared default on an option whose label contains a period', () => {
    const harness = makeComponent(['Dr.', 'Prof.'], ['Dr.']);

    expect(() => harness.component.ngOnInit()).not.toThrow();

    expect(harness.written.at(-1)).toEqual(['Dr.']);
  });

  it('reads a stored value back into an option whose label contains a period', () => {
    const harness = makeComponent(['Dr.', 'Prof.'], [], ['Prof.']);

    expect(() => harness.component.ngOnInit()).not.toThrow();

    expect(harness.component.isChecked('Prof.')).toBe(true);
    expect(harness.component.isChecked('Dr.')).toBe(false);
  });

  it('gives two options that differ only in spacing a control each', () => {
    // Stripping whitespace out of the label collapsed these onto one name, and
    // `FormGroup.addControl` silently keeps the control already registered — so
    // both boxes drove one control and ticking either ticked both.
    const harness = makeComponent(['New York', 'NewYork']);
    harness.component.ngOnInit();

    click(harness, 'New York', true);

    expect(harness.component.isChecked('New York')).toBe(true);
    expect(harness.component.isChecked('NewYork')).toBe(false);
    expect(harness.written.at(-1)).toEqual(['New York']);
  });

  it('unticks the option the user unticked and no other', () => {
    const harness = makeComponent(['A', 'B']);
    harness.component.ngOnInit();
    click(harness, 'A', true);
    click(harness, 'B', true);

    click(harness, 'A', false);

    expect(harness.component.isChecked('A')).toBe(false);
    expect(harness.component.isChecked('B')).toBe(true);
    expect(harness.written.at(-1)).toEqual(['B']);
  });

  it('keeps the declared order of the options however the boxes were ticked', () => {
    const harness = makeComponent(['A', 'B', 'C']);
    harness.component.ngOnInit();

    click(harness, 'C', true);
    click(harness, 'A', true);

    expect(harness.written.at(-1)).toEqual(['A', 'C']);
  });

  it('publishes one selection per tick', () => {
    const harness = makeComponent(['A', 'B', 'C']);
    harness.component.ngOnInit();
    harness.written.length = 0;

    click(harness, 'B', true);

    expect(harness.written).toEqual([['B']]);
  });

  it('reports a required group as unsatisfied only while nothing is ticked', () => {
    // The validator asked whether any control held `true`. Nothing ever puts a
    // `true` there: a sync writes `checked`, and Material's own `true` arrives
    // during the click, before the `input` handler overwrites it. So a required
    // group stayed unsatisfied however many boxes were ticked.
    const harness = makeComponent(['A', 'B'], [], null, true);
    harness.component.ngOnInit();

    click(harness, 'A', true);
    expect(harness.component.showsRequiredError).toBe(false);

    click(harness, 'A', false);
    expect(harness.component.showsRequiredError).toBe(true);
  });

  it('says nothing about a required group nobody has been near', () => {
    // Every other widget waits for a touched or dirty control before stating a
    // requirement. This one spoke on first render, so an empty form opened with
    // red notices under its required checkbox groups and nowhere else.
    const harness = makeComponent(['A', 'B'], [], null, true);
    harness.component.ngOnInit();

    expect(harness.component.options.hasError('required'), 'the verdict is there').toBe(true);
    expect(harness.component.showsRequiredError, 'and is not yet stated').toBe(false);
  });

  it('says so once a required group has been left empty', () => {
    const harness = makeComponent(['A', 'B'], [], null, true);
    harness.component.ngOnInit();

    leave(harness, 'A');

    expect(harness.component.showsRequiredError).toBe(true);
  });

  it('reports a required group satisfied by a value the instance already held', () => {
    const harness = makeComponent(['A', 'B'], [], ['B'], true);
    harness.component.ngOnInit();

    // An untouched group states nothing either way, so the verdict is read first, and then
    // what the group says once the user has been through it.
    expect(harness.component.options.hasError('required'), 'the stored answer satisfies the group').toBe(false);
    leave(harness, 'A');
    expect(harness.component.showsRequiredError).toBe(false);
  });

  it('states nothing about a group the template does not require', () => {
    const harness = makeComponent(['A', 'B']);
    harness.component.ngOnInit();

    expect(harness.component.showsRequiredError).toBe(false);
  });

  it('writes nothing to the model when the model pushes a value into the view', () => {
    // `setCurrentValue` is a view sync. It used to run the same path a tick runs,
    // so paging from an occurrence holding [B] to one holding [A] wrote [A, B]
    // and then corrected itself — and the host was told about both. A page turn
    // must not look like an edit.
    const harness = makeComponent(['A', 'B']);
    harness.component.ngOnInit();
    click(harness, 'B', true);
    harness.written.length = 0;

    harness.component.setCurrentValue(['A']);

    expect(harness.written).toEqual([]);
    expect(harness.component.isChecked('A')).toBe(true);
    expect(harness.component.isChecked('B')).toBe(false);
  });

  it('keeps an explicitly cleared checkbox array empty on remount instead of re-applying defaults', () => {
    const harness = makeComponent(['A', 'B'], ['A']);
    harness.component.handlerContext = {
      getDataObjectNodeByPath: () => [new InstanceDataStringAtom(null)],
      changeListValue: (_c: FieldComponent, value: string[] | null) => harness.written.push(value),
    } as unknown as HandlerContext;

    harness.component.ngOnInit();

    expect(harness.component.isChecked('A')).toBe(false);
    expect(harness.component.isChecked('B')).toBe(false);
    expect(harness.written).toEqual([]);
  });

  it('does not write defaults into a sparse loaded instance when the checkbox key was omitted', () => {
    const harness = makeComponent(['A', 'B'], ['A'], null);
    harness.component.handlerContext = {
      instanceSupplied: true,
      getDataObjectNodeByPath: () => null,
      changeListValue: (_c: FieldComponent, value: string[] | null) => harness.written.push(value),
    } as unknown as HandlerContext;

    harness.component.ngOnInit();

    expect(harness.component.isChecked('A')).toBe(false);
    expect(harness.written).toEqual([]);
  });
});

/**
 * The mark that says an option is the template's default is CEE's text inside the option, and the
 * option states the language of its values or of the template's text.
 */
describe("the default mark's language", () => {
  const markIn = ({ text = null as string | null, values = null as string | null } = {}): string | null => {
    const registry = {
      registerComponent: vi.fn(),
      unregisterComponent: vi.fn(),
    } as unknown as ActiveComponentRegistryService;
    const injector = Injector.create({
      providers: [
        { provide: ActiveComponentRegistryService, useValue: registry },
        { provide: UserPreferencesService, useValue: { readOnlyMode$: of(true) } },
        { provide: ChangeDetectorRef, useValue: { markForCheck: vi.fn() } },
        { provide: TranslateService, useValue: { currentLang: () => 'hu' } },
        { provide: GlobalSettingsContextService, useValue: new GlobalSettingsContextService() },
      ],
    });
    const component = runInInjectionContext(
      injector,
      () => new CedarInputCheckboxComponent(new FormBuilder(), registry),
    );
    component.component = {
      path: ['field'],
      labelInfo: Object.assign(new LabelInfo(), { language: text }),
      basicInfo: Object.assign(new BasicInfo(), { valueLanguage: values }),
      choiceInfo: { multipleChoice: true, choices: [new ChoiceOption('Pomme', true)] },
      valueInfo: { requiredValue: false },
    } as unknown as FieldComponent;
    return component.uiLanguageMarkInOption;
  };

  it("states CEE's language inside an option in the template's language", () => {
    expect(markIn({ text: 'fr' })).toBe('hu');
  });

  it("states CEE's language inside an option in the language of its field's values", () => {
    expect(markIn({ values: 'it' })).toBe('hu');
  });

  it("states none where the option states none, and so takes CEE's from the root", () => {
    expect(markIn()).toBeNull();
  });
});
