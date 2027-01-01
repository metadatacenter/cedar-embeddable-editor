/**
 * The `cedar-embeddable-field` element, compiled and driven.
 *
 * Here rather than beside the unit specs because there is nothing to assert about this
 * component that does not involve the widget it renders: whether a control appeared,
 * whether typing into it reaches the host, whether read-only shows a value or a
 * statement of what the field will accept. All of that needs the real templates, which
 * is what this suite compiles.
 *
 * The field artifacts are built with the model library rather than pasted as JSON, for
 * the reason the harness builds its templates that way: an artifact written by the
 * library is one a host could actually produce.
 */
import { provideHttpClient } from '@angular/common/http';
import { MatIcon } from '@angular/material/icon';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideTranslateService } from '@ngx-translate/core';
import { vi } from 'vitest';
import {
  BiboStatus,
  CedarBuilders,
  CedarWriters,
  JsonSourcePolicy,
  SchemaVersion,
  TemplateField,
  TemporalGranularity,
  TemporalType,
  TextFieldBuilder,
} from 'cedar-model-typescript-library';
import type {
  CedarEmbeddableFieldChangeDetail,
  CedarEmbeddableFieldValue,
  CeeJsonObject,
} from '../../../../cee-public-api';
import { SharedModule } from '../../shared.module';
import { CedarEmbeddableFieldWrapperComponent } from './cedar-embeddable-field-wrapper.component';
import { CedarSpecBoxComponent } from '../cedar-spec-box/cedar-spec-box.component';

/** A field as a host holds one: written by the library, round-tripped through JSON. */
const artifactOf = (field: TemplateField): CeeJsonObject =>
  JSON.parse(
    JSON.stringify(CedarWriters.json().getStrict().getFieldWriterForField(field).getAsJsonNode(field)),
  ) as CeeJsonObject;

const textArtifact = (
  configure: (builder: TextFieldBuilder) => TextFieldBuilder = (builder) => builder,
): CeeJsonObject =>
  artifactOf(
    configure(
      CedarBuilders.textFieldBuilder()
        .withTitle('Sample')
        .withDescription('A sample field')
        .withSchemaName('Sample')
        .withSchemaVersion(SchemaVersion.CURRENT)
        .withStatus(BiboStatus.DRAFT),
    ).build(),
  );

const temporalArtifact = (): CeeJsonObject =>
  artifactOf(
    CedarBuilders.temporalFieldBuilder()
      .withTitle('When')
      .withDescription('A sample date')
      .withSchemaName('When')
      .withTemporalType(TemporalType.DATE)
      .withTemporalGranularity(TemporalGranularity.DAY)
      .build(),
  );

const richTextArtifact = (): CeeJsonObject =>
  artifactOf(
    CedarBuilders.richTextFieldBuilder()
      .withTitle('Notice')
      .withDescription('A sample notice')
      .withSchemaName('Notice')
      .withContent('<p>Read this</p>')
      .build(),
  );

const pageBreakArtifact = (): CeeJsonObject =>
  artifactOf(
    CedarBuilders.pageBreakFieldBuilder()
      .withTitle('Next')
      .withDescription('A page break')
      .withSchemaName('Next')
      .build(),
  );

interface Mounted {
  fixture: ReturnType<typeof TestBed.createComponent<CedarEmbeddableFieldWrapperComponent>>;
  element: CedarEmbeddableFieldWrapperComponent;
  changes: CedarEmbeddableFieldChangeDetail[];
  errors: ReturnType<typeof vi.fn>;
}

const mount = async (field: CeeJsonObject | null, config: object = {}, configure = true): Promise<Mounted> => {
  if (configure)
    await TestBed.configureTestingModule({
      imports: [SharedModule],
      providers: [provideHttpClient(), provideTranslateService()],
    }).compileComponents();

  const fixture = TestBed.createComponent(CedarEmbeddableFieldWrapperComponent);
  const changes: CedarEmbeddableFieldChangeDetail[] = [];
  const errors = vi.fn();
  fixture.nativeElement.addEventListener('valueChange', (event: Event) =>
    changes.push((event as CustomEvent<CedarEmbeddableFieldChangeDetail>).detail),
  );
  fixture.componentInstance.eventHandler = { error: errors };
  fixture.componentInstance.config = config;
  fixture.componentInstance.fieldObject = field;

  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();

  return { fixture, element: fixture.componentInstance, changes, errors };
};

const inputIn = (mounted: Mounted): HTMLInputElement =>
  mounted.fixture.debugElement.query(By.css('input')).nativeElement as HTMLInputElement;

const type = async (mounted: Mounted, text: string): Promise<void> => {
  const input = inputIn(mounted);
  input.value = text;
  input.dispatchEvent(new Event('input'));
  mounted.fixture.detectChanges();
  await mounted.fixture.whenStable();
};

