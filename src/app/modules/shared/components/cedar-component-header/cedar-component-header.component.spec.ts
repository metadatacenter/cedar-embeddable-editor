import { TranslateService } from '@ngx-translate/core';
import { describe, expect, it } from 'vitest';
import { MultiElementComponent } from '../../models/element/multi-element-component.model';
import { SingleElementComponent } from '../../models/element/single-element-component.model';
import { MultiFieldComponent } from '../../models/field/multi-field-component.model';
import { SingleFieldComponent } from '../../models/field/single-field-component.model';
import { InputType } from '../../models/input-type.model';
import { StaticFieldComponent } from '../../models/static/static-field-component.model';
import { CedarTemplate } from '../../models/template/cedar-template.model';
import { ComponentDataService } from '../../service/component-data.service';
import { GlobalSettingsContextService } from '../../service/global-settings-context.service';
import { CedarComponentHeaderComponent } from './cedar-component-header.component';

/**
 * The row above every field: its name, whether an answer is required, and which
 * mark stands for the kind of value it takes.
 *
 * Every one of those is decided in an input setter that clears eleven fields and
 * then sets some of them, so what the header shows depends on what it showed
 * last unless the reset is complete. Angular reuses a component instance and
 * changes its input, which is exactly when that matters — and it had no spec.
 */
