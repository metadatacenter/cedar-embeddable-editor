/**
 * What each download actually contains.
 *
 * These assertions were made against rendered panels once, in the browser suite,
 * because that was the only place the content existed. It is a plain function now,
 * so the questions worth asking — is this a CEDAR document or CEE's working tree,
 * does the YAML come from the model library — are answered here without a browser
 * and against every shape the corpus has.
 *
 * The instance one is not academic. The panel this replaces once printed
 * `instanceExtractData` straight through the `json` pipe, which is a *model*, so a
 * developer was shown `_values` and `_iris` — CEE's internals offered as their
 * metadata.
 */
import { describe, expect, it } from 'vitest';
import { downloadContentFor, downloadFilenameFor } from '@cee/util/download-content';
import {
  DOWNLOAD_ITEMS,
  DOWNLOAD_MENU_ITEMS,
  TEMPLATE_ONLY_DOWNLOAD_MENU_ITEMS,
} from '@cee/models/ui/download-item.model';
import { ModelDrafts } from 'cedar-model-typescript-library';
import { CeeDriver } from '../src/driver';
import { buildTemplate } from '../src/generate';
import { FIELD_KINDS } from '../src/axes';

const TEXT = FIELD_KINDS.find((k) => k.inputType === 'textfield')!;

const driverWithValue = (name = 'dl'): CeeDriver => {
  const driver = new CeeDriver(buildTemplate({ name, children: [{ kind: TEXT, name: 'title' }] }));
  driver.setValue(['_title'], TEXT, 'a stored value');
  return driver;
};

describe('the download menu', () => {
  it('offers the template, instance and report in reading order', () => {
    expect(DOWNLOAD_MENU_ITEMS.map((item) => item.id)).toEqual([
      'templateYaml',
      'templateYamlCompact',
      'templateSource',
      'instanceYaml',
      'instanceYamlCompact',
      'instance',
      'instanceTurtle',
      'instanceNQuads',
      'dataQuality',
    ]);
  });

  it('omits instance files when read-only CEE has only a template', () => {
    expect(TEMPLATE_ONLY_DOWNLOAD_MENU_ITEMS.map((item) => item.id)).toEqual([
      'templateYaml',
      'templateYamlCompact',
      'templateSource',
    ]);
  });
});

describe('every download produces something', () => {
  it.each(DOWNLOAD_ITEMS.map((item) => item.id))('%s is a non-empty string', async (id) => {
    const content = await downloadContentFor(id, driverWithValue().dataContext);
    expect(typeof content).toBe('string');
    expect(content.length).toBeGreaterThan(0);
  });
});

describe('the instance downloads', () => {
  it('are a CEDAR document, not CEE working tree', async () => {
    const json = await downloadContentFor('instance', driverWithValue().dataContext);

    expect(json).toContain('@context');
    expect(json).toContain('a stored value');
    expect(json, 'the model library container leaked into the download').not.toContain('dataContainer');
    expect(json, "CEE's own value model leaked into the download").not.toContain('_values');
    expect(json, "CEE's own IRI model leaked into the download").not.toContain('_iris');
  });

  it('read as YAML rather than as JSON when the YAML entry is chosen', async () => {
    const yaml = await downloadContentFor('instanceYaml', driverWithValue().dataContext);

    expect(yaml).toContain('a stored value');
    expect(yaml, 'a YAML download must not be a JSON object').not.toMatch(/^\s*\{/);
    expect(yaml).not.toContain('dataContainer');
  });

  it('offers the model library compact YAML form as a separate download', async () => {
    const yaml = await downloadContentFor('instanceYamlCompact', driverWithValue().dataContext);

    expect(yaml).toContain('a stored value');
    expect(yaml, 'a YAML download must not be a JSON object').not.toMatch(/^\s*\{/);
    expect(yaml).not.toContain('dataContainer');
  });
});

describe('the template YAML downloads', () => {
  it('offers the model library compact form as a distinct, smaller document', async () => {
    const context = driverWithValue().dataContext;
    const full = await downloadContentFor('templateYaml', context);
    const compact = await downloadContentFor('templateYamlCompact', context);

    expect(compact.length).toBeLessThan(full.length);
    expect(full).toContain('modelVersion:');
    expect(full).toContain('id: "https://repo.metadatacenter.org/template-fields/');
    expect(compact).not.toContain('modelVersion:');
    expect(compact).toContain('id: "https://repo.metadatacenter.org/templates/');
    expect(compact).not.toContain('id: "https://repo.metadatacenter.org/template-fields/');
    expect(compact).toContain('children:');
  });
});

describe('the file name', () => {
  it('is built from the template name, so two forms do not collide', () => {
    expect(downloadFilenameFor('instanceYaml', driverWithValue().dataContext)).toBe('dl-instance.yaml');
    expect(downloadFilenameFor('instanceYamlCompact', driverWithValue().dataContext)).toBe('dl-instance-compact.yaml');
    expect(downloadFilenameFor('templateSource', driverWithValue().dataContext)).toBe('dl-template.json');
    expect(downloadFilenameFor('templateYamlCompact', driverWithValue().dataContext)).toBe('dl-template-compact.yaml');
  });

  it('takes the metadata name for the files that hold the metadata', () => {
    const { dataContext } = driverWithValue('Tide gauge');
    ModelDrafts.assign(dataContext.instanceFullData!, { schema_name: 'Harbour station, June' });

    expect(downloadFilenameFor('instanceYaml', dataContext)).toBe('Harbour-station-June-instance.yaml');
    expect(downloadFilenameFor('dataQuality', dataContext)).toBe('Harbour-station-June-data-quality.json');
    expect(downloadFilenameFor('templateYaml', dataContext)).toBe('Tide-gauge-template.yaml');
  });

  it('keeps the template name while the metadata has only the name CEE gave it', () => {
    const { dataContext } = driverWithValue('Tide gauge');

    expect(dataContext.instanceFullData?.schema_name).toBe('Tide gauge metadata');
    expect(downloadFilenameFor('instance', dataContext)).toBe('Tide-gauge-instance.json');
    ModelDrafts.assign(dataContext.instanceFullData!, { schema_name: ' ' });
    expect(downloadFilenameFor('instance', dataContext)).toBe('Tide-gauge-instance.json');
  });

  it('keeps the letters of every script, with their accents', () => {
    const named = (name: string): string => downloadFilenameFor('templateYaml', driverWithValue(name).dataContext);

    expect(named('Vízállás – Öböl')).toBe('Vízállás-Öböl-template.yaml');
    expect(named('Víz')).toBe('Víz-template.yaml');
    expect(named('潮位 観測')).toBe('潮位-観測-template.yaml');
    expect(named('🌊')).toBe('cedar-template.yaml');
    expect(named('𝒜'.repeat(100))).toBe(`${'𝒜'.repeat(80)}-template.yaml`);
  });

  /**
   * A template's name is authored text and becomes a file name here, so a name
   * carrying a slash or a quote must not shape the path a browser writes to.
   */
  it('reduces an authored name to safe characters', () => {
    const filename = downloadFilenameFor('instance', driverWithValue('a/b "c" ../etc').dataContext);

    expect(filename).not.toContain('/');
    expect(filename).not.toContain('"');
    expect(filename).not.toContain('..');
    expect(filename.endsWith('-instance.json')).toBe(true);
  });
});