describe('acquiring a value', () => {
  it('renders the control the field type calls for', async () => {
    const mounted = await mount(textArtifact());

    expect(mounted.fixture.debugElement.query(By.css('input'))).not.toBeNull();
    expect(mounted.errors).not.toHaveBeenCalled();
  });

  it('reports what was typed, in the kind the field is written in', async () => {
    const mounted = await mount(textArtifact());

    await type(mounted, 'a typed answer');

    expect(mounted.changes).toEqual([
      {
        value: { kind: 'literal', value: 'a typed answer' },
        valid: true,
        structurallyValid: true,
        pendingValidation: false,
        semanticChecks: [],
        problems: [],
      },
    ]);
    expect(mounted.element.currentValue).toEqual({ kind: 'literal', value: 'a typed answer' });
    expect(mounted.element.dataQualityReport).toMatchObject({ valid: true, isValid: true, problems: [] });
    expect(mounted.element.pendingValidation).toBe(false);
  });

  it('reports an emptied field as holding nothing', async () => {
    const mounted = await mount(textArtifact());

    await type(mounted, 'something');
    await type(mounted, '');

    expect(mounted.changes.at(-1)).toMatchObject({
      value: { kind: 'none' },
      valid: true,
      problems: [],
      pendingValidation: false,
    });
  });

  /** A value the host put there is not news to the host. */
  it('does not announce a value the host assigned', async () => {
    const mounted = await mount(textArtifact());

    mounted.element.value = { kind: 'literal', value: 'assigned' };
    mounted.fixture.detectChanges();
    await mounted.fixture.whenStable();

    expect(mounted.changes).toEqual([]);
    expect(inputIn(mounted).value).toBe('assigned');
  });

  it('shows the default the field itself declares', async () => {
    const mounted = await mount(textArtifact((builder) => builder.withDefaultValue('declared')));

    expect(inputIn(mounted).value).toBe('declared');
    expect(mounted.element.currentValue).toEqual({ kind: 'literal', value: 'declared' });
  });

  it('refuses a value of a kind the field cannot hold, and says which it takes', async () => {
    const mounted = await mount(temporalArtifact());

    mounted.element.value = { kind: 'literal', value: 'not a date' };

    expect(mounted.errors).toHaveBeenCalledWith(expect.stringContaining('"temporal"'), null);
  });
});

describe('presenting a value', () => {
  /**
   * Read-only with nothing in it states what the field will accept, which is what the
   * editor shows for a template nobody has filled in. The widget is replaced rather
   * than annotated, so the box is the assertion.
   */
  it('states the specification when there is nothing to show', async () => {
    const mounted = await mount(textArtifact(), { readOnlyMode: true });

    expect(mounted.fixture.debugElement.query(By.directive(CedarSpecBoxComponent))).not.toBeNull();
  });

  it('shows the value when there is one', async () => {
    const mounted = await mount(textArtifact(), { readOnlyMode: true });

    mounted.element.value = { kind: 'literal', value: 'recorded' };
    mounted.fixture.detectChanges();
    await mounted.fixture.whenStable();
    mounted.fixture.detectChanges();

    expect(mounted.fixture.debugElement.query(By.directive(CedarSpecBoxComponent))).toBeNull();
    // Read-only, a text value is drawn in a box that grows, so that a long one wraps.
    const box = mounted.fixture.debugElement.query(By.css('textarea')).nativeElement as HTMLTextAreaElement;
    expect(box.value).toBe('recorded');
    expect(box.readOnly).toBe(true);
    expect(mounted.fixture.debugElement.query(By.css('input'))).toBeNull();
  });

  it('renders a static field, which has a value to show and none to give', async () => {
    const mounted = await mount(richTextArtifact());

    // The element renders into a shadow root, so its own `textContent` is empty; the
    // debug tree crosses the boundary the DOM does not.
    expect(
      mounted.fixture.debugElement.query(By.css('.cedar-embeddable-field-root')).nativeElement.textContent,
    ).toContain('Read this');
    expect(mounted.element.currentValue).toEqual({ kind: 'none' });
    expect(mounted.errors).not.toHaveBeenCalled();
  });
});

/**
 * A field written on its own is not required, because only a template or an element requires the
 * field it places. A host that places one as required says so in its configuration.
 */
describe('a field the host places as required', () => {
  const requiredMark = (mounted: Mounted) => mounted.fixture.debugElement.queryAll(By.css('.required-mark'));

  it('is not marked required unless the host says so', async () => {
    const mounted = await mount(textArtifact(), { readOnlyMode: true });

    expect(requiredMark(mounted)).toHaveLength(0);
  });

  it('is marked required, as CEE marks a required field', async () => {
    const mounted = await mount(textArtifact(), { readOnlyMode: true, required: true });

    expect(requiredMark(mounted)).toHaveLength(1);
    expect(mounted.errors).not.toHaveBeenCalled();
  });

  it('reports an emptied value as missing', async () => {
    const mounted = await mount(textArtifact(), { required: true });

    await type(mounted, 'something');
    await type(mounted, '');

    expect(mounted.changes.at(-1)).toMatchObject({
      value: { kind: 'none' },
      valid: false,
      pendingValidation: false,
      problems: [expect.objectContaining({ code: 'required', displayMessage: expect.any(String) })],
    });
  });

  it('is rebuilt as required by a configuration that arrives after it, keeping the assigned value', async () => {
    await TestBed.configureTestingModule({
      imports: [SharedModule],
      providers: [provideHttpClient(), provideTranslateService()],
    }).compileComponents();
    const fixture = TestBed.createComponent(CedarEmbeddableFieldWrapperComponent);
    fixture.componentInstance.fieldObject = textArtifact();
    fixture.componentInstance.value = { kind: 'literal', value: 'assigned' };
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.debugElement.queryAll(By.css('.required-mark'))).toHaveLength(0);

    fixture.componentInstance.config = { readOnlyMode: true, required: true };
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.debugElement.queryAll(By.css('.required-mark'))).toHaveLength(1);
    expect(fixture.componentInstance.currentValue).toEqual({ kind: 'literal', value: 'assigned' });
  });

  it('is refused when the artifact states a requirement itself', async () => {
    const artifact = textArtifact();
    (artifact['_valueConstraints'] as CeeJsonObject)['requiredValue'] = true;

    const mounted = await mount(artifact, { required: true });

    expect(mounted.errors).toHaveBeenCalledWith(expect.stringContaining('not required'), null);
    expect(mounted.fixture.debugElement.query(By.css('input'))).toBeNull();
  });
});