describe('CedarComponentHeaderComponent', () => {
  const makeHeader = (): CedarComponentHeaderComponent => new CedarComponentHeaderComponent(new ComponentDataService());

  const singleField = (inputType: string, requiredValue = false): SingleFieldComponent => {
    const field = new SingleFieldComponent();
    field.name = 'f';
    field.basicInfo.inputType = inputType;
    field.valueInfo.requiredValue = requiredValue;
    return field;
  };

  const multiField = (inputType: string, requiredValue = false): MultiFieldComponent => {
    const field = new MultiFieldComponent();
    field.name = 'f';
    field.basicInfo.inputType = inputType;
    field.valueInfo.requiredValue = requiredValue;
    return field;
  };

  describe('the required mark', () => {
    it('appears on a field the template requires an answer to', () => {
      const header = makeHeader();

      header.componentToRender = singleField(InputType.text, true);

      expect(header.shouldRenderRequiredMark).toBe(true);
    });

    it('stays off a field the template does not', () => {
      const header = makeHeader();

      header.componentToRender = singleField(InputType.text, false);

      expect(header.shouldRenderRequiredMark).toBe(false);
    });

    it('appears on a required repeating field', () => {
      const header = makeHeader();

      header.componentToRender = multiField(InputType.text, true);

      expect(header.shouldRenderRequiredMark).toBe(true);
    });

    it('comes off again when the same header is given an optional field', () => {
      // Angular reuses the instance and changes the input. Every flag the setter
      // sets has to be one it also clears, or the header keeps describing the
      // field it showed last.
      const header = makeHeader();
      header.componentToRender = singleField(InputType.text, true);

      header.componentToRender = singleField(InputType.text, false);

      expect(header.shouldRenderRequiredMark).toBe(false);
    });
  });

  describe('the word on a recommended field', () => {
    const recommended = <T extends SingleFieldComponent | MultiFieldComponent>(field: T): T => {
      field.valueInfo.recommendedValue = true;
      return field;
    };

    it('appears on a single and on a repeating field the template recommends an answer to', () => {
      for (const field of [recommended(singleField(InputType.text)), recommended(multiField(InputType.text))]) {
        const header = makeHeader();
        header.componentToRender = field;
        expect(header.shouldRenderRecommendedMark).toBe(true);
        expect(header.shouldRenderRequiredMark).toBe(false);
      }
    });

    it('gives way to the required mark, and comes off when the header is given an optional field', () => {
      const header = makeHeader();
      header.componentToRender = recommended(singleField(InputType.text, true));
      expect(header.shouldRenderRequiredMark).toBe(true);
      expect(header.shouldRenderRecommendedMark).toBe(false);

      header.componentToRender = recommended(singleField(InputType.text));
      expect(header.shouldRenderRecommendedMark).toBe(true);
      header.componentToRender = singleField(InputType.text);
      expect(header.shouldRenderRecommendedMark).toBe(false);
    });
  });

  describe('the mark for the kind of value', () => {
    it.each([
      [InputType.text, 'field-text'],
      [InputType.textarea, 'field-paragraph'],
      [InputType.numeric, 'field-number'],
      [InputType.email, 'field-email'],
      [InputType.link, 'field-link'],
      [InputType.phoneNumber, 'field-phone'],
      [InputType.list, 'field-list'],
      [InputType.checkbox, 'field-checkbox'],
      [InputType.radio, 'field-radio'],
      [InputType.boolean, 'field-boolean'],
      [InputType.duration, 'field-duration'],
      [InputType.temporal, 'field-date'],
      [InputType.attributeValue, 'field-attribute-value'],
      [InputType.controlled, 'field-controlled'],
    ])('marks a %s field with %s', (inputType, icon) => {
      const header = makeHeader();

      header.componentToRender = singleField(inputType);

      expect(header.fieldTypeIcon).toBe(icon);
    });

    it('falls back to a generic mark for a type it has no icon for', () => {
      const header = makeHeader();

      header.componentToRender = singleField('something-new');

      expect(header.fieldTypeIcon).toBe('artifact-field');
    });

    it('names a controlled field as the one that draws on an ontology', () => {
      const header = makeHeader();

      header.componentToRender = singleField(InputType.controlled);

      expect(header.isOntologyField).toBe(true);
    });

    it('stops naming it when the header moves to another field', () => {
      const header = makeHeader();
      header.componentToRender = singleField(InputType.controlled);

      header.componentToRender = singleField(InputType.text);

      expect(header.isOntologyField).toBe(false);
    });
  });

  describe('authority meanings', () => {
    it.each([
      [InputType.orcid, 'authority-person'],
      [InputType.ror, 'authority-organization'],
      [InputType.pfas, 'authority-chemical'],
      [InputType.pmid, 'authority-publication'],
      [InputType.rrid, 'authority-resource'],
      [InputType.nihGrant, 'authority-grant'],
      [InputType.doi, 'authority-doi'],
    ])('uses the shared meaning for %s', (inputType, icon) => {
      const header = makeHeader();
      header.componentToRender = singleField(inputType);
      expect(header.fieldTypeIcon).toBe(icon);
      header.componentToRender = singleField(InputType.text);
      expect(header.fieldTypeIcon).toBe('field-text');
    });
  });

  describe('which components carry a specification', () => {
    it('describes a field', () => {
      const header = makeHeader();
      const field = singleField(InputType.text);

      header.componentToRender = field;

      expect(header.fieldToDescribe).toBe(field);
    });

    it('describes a repeating field', () => {
      const header = makeHeader();
      const field = multiField(InputType.text);

      header.componentToRender = field;

      expect(header.fieldToDescribe).toBe(field);
    });

    it.each([
      ['an element', () => new SingleElementComponent()],
      ['a repeating element', () => new MultiElementComponent()],
      ['a template', () => new CedarTemplate()],
      ['a static field', () => new StaticFieldComponent()],
    ])('describes no value for %s, which constrains none', (_name, make) => {
      const header = makeHeader();

      header.componentToRender = make();

      expect(header.fieldToDescribe).toBeNull();
      expect(header.fieldTypeIcon).toBeNull();
    });
  });

  describe('the occurrence pager it makes room for', () => {
    it('carries the repeating component that pages', () => {
      const header = makeHeader();
      const field = multiField(InputType.text);

      header.componentToRender = field;

      expect(header.multiComponent).toBe(field);
    });

    it('carries a repeating element too', () => {
      const header = makeHeader();
      const element = new MultiElementComponent();

      header.componentToRender = element;

      expect(header.multiComponent).toBe(element);
    });

    it('carries none for a component that does not page', () => {
      const header = makeHeader();
      header.componentToRender = multiField(InputType.text);

      header.componentToRender = singleField(InputType.text);

      expect(header.multiComponent).toBeNull();
    });
  });

  describe('the language of the label', () => {
    const headerIn = (uiLanguage: string): CedarComponentHeaderComponent =>
      new CedarComponentHeaderComponent(
        new ComponentDataService(),
        null,
        { currentLang: () => uiLanguage } as unknown as TranslateService,
        new GlobalSettingsContextService(),
      );

    it("is the template's where it declares one, and CEE's own text inside the label states CEE's", () => {
      const header = headerIn('hu');
      const field = singleField(InputType.text, true);
      field.labelInfo.language = 'fr';

      header.componentToRender = field;

      expect(header.textLanguage).toBe('fr');
      expect(header.uiLanguageMark).toBe('hu');
    });

    it('is not stated where the template declares none', () => {
      const header = headerIn('hu');

      header.componentToRender = singleField(InputType.text, true);

      expect(header.textLanguage).toBeNull();
      expect(header.uiLanguageMark).toBeNull();
    });
  });
});
