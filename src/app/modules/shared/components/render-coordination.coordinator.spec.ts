import { Component } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideTranslateService } from '@ngx-translate/core';
import { vi } from 'vitest';
import inputTypesTemplate from '../../../../../visual/fixtures/01-input-types.json';
import type { CeeJsonObject } from '../../../cee-public-api';
import { SharedModule } from '../shared.module';
import { CedarComponentRendererComponent } from './cedar-component-renderer/cedar-component-renderer.component';
import { CedarEmbeddableMetadataEditorComponent } from './cedar-embeddable-metadata-editor/cedar-embeddable-metadata-editor.component';
import { CedarEmbeddableMetadataEditorWrapperComponent } from './cedar-embeddable-metadata-editor-wrapper/cedar-embeddable-metadata-editor-wrapper.component';
import { MessageHandlerService } from '../service/message-handler.service';
import { RenderSchedulerService } from '../service/render-scheduler.service';
import { ActiveComponentRegistryService } from '../service/active-component-registry.service';
import { TemplateTrustService } from '../service/template-trust.service';

@Component({
  selector: 'app-scheduler-host',
  template: '<span>{{ value }}</span>',
  providers: [RenderSchedulerService],
})
class SchedulerHostComponent {
  value = 'initial';
}

describe('Angular render coordination', () => {
  it('runs only the newest generation after Angular renders it', async () => {
    await TestBed.configureTestingModule({ imports: [SchedulerHostComponent] }).compileComponents();
    const fixture = TestBed.createComponent(SchedulerHostComponent);
    const scheduler = fixture.debugElement.injector.get(RenderSchedulerService);
    const seen: string[] = [];

    const stale = scheduler.schedule(() => seen.push('stale'));
    fixture.componentInstance.value = 'newest';
    const newest = scheduler.schedule(() => seen.push(fixture.nativeElement.textContent.trim()));
    fixture.detectChanges();

    expect(await stale).toBe(false);
    expect(await newest).toBe(true);
    expect(seen).toEqual(['newest']);
  });

  it('keeps independent render lanes from cancelling each other', async () => {
    await TestBed.configureTestingModule({ imports: [SchedulerHostComponent] }).compileComponents();
    const fixture = TestBed.createComponent(SchedulerHostComponent);
    const scheduler = fixture.debugElement.injector.get(RenderSchedulerService);
    const seen: string[] = [];

    const renderLane = scheduler.schedule(() => seen.push('render'), 'render');
    const revealLane = scheduler.schedule(() => seen.push('reveal'), 'reveal');
    const pagerLane = scheduler.schedule(() => seen.push('pager'), 'pager:_items');
    fixture.detectChanges();

    expect(await renderLane).toBe(true);
    expect(await revealLane).toBe(true);
    expect(await pagerLane).toBe(true);
    expect(seen).toEqual(['render', 'reveal', 'pager']);
  });

  it('cancels pending work when the owning component is destroyed', async () => {
    await TestBed.configureTestingModule({ imports: [SchedulerHostComponent] }).compileComponents();
    const fixture = TestBed.createComponent(SchedulerHostComponent);
    const scheduler = fixture.debugElement.injector.get(RenderSchedulerService);
    const task = vi.fn();

    const pending = scheduler.schedule(task);
    fixture.destroy();

    expect(await pending).toBe(false);
    expect(task).not.toHaveBeenCalled();
  });

  it('compiles and coordinates the real wrapper, editor, and renderer templates', async () => {
    await TestBed.configureTestingModule({
      imports: [SharedModule],
      providers: [provideHttpClient(), provideTranslateService()],
    }).compileComponents();
    const fixture = TestBed.createComponent(CedarEmbeddableMetadataEditorWrapperComponent);
    const ready = vi.fn();
    const errors = vi.fn();
    fixture.componentInstance.eventHandler = { ready, error: errors };
    fixture.componentInstance.templateObject = inputTypesTemplate as unknown as CeeJsonObject;

    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const editor = fixture.debugElement.query(By.directive(CedarEmbeddableMetadataEditorComponent));
    const renderers = fixture.debugElement.queryAll(By.directive(CedarComponentRendererComponent));
    const scopedMessages = fixture.debugElement.injector.get(MessageHandlerService);

    expect(editor).not.toBeNull();
    expect(renderers.length).toBeGreaterThan(0);
    expect(fixture.componentInstance.handlerContext.messageHandlerService).toBe(scopedMessages);
    expect(errors).not.toHaveBeenCalled();
    expect(ready).toHaveBeenCalledTimes(1);
  });

  it('releases every scoped widget registration across repeated editor lifecycles', async () => {
    await TestBed.configureTestingModule({
      imports: [SharedModule],
      providers: [provideHttpClient(), provideTranslateService()],
    }).compileComponents();

    for (let cycle = 0; cycle < 5; cycle++) {
      const fixture = TestBed.createComponent(CedarEmbeddableMetadataEditorWrapperComponent);
      fixture.componentInstance.templateObject = inputTypesTemplate as unknown as CeeJsonObject;
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      const registry = fixture.debugElement.injector.get(ActiveComponentRegistryService);
      expect(registry.modelToUI.size, `cycle ${cycle} rendered no registered widgets`).toBeGreaterThan(0);

      fixture.destroy();
      expect(registry.modelToUI.size, `cycle ${cycle} retained destroyed widgets`).toBe(0);
    }
  });

  it('isolates TemplateTrustService between simultaneous editor wrappers', async () => {
    await TestBed.configureTestingModule({
      imports: [SharedModule],
      providers: [provideHttpClient(), provideTranslateService()],
    }).compileComponents();

    const trusted = TestBed.createComponent(CedarEmbeddableMetadataEditorWrapperComponent);
    trusted.componentInstance.config = { trustTemplateRichText: true };
    trusted.componentInstance.templateObject = inputTypesTemplate as unknown as CeeJsonObject;
    trusted.detectChanges();
    await trusted.whenStable();

    const untrusted = TestBed.createComponent(CedarEmbeddableMetadataEditorWrapperComponent);
    untrusted.componentInstance.config = {};
    untrusted.componentInstance.templateObject = inputTypesTemplate as unknown as CeeJsonObject;
    untrusted.detectChanges();
    await untrusted.whenStable();

    const trustedSvc = trusted.debugElement.injector.get(TemplateTrustService);
    const untrustedSvc = untrusted.debugElement.injector.get(TemplateTrustService);
    expect(trustedSvc).not.toBe(untrustedSvc);
    expect(trustedSvc.trustTemplateRichText).toBe(true);
    expect(untrustedSvc.trustTemplateRichText).toBe(false);

    trusted.destroy();
    untrusted.destroy();
  });
});