describe('an artifact the element cannot render', () => {
  it('is reported, rather than leaving a blank element', async () => {
    const mounted = await mount({ '@type': 'https://example.org/not-a-field' } as CeeJsonObject);

    expect(mounted.errors).toHaveBeenCalled();
    expect(mounted.fixture.debugElement.query(By.css('input'))).toBeNull();
  });

  it('leaves the field already on screen standing', async () => {
    const mounted = await mount(textArtifact((builder) => builder.withDefaultValue('first')));

    mounted.element.fieldObject = { '@type': 'https://example.org/not-a-field' } as CeeJsonObject;
    mounted.fixture.detectChanges();

    expect(inputIn(mounted).value).toBe('first');
  });

  it('describes a standalone page break without creating pagination', async () => {
    const mounted = await mount(pageBreakArtifact(), { readOnlyMode: true });
    expect(mounted.errors).not.toHaveBeenCalled();
    expect(mounted.fixture.debugElement.query(By.css('.title-label')).nativeElement.textContent).toContain('Next');
    expect(mounted.fixture.debugElement.query(By.css('.cee-field-type')).nativeElement.textContent).toContain(
      'Page break',
    );
    expect(mounted.element.currentValue).toEqual({ kind: 'none' });
  });
});

/**
 * The model library's strict reader refuses a field without a name, as Java's reader does. A designer
 * hands this element a field the moment its author adds one, before a name is typed, so the element
 * reads past the missing name and renders the field without one.
 */
describe('a field its author has not named yet', () => {
  const NAMES: Array<[string, (artifact: CeeJsonObject) => CeeJsonObject]> = [
    ['empty', (artifact) => ({ ...artifact, 'schema:name': '' })],
    ['null', (artifact) => ({ ...artifact, 'schema:name': null })],
    [
      'left out',
      (artifact) => {
        const { ['schema:name']: _name, ...unstated } = artifact;
        return unstated as CeeJsonObject;
      },
    ],
  ];

  it.each(NAMES)('renders its control when its name is %s', async (_stated, unname) => {
    const mounted = await mount(unname(textArtifact()));

    expect(mounted.errors).not.toHaveBeenCalled();
    expect(inputIn(mounted)).toBeTruthy();
  });

  it.each(NAMES)('shows no name of its own when its name is %s', async (_stated, unname) => {
    const mounted = await mount(unname(pageBreakArtifact()), { readOnlyMode: true });

    expect(mounted.errors).not.toHaveBeenCalled();
    expect(mounted.fixture.debugElement.query(By.css('.title-label')).nativeElement.textContent).not.toContain(
      'unnamed',
    );
  });
});

describe('replacing a field and tracking validity', () => {
  it('updates the live validators after replacing a field of the same type', async () => {
    const mounted = await mount(textArtifact((builder) => builder.withMaxLength(3)));
    mounted.element.fieldObject = textArtifact((builder) => builder.withMaxLength(10));
    mounted.fixture.detectChanges();
    await mounted.fixture.whenStable();
    await type(mounted, 'abcdef');
    const widget = mounted.fixture.debugElement.query(By.css('app-cedar-input-text')).componentInstance;
    expect(mounted.element.currentValueValid).toBe(true);
    expect(widget.inputValueControl.valid).toBe(true);
    expect(widget.constraintMaxLength).toBe(10);
  });

  it('publishes a numeric validity change even when its normalized number is unchanged', async () => {
    const field = artifactOf(
      CedarBuilders.numericFieldBuilder()
        .withTitle('Number')
        .withDescription('Number')
        .withSchemaName('Number')
        .withDecimalPlaces(1)
        .build(),
    );
    const mounted = await mount(field);
    await type(mounted, '1.5');
    expect(mounted.element.currentValueValid).toBe(true);
    await type(mounted, '1.50');
    expect(mounted.element.currentValueValid).toBe(false);
    expect(mounted.changes.at(-1)).toMatchObject({
      value: { kind: 'number', value: 1.5 },
      valid: false,
      problems: [expect.objectContaining({ displayMessage: expect.any(String) })],
    });
    await type(mounted, '1.5');
    expect(mounted.element.currentValueValid).toBe(true);
    expect(mounted.changes.map(({ value, valid }) => ({ value, valid }))).toEqual([
      { value: { kind: 'number', value: 1.5 }, valid: true },
      { value: { kind: 'number', value: 1.5 }, valid: false },
      { value: { kind: 'number', value: 1.5 }, valid: true },
    ]);
    await type(mounted, '1.5');
    expect(mounted.changes).toHaveLength(3);
  });
});

