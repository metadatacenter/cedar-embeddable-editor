/**
 * Descriptor for a single downloadable artifact view exposed in the download menu.
 * Adding a new download requires an entry in `DOWNLOAD_ITEMS`, its menu order in
 * `DOWNLOAD_MENU_ORDER`, and a case in `downloadContentFor`.
 */
export interface DownloadItemDescriptor {
  /** Stable across renames of the label: the menu's key, and what a test names. */
  id: DownloadItemId;
  /** Translation key for the menu entry, resolved through `translate`. */
  labelKey: string;
  /** Shared CEDAR icon name shown beside the entry. */
  icon: string;
  /** Appended to the artifact's name to make the saved file's name. */
  suffix: string;
  /** File extension, without the dot. */
  extension: 'json' | 'yaml' | 'ttl' | 'nq';
  /** What the blob is labelled as, which decides how a browser treats it. */
  mediaType: string;
}

export type DownloadItemId =
  | 'instance'
  | 'instanceYaml'
  | 'instanceYamlCompact'
  | 'instanceTurtle'
  | 'instanceNQuads'
  | 'templateSource'
  | 'templateYaml'
  | 'templateYamlCompact'
  | 'dataQuality';

const JSON_TYPE = 'application/json';
const YAML_TYPE = 'application/yaml';
const TURTLE_TYPE = 'text/turtle';
const NQUADS_TYPE = 'application/n-quads';

/**
 * Every supported download.
 *
 * This is the capability registry, not the visible menu order.
 */
export const DOWNLOAD_ITEMS: readonly DownloadItemDescriptor[] = [
  {
    id: 'instance',
    labelKey: 'Extra.JsonLD.Instance',
    icon: 'property',
    suffix: 'instance',
    extension: 'json',
    mediaType: JSON_TYPE,
  },
  {
    id: 'instanceYaml',
    labelKey: 'Extra.Yaml.Instance',
    icon: 'document',
    suffix: 'instance',
    extension: 'yaml',
    mediaType: YAML_TYPE,
  },
  {
    id: 'instanceYamlCompact',
    labelKey: 'Extra.Yaml.InstanceCompact',
    icon: 'document',
    suffix: 'instance-compact',
    extension: 'yaml',
    mediaType: YAML_TYPE,
  },
  {
    id: 'instanceTurtle',
    labelKey: 'Extra.Rdf.InstanceTurtle',
    icon: 'property',
    suffix: 'instance',
    extension: 'ttl',
    mediaType: TURTLE_TYPE,
  },
  {
    id: 'instanceNQuads',
    labelKey: 'Extra.Rdf.InstanceNQuads',
    icon: 'property',
    suffix: 'instance',
    extension: 'nq',
    mediaType: NQUADS_TYPE,
  },
  {
    id: 'templateSource',
    labelKey: 'Extra.JsonSchemaTemplate',
    icon: 'artifact-template',
    suffix: 'template',
    extension: 'json',
    mediaType: JSON_TYPE,
  },
  {
    id: 'templateYaml',
    labelKey: 'Extra.Yaml.Template',
    icon: 'document',
    suffix: 'template',
    extension: 'yaml',
    mediaType: YAML_TYPE,
  },
  {
    id: 'templateYamlCompact',
    labelKey: 'Extra.Yaml.TemplateCompact',
    icon: 'document',
    suffix: 'template-compact',
    extension: 'yaml',
    mediaType: YAML_TYPE,
  },
  {
    id: 'dataQuality',
    labelKey: 'Extra.DataQualityReport',
    icon: 'list',
    suffix: 'data-quality',
    extension: 'json',
    mediaType: JSON_TYPE,
  },
];

/**
 * What the download menu offers, in reading order. The template views come first and the instance
 * views follow, each group running YAML, compact YAML, then the JSON serialization. The instance's
 * RDF follows its JSON-LD, Turtle before N-Quads. The report comes last.
 */
const DOWNLOAD_MENU_ORDER: readonly DownloadItemId[] = [
  'templateYaml',
  'templateYamlCompact',
  'templateSource',
  'instanceYaml',
  'instanceYamlCompact',
  'instance',
  'instanceTurtle',
  'instanceNQuads',
  'dataQuality',
];

export const DOWNLOAD_MENU_ITEMS: readonly DownloadItemDescriptor[] = DOWNLOAD_MENU_ORDER.map((id) => {
  const item = DOWNLOAD_ITEMS.find((candidate) => candidate.id === id);
  if (item === undefined) {
    throw new Error(`Unknown download menu item: ${id}`);
  }
  return item;
});

const INSTANCE_ONLY_DOWNLOAD_IDS: ReadonlySet<DownloadItemId> = new Set([
  'instanceYaml',
  'instanceYamlCompact',
  'instance',
  'instanceTurtle',
  'instanceNQuads',
  'dataQuality',
]);

/** Whether a download holds the metadata, or a report on it, rather than the form it fills in. */
export const isInstanceDownload = (id: DownloadItemId): boolean => INSTANCE_ONLY_DOWNLOAD_IDS.has(id);

/** Template exports shown when read-only CEE has no instance to download or assess. */
export const TEMPLATE_ONLY_DOWNLOAD_MENU_ITEMS: readonly DownloadItemDescriptor[] = DOWNLOAD_MENU_ITEMS.filter(
  (item) => !isInstanceDownload(item.id),
);
