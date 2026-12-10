/**
 * Whether `_ui._size` reaches CEE's `contentInfo` for both sizeable static
 * field kinds (`youtube` and `image`), from template JSON through the model
 * library's reader.
 *
 * Renderer fallback rules when a size is absent are tested beside the
 * components: a video falls back to a default because an `iframe` collapses
 * without one, while an image keeps its natural dimensions.
 */
import { describe, expect, it } from 'vitest';
import { CeeDriver } from '../src/driver';
import { buildTemplate } from '../src/generate';
import { FIELD_KINDS } from '../src/axes';

const kind = (inputType: string) => FIELD_KINDS.find((k) => k.inputType === inputType)!;
import { ModelLibraryTemplateParser } from '@cee/factory/model-library-template-parser';

/** A template holding one static field of each sizeable kind, both declaring a size. */
const templateWithSizedStatics = () =>
  buildTemplate({
    name: 'size probe',
    children: [
      { kind: kind('youtube'), name: 'video', size: { width: 400, height: 300 } },
      { kind: kind('image'), name: 'picture', size: { width: 300, height: 200 } },
    ],
  });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const childNamed = (driver: CeeDriver, name: string): any =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (driver.representation?.children ?? []).find((c: any) => c.name === name);

const parse = () => new CeeDriver(templateWithSizedStatics(), { templateParser: new ModelLibraryTemplateParser() });

describe('a size a template asks for', () => {
  it('reaches a video field', () => {
    const video = childNamed(parse(), '_video');
    expect(video, 'the probe template did not produce a video child').toBeTruthy();
    expect({ width: video.contentInfo.width, height: video.contentInfo.height }).toEqual({ width: 400, height: 300 });
  });

  it('reaches an image field', () => {
    const picture = childNamed(parse(), '_picture');
    expect(picture, 'the probe template did not produce an image child').toBeTruthy();
    expect({ width: picture.contentInfo.width, height: picture.contentInfo.height }).toEqual({
      width: 300,
      height: 200,
    });
  });
});
