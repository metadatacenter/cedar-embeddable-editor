import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideTranslateService } from '@ngx-translate/core';
import { draftTemplate } from '../../../../../harness/src/validation-state-fixtures';
import { SharedModule } from '../shared.module';
import { CedarEmbeddableMetadataEditorWrapperComponent } from './cedar-embeddable-metadata-editor-wrapper/cedar-embeddable-metadata-editor-wrapper.component';
import { ActiveComponentRegistryService } from '../service/active-component-registry.service';
import { componentsAlong } from '../util/component-location';
import { FieldComponent } from '../models/component/field-component.model';
import { MultiComponent } from '../models/component/multi-component.model';
import { CedarInputDurationComponent } from '../../input-types/components/cedar-input-duration/cedar-input-duration.component';
import { CedarInputDatetimeComponent } from '../../input-types/components/cedar-input-datetime/cedar-input-datetime.component';
import { CedarInputAttributeValueComponent } from '../../input-types/components/cedar-input-attribute-value/cedar-input-attribute-value.component';
import { CeeJsonObject } from '../../../cee-public-api';
import { CedarMultiPagerComponent } from './cedar-multi-pager/cedar-multi-pager.component';

for (const depth of [1, 3, 6]) {
  describe(`real widgets and coordinator at depth ${depth}`, () => {
    for (const type of ['temporal', 'duration', 'attrValue'] as const) {
      it(`${type}: unfinished edit → other occurrence → return → copy → delete → repair`, async () => {
        await TestBed.configureTestingModule({
          imports: [SharedModule],
          providers: [provideHttpClient(), provideTranslateService()],
        }).compileComponents();
        const fixture = TestBed.createComponent(CedarEmbeddableMetadataEditorWrapperComponent);
        fixture.componentInstance.templateObject = draftTemplate(depth, type) as CeeJsonObject;
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        const context = fixture.componentInstance.handlerContext;
        const registry = fixture.debugElement.injector.get(ActiveComponentRegistryService);
        const path = Array.from({ length: depth }, (_, index) => `_level${index}`).concat('_f');
        const chain = componentsAlong(context.dataContext.templateRepresentation, path)!;
        const field = chain.at(-1)! as FieldComponent;
        const parent = chain.at(-2)! as MultiComponent;
        if (type === 'attrValue') {
          // The field starts with no rows. Add one with the field's own add button, as a user
          // would, and leave it unnamed. The click is what marks the renderers for checking.
          const pager = fixture.debugElement
            .queryAll(By.directive(CedarMultiPagerComponent))
            .find((candidate) => candidate.componentInstance.component === field)!;
          (pager.nativeElement as HTMLElement)
            .querySelector<HTMLButtonElement>('button[aria-label="Add empty instance here"]')!
            .click();
          fixture.detectChanges();
          await fixture.whenStable();
          fixture.detectChanges();
        }
        const widget = registry.modelToUI.get(field)!;
        const report = () => context.dataContext.dataQualityReport!;
        const draftCode =
          type === 'duration' ? 'durationType' : type === 'temporal' ? 'incompleteValue' : 'attributeName';
        if (widget instanceof CedarInputDatetimeComponent) {
          widget.dateInputChanged(new Date(2026, 9, 3));
        } else if (widget instanceof CedarInputDurationComponent) {
          widget.boxes.find((box) => box.unit === 'hour')!.value = '1.5';
          widget.negative = true;
          widget.edit();
          expect(report().canSave).toBe(false);
        } else {
          const attribute = widget as CedarInputAttributeValueComponent;
          attribute.valueInputControl.setValue('retain this draft');
          attribute.valueChanged({ target: { value: 'retain this draft' } } as unknown as Event);
          registry.updateViewToModel(field, context);
        }
        expect(report().problems.some((p) => p.code === draftCode && p.severity === 'error')).toBe(true);
        const initialProblems = report().problems;
        context.setCurrentIndex(parent, 1);
        registry.updateViewToModel(parent, context);
        context.buildQualityReport();
        expect(report().problems).toEqual(initialProblems);
        context.setCurrentIndex(parent, 0);
        registry.updateViewToModel(parent, context);
        if (widget instanceof CedarInputDatetimeComponent) expect(widget.datetimeParsed.dateIsSet).toBe(true);
        else if (widget instanceof CedarInputDurationComponent) {
          expect(widget.negative).toBe(true);
          expect(widget.boxes.find((box) => box.unit === 'hour')!.value).toBe('1.5');
        } else expect((widget as CedarInputAttributeValueComponent).valueInputControl.value).toBe('retain this draft');
        expect(context.copyMultiInstance(parent)).toBe(true);
        registry.updateViewToModel(parent, context);
        expect(report().problems.filter((p) => p.code === draftCode && p.severity === 'error')).toHaveLength(2);
        expect(context.deleteMultiInstance(parent)).toBe(true);
        expect(report().problems.filter((p) => p.code === draftCode && p.severity === 'error')).toHaveLength(1);
        context.setCurrentIndex(parent, 0);
        registry.updateViewToModel(parent, context);
        if (widget instanceof CedarInputDatetimeComponent || widget instanceof CedarInputDurationComponent)
          widget.clearValue();
        else context.changeAttributeValue(field, 'finished', 'retain this draft');
        expect(report().problems.filter((p) => p.severity === 'error')).toEqual([]);
        fixture.destroy();
      });
    }
  });
}

