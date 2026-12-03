/**
 * When a list of suggestions stops belonging to the place it was fetched for.
 *
 * A suggestion list belongs to one field at one occurrence of everything above it. A
 * list kept across a move to another occurrence would offer one entry's suggestions
 * for another entry's value.
 */
import { describe, expect, it } from 'vitest';
import { LookupContext } from '@cee/util/lookup-context';
import { FIELD_KINDS } from '../src/axes';
import { buildTemplate } from '../src/generate';
import { CeeDriver } from '../src/driver';

const TEXT = FIELD_KINDS.find((kind) => kind.key === 'text')!;

const repeated = () =>
  new CeeDriver(
    buildTemplate({
      name: 'lookup_context',
      elements: [{ name: 'el', cardinality: 'multi', minItems: 2, children: [{ kind: TEXT, name: 'f' }] }],
      children: [{ kind: TEXT, name: 'other' }],
    }),
  );

describe('a suggestion list', () => {
  it('belongs to a new place the first time it is asked, and to the same place after', () => {
    const driver = repeated();
    const lookup = new LookupContext();
    const field = driver.findOrThrow(['_el', '_f']);
    expect(lookup.changed(driver.handlerContext, field)).toBe(true);
    expect(lookup.changed(driver.handlerContext, field)).toBe(false);
  });

  it('changes place with the occurrence of the element above the field', () => {
    const driver = repeated();
    const lookup = new LookupContext();
    const field = driver.findOrThrow(['_el', '_f']);
    lookup.changed(driver.handlerContext, field);
    driver.handlerContext.setCurrentIndex(driver.findOrThrow(['_el']), 1);
    expect(lookup.changed(driver.handlerContext, field)).toBe(true);
    expect(lookup.changed(driver.handlerContext, field)).toBe(false);
  });

  it('changes place with the field and with the form', () => {
    const driver = repeated();
    const lookup = new LookupContext();
    lookup.changed(driver.handlerContext, driver.findOrThrow(['_el', '_f']));
    expect(lookup.changed(driver.handlerContext, driver.findOrThrow(['_other']))).toBe(true);
    expect(lookup.changed(repeated().handlerContext, driver.findOrThrow(['_other']))).toBe(true);
    expect(lookup.changed(undefined, undefined)).toBe(true);
    expect(lookup.changed(undefined, undefined)).toBe(false);
  });
});