describe('rejected assignments', () => {
  const numeric = () =>
    artifactOf(CedarBuilders.numericFieldBuilder().withSchemaName('Number').withDefaultValue(7).build());

  it('does not replay a rejected number when text is replaced by a numeric field', async () => {
    const mounted = await mount(textArtifact(), { readOnlyMode: true });
    mounted.element.value = { kind: 'number', value: 99 };
    mounted.fixture.detectChanges();
    expect(mounted.element.handlerContext.instanceSupplied).toBe(false);
    expect(mounted.fixture.debugElement.query(By.directive(CedarSpecBoxComponent))).not.toBeNull();
    mounted.element.fieldObject = numeric();
    expect(mounted.element.currentValue).toEqual({ kind: 'number', value: 7 });
    expect(mounted.errors).toHaveBeenCalledTimes(1);
    expect(mounted.changes).toEqual([]);
  });

  it('keeps the last accepted assignment after rejecting another', async () => {
    const mounted = await mount(textArtifact());
    mounted.element.value = { kind: 'literal', value: 'accepted' };
    mounted.element.value = { kind: 'number', value: 99 };
    mounted.element.fieldObject = textArtifact();
    expect(mounted.element.currentValue).toEqual({ kind: 'literal', value: 'accepted' });
    expect(mounted.changes).toEqual([]);
  });

  it('accepts a value before the field arrives', async () => {
    const mounted = await mount(null);
    mounted.element.value = { kind: 'number', value: 99 };
    mounted.element.fieldObject = numeric();
    expect(mounted.element.currentValue).toEqual({ kind: 'number', value: 99 });
    expect(mounted.errors).not.toHaveBeenCalled();
  });

  it('discards a pending assignment rejected by the first field', async () => {
    const mounted = await mount(null);
    mounted.element.value = { kind: 'number', value: 99 };
    mounted.element.fieldObject = textArtifact();
    mounted.element.fieldObject = numeric();
    expect(mounted.element.currentValue).toEqual({ kind: 'number', value: 7 });
    expect(mounted.errors).toHaveBeenCalledTimes(1);
  });
});

describe('the complete read-only field presentation', () => {
  it('owns its label, description and visible field box, leaving the type to its icon', async () => {
    const mounted = await mount(
      textArtifact((b) => b.withSchemaDescription('Explain this field')),
      { readOnlyMode: true },
    );
    expect(mounted.fixture.debugElement.query(By.css('.title-label')).nativeElement.textContent).toContain('Sample');
    expect(mounted.fixture.debugElement.query(By.css('[data-field-type-icon]'))).not.toBeNull();
    expect(mounted.fixture.debugElement.query(By.css('.cee-field-type'))).toBeNull();
    expect(
      mounted.fixture.debugElement.query(By.css('.cee-field-spec-description')).nativeElement.textContent,
    ).toContain('Explain this field');
    expect(mounted.fixture.debugElement.query(By.css('.cee-spec-box')).nativeElement.textContent.trim()).toBe('');
    expect(mounted.fixture.debugElement.query(By.css('input'))).toBeNull();
    expect(mounted.changes).toEqual([]);
  });

  it('lets a read-only preview host provide the heading without losing the field description or box', async () => {
    const mounted = await mount(
      textArtifact((b) => b.withSchemaDescription('Explain this field')),
      { readOnlyMode: true, previewMode: true },
    );
    expect(mounted.fixture.debugElement.query(By.css('app-cedar-component-header'))).toBeNull();
    // A host's own heading may already show the type, as the designer's field cards do.
    expect(mounted.fixture.debugElement.query(By.css('.cee-field-type'))).toBeNull();
    expect(
      mounted.fixture.debugElement.query(By.css('.cee-field-spec-description')).nativeElement.textContent,
    ).toContain('Explain this field');
    expect(mounted.fixture.debugElement.query(By.css('.cee-spec-box'))).not.toBeNull();
    expect(mounted.changes).toEqual([]);
  });

  it('states the type with the icon the header would draw for a preview host whose heading lacks it', async () => {
    const mounted = await mount(
      textArtifact((b) => b.withSchemaDescription('Explain this field')),
      { readOnlyMode: true, previewMode: true, showFieldType: true },
    );
    expect(mounted.fixture.debugElement.query(By.css('app-cedar-component-header'))).toBeNull();
    const type = mounted.fixture.debugElement.query(By.css('.cee-field-type'));
    expect(type.nativeElement.textContent.trim()).toBe('Text');
    const icon = type.query(By.css('[data-field-type-icon]'));
    expect(icon.injector.get(MatIcon).svgIcon).toBe('cedar:field-text');
    expect(
      mounted.fixture.debugElement.query(By.css('.cee-field-spec-description')).nativeElement.textContent,
    ).toContain('Explain this field');
    expect(mounted.fixture.debugElement.query(By.css('.cee-spec-box'))).not.toBeNull();
    expect(mounted.changes).toEqual([]);
  });

  it('leaves the type to the header icon while the header is drawn, whatever showFieldType says', async () => {
    const mounted = await mount(textArtifact(), { readOnlyMode: true, showFieldType: true });
    expect(mounted.fixture.debugElement.query(By.css('[data-field-type-icon]'))).not.toBeNull();
    expect(mounted.fixture.debugElement.query(By.css('.cee-field-type'))).toBeNull();
  });

  it('keeps the editable element a bare control', async () => {
    const mounted = await mount(textArtifact((b) => b.withSchemaDescription('Explain this field')));
    expect(mounted.fixture.debugElement.query(By.css('app-cedar-component-header'))).toBeNull();
    expect(mounted.fixture.debugElement.query(By.css('.cee-field-type'))).toBeNull();
    expect(inputIn(mounted)).toBeTruthy();
  });

  it('accepts read-only configuration after the artifact and replaces the presentation with the field', async () => {
    await TestBed.configureTestingModule({
      imports: [SharedModule],
      providers: [provideHttpClient(), provideTranslateService()],
    }).compileComponents();
    const fixture = TestBed.createComponent(CedarEmbeddableFieldWrapperComponent);
    fixture.componentInstance.fieldObject = textArtifact();
    fixture.componentInstance.config = { readOnlyMode: true };
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.componentInstance.fieldObject = temporalArtifact();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.debugElement.query(By.css('.title-label')).nativeElement.textContent).toContain('When');
    expect(fixture.debugElement.queryAll(By.css('app-cedar-component-header')).length).toBe(1);
  });
});

