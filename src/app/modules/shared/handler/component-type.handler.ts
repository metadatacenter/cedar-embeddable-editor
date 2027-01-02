import { CedarComponent } from '../models/component/cedar-component.model';
import { MultiFieldComponent } from '../models/field/multi-field-component.model';
import { MultiElementComponent } from '../models/element/multi-element-component.model';

export class ComponentTypeHandler {
  static isMulti(component: CedarComponent): boolean {
    return component instanceof MultiFieldComponent || component instanceof MultiElementComponent;
  }
}