it('refreshes the same minutes widget when paging between exact and inexact durations', async () => {
  await TestBed.configureTestingModule({
    imports: [SharedModule],
    providers: [provideHttpClient(), provideTranslateService()],
  }).compileComponents();
  const fixture = TestBed.createComponent(CedarEmbeddableMetadataEditorWrapperComponent);
  const template = draftTemplate(1, 'duration') as {
    properties: { _level0: { items: { properties: { _f: { _valueConstraints: object } } } } };
  };
  Object.assign(template.properties._level0.items.properties._f._valueConstraints, {
    coarsestGranularity: 'minute',
    finestGranularity: 'minute',
  });
  fixture.componentInstance.templateObject = template as CeeJsonObject;
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  const context = fixture.componentInstance.handlerContext;
  const registry = fixture.debugElement.injector.get(ActiveComponentRegistryService);
  const chain = componentsAlong(context.dataContext.templateRepresentation, ['_level0', '_f'])!;
  const parent = chain.at(-2)! as MultiComponent;
  const field = chain.at(-1)! as FieldComponent;
  const widget = fixture.debugElement.query(By.directive(CedarInputDurationComponent));
  const minutes = () => widget.query(By.css('input[data-unit=minute]')).nativeElement.value;
  const show = (index: number, literal?: string) => {
    context.setCurrentIndex(parent, index);
    if (literal) context.changeValue(field, literal);
    registry.updateViewToModel(parent, context);
    fixture.detectChanges();
  };
  show(0, 'PT1H30M');
  expect(minutes()).toBe('90');
  show(1, 'PT30S');
  expect(minutes()).toBe('');
  expect(widget.query(By.css('bdi')).nativeElement.textContent).toBe('PT30S');
  expect(widget.query(By.css('mat-error'))).toBeTruthy();
  expect(context.dataContext.dataQualityReport).toMatchObject({ valid: false, canSave: true });
  show(0);
  expect(minutes()).toBe('90');
  expect(widget.query(By.css('bdi'))).toBeNull();
  show(1);
  expect(minutes()).toBe('');
  expect(widget.query(By.css('bdi')).nativeElement.textContent).toBe('PT30S');
  fixture.destroy();
});

it('publishes native Boolean edits, then restores a host snapshot to undo Clear', async () => {
  await TestBed.configureTestingModule({
    imports: [SharedModule],
    providers: [provideHttpClient(), provideTranslateService()],
  }).compileComponents();
  const create = () => TestBed.createComponent(CedarEmbeddableMetadataEditorWrapperComponent);
  const fixture = create();
  const editor = fixture.componentInstance;
  const template = {
    type: 'template',
    modelVersion: '1.6.0',
    name: 'Specimen study',
    description: 'Sample handling',
    id: 'https://repo.metadatacenter.org/templates/50000000-0000-4000-8000-000000000500',
    children: [
      {
        key: 'Frozen',
        type: 'boolean-field',
        modelVersion: '1.6.0',
        name: 'Frozen',
        datatype: 'xsd:boolean',
        description: 'Was the specimen frozen before extraction?',
        configuration: {
          required: true,
          propertyIri: 'https://schema.metadatacenter.org/properties/50000000-0000-4000-8000-000000000710',
        },
      },
    ],
  };
  editor.templateObject = template;
  const sync = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  await sync();
  expect(
    fixture.debugElement.queryAll(By.css('mat-radio-button')).map((r) => r.nativeElement.textContent.trim()),
  ).toEqual(['True', 'False']);
  const answers: unknown[] = [];
  fixture.nativeElement.addEventListener('metadataChange', (e: CustomEvent) => answers.push(e.detail.value));
  const radios = fixture.debugElement.queryAll(By.css('input[type=radio]'));
  expect(radios.map((r) => r.nativeElement.checked)).toEqual([false, false]);
  for (const i of [0, 1]) {
    radios[i].nativeElement.click();
    await sync();
  }
  expect(editor.currentMetadata).toMatchObject({ Frozen: { '@type': 'xsd:boolean', '@value': false } });
  expect(editor.currentMetadataYaml).toContain('value: false');
  expect(editor.handlerContext.dataContext.dataQualityReport!.problems).toEqual([]);
  const savedInstance = editor.captureSave()!.metadata;
  fixture.debugElement.query(By.css('.choice-clear-button')).nativeElement.click();
  await sync();
  expect(answers).toEqual([true, false, null]);
  expect(editor.currentMetadata).toMatchObject({ Frozen: { '@type': 'xsd:boolean', '@value': null } });
  expect(editor.handlerContext.dataContext.dataQualityReport!.problems.map((p) => p.code)).toEqual(['required']);
  expect(editor.handlerContext.dataContext.dataQualityReport!.canSave).toBe(true);
  fixture.destroy();
  const reopened = create();
  reopened.componentInstance.config = { defaultLanguage: 'hu' };
  reopened.componentInstance.templateAndInstanceObject = {
    templateObject: template,
    instanceObject: savedInstance,
  };
  reopened.detectChanges();
  await reopened.whenStable();
  reopened.detectChanges();
  expect(
    reopened.debugElement.queryAll(By.css('mat-radio-button')).map((r) => r.nativeElement.textContent.trim()),
  ).toEqual(['Igaz', 'Hamis']);
  expect(reopened.componentInstance.currentMetadata).toMatchObject({
    Frozen: { '@type': 'xsd:boolean', '@value': false },
  });
  expect(reopened.debugElement.queryAll(By.css('input[type=radio]')).map((r) => r.nativeElement.checked)).toEqual([
    false,
    true,
  ]);
});