it('publishes pending and completed pattern rejection separately, then recovers on valid input', async () => {
  const mounted = await mount(textArtifact((builder) => builder.withRegex('[A-Z]+')));
  await mounted.element.handlerContext.validation.settled();
  mounted.changes.length = 0;
  await type(mounted, 'bad');
  expect(mounted.changes).toContainEqual(
    expect.objectContaining({
      value: { kind: 'literal', value: 'bad' },
      valid: false,
      pendingValidation: true,
    }),
  );
  await mounted.element.handlerContext.validation.settled();
  expect(mounted.changes.at(-1)).toMatchObject({
    value: { kind: 'literal', value: 'bad' },
    valid: false,
    pendingValidation: false,
    problems: [expect.objectContaining({ code: 'regex', displayMessage: expect.any(String) })],
  });
  await type(mounted, 'GOOD');
  await mounted.element.handlerContext.validation.settled();
  expect(mounted.changes.at(-1)).toMatchObject({
    value: { kind: 'literal', value: 'GOOD' },
    valid: true,
    pendingValidation: false,
    problems: [],
  });
});

describe('host ownership of CEF snapshots', () => {
  it('isolates empty snapshots across simultaneous wrappers', async () => {
    const first = await mount(textArtifact());
    const second = await mount(textArtifact(), {}, false);
    Object.assign(first.element.currentValue, { kind: 'literal', value: 'contaminated' });
    expect(first.element.currentValue).toEqual({ kind: 'none' });
    expect(second.element.currentValue).toEqual({ kind: 'none' });
  });

  it('keeps event payload mutation out of the next-change comparison', async () => {
    const mounted = await mount(textArtifact());
    const delivered: unknown[] = [];
    mounted.fixture.nativeElement.addEventListener('valueChange', (event: Event) => {
      const detail = (event as CustomEvent<CedarEmbeddableFieldChangeDetail>).detail;
      delivered.push(structuredClone(detail.value));
      Object.assign(detail.value, { value: 'Second' });
    });
    await type(mounted, 'First');
    await type(mounted, 'Second');
    expect(delivered).toEqual([
      { kind: 'literal', value: 'First' },
      { kind: 'literal', value: 'Second' },
    ]);
  });
});

describe('runtime host value validation', () => {
  const malformed: unknown[] = [
    undefined,
    42,
    'text',
    [],
    {},
    { kind: 'unknown' },
    { kind: 'literal', value: 42 },
    { kind: 'temporal', value: null },
    { kind: 'number', value: NaN },
    { kind: 'number', value: Infinity },
    { kind: 'number', value: '0x10' },
    { kind: 'number', value: '' },
    { kind: 'iri', iri: 42, label: null },
    { kind: 'iri', iri: 'urn:test' },
    { kind: 'literals', values: ['ok', 42] },
    { kind: 'literals', values: new Array(1) },
    { kind: 'attributes', values: { bad: 42 } },
    { kind: 'attributes', values: [] },
    { kind: 'attributes', values: new Date() },
    { kind: 'literal', value: () => 'bad' },
  ];
  it.each([false, true])('rejects malformed values with a pending field: %s', async (pending) => {
    const mounted = await mount(pending ? null : textArtifact());
    mounted.element.value = { kind: 'literal', value: 'Accepted' };
    for (const value of malformed) {
      mounted.errors.mockClear();
      mounted.element.value = value as CedarEmbeddableFieldValue;
      expect(mounted.errors, JSON.stringify(value)).toHaveBeenCalledOnce();
    }
    if (pending) mounted.element.fieldObject = textArtifact();
    mounted.fixture.detectChanges();
    await mounted.fixture.whenStable();
    expect(mounted.element.currentValue).toEqual({ kind: 'literal', value: 'Accepted' });
    expect(mounted.changes).toEqual([]);
  });

  it('preserves exact decimal bounds across late required config rebuild', async () => {
    const built = CedarBuilders.numericFieldBuilder()
      .withTitle('Precise')
      .withDescription('Precise field')
      .withSchemaName('Precise')
      .withSchemaVersion(SchemaVersion.CURRENT)
      .withStatus(BiboStatus.DRAFT)
      .withMinValue(1)
      .build();
    const raw = JSON.stringify(CedarWriters.json().getStrict().getFieldWriterForField(built).getAsJsonNode(built));
    const field = JsonSourcePolicy.parse(
      raw.replace('"minValue":1', '"minValue":9007199254740993'),
    ) as unknown as CeeJsonObject;

    await TestBed.configureTestingModule({
      imports: [SharedModule],
      providers: [provideHttpClient(), provideTranslateService()],
    }).compileComponents();
    const fixture = TestBed.createComponent(CedarEmbeddableFieldWrapperComponent);
    const errors = vi.fn();
    fixture.componentInstance.eventHandler = { error: errors };
    fixture.componentInstance.fieldObject = field;
    fixture.detectChanges();
    fixture.componentInstance.config = { required: true };
    fixture.detectChanges();
    await fixture.whenStable();

    expect(errors).not.toHaveBeenCalled();
    expect(fixture.componentInstance.currentValueValid).toBe(false);
    fixture.componentInstance.value = { kind: 'number', value: '9007199254740993' };
    fixture.detectChanges();
    expect(fixture.componentInstance.currentValueValid).toBe(true);
  });
});

