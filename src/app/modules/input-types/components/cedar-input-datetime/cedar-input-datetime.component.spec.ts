import { ChangeDetectorRef, Injector, runInInjectionContext } from '@angular/core';
import { vi } from 'vitest';
import { FieldComponent } from '../../../shared/models/component/field-component.model';
import { InputType } from '../../../shared/models/input-type.model';
import { Temporal } from '../../../shared/models/temporal.model';
import { Xsd } from '../../../shared/models/xsd.model';
import { ActiveComponentRegistryService } from '../../../shared/service/active-component-registry.service';
import { ComponentDataService } from '../../../shared/service/component-data.service';
import { UserPreferencesService } from '../../../shared/service/user-preferences.service';
import { CedarInputDatetimeComponent } from './cedar-input-datetime.component';

/** Run `body` in New York on 8 March 2026, the day its clocks skip from 02:00 to 03:00. */
const onSpringForwardDay = (body: () => void): void => {
  const zone = process.env['TZ'];
  process.env['TZ'] = 'America/New_York';
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-03-08T12:00:00-04:00'));
  try {
    body();
  } finally {
    vi.useRealTimers();
    if (zone === undefined) delete process.env['TZ'];
    else process.env['TZ'] = zone;
  }
};

describe('CedarInputDatetimeComponent model-to-view sync', () => {
  const makeComponent = (
    temporalType: string,
    granularity: string,
  ): { component: CedarInputDatetimeComponent; written: (string | null)[] } => {
    const registry = {
      registerComponent: vi.fn(),
      unregisterComponent: vi.fn(),
    } as unknown as ActiveComponentRegistryService;
    const injector = Injector.create({
      providers: [
        { provide: UserPreferencesService, useValue: new UserPreferencesService() },
        { provide: ChangeDetectorRef, useValue: { markForCheck: vi.fn(), detectChanges: vi.fn() } },
        { provide: ActiveComponentRegistryService, useValue: registry },
        { provide: ComponentDataService, useValue: new ComponentDataService() },
      ],
    });
    const component = runInInjectionContext(injector, () => new CedarInputDatetimeComponent(registry));
    // Through the input setter, which is what installs the validators — the
    // widget's own message comes off them.
    component.componentToRender = {
      basicInfo: { temporalGranularity: granularity, timezoneEnabled: false, inputType: InputType.temporal },
      valueInfo: { temporalType, requiredValue: false },
      path: ['when'],
    } as unknown as FieldComponent;
    const written: (string | null)[] = [];
    component.handlerContext = {
      validation: { draftFor: () => null },
      changeValue: (_c: unknown, value: string | null) => written.push(value),
    } as never;
    return { component, written };
  };

  it('clears every displayed temporal part when the model has no value', () => {
    const { component } = makeComponent(Xsd.date, Temporal.day);

    component.setCurrentValue('2026-08-20');
    expect(component.dateMonthYearControl.value).not.toBeNull();

    component.setCurrentValue(null);

    expect(component.dateMonthYearControl.value).toBeNull();
    expect(component.timePickerTime).toBeNull();
    expect(component.decimalSeconds).toBeNull();
    expect(component.timezone).toBeNull();
    expect(component.hasTemporalValue()).toBe(false);
  });

  it('clears every displayed temporal part when the stored value cannot be read', () => {
    // The widget is reused as a repeating field pages between occurrences. It used
    // to return without touching the pickers, so occurrence one's instant stayed on
    // screen over occurrence two — and the next edit serialized those stale parts
    // back, overwriting occurrence two with occurrence one's value.
    const { component } = makeComponent(Xsd.dateTime, Temporal.minute);
    component.setCurrentValue('2026-08-20T14:30:00');
    expect(component.dateMonthYearControl.value).not.toBeNull();

    component.setCurrentValue('2021-06-06');

    expect(component.dateMonthYearControl.value).toBeNull();
    expect(component.timePickerTime).toBeNull();
    expect(component.hasTemporalValue()).toBe(false);
  });

  it('says so when the stored value cannot be read', () => {
    const { component } = makeComponent(Xsd.dateTime, Temporal.minute);

    component.setCurrentValue('2021-06-06');

    expect(component.showsValidationMessage).toBe(true);
    expect(component.validationMessage()).toEqual({ key: 'Validation.Temporal.InvalidDateTime' });
  });

  it('states nothing about a value it could read', () => {
    const { component } = makeComponent(Xsd.dateTime, Temporal.minute);

    component.setCurrentValue('2026-08-20T14:30:00');

    expect(component.showsValidationMessage).toBe(false);
  });

  it('does not write a stale instant back when an unreadable value is edited', () => {
    const { component, written } = makeComponent(Xsd.dateTime, Temporal.minute);
    component.setCurrentValue('2026-08-20T14:30:00');
    component.setCurrentValue('2021-06-06');
    written.length = 0;

    component.timezoneInputChanged(null);

    expect(written).toEqual([null]);
  });
});

