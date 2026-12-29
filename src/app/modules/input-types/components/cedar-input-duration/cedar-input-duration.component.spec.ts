import { ChangeDetectorRef, Injector, runInInjectionContext } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import type { DurationRules } from 'cedar-model-typescript-library';
import { describe, expect, it, vi } from 'vitest';
import { SingleFieldComponent } from '../../../shared/models/field/single-field-component.model';
import { InputType } from '../../../shared/models/input-type.model';
import { ActiveComponentRegistryService } from '../../../shared/service/active-component-registry.service';
import { UserPreferencesService } from '../../../shared/service/user-preferences.service';
import { HandlerContext } from '../../../shared/util/handler-context';
import { CedarInputDurationComponent } from './cedar-input-duration.component';

function widget(rules: DurationRules = {}, requiredValue = false) {
  const registerComponent = vi.fn();
  const changeValue = vi.fn();
  const draftFor = vi.fn();
  const injector = Injector.create({
    providers: [
      { provide: ActiveComponentRegistryService, useValue: { registerComponent } },
      { provide: UserPreferencesService, useValue: { suppressEmptyFieldErrors: false } },
      { provide: ChangeDetectorRef, useValue: { markForCheck: vi.fn() } },
      { provide: TranslateService, useValue: { instant: (key: string) => 'translated ' + key } },
    ],
  });
  const component = runInInjectionContext(injector, () => new CedarInputDurationComponent());
  const field = new SingleFieldComponent();
  field.path = ['elapsed'];
  field.basicInfo.inputType = InputType.duration;
  field.valueInfo.requiredValue = requiredValue;
  field.valueInfo.duration = { durationType: 'xsd:duration', ...rules };
  component.handlerContext = { changeValue, validation: { draftFor } } as unknown as HandlerContext;
  component.componentToRender = field;
  return { component, field, changeValue, draftFor, registerComponent };
}

describe('CedarInputDurationComponent', () => {
  const minutes = { coarsestGranularity: 'minute', finestGranularity: 'minute' };

  it('registers one answer and preserves its original spelling until an edit', () => {
    const { component, field, registerComponent, changeValue } = widget(minutes);
    expect(registerComponent).toHaveBeenCalledWith(field, component);
    component.setCurrentValue('-PT1H30M');
    expect(component.boxes).toEqual([{ unit: 'minute', decimal: false, value: '90' }]);
    expect(component.negative).toBe(true);
    expect(component.answer.value).toBe('-PT1H30M');
    expect(component.answer.pristine).toBe(true);
    expect(changeValue).not.toHaveBeenCalled();
    component.boxes[0].value = '91';
    component.edit();
    expect(component.answer.dirty).toBe(true);
    expect(changeValue).toHaveBeenCalledWith(field, '-PT91M', null);
  });

  it('preserves fractional seconds until the user edits them', () => {
    const { component, field, changeValue } = widget({
      coarsestGranularity: 'second',
      finestGranularity: 'decimalSecond',
    });
    component.setCurrentValue('PT01.500S');
    expect(component.answer.value).toBe('PT01.500S');
    expect(changeValue).not.toHaveBeenCalled();
    component.boxes[0].value = '02,500';
    component.edit();
    expect(changeValue).toHaveBeenCalledWith(field, 'PT2.5S', null);
  });

  it('keeps an inexact answer visible until corrected', () => {
    const { component, field, changeValue } = widget(minutes);
    component.setCurrentValue('PT30S');
    expect(component.preserved).toBe('PT30S');
    expect(component.boxes[0].value).toBe('');
    expect(component.errors).toEqual(['Duration.inexact']);
    expect(changeValue).not.toHaveBeenCalled();
    component.boxes[0].value = '1';
    component.edit();
    expect(component.preserved).toBeNull();
    expect(component.answer.valid).toBe(true);
    expect(changeValue).toHaveBeenCalledWith(field, 'PT1M', null);
  });

  it('restores a signed draft with a fractional hour and submits the corrected compound answer', () => {
    const { component, field, changeValue, draftFor } = widget(
      { coarsestGranularity: 'day', finestGranularity: 'minute' },
      true,
    );
    component.setCurrentValue('P1D');
    expect(component.boxes.map((box) => box.unit)).toEqual(['day', 'hour', 'minute']);
    component.negative = true;
    component.boxes[1].value = '2.5';
    component.edit();
    expect(component.answer.hasError('duration')).toBe(true);
    expect(component.missing).toBe(false);
    const draft = {
      code: 'durationType',
      message: 'translated Duration.whole',
      value: null,
      state: { negative: true, values: { day: '1', hour: '2.5', minute: '' } },
    };
    expect(changeValue).toHaveBeenCalledWith(field, null, draft);
    draftFor.mockReturnValue(draft);
    component.setCurrentValue(null);
    expect(component.negative).toBe(true);
    expect(component.boxes.map((box) => box.value)).toEqual(['1', '2.5', '']);
    expect(component.errors).toEqual(['Duration.whole']);
    component.boxes[1].value = '2';
    component.boxes[2].value = '30';
    component.edit();
    expect(changeValue).toHaveBeenLastCalledWith(field, '-P1DT2H30M', null);
    expect(component.errors).toEqual([]);
  });

  it('distinguishes malformed seconds from a well-formed answer below the minimum', () => {
    const { component, field, changeValue } = widget({ coarsestGranularity: 'second', minValue: 'PT0S' });
    component.setCurrentValue(null);
    component.negative = true;
    component.boxes[0].value = '0..25';
    component.edit();
    expect(component.errors).toEqual(['Duration.decimal']);
    component.boxes[0].value = '0,25';
    component.edit();
    expect(component.errors).toEqual(['Duration.minValue']);
    expect(changeValue).toHaveBeenLastCalledWith(field, '-PT0.25S', null);
  });

  it('reveals an unanswered requirement, accepts zero and clears the sign with the answer', () => {
    const { component, field, changeValue } = widget(minutes, true);
    component.setCurrentValue(null);
    expect(component.missing).toBe(false);
    component.markRevealed();
    expect(component.missing).toBe(true);
    component.boxes[0].value = '0';
    component.edit();
    expect(changeValue).toHaveBeenLastCalledWith(field, 'PT0S', null);
    expect(component.missing).toBe(false);
    component.setCurrentValue('-PT1M');
    component.clearValue();
    expect(component.negative).toBe(false);
    expect(component.boxes[0].value).toBe('');
    expect(component.missing).toBe(true);
    expect(changeValue).toHaveBeenLastCalledWith(field, null, null);
  });

  it('ignores edits and clear requests in read-only mode', () => {
    const { component, changeValue } = widget();
    component.setCurrentValue('-P2D');
    component.readOnlyMode = true;
    component.clearValue();
    component.edit();
    expect(component.negative).toBe(true);
    expect(component.boxes.find((box) => box.unit === 'day')?.value).toBe('2');
    expect(component.answer.pristine).toBe(true);
    expect(changeValue).not.toHaveBeenCalled();
  });

  it('does not mark required duration touched when tabbing within the fieldset', () => {
    const { component } = widget(minutes, true);
    const child = {} as Node;
    const fieldset = { contains: (target: Node | null) => target === child } as unknown as HTMLElement;

    component.onFocusOut({ currentTarget: fieldset, relatedTarget: child } as unknown as FocusEvent);
    expect(component.answer.touched).toBe(false);
    expect(component.missing).toBe(false);

    component.onFocusOut({ currentTarget: fieldset, relatedTarget: null } as unknown as FocusEvent);
    expect(component.answer.touched).toBe(true);
    expect(component.missing).toBe(true);
  });
});
