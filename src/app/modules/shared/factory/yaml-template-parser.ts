import {
  AbstractContainerArtifact,
  CedarReaders,
  JsonNode,
  TemplateElement,
  TemplateField,
} from 'cedar-model-typescript-library';
import { getStrictJsonWriters } from '../util/cedar-writers-cache';
import { CedarTemplate } from '../models/template/cedar-template.model';
import { HandlerContext } from '../util/handler-context';
import { ModelLibraryTemplateParser } from './model-library-template-parser';
import { TemplateParser } from './template-parser';
import { withoutCheckedDefaults, restoreDeclaredDefaults } from './editable-template-defaults';

function firstUnresolvedBoundField(container: AbstractContainerArtifact): string | null {
  for (const info of container.getChildrenInfo().children) {
    const child = container.getChild(info.name);
    if (!child) continue;
    if (child instanceof TemplateElement) {
      const nested = firstUnresolvedBoundField(child);
      if (nested !== null) return nested;
    } else if (child instanceof TemplateField && child.isUnresolvedValueConstraint()) {
      return child.schema_name || info.name;
    }
  }
  return null;
}

/**
 * Build CEE's component tree from a template that arrived as YAML.
 *
 * The point of this class is how little there is of it. CEE's model of a
 * template is the CEDAR Model TypeScript Library's, and the library reads YAML
 * into the same `Template` it reads JSON into — so everything CEE does with a
 * template, from the rendered form to the instance it builds, is already
 * independent of how the template was written down. Only the first line
 * differs.
 *
 * That was not true before. CEE walked the JSON key by key against its own copy
 * of the CEDAR vocabulary, so `_ui.order`, `_valueConstraints` and the rest were
 * baked into the component tree's construction and a YAML template was simply
 * not something it could be handed.
 *
 * `format-independence.spec.ts` holds the claim to account: every one of the 37
 * corpus templates, read from JSON and from YAML, has to produce the same tree.
 */
export class YamlTemplateParser implements TemplateParser {
  parse(templateYaml: object, template: CedarTemplate, handlerContext: HandlerContext): void {
    const source = templateYaml as JsonNode;
    const read = CedarReaders.yaml().getStrict().getTemplateReader().readFromObject(withoutCheckedDefaults(source));
    const parsed = restoreDeclaredDefaults(read.template, source);
    const unresolved = firstUnresolvedBoundField(parsed);
    if (unresolved !== null) {
      throw new Error(
        `Field "${unresolved}" references an unresolved value constraint in YAML. Supply the resolved CEDAR JSON template instead.`,
      );
    }
    ModelLibraryTemplateParser.mapParsedTemplate(parsed, template);
    ModelLibraryTemplateParser.keepStatedVersion(template, source['version'], source['status']);
    try {
      template.stored = getStrictJsonWriters().getTemplateWriter().getAsJsonNode(parsed);
    } catch {
      template.stored = null;
    }
    if (!template.isBasedOn) {
      handlerContext.messageHandlerService.error(
        'The template has no @id; metadata entered here will not record which template it is based on.',
      );
    }
  }
}
