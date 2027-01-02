import { describe, expect, it } from 'vitest';
import {
  indexInputPurposeRules,
  inputPurposeFieldToken,
  isPurposeCompatibleWithInputType,
  normalizeInputPurpose,
  resolveInputPurpose,
} from './input-purpose';
import { InputType } from '../models/input-type.model';
import { BasicInfo } from '../models/info/basic-info.model';
import { SingleFieldComponent } from '../models/field/single-field-component.model';
import { MultiFieldComponent } from '../models/field/multi-field-component.model';
import { MultiElementComponent } from '../models/element/multi-element-component.model';
import { SingleElementComponent } from '../models/element/single-element-component.model';
import { CedarTemplate } from '../models/template/cedar-template.model';
import { MultiInstanceObjectHandler } from '../handler/multi-instance-object.handler';
import { DataContext } from '../util/data-context';
import { HandlerContext } from '../util/handler-context';
import { MessageHandlerService } from '../service/message-handler.service';
import { UserPreferencesService } from '../service/user-preferences.service';
import type { FieldComponent } from '../models/component/field-component.model';

function makeField(name: string, path: string[], inputType: string, multi = false): FieldComponent {
  const field = multi ? new MultiFieldComponent() : new SingleFieldComponent();
  field.name = name;
  field.path = path;
  field.basicInfo = new BasicInfo();
  field.basicInfo.inputType = inputType;
  if (field instanceof MultiFieldComponent) {
    field.multiInfo.minItems = 1;
    field.multiInfo.maxItems = 3;
  }
  return field;
}

describe('normalizeInputPurpose', () => {
  it('accepts valid WCAG 2.2 Section 7 tokens and normalizes case and whitespace', () => {
    expect(normalizeInputPurpose('given-name')).toBe('given-name');
    expect(normalizeInputPurpose('  Email  ')).toBe('email');
    expect(normalizeInputPurpose('Work   Email')).toBe('work email');
    expect(normalizeInputPurpose('section-submitter shipping street-address')).toBe(
      'section-submitter shipping street-address',
    );
    expect(normalizeInputPurpose('section-user_1 billing mobile tel-national')).toBe(
      'section-user_1 billing mobile tel-national',
    );
    expect(normalizeInputPurpose('bday-year')).toBe('bday-year');
    expect(normalizeInputPurpose('url')).toBe('url');
  });

  it('rejects on, off, empty, unknown, misordered, and non-contact modified tokens', () => {
    for (const invalid of [
      '',
      '   ',
      'on',
      'off',
      'webauthn',
      'unknown-token',
      'section-',
      'section-bad/name email',
      'work given-name',
      'home street-address',
      'shipping work',
      'email extra',
      'billing shipping email',
      'email work',
    ]) {
      expect(normalizeInputPurpose(invalid), invalid).toBeNull();
    }
  });
});

describe('inputPurposeFieldToken and input-type compatibility', () => {
  it('extracts the final field token', () => {
    expect(inputPurposeFieldToken('email')).toBe('email');
    expect(inputPurposeFieldToken('section-a billing work tel-local')).toBe('tel-local');
  });

  it('checks compatibility against CEDAR input types', () => {
    expect(isPurposeCompatibleWithInputType('given-name', InputType.text)).toBe(true);
    expect(isPurposeCompatibleWithInputType('street-address', InputType.textarea)).toBe(true);
    expect(isPurposeCompatibleWithInputType('work email', InputType.email)).toBe(true);
    expect(isPurposeCompatibleWithInputType('tel', InputType.email)).toBe(false);
    expect(isPurposeCompatibleWithInputType('mobile tel-national', InputType.phoneNumber)).toBe(true);
    expect(isPurposeCompatibleWithInputType('email', InputType.phoneNumber)).toBe(false);
    expect(isPurposeCompatibleWithInputType('url', InputType.link)).toBe(true);
    expect(isPurposeCompatibleWithInputType('home impp', InputType.link)).toBe(true);
    expect(isPurposeCompatibleWithInputType('photo', InputType.link)).toBe(true);
    expect(isPurposeCompatibleWithInputType('email', InputType.link)).toBe(false);
    expect(isPurposeCompatibleWithInputType('bday-year', InputType.numeric)).toBe(true);
    expect(isPurposeCompatibleWithInputType('given-name', InputType.numeric)).toBe(false);
    expect(isPurposeCompatibleWithInputType('given-name', InputType.controlled)).toBe(false);
    expect(isPurposeCompatibleWithInputType('given-name', null)).toBe(false);
  });
});

