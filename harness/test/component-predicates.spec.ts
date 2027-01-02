/**
 * The two questions the rest of the domain layer asks about a component.
 *
 * `ComponentTypeHandler` answers whether a component repeats. `OccurrenceSelectors` answers which
 * occurrence of a multi component to act on.
 */
import { describe, expect, it } from 'vitest';
import { CeeDriver } from '../src/driver';
import { buildTemplate } from '../src/generate';
import { FIELD_KINDS } from '../src/axes';
import { ComponentTypeHandler } from '@cee/handler/component-type.handler';
import { OccurrenceSelectors } from '@cee/handler/occurrence-selector';

const kind = (inputType: string) => FIELD_KINDS.find((k) => k.inputType === inputType)!;

/** One of everything the predicates discriminate between. */
const mixedTemplate = () =>
  buildTemplate({
    name: 'predicates',
    children: [
      { kind: kind('textfield'), name: 'single' },
      { kind: kind('textfield'), name: 'repeated', cardinality: 'multi' },
      { kind: kind('image'), name: 'picture' },
    ],
    elements: [
      { name: 'group', children: [{ kind: kind('textfield'), name: 'inside' }] },
      { name: 'groups', cardinality: 'multi', children: [{ kind: kind('textfield'), name: 'within' }] },
    ],
  });

describe('whether a component repeats', () => {
  const driver = new CeeDriver(mixedTemplate());
  const at = (path: string[]) => driver.findOrThrow(path);

  it('counts both repeated kinds as multi and neither single one', () => {
    expect(ComponentTypeHandler.isMulti(at(['_repeated']))).toBe(true);
    expect(ComponentTypeHandler.isMulti(at(['_groups']))).toBe(true);
    expect(ComponentTypeHandler.isMulti(at(['_single']))).toBe(false);
    expect(ComponentTypeHandler.isMulti(at(['_group']))).toBe(false);
    expect(ComponentTypeHandler.isMulti(at(['_picture']))).toBe(false);
  });
});

describe('which occurrence to act on', () => {
  it('follows the cursor of the component the user is looking at', () => {
    const driver = new CeeDriver(mixedTemplate());
    const groups = driver.findOrThrow(['_groups']);
    const selector = OccurrenceSelectors.fromCursor(driver.handlerContext.multiInstanceObjectService);

    expect(selector(groups)).toBe(0);

    driver.handlerContext.addMultiInstance(groups);

    expect(OccurrenceSelectors.fromCursor(driver.handlerContext.multiInstanceObjectService)(groups)).toBe(1);
  });

  /**
   * Cursors are held per path, so a component at a path this form does not have
   * has no cursor to read. Answering `null` is what lets a caller fall back
   * rather than resolve against an index that means nothing here.
   */
  it('answers null for a component at a path this form does not have', () => {
    const mine = new CeeDriver(mixedTemplate());
    const other = new CeeDriver(
      buildTemplate({
        name: 'elsewhere',
        elements: [{ name: 'absent', cardinality: 'multi', children: [{ kind: kind('textfield'), name: 'within' }] }],
      }),
    );
    const selector = OccurrenceSelectors.fromCursor(mine.handlerContext.multiInstanceObjectService);

    expect(selector(other.findOrThrow(['_absent']))).toBeNull();
  });
});
