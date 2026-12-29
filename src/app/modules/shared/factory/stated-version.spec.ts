import { CedarWriters, TemplateBuilder, YamlSourcePolicy, type JsonNode } from 'cedar-model-typescript-library';
import { describe, expect, it } from 'vitest';
import { CedarTemplate } from '../models/template/cedar-template.model';
import { HandlerContext } from '../util/handler-context';
import { selectTemplateParser } from './select-template-parser';

const template = new TemplateBuilder()
  .withAtId('https://repo.metadatacenter.org/templates/version-test')
  .withSchemaName('Tide Log')
  .withVersion('1.2.0')
  .withStatus('bibo:published')
  .build();

const FORMS = [
  ['JSON', CedarWriters.json().getStrict().getTemplateWriter().getAsJsonNode(template), 'pav:version', 'bibo:status'],
  [
    'YAML',
    YamlSourcePolicy.parse(CedarWriters.yaml().getStrict().getTemplateWriter().getAsYamlString(template)),
    'version',
    'status',
  ],
] as const;

function shown(source: JsonNode): { version: string | null; status: string | null } {
  const opened = new CedarTemplate();
  const messageHandlerService = { error: () => undefined, trace: () => undefined, warn: () => undefined };
  selectTemplateParser(source).parse(source, opened, { messageHandlerService } as unknown as HandlerContext);
  // The model has both either way, so the document is what decides.
  expect(opened.parsed?.pav_version.getValue()).toBeTruthy();
  return { version: opened.version, status: opened.status };
}

describe.each(FORMS)('the version and status of a %s template', (_form, source, version, status) => {
  const without = (...keys: string[]): JsonNode =>
    Object.fromEntries(Object.entries(source).filter(([key]) => !keys.includes(key)));

  it('are the ones it states', () => {
    expect(shown(source)).toEqual({ version: '1.2.0', status: 'published' });
  });

  it('are none where it states none, whatever the model fills in', () => {
    expect(shown(without(version, status))).toEqual({ version: null, status: null });
    expect(shown(without(version))).toEqual({ version: null, status: 'published' });
    expect(shown(without(status))).toEqual({ version: '1.2.0', status: null });
  });
});
