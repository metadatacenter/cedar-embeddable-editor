import { CedarTemplate } from '../models/template/cedar-template.model';
import { HandlerContext } from '../util/handler-context';

/**
 * Turns a CEDAR template (JSON or YAML) into CEE's component tree.
 *
 * Everything a parser is responsible for is derivable from the template alone:
 * which children exist, in what order, of what type, with what constraints and
 * cardinality. Two implementations exist — `ModelLibraryTemplateParser` for JSON
 * and `YamlTemplateParser` for YAML — both backed by the CEDAR Model TypeScript
 * Library, producing identical trees (`format-independence.spec.ts`).
 *
 * Deliberately *not* a parser's job: anything that depends on the surrounding
 * runtime rather than on the template. Page breaks are a property of the rendered
 * form and stay in `TemplateRepresentationFactory`, applied identically whichever
 * parser produced the tree.
 */
export interface TemplateParser {
  /**
   * Populate `template` from `templateJson`: children (recursively), their
   * names, paths, and info objects, and the template's own labels.
   *
   * Children marked `_ui.hidden` are kept and flagged (`hiddenInTemplate`/`hidden`)
   * so instance building still allocates slots for them while rendering skips them.
   *
   * A malformed template is reported through
   * `handlerContext.messageHandlerService` and otherwise skipped. Parsing must
   * not throw: CEE renders whatever it can, and a template it cannot fully
   * read is still better than a blank screen.
   */
  parse(templateJson: object, template: CedarTemplate, handlerContext: HandlerContext): void;
}