describe('Duration in CEF', () => {
  const minutes = () =>
    artifactOf(
      CedarBuilders.durationFieldBuilder()
        .withSchemaName('Elapsed')
        .withTitle('Elapsed')
        .withDescription('Elapsed time')
        .withCoarsestGranularity('minute')
        .withFinestGranularity('minute')
        .build(),
    );
  for (const readOnlyMode of [true, false]) {
    it('shows an equivalent amount without changing the host literal, readOnly=' + readOnlyMode, async () => {
      const m = await mount(minutes(), { readOnlyMode });
      m.element.value = { kind: 'duration', value: 'PT1H30M' };
      m.fixture.detectChanges();
      await m.fixture.whenStable();
      m.fixture.detectChanges();
      const parts = m.fixture.debugElement.queryAll(By.css('input[data-unit]'));
      expect(parts).toHaveLength(1);
      const input = parts[0].nativeElement as HTMLInputElement;
      expect(input.value).toBe('90');
      expect(input.readOnly).toBe(readOnlyMode);
      expect(m.element.currentValue).toEqual({ kind: 'duration', value: 'PT1H30M' });

      m.element.value = { kind: 'duration', value: 'PT30S' };
      m.fixture.detectChanges();
      await m.fixture.whenStable();
      m.fixture.detectChanges();
      expect(m.fixture.debugElement.query(By.css('input[data-unit]')).nativeElement.value).toBe('');
      expect(m.fixture.debugElement.query(By.css('bdi')).nativeElement.textContent).toBe('PT30S');
      expect(m.element.currentValue).toEqual({ kind: 'duration', value: 'PT30S' });
      expect(m.element.dataQualityReport).toMatchObject({ valid: false, canSave: true });
      expect(m.changes).toEqual([]);
    });
  }
  it('preserves inexact answers until correction, separates zero from clearing and blocks fractions', async () => {
    const m = await mount(minutes());
    m.element.value = { kind: 'duration', value: 'PT30S' };
    m.fixture.detectChanges();
    await m.fixture.whenStable();
    m.fixture.detectChanges();
    expect(m.fixture.debugElement.query(By.css('bdi')).nativeElement.textContent).toBe('PT30S');
    expect(m.element.currentValue).toEqual({ kind: 'duration', value: 'PT30S' });
    expect(m.element.dataQualityReport).toMatchObject({ valid: false, canSave: true });
    const input = m.fixture.debugElement.query(By.css('input[data-unit]')).nativeElement as HTMLInputElement;
    for (const [text, value] of [
      ['1', 'PT1M'],
      ['0', 'PT0S'],
      ['1.5', null],
      ['', ''],
    ] as const) {
      input.value = text;
      input.dispatchEvent(new Event('input'));
      m.fixture.detectChanges();
      await m.fixture.whenStable();
      if (value === null) expect(m.element.dataQualityReport).toMatchObject({ valid: false, canSave: false });
      else expect(m.element.currentValue).toEqual(value ? { kind: 'duration', value } : { kind: 'none' });
    }
  });

  it('groups signed components under the field label and keeps decimal seconds exact', async () => {
    const m = await mount(
      artifactOf(CedarBuilders.durationFieldBuilder().withTitle('Offset').withSchemaName('Offset').build()),
    );
    const root = m.fixture.debugElement.query(By.css('fieldset'));
    expect(root.nativeElement.getAttribute('aria-label')).toBe('Offset');
    const boxes = root.queryAll(By.css('input[data-unit]')).map((el) => el.nativeElement as HTMLInputElement);
    expect(boxes.map((box) => box.dataset['unit'])).toEqual(['year', 'month', 'day', 'hour', 'minute', 'second']);
    expect(root.queryAll(By.css('select,mat-select'))).toHaveLength(0);
    const sign = root.query(By.css('input[type=checkbox]')).nativeElement as HTMLInputElement;
    sign.click();
    m.fixture.detectChanges();
    expect(m.element.currentValue).toEqual({ kind: 'none' });
    for (const [i, digits] of [
      [2, '1'],
      [3, '2'],
      [4, '30'],
      [5, '0,00000000000000001'],
    ] as const) {
      boxes[i].value = digits;
      boxes[i].dispatchEvent(new Event('input'));
      m.fixture.detectChanges();
      await m.fixture.whenStable();
    }
    expect(m.element.currentValue).toEqual({ kind: 'duration', value: '-P1DT2H30M0.00000000000000001S' });
    expect(m.element.dataQualityReport.canSave).toBe(true);
  });
});

