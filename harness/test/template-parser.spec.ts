/**
 * What `ModelLibraryTemplateParser` takes from a template, and what it refuses.
 *
 * The field and display suites read the parsed tree for value constraints and labels. These
 * hold the rest: the text, image and video a static field shows, the type a numeric default
 * keeps, a template with no properties object, and the trace that records where a template
 * departs from the CEDAR blueprint without stopping the form.
 */
import { describe, expect, it } from 'vitest';
import { ModelLibraryTemplateParser } from '@cee/factory/model-library-template-parser';
import { CedarTemplate } from '@cee/models/template/cedar-template.model';
import type { HandlerContext } from '@cee/util/handler-context';
import { FIELD_KINDS, FieldKind } from '../src/axes';
import { buildTemplate } from '../src/generate';
import { CeeDriver } from '../src/driver';
import { Reader, templateJson } from '@cee/util/carried-answers.testing';

const kind = (inputType: string, configure: (builder: never) => unknown): FieldKind => ({
  ...FIELD_KINDS.find((k) => k.inputType === inputType)!,
  configure: configure as FieldKind['configure'],
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const childNamed = (driver: CeeDriver, name: string): any =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (driver.representation?.children ?? []).find((c: any) => c.name === name);

describe('what a static field shows', () => {
  const driver = () =>
    new CeeDriver(
      buildTemplate({
        name: 'statics',
        children: [
          {
            kind: kind('youtube', (b: { withVideoId(id: string): unknown }) => b.withVideoId('dQw4w9WgXcQ')),
            name: 'video',
          },
          {
            kind: kind('image', (b: { withContent(c: string): unknown }) => b.withContent('https://example.org/a.png')),
            name: 'picture',
          },
          {
            kind: kind('richtext', (b: { withContent(c: string): unknown }) => b.withContent('<p>Read this</p>')),
            name: 'note',
          },
          { kind: FIELD_KINDS.find((k) => k.inputType === 'section-break')!, name: 'break' },
        ],
      }),
      { templateParser: new ModelLibraryTemplateParser() },
    );

  it('takes a video’s identifier as its content', () => {
    expect(childNamed(driver(), '_video').contentInfo.content).toBe('dQw4w9WgXcQ');
  });

  it('takes an image’s address as its content', () => {
    expect(childNamed(driver(), '_picture').contentInfo.content).toBe('https://example.org/a.png');
  });

  it('takes rich text as its content', () => {
    expect(childNamed(driver(), '_note').contentInfo.content).toBe('<p>Read this</p>');
  });

  it('gives a section break no content', () => {
    expect(childNamed(driver(), '_break').contentInfo.content).toBe('');
  });

  it('labels each static field with its name', () => {
    const parsed = driver();
    expect(['_video', '_picture', '_note'].map((name) => childNamed(parsed, name).labelInfo.label)).toEqual([
      'youtube schema name',
      'image schema name',
      'richText schema name',
    ]);
  });
});

describe('a numeric default', () => {
  const parsed = () =>
    new Reader().open(
      templateJson([
        { kind: 'numeric', key: 'count', default: 7 },
        { kind: 'numeric', key: 'none' },
      ]),
    ).coordinator.state.dataContext.templateRepresentation as CedarTemplate;

  it('stays a number', () => {
    expect(parsed().getChildByName('count')).toMatchObject({ valueInfo: { defaultValue: 7 } });
  });

  it('is absent where the template declares none', () => {
    expect(parsed().getChildByName('none')).toMatchObject({ valueInfo: { defaultValue: null } });
  });
});

describe('a template the parser reads', () => {
  const traced: string[] = [];
  const errors: string[] = [];
  const context = {
    messageHandlerService: {
      trace: (label: string) => traced.push(label),
      error: (label: string) => errors.push(label),
    },
  } as unknown as HandlerContext;

  it('refuses one whose properties are not an object', () => {
    for (const properties of ['text', [], null]) {
      const json = { ...templateJson([{ kind: 'text', key: 'title' }]), properties };
      expect(() => new ModelLibraryTemplateParser().parse(json, new CedarTemplate(), context)).toThrow(
        'A JSON template must have a properties object.',
      );
    }
  });

  it('traces a departure from the blueprint and still reads the template', () => {
    traced.length = 0;
    errors.length = 0;
    const json = templateJson([{ kind: 'text', key: 'title' }]) as Record<string, unknown>;
    delete json['$schema'];
    const template = new CedarTemplate();

    new ModelLibraryTemplateParser().parse(json, template, context);

    expect(template.getChildByName('title')).not.toBeNull();
    expect(traced.some((label) => label.startsWith('Template departs from the CEDAR blueprint'))).toBe(true);
    expect(errors).toEqual([]);
  });
});
