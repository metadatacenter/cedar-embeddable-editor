import { JsonSourcePolicy, Template } from 'cedar-model-typescript-library';
import { getStrictJsonWriters, getStrictYamlWriters } from './cedar-writers-cache';
import { CedarTemplate } from '../models/template/cedar-template.model';
import { DOWNLOAD_ITEMS, DownloadItemId, isInstanceDownload } from '../models/ui/download-item.model';
import { DataContext } from './data-context';
import { defaultInstanceName } from './default-instance-name';
import { InstanceSerializer } from './instance-serializer';
import { toNQuads, toTurtle } from './rdf-export';

/**
 * What each download contains, and what it is called.
 *
 * Plain functions over a `DataContext` rather than getters on a component,
 * because this is the part worth testing and none of it needs a framework: the
 * harness can ask what a download holds without rendering anything. That is what
 * kept the equivalent assertions honest when these were panels — one test proved
 * the instance download is a CEDAR document rather than CEE's working tree, and
 * it can still prove it here.
 */

/** The template as the library parsed it, or null before one has been set. */
const templateModel = (dataContext: DataContext): Template | null => {
  const representation = dataContext.templateRepresentation;
  return representation instanceof CedarTemplate ? representation.parsed : null;
};

/** Two-space JSON, matching what the panels printed through the `json` pipe. */
const asJson = (value: unknown): string => JsonSourcePolicy.stringify(value ?? null, 2);

/**
 * The bytes of one download.
 *
 * The instance is written by the model library rather than taken from CEE's
 * working tree. The panel this replaces once printed `instanceExtractData`
 * straight out, which is a *model*, so what a developer saw was `_values` and
 * `_iris` — CEE's internals offered as their metadata.
 *
 * Asynchronous because the JSON-LD processor that produces the RDF downloads is;
 * the other downloads resolve at once.
 */
export const downloadContentFor = async (
  id: DownloadItemId,
  dataContext: DataContext,
  formattedQualityReport?: unknown,
): Promise<string> => {
  const template = templateModel(dataContext);
  switch (id) {
    case 'instance':
      return asJson(InstanceSerializer.toJson(dataContext.instanceFullData, template));
    case 'instanceYaml':
      return InstanceSerializer.toYaml(dataContext.instanceFullData, template);
    case 'instanceYamlCompact':
      return InstanceSerializer.toYaml(dataContext.instanceFullData, template, true);
    case 'instanceTurtle':
      return toTurtle(
        InstanceSerializer.toJson(dataContext.instanceFullData, template),
        template ? getStrictJsonWriters().getTemplateWriter().getAsJsonNode(template) : undefined,
      );
    case 'instanceNQuads':
      return toNQuads(
        InstanceSerializer.toJson(dataContext.instanceFullData, template),
        template ? getStrictJsonWriters().getTemplateWriter().getAsJsonNode(template) : undefined,
      );
    case 'templateSource':
      return asJson(
        template && !(dataContext.templateInput && 'properties' in dataContext.templateInput)
          ? getStrictJsonWriters().getTemplateWriter().getAsJsonNode(template)
          : dataContext.templateInput,
      );
    case 'templateYaml':
      return template === null ? '' : getStrictYamlWriters().getTemplateWriter().getAsYamlString(template);
    case 'templateYamlCompact':
      return template === null ? '' : getStrictYamlWriters().getTemplateWriter().getAsYamlString(template, true);
    case 'dataQuality':
      return asJson(formattedQualityReport ?? dataContext.dataQualityReport);
  }
};

/**
 * A file name built from the artifact rather than fixed.
 *
 * `SampleLoaded-instance.yaml` tells a developer with several forms open which
 * one they just saved; `instance.yaml` does not, and a second download would land
 * as `instance (1).yaml`. A file that holds the metadata takes the metadata's own
 * name, since everything filled in from one form shares the form's. Falls back to
 * `cedar` when the template has no name, which the model allows.
 */
export const downloadFilenameFor = (id: DownloadItemId, dataContext: DataContext): string => {
  const item = DOWNLOAD_ITEMS.find((candidate) => candidate.id === id);
  if (item === undefined) {
    return 'cedar.json';
  }
  const templateName = nameOf(templateModel(dataContext));
  const instanceName = isInstanceDownload(id) ? nameOf(dataContext.instanceFullData) : '';
  const named = instanceName !== '' && instanceName !== defaultInstanceName(templateName);
  return `${safeStem(named ? instanceName : templateName)}-${item.suffix}.${item.extension}`;
};

const nameOf = (artifact: { readonly schema_name: string | null } | null): string =>
  artifact?.schema_name?.trim() ?? '';

/**
 * An artifact's name is authored text, and it becomes a file name here.
 *
 * Anything that is not a letter, digit, dash or underscore becomes a dash, so a
 * name carrying a slash, a quote or a control character cannot shape the path a
 * browser writes to. Letters and digits of every script stay, accents included.
 */
const safeStem = (name: string): string =>
  [
    ...name
      .normalize('NFC')
      .replace(/[^\p{L}\p{M}\p{N}_-]+/gu, '-')
      .replace(/^-+|-+$/g, ''),
  ]
    .slice(0, 80)
    .join('') || 'cedar';