describe('Boolean in CEF', () => {
  const question = () =>
    artifactOf(
      CedarBuilders.booleanFieldBuilder()
        .withSchemaName('Frozen')
        .withTitle('Frozen')
        .withDescription('Frozen sample')
        .build(),
    );
  it('reports native answers and returns focus to the cleared radio', async () => {
    const m = await mount(question());
    const radios = m.fixture.debugElement
      .queryAll(By.css('input[type=radio]'))
      .map((el) => el.nativeElement as HTMLInputElement);
    expect(radios.map((r) => r.checked)).toEqual([false, false]);
    expect(m.element.currentValue).toEqual({ kind: 'none' });
    for (const index of [1, 0, 1]) {
      radios[index].click();
      m.fixture.detectChanges();
      await m.fixture.whenStable();
      expect(m.changes.at(-1)?.value).toEqual({ kind: 'boolean', value: index === 0 });
      expect(m.element.currentValue).toEqual({ kind: 'boolean', value: index === 0 });
    }
    const clear = m.fixture.debugElement.query(By.css('.choice-clear-button')).nativeElement as HTMLButtonElement;
    clear.click();
    m.fixture.detectChanges();
    await m.fixture.whenStable();
    expect(radios.map((r) => r.checked)).toEqual([false, false]);
    expect(m.changes.at(-1)?.value).toEqual({ kind: 'none' });
    expect(radios[1].matches(':focus')).toBe(true);
    expect(m.fixture.debugElement.query(By.css('.choice-clear-button'))).toBeNull();
  });
  it('retains a false default on rejected host writes and respects an explicit blank', async () => {
    const m = await mount(
      artifactOf(
        CedarBuilders.booleanFieldBuilder()
          .withSchemaName('Frozen')
          .withTitle('Frozen')
          .withDescription('Frozen sample')
          .withDefaultValue(false)
          .build(),
      ),
    );
    expect(m.element.currentValue).toEqual({ kind: 'boolean', value: false });
    for (const value of [
      { kind: 'literal', value: 'false' },
      { kind: 'boolean', value: 0 },
      { kind: 'boolean', value: 'true' },
    ]) {
      m.element.value = value as CedarEmbeddableFieldValue;
      expect(m.element.currentValue).toEqual({ kind: 'boolean', value: false });
    }
    expect(m.errors).toHaveBeenCalledTimes(3);
    m.element.value = { kind: 'none' };
    m.fixture.detectChanges();
    await m.fixture.whenStable();
    expect(m.element.currentValue).toEqual({ kind: 'none' });
    expect(m.changes).toEqual([]);
  });
  it('shows a host No read-only without publishing or exposing Clear', async () => {
    const m = await mount(question(), { readOnlyMode: true });
    m.element.value = { kind: 'boolean', value: false };
    m.fixture.detectChanges();
    await m.fixture.whenStable();
    m.fixture.detectChanges();
    const radios = m.fixture.debugElement.queryAll(By.css('input[type=radio]'));
    expect(radios.map((r) => r.nativeElement.checked)).toEqual([false, true]);
    expect(m.fixture.debugElement.query(By.css('.choice-clear-button'))).toBeNull();
    expect(m.changes).toEqual([]);
  });
});