describe('resolveInputPurpose and UserPreferencesService', () => {
  function buildNestedSetup() {
    const template = new CedarTemplate();

    const submitter = new SingleElementComponent();
    submitter.name = 'Submitter';
    submitter.path = ['Submitter'];
    const submitterEmail = makeField('Email', ['Submitter', 'Email'], InputType.email);
    const submitterName = makeField('GivenName', ['Submitter', 'GivenName'], InputType.text);
    submitter.children = [submitterEmail, submitterName];

    const authors = new MultiElementComponent();
    authors.name = 'Authors';
    authors.path = ['Authors'];
    authors.multiInfo.minItems = 2;
    authors.multiInfo.maxItems = 5;
    const authorEmail = makeField('Email', ['Authors', 'Email'], InputType.email);
    const authorPhones = makeField('Phone', ['Authors', 'Phone'], InputType.phoneNumber, true);
    authors.children = [authorEmail, authorPhones];

    template.children = [submitter, authors];

    const dataContext = new DataContext();
    dataContext.templateRepresentation = template;
    const handlerContext = new HandlerContext(dataContext, new MessageHandlerService());
    dataContext.instanceFullData = handlerContext.dataObjectBuilderService.buildNewFullDataObject(template);
    handlerContext.multiInstanceObjectService.buildNewOrFromMetadata(template, null);

    return { template, handlerContext, submitterEmail, submitterName, authors, authorEmail, authorPhones };
  }

  it('resolves non-repeating nested fields and keeps undeclared fields off', () => {
    const { handlerContext, submitterEmail, submitterName } = buildNestedSetup();
    const index = indexInputPurposeRules([
      { path: ['Submitter', 'Email'], occurrences: [], autocomplete: 'work email' },
    ]);
    expect(resolveInputPurpose(index, submitterEmail, handlerContext)).toBe('work email');
    expect(resolveInputPurpose(index, submitterName, handlerContext)).toBe('off');
  });

  it('scopes repeating elements and repeating fields to the exact active occurrence tuple', () => {
    const { handlerContext, authors, authorEmail, authorPhones } = buildNestedSetup();
    const index = indexInputPurposeRules([
      // Unscoped rule on a repeating path must NOT apply to repeating occurrences.
      { path: ['Authors', 'Email'], occurrences: [], autocomplete: 'email' },
      // Scoped to Author 0 only.
      { path: ['Authors', 'Email'], occurrences: [0], autocomplete: 'section-first email' },
      // Scoped to Author 0, Phone 0.
      { path: ['Authors', 'Phone'], occurrences: [0, 0], autocomplete: 'work tel' },
    ]);

    expect(resolveInputPurpose(index, authorEmail, handlerContext)).toBe('section-first email');
    expect(resolveInputPurpose(index, authorPhones, handlerContext)).toBe('work tel');

    // Page to Author 1 (another person): autofill turns off immediately.
    handlerContext.multiInstanceObjectService.setCurrentIndex(authors, 1);
    expect(resolveInputPurpose(index, authorEmail, handlerContext)).toBe('off');
    expect(resolveInputPurpose(index, authorPhones, handlerContext)).toBe('off');

    // Page back to Author 0: autofill resumes.
    handlerContext.multiInstanceObjectService.setCurrentIndex(authors, 0);
    expect(resolveInputPurpose(index, authorEmail, handlerContext)).toBe('section-first email');
  });

  it('returns off when a repeating component has no occurrence (-1) or incompatible type', () => {
    const { handlerContext, authors, authorEmail, submitterEmail } = buildNestedSetup();
    const index = indexInputPurposeRules([
      { path: ['Authors', 'Email'], occurrences: [0], autocomplete: 'email' },
      { path: ['Submitter', 'Email'], occurrences: [], autocomplete: 'tel' },
    ]);
    expect(resolveInputPurpose(index, submitterEmail, handlerContext)).toBe('off');

    handlerContext.multiInstanceObjectService.setCurrentIndex(authors, -1);
    expect(resolveInputPurpose(index, authorEmail, handlerContext)).toBe('off');
  });

  it('forces autocomplete="off" in read-only mode and supports standalone CEF purpose', () => {
    const { handlerContext, submitterEmail, submitterName } = buildNestedSetup();
    const prefs = new UserPreferencesService();
    prefs.setInputPurposes([{ path: ['Submitter', 'Email'], occurrences: [], autocomplete: 'email' }]);
    expect(prefs.resolveAutocomplete(submitterEmail, handlerContext)).toBe('email');

    prefs.setReadOnlyMode(true);
    expect(prefs.resolveAutocomplete(submitterEmail, handlerContext)).toBe('off');

    prefs.setReadOnlyMode(false);
    prefs.setFieldInputPurpose('work email');
    expect(prefs.resolveAutocomplete(submitterEmail)).toBe('work email');
    // Text accepts any validated token; incompatible field types return off.
    expect(prefs.resolveAutocomplete(submitterName)).toBe('work email');
    const phone = makeField('Phone', ['Phone'], InputType.phoneNumber);
    expect(prefs.resolveAutocomplete(phone)).toBe('off');
  });

  it('returns off safely when handlerContext or template representation is absent', () => {
    const email = makeField('Email', ['Email'], InputType.email);
    const index = indexInputPurposeRules([{ path: ['Email'], occurrences: [], autocomplete: 'email' }]);
    expect(resolveInputPurpose(index, email, undefined)).toBe('off');
    const emptyCtx = new HandlerContext(new DataContext(), new MessageHandlerService());
    expect(resolveInputPurpose(index, email, emptyCtx)).toBe('off');
    expect(new MultiInstanceObjectHandler().isInitialized()).toBe(false);
  });
});