/**
 * Which controls a temporal field offers, and what an edit to one of them stores.
 *
 * Granularity decides both. A field records `year` through `decimalSecond`, and
 * every part finer than the one it declares is padded to a neutral value rather
 * than asked for — so the same edit stores a different lexical value depending
 * on what the template said. Which controls appear was covered by the visual
 * baselines only, and what an edit stores by nothing at all.
 */
describe('CedarInputDatetimeComponent by granularity', () => {
  const makeField = (
    temporalType: string,
    granularity: string,
    { timezoneEnabled = false, inputTimeFormat = '', requiredValue = false } = {},
  ): { component: CedarInputDatetimeComponent; written: (string | null)[] } => {
    const registry = {
      registerComponent: vi.fn(),
      unregisterComponent: vi.fn(),
    } as unknown as ActiveComponentRegistryService;
    const injector = Injector.create({
      providers: [
        { provide: UserPreferencesService, useValue: new UserPreferencesService() },
        { provide: ChangeDetectorRef, useValue: { markForCheck: vi.fn(), detectChanges: vi.fn() } },
        { provide: ActiveComponentRegistryService, useValue: registry },
        { provide: ComponentDataService, useValue: new ComponentDataService() },
      ],
    });
    const component = runInInjectionContext(injector, () => new CedarInputDatetimeComponent(registry));
    component.componentToRender = {
      basicInfo: { temporalGranularity: granularity, timezoneEnabled, inputTimeFormat, inputType: InputType.temporal },
      valueInfo: { temporalType, requiredValue },
      path: ['when'],
    } as unknown as FieldComponent;
    const written: (string | null)[] = [];
    component.handlerContext = {
      validation: { draftFor: () => null },
      changeValue: (_c: unknown, value: string | null) => written.push(value),
    } as never;
    return { component, written };
  };

  /**
   * Type into the fraction box the way a browser does, through the input event and the
   * element behind it. The component reads and rewrites that element, so a test that only
   * set the bound property would exercise neither the filtering nor the rewrite.
   */
  const typeFraction = (component: CedarInputDatetimeComponent, text: string): HTMLInputElement => {
    const box = { value: text } as HTMLInputElement;
    component.decimalSecondsChanged({ target: box } as unknown as Event);
    return box;
  };

  /**
   * What the field says while a value is being entered, and when.
   *
   * A part picked from a popup — a date from the calendar, an offset from the
   * list — is an edit like any other, and used to count as none: the signal was
   * DOM events on the widget, and Material dispatches none for either. And a
   * value still missing a part recorded nothing and said nothing: for a required
   * field until the requirement spoke, for an optional one for good.
   */
  describe('what it says', () => {
    it('names the time as still missing once only a date has been picked', () => {
      const { component, written } = makeField(Xsd.dateTime, Temporal.minute, { requiredValue: true });

      component.dateInputChanged(new Date(2027, 5, 17));

      expect(written.at(-1)).toBeNull();
      expect(component.missingPart).toBe('time');
      expect(component.showsValidationMessage, 'the requirement waits behind the missing part').toBe(false);
    });

    it('says so for an optional field too, which used to stay silent for good', () => {
      const { component } = makeField(Xsd.dateTime, Temporal.minute);

      component.dateInputChanged(new Date(2027, 5, 17));

      expect(component.missingPart).toBe('time');
    });

    it('names the date first when only an offset has been chosen', () => {
      const { component } = makeField(Xsd.dateTime, Temporal.minute, { timezoneEnabled: true });

      component.timezoneInputChanged({ id: '+02:00', label: 'UTC+02:00' });

      expect(component.missingPart).toBe('date');
    });

    it('names the time when a time-only field has only its offset', () => {
      const { component } = makeField(Xsd.time, Temporal.minute, { timezoneEnabled: true });

      component.timezoneInputChanged({ id: '+02:00', label: 'UTC+02:00' });

      expect(component.missingPart).toBe('time');
    });

    it('names the fraction a decimal-second field still lacks', () => {
      const { component } = makeField(Xsd.dateTime, Temporal.decimalSecond);
      component.dateInputChanged(new Date(2027, 5, 17));

      component.timePickerTime = new Date(2027, 5, 17, 14, 30, 15);
      component.timeInputChanged(null);

      expect(component.missingPart).toBe('fraction');
    });

    it('says nothing about a required field nobody has touched', () => {
      const { component } = makeField(Xsd.dateTime, Temporal.minute, { requiredValue: true });

      expect(component.missingPart).toBeNull();
      expect(component.showsValidationMessage).toBe(false);
    });

    it('says nothing once both halves are in', () => {
      const { component } = makeField(Xsd.dateTime, Temporal.minute, { requiredValue: true });
      component.dateInputChanged(new Date(2027, 5, 17));

      component.timePickerTime = new Date(2027, 5, 17, 14, 30, 0);
      component.timeInputChanged(null);

      expect(component.missingPart).toBeNull();
      expect(component.showsValidationMessage).toBe(false);
    });

    it('asks for the value again once a required field is cleared', () => {
      const { component } = makeField(Xsd.dateTime, Temporal.minute, { requiredValue: true });
      component.dateInputChanged(new Date(2027, 5, 17));

      component.clearValue();

      expect(component.missingPart).toBeNull();
      expect(component.showsValidationMessage).toBe(true);
      expect(component.validationMessage()).toEqual({ key: 'Validation.Required' });
    });

    it('states a value it cannot read rather than a missing part', () => {
      const { component } = makeField(Xsd.dateTime, Temporal.minute);

      component.setCurrentValue('2021-06-06');

      expect(component.missingPart).toBeNull();
      expect(component.showsValidationMessage).toBe(true);
    });
  });

  describe('which controls it offers', () => {
    it('offers a date and no clock for an xsd:date field', () => {
      const { component } = makeField(Xsd.date, Temporal.day);

      expect([component.showDatePicker(), component.showTimePicker()]).toEqual([true, false]);
    });

    it('offers a clock and no date for an xsd:time field', () => {
      const { component } = makeField(Xsd.time, Temporal.minute);

      expect([component.showDatePicker(), component.showTimePicker()]).toEqual([false, true]);
    });

    it('offers both for an xsd:dateTime field', () => {
      const { component } = makeField(Xsd.dateTime, Temporal.minute);

      expect([component.showDatePicker(), component.showTimePicker()]).toEqual([true, true]);
    });

    it('offers no clock on a dateTime that stops at the day', () => {
      const { component } = makeField(Xsd.dateTime, Temporal.day);

      expect(component.showTimePicker()).toBe(false);
    });

    it('asks the date picker for only as much as the field records', () => {
      expect(makeField(Xsd.date, Temporal.year).component.dateFormat()).toBe('YYYY');
      expect(makeField(Xsd.date, Temporal.month).component.dateFormat()).toBe('MM/YYYY');
      expect(makeField(Xsd.date, Temporal.day).component.dateFormat()).toBe('MM/DD/YYYY');
    });

    it('hides the minutes an hour-granularity field does not record', () => {
      expect(makeField(Xsd.time, Temporal.hour).component.disableMinute()).toBe(true);
      expect(makeField(Xsd.time, Temporal.minute).component.disableMinute()).toBe(false);
    });

    it('shows seconds only where they are recorded', () => {
      expect(makeField(Xsd.time, Temporal.minute).component.showSeconds()).toBe(false);
      expect(makeField(Xsd.time, Temporal.second).component.showSeconds()).toBe(true);
      expect(makeField(Xsd.time, Temporal.decimalSecond).component.showSeconds()).toBe(true);
    });

    it('shows a fraction box only at decimal-second granularity', () => {
      expect(makeField(Xsd.time, Temporal.second).component.showDecimalSeconds()).toBe(false);
      expect(makeField(Xsd.time, Temporal.decimalSecond).component.showDecimalSeconds()).toBe(true);
    });

    it('offers an offset only where the template enables one', () => {
      expect(makeField(Xsd.dateTime, Temporal.minute).component.showTimezonePicker()).toBe(false);
      expect(makeField(Xsd.dateTime, Temporal.minute, { timezoneEnabled: true }).component.showTimezonePicker()).toBe(
        true,
      );
    });

    it('offers a twelve-hour face only where the template asks for one', () => {
      expect(makeField(Xsd.time, Temporal.minute).component.enableMeridian()).toBe(false);
      expect(
        makeField(Xsd.time, Temporal.minute, { inputTimeFormat: Temporal.inputType12h }).component.enableMeridian(),
      ).toBe(true);
    });
  });

  describe('what an edit stores', () => {
    it('pads a year-granularity date to the first of January', () => {
      const { component, written } = makeField(Xsd.date, Temporal.year);

      component.dateInputChanged(new Date(2027, 5, 17));

      expect(written.at(-1)).toBe('2027-01-01');
    });

    it('pads a month-granularity date to the first of the month', () => {
      const { component, written } = makeField(Xsd.date, Temporal.month);

      component.dateInputChanged(new Date(2027, 5, 17));

      expect(written.at(-1)).toBe('2027-06-01');
    });

    it('stores a day-granularity date as it stands', () => {
      const { component, written } = makeField(Xsd.date, Temporal.day);

      component.dateInputChanged(new Date(2027, 5, 17));

      expect(written.at(-1)).toBe('2027-06-17');
    });

    it('keeps a stored offset no zone in current use has when the date is edited', () => {
      const { component, written } = makeField(Xsd.dateTime, Temporal.minute, { timezoneEnabled: true });
      component.setCurrentValue('2026-08-20T14:30:00+10:25');

      component.dateInputChanged(new Date(2027, 5, 17));

      expect(written.at(-1)).toBe('2027-06-17T14:30:00+10:25');
    });

    it('leaves a stored offset outside the range XML Schema allows as it is when the value loads', () => {
      const { component, written } = makeField(Xsd.dateTime, Temporal.second, { timezoneEnabled: true });

      component.setCurrentValue('2026-08-20T14:30:15+05:60');

      expect(written, 'loading must not rewrite the instance').toEqual([]);
      expect(component.timezone?.id).toBe('+05:60');
    });

    it('says the stored offset is invalid before anyone edits the field', () => {
      const { component } = makeField(Xsd.dateTime, Temporal.second, { timezoneEnabled: true });

      component.setCurrentValue('2026-08-20T14:30:15+05:60');

      expect(component.showsValidationMessage).toBe(true);
      expect(component.validationMessage()).toEqual({ key: 'Validation.Temporal.InvalidTimezoneOffset' });
    });

    it('keeps an invalid stored offset when the date is edited', () => {
      const { component, written } = makeField(Xsd.dateTime, Temporal.second, { timezoneEnabled: true });
      component.setCurrentValue('2026-08-20T14:30:15+05:60');

      component.dateInputChanged(new Date(2027, 5, 17));

      expect(written.at(-1)).toBe('2027-06-17T14:30:15+05:60');
    });

    it('replaces an invalid stored offset only with one the user chooses', () => {
      const { component, written } = makeField(Xsd.dateTime, Temporal.second, { timezoneEnabled: true });
      component.setCurrentValue('2026-08-20T14:30:15+05:60');

      component.timezoneInputChanged({ id: '+05:30', label: 'UTC+05:30' });

      expect(written.at(-1)).toBe('2026-08-20T14:30:15+05:30');
      expect(component.showsValidationMessage).toBe(false);
    });

    it('stores nothing until a dateTime has both halves', () => {
      const { component, written } = makeField(Xsd.dateTime, Temporal.minute);

      component.dateInputChanged(new Date(2027, 5, 17));
      expect(written.at(-1)).toBeNull();

      component.timePickerTime = new Date(2027, 5, 17, 14, 30, 0);
      component.timeInputChanged(null);

      expect(written.at(-1)).toBe('2027-06-17T14:30:00');
    });

    it('pads a dateTime that stops at the day to midnight', () => {
      const { component, written } = makeField(Xsd.dateTime, Temporal.day);

      component.dateInputChanged(new Date(2027, 5, 17));

      expect(written.at(-1)).toBe('2027-06-17T00:00:00');
    });

    it('records the seconds a second-granularity field asks for', () => {
      const { component, written } = makeField(Xsd.time, Temporal.second);
      component.timePickerTime = new Date(2027, 0, 1, 9, 8, 7);

      component.timeInputChanged(null);

      expect(written.at(-1)).toBe('09:08:07');
    });

    it('discards the seconds a minute-granularity field does not', () => {
      const { component, written } = makeField(Xsd.time, Temporal.minute);
      component.timePickerTime = new Date(2027, 0, 1, 9, 8, 7);

      component.timeInputChanged(null);

      expect(written.at(-1)).toBe('09:08:00');
    });

    it('stores nothing until a decimal-second field has its fraction', () => {
      const { component, written } = makeField(Xsd.time, Temporal.decimalSecond);
      component.timePickerTime = new Date(2027, 0, 1, 9, 8, 7);
      component.timeInputChanged(null);
      expect(written.at(-1)).toBeNull();

      typeFraction(component, '250');

      expect(written.at(-1)).toBe('09:08:07.250');
    });

    it('does not fabricate 00:00:00 or trap empty decimal-second fields when only fraction is typed and cleared', () => {
      const { component, written } = makeField(Xsd.time, Temporal.decimalSecond);

      typeFraction(component, '5');
      expect(written.at(-1)).toBeNull();
      expect(component.datetimeParsed.timeIsSet).toBe(false);
      expect(component.missingPart).toBe('time');

      typeFraction(component, '');
      expect(written.at(-1)).toBeNull();
      expect(component.hasTemporalValue()).toBe(false);
      expect(component.missingPart).toBeNull();
    });

    it('does not emit normalization writes in read-only mode', () => {
      const { component, written } = makeField(Xsd.date, Temporal.year);
      component.readOnlyMode = true;

      component.setCurrentValue('2027-06-17');

      expect(written).toEqual([]);
    });

    it('takes a fraction however the user spells it', () => {
      const { component, written } = makeField(Xsd.time, Temporal.decimalSecond);
      component.timePickerTime = new Date(2027, 0, 1, 9, 8, 7);
      component.timeInputChanged(null);

      typeFraction(component, '0.5');

      expect(written.at(-1)).toBe('09:08:07.5');
    });

    it('keeps only the digits of a fraction the user types', () => {
      const { component, written } = makeField(Xsd.time, Temporal.decimalSecond);
      component.timePickerTime = new Date(2027, 0, 1, 9, 8, 7);
      component.timeInputChanged(null);

      const box = typeFraction(component, 'd2d5d');

      expect(box.value, 'the box shows what it kept').toBe('25');
      expect(written.at(-1)).toBe('09:08:07.25');
    });

    it('records nothing when a typed fraction has no digits at all', () => {
      const { component, written } = makeField(Xsd.time, Temporal.decimalSecond);
      component.timePickerTime = new Date(2027, 0, 1, 9, 8, 7);
      component.timeInputChanged(null);

      const box = typeFraction(component, 'ddd');

      expect(box.value).toBe('');
      // A fraction is a required part at this granularity, so the value stays incomplete
      // rather than serializing as `09:08:07.ddd`.
      expect(written.at(-1)).toBeNull();
    });

    it('appends the offset a field that enables one is given', () => {
      const { component, written } = makeField(Xsd.time, Temporal.minute, { timezoneEnabled: true });
      component.timePickerTime = new Date(2027, 0, 1, 9, 30, 0);
      component.timeInputChanged(null);

      component.timezoneInputChanged({ id: '+05:30', label: 'UTC+05:30' });

      expect(written.at(-1)).toBe('09:30:00+05:30');
    });

    it('drops an offset a field that enables none is given', () => {
      const { component, written } = makeField(Xsd.time, Temporal.minute);
      component.timePickerTime = new Date(2027, 0, 1, 9, 30, 0);
      component.timeInputChanged(null);

      component.timezoneInputChanged({ id: '+05:30', label: 'UTC+05:30' });

      expect(written.at(-1)).toBe('09:30:00');
    });

    it('empties every part on one clear', () => {
      const { component, written } = makeField(Xsd.dateTime, Temporal.minute, { timezoneEnabled: true });
      component.setCurrentValue('2027-06-17T14:30:00+05:30');

      component.clearValue();

      expect(written.at(-1)).toBeNull();
      expect(component.hasTemporalValue()).toBe(false);
      expect([component.timePickerTime, component.timezone, component.decimalSeconds]).toEqual([null, null, null]);
    });

    it('ignores a clock change while there is no time to change', () => {
      const { component, written } = makeField(Xsd.time, Temporal.minute);

      component.timeInputChanged(null);

      expect(written).toEqual([]);
    });
  });

  describe('what a reader sees', () => {
    it('cuts a stored instant to what the field records', () => {
      const year = makeField(Xsd.date, Temporal.year).component;
      year.setCurrentValue('2027-01-01');
      expect(year.readOnlyValue()).toBe('2027');

      const day = makeField(Xsd.dateTime, Temporal.day).component;
      day.setCurrentValue('2027-06-17T00:00:00');
      expect(day.readOnlyValue()).toBe('2027-06-17');

      const minute = makeField(Xsd.dateTime, Temporal.minute).component;
      minute.setCurrentValue('2027-06-17T14:30:00');
      expect(minute.readOnlyValue()).toBe('2027-06-17 14:30');
    });

    it('keeps an offset whole, whatever the granularity trims', () => {
      const { component } = makeField(Xsd.dateTime, Temporal.day, { timezoneEnabled: true });
      component.setCurrentValue('2027-06-17T00:00:00+05:30');

      expect(component.readOnlyValue()).toBe('2027-06-17 +05:30');
    });

    it('omits an un-normalized stored offset when timezone is not enabled', () => {
      const { component } = makeField(Xsd.dateTime, Temporal.day, { timezoneEnabled: false });
      component.readOnlyMode = true;
      component.setCurrentValue('2026-08-09T00:00:00-07:00');

      expect(component.readOnlyValue()).toBe('2026-08-09');
    });

    it('shows a time-only field its time', () => {
      const { component } = makeField(Xsd.time, Temporal.minute);
      component.setCurrentValue('14:30:00');

      expect(component.readOnlyValue()).toBe('14:30');
    });

    it('shows nothing for a field holding nothing', () => {
      const { component } = makeField(Xsd.date, Temporal.day);

      expect(component.readOnlyValue()).toBe('');
    });

    it('preserves fractional seconds longer than three digits in read-only mode', () => {
      const { component } = makeField(Xsd.time, Temporal.decimalSecond);
      component.setCurrentValue('21:45:32.123456');

      expect(component.readOnlyValue()).toBe('21:45:32.123456');
    });

    it('preserves unreadable stored strings without truncating them in read-only mode', () => {
      const { component } = makeField(Xsd.date, Temporal.year);
      component.setCurrentValue('not-a-date');

      expect(component.readOnlyValue()).toBe('not-a-date');
    });

    /*
     * The clock holds its time in a local `Date`, which cannot hold a time the viewer's zone skips
     * on that `Date`'s day. In New York, 8 March 2026 has no 02:00 to 02:59.
     */
    it('shows a stored time that today skips, on the day the clocks go forward', () =>
      onSpringForwardDay(() => {
        const { component, written } = makeField(Xsd.time, Temporal.second);
        component.setCurrentValue('02:30:15');

        expect(component.timePickerTime?.getHours()).toBe(2);
        expect(component.timePickerTime?.getMinutes()).toBe(30);
        expect(component.timePickerTime?.getSeconds()).toBe(15);

        component.timeInputChanged(null);

        expect(written.at(-1)).toBe('02:30:15');
      }));

    it('keeps the time of a stored instant on the day its zone skips it', () =>
      onSpringForwardDay(() => {
        const { component, written } = makeField(Xsd.dateTime, Temporal.minute);
        component.setCurrentValue('2026-03-08T02:30:00');

        expect(component.timePickerTime?.getHours()).toBe(2);
        component.timeInputChanged(null);

        expect(written.at(-1)).toBe('2026-03-08T02:30:00');
      }));
  });
});