describe('standalone CEF audit regressions', () => {
  const attributeValueArtifact = (): CeeJsonObject =>
    artifactOf(
      CedarBuilders.attributeValueFieldBuilder()
        .withTitle('Attributes')
        .withDescription('Custom pairs')
        .withSchemaName('Attributes')
        .withSchemaVersion(SchemaVersion.CURRENT)
        .withStatus(BiboStatus.DRAFT)
        .build(),
    );

  const imageArtifact = (): CeeJsonObject =>
    artifactOf(
      CedarBuilders.imageFieldBuilder()
        .withTitle('Diagram')
        .withDescription('Field diagram description')
        .withSchemaName('Diagram')
        .withSchemaDescription('Field diagram description')
        .withContent('https://example.org/diagram.png')
        .build(),
    );

  it('mounts the occurrence pager for an editable attribute-value field and refuses "value" as a name', async () => {
    const m = await mount(attributeValueArtifact());
    expect(m.fixture.debugElement.query(By.css('app-cedar-multi-pager'))).not.toBeNull();
    expect(m.fixture.debugElement.query(By.css('app-cedar-input-attribute-value'))).toBeNull();

    const pager = m.fixture.debugElement.query(By.css('app-cedar-multi-pager')).componentInstance;
    pager.clickedAdd();
    m.fixture.detectChanges();
    await m.fixture.whenStable();
    m.fixture.detectChanges();

    const inputs = m.fixture.debugElement
      .queryAll(By.css('app-cedar-input-attribute-value input'))
      .map((el) => el.nativeElement as HTMLInputElement);
    expect(inputs).toHaveLength(2);
    inputs[0].value = 'value';
    inputs[0].dispatchEvent(new Event('input'));
    inputs[1].value = '42';
    inputs[1].dispatchEvent(new Event('input'));
    m.fixture.detectChanges();
    await m.fixture.whenStable();
    expect(m.element.currentValue).toEqual({ kind: 'none' });

    inputs[0].value = 'size';
    inputs[0].dispatchEvent(new Event('input'));
    m.fixture.detectChanges();
    await m.fixture.whenStable();

    expect(m.element.currentValue).toEqual({ kind: 'attributes', values: { size: '42' } });
    expect(m.changes.at(-1)?.value).toEqual({ kind: 'attributes', values: { size: '42' } });

    m.element.value = { kind: 'none' };
    m.fixture.detectChanges();
    await m.fixture.whenStable();
    m.fixture.detectChanges();
    expect(m.element.currentValue).toEqual({ kind: 'none' });
    expect(m.fixture.debugElement.query(By.css('app-cedar-input-attribute-value'))).toBeNull();
  });

  it('preserves an assigned value across late readOnlyMode config and toggles cee-declared-values', async () => {
    await TestBed.configureTestingModule({
      imports: [SharedModule],
      providers: [provideHttpClient(), provideTranslateService()],
    }).compileComponents();
    const fixture = TestBed.createComponent(CedarEmbeddableFieldWrapperComponent);
    fixture.componentInstance.fieldObject = textArtifact();
    fixture.componentInstance.value = { kind: 'literal', value: 'recorded' };
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    fixture.componentInstance.config = { readOnlyMode: true };
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const root = fixture.debugElement.query(By.css('.cedar-embeddable-field-root')).nativeElement as HTMLElement;
    expect(root.classList.contains('cee-read-only')).toBe(true);
    expect(root.classList.contains('cee-declared-values')).toBe(false);
    const box = fixture.debugElement.query(By.css('textarea')).nativeElement as HTMLTextAreaElement;
    expect(box.value).toBe('recorded');
    expect(box.readOnly).toBe(true);

    fixture.componentInstance.value = { kind: 'none' };
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(root.classList.contains('cee-declared-values')).toBe(true);
  });

  it('does not duplicate descriptions for static image fields or leak the synthetic slot name when unnamed', async () => {
    const withDesc = await mount(imageArtifact(), { readOnlyMode: true });
    expect(withDesc.fixture.debugElement.query(By.css('.cee-description'))).toBeNull();
    expect(withDesc.fixture.debugElement.query(By.css('mat-card-content'))?.nativeElement.textContent).toContain(
      'Field diagram description',
    );

    const unnamedWithoutDesc = { ...imageArtifact(), 'schema:name': '', 'schema:description': '' };
    const m = await mount(unnamedWithoutDesc, { readOnlyMode: true }, false);
    const img = m.fixture.debugElement.query(By.css('img'))?.nativeElement as HTMLImageElement | undefined;
    expect(img?.alt).not.toContain('single_field');
    expect(img?.alt).not.toBe('value');
  });

  it('hides the page-break header when previewMode is true even while readOnlyMode is false', async () => {
    const m = await mount(pageBreakArtifact(), { readOnlyMode: false, previewMode: true });
    expect(m.fixture.debugElement.query(By.css('app-cedar-component-header'))).toBeNull();
    expect(m.fixture.debugElement.query(By.css('.cee-field-type'))?.nativeElement.textContent).toContain('Page break');
  });

  it('delivers eventHandler.ready() even when ngOnInit or same-turn config supersedes the initial sync', async () => {
    await TestBed.configureTestingModule({
      imports: [SharedModule],
      providers: [provideHttpClient(), provideTranslateService()],
    }).compileComponents();
    const fixture = TestBed.createComponent(CedarEmbeddableFieldWrapperComponent);
    const ready = vi.fn();
    fixture.componentInstance.eventHandler = { ready };
    fixture.componentInstance.config = { readOnlyMode: false };
    fixture.componentInstance.fieldObject = textArtifact();
    fixture.detectChanges();
    await fixture.whenStable();
    await Promise.resolve();
    expect(ready).toHaveBeenCalledTimes(1);

    // A late config update alone must not fire a duplicate ready().
    ready.mockClear();
    fixture.componentInstance.config = { readOnlyMode: true };
    fixture.detectChanges();
    await fixture.whenStable();
    await Promise.resolve();
    expect(ready).not.toHaveBeenCalled();

    // Replacing fieldObject and setting config in the same turn must still fire ready() once.
    const second = TestBed.createComponent(CedarEmbeddableFieldWrapperComponent);
    const secondReady = vi.fn();
    second.componentInstance.eventHandler = { ready: secondReady };
    second.detectChanges();
    second.componentInstance.fieldObject = textArtifact();
    second.componentInstance.config = { readOnlyMode: true };
    second.detectChanges();
    await second.whenStable();
    await Promise.resolve();
    expect(secondReady).toHaveBeenCalledTimes(1);
  });
});
