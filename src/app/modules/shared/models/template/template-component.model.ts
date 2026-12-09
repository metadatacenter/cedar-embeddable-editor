import { ElementComponent } from '../component/element-component.model';
import { CedarComponent } from '../component/cedar-component.model';

export interface TemplateComponent extends ElementComponent {
  pageBreakChildren: Array<CedarComponent[]>;

  hasPageBreaks(): boolean;
}
