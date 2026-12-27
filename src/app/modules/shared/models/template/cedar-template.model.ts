import { JsonNode, Template } from 'cedar-model-typescript-library';
import { TemplateComponent } from './template-component.model';
import { AbstractElementComponent } from '../element/abstract-element-component.model';
import { CedarComponent } from '../component/cedar-component.model';
import { DataObjectUtil } from '../../util/data-object-util';

export class CedarTemplate extends AbstractElementComponent implements TemplateComponent {
  override className = 'CedarTemplate';
  /** No pages until the parser finds the breaks, which `hasPageBreaks` reads as none. */
  pageBreakChildren: Array<CedarComponent[]> = [];

  /**
   * The template's own IRI, which every instance of it has to name.
   *
   * An instance without `schema:isBasedOn` does not say what it is an instance
   * of, so nothing downstream can validate it, render it, or find its template
   * again. The Java artifact library treats it as mandatory — a non-optional
   * URI, checked on construction — and CEE was not writing it at all.
   *
   * Supplied by the parser, like the `@context` block, because it is a property
   * of the template rather than of the form.
   */
  isBasedOn: string | null = null;

  /**
   * The version and the lifecycle status the document states, or null for one it leaves out.
   *
   * `parsed` has both either way: the library reads a missing version as 0.0.1 and a missing status
   * as draft. Shown to a reader, those would be claims the document does not make.
   */
  version: string | null = null;
  status: string | null = null;

  /**
   * The template as the model library parsed it, kept rather than discarded.
   *
   * Both parsers produce one and threw it away, having copied what the form
   * needs out of it. What is left in it is what an *instance* needs: the
   * property IRI of every child, the full child list, and their order — which
   * is what `InstanceInflater` uses to complete an instance before it is
   * written. Keeping it is what lets the library answer that instead of CEE
   * assembling a `@context` from its own copy of the same facts.
   *
   * Null when a template has not been parsed yet, and for a component tree
   * built by hand in a test.
   */
  parsed: Template | null = null;

  /**
   * The JSON Schema document `parsed` was read from, as the host handed it over.
   *
   * The server judges an instance against the template as it is stored, and an
   * older template can require fewer children, or admit more keys, than the
   * model would write. The validator reads those facts from this document.
   * Null for a YAML template, which is converted before it is stored.
   */
  stored: JsonNode | null = null;

  hasPageBreaks(): boolean {
    return this.pageBreakChildren.length > 1 && !DataObjectUtil.arraysEqual(this.children, this.pageBreakChildren[0]);
  }

  isMulti(): boolean {
    return false;
  }

  isMultiPage(): boolean {
    return false;
  }
}
