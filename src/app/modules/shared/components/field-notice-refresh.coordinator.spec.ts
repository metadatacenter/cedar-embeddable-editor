import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideTranslateService } from '@ngx-translate/core';
import { CedarBuilders, CedarWriters } from 'cedar-model-typescript-library';
import { SharedModule } from '../shared.module';
import { CedarEmbeddableMetadataEditorWrapperComponent } from './cedar-embeddable-metadata-editor-wrapper/cedar-embeddable-metadata-editor-wrapper.component';
import { FieldComponent } from '../models/component/field-component.model';
import { CeeJsonObject } from '../../../cee-public-api';
import { CedarFieldProblemsComponent } from './cedar-field-problems/cedar-field-problems.component';

it('clears the displayed choice-membership notice when the user corrects the value', async () => {
  await TestBed.configureTestingModule({
    imports: [SharedModule],
    providers: [provideHttpClient(), provideTranslateService()],
  }).compileComponents();
  const field = CedarBuilders.radioFieldBuilder()
    .withSchemaName('Answer')
    .withDescription('Schema')
    .addRadioOption('Yes')
    .addRadioOption('No')
    .build();
  const model = CedarBuilders.templateBuilder()
    .withAtId('https://example.org/templates/audit')
    .withSchemaName('Study')
    .withDescription('Schema')
    .addChild(field, field.createDeploymentBuilder('Answer').build())
    .build();
  const fixture = TestBed.createComponent(CedarEmbeddableMetadataEditorWrapperComponent);
  fixture.componentInstance.templateObject = JSON.parse(
    JSON.stringify(CedarWriters.json().getStrict().getTemplateWriter().getAsJsonNode(model)),
  ) as CeeJsonObject;
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  const context = fixture.componentInstance.handlerContext;
  const rendered = context.dataContext.templateRepresentation!.children[0] as FieldComponent;
  context.changeValue(rendered, 'Alien', null, 'normalization');
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  expect(context.dataContext.dataQualityReport!.problems.some((p) => p.code === 'choiceMembership')).toBe(true);
  const problemView = fixture.debugElement.query(By.directive(CedarFieldProblemsComponent));
  expect(problemView.nativeElement.querySelectorAll('.cee-field-problem').length).toBe(1);
  const scopes: unknown[] = [];
  const sub = context.scopeChanges$.subscribe((scope) => scopes.push(scope));
  const radio = fixture.debugElement.query(By.css('input[type="radio"]')).nativeElement as HTMLInputElement;
  expect(radio).not.toBeNull();
  radio.click();
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  expect(context.dataContext.dataQualityReport!.problems.some((p) => p.code === 'choiceMembership')).toBe(false);
  expect(problemView.nativeElement.querySelectorAll('.cee-field-problem').length).toBe(0);
  expect(scopes.some((scope) => Array.isArray(scope) && scope[0] === 'Answer')).toBe(true);
  sub.unsubscribe();
  fixture.destroy();
});
