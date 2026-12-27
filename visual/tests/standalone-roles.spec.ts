import { expect, test, type Page } from './support/test';
import { open } from './support/host';

/*
 * CEE runs on pages that declare the shared tokens and on pages that do not. A page that sets a
 * shared role reaches every part of the form, and a page that sets none leaves CEE's compiled
 * values in place. The fixture host declares no `--cedar-*` property, so it is the second kind.
 */

const WARNING = 'rgb(12, 74, 110)';

const lineHeight = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((element) => getComputedStyle(element).lineHeight);

test('an ancestor warning colour reaches a warning stated at a field', async ({ page }) => {
  await open(page, '26-stored-problems', undefined, '26-stored-problems-instance');
  const warnings = page.locator('app-cedar-field-problems .cee-warning');
  await expect(warnings.first()).toBeVisible();
  await expect(warnings.first()).toHaveCSS('color', 'rgb(180, 83, 9)');

  await page.evaluate(
    (color) => document.querySelector<HTMLElement>('#frame')!.style.setProperty('--cedar-status-warning-text', color),
    WARNING,
  );
  for (const warning of await warnings.all()) await expect(warning).toHaveCSS('color', WARNING);
  // A blocking error keeps the error role.
  await expect(page.locator('app-cedar-field-problems .cee-field-problem:not(.cee-warning)').first()).toHaveCSS(
    'color',
    'rgb(180, 35, 24)',
  );
});

// The comfortable profile has no compact adapter rule to set these, so the component states them.
for (const density of ['comfortable', 'compact'] as const) {
  test(`specification boxes and term links have the shared line without page tokens (${density})`, async ({ page }) => {
    await open(page, '02-choices', 'readonly');
    const host = page.locator('cedar-embeddable-editor');
    await host.evaluate((element, value) => element.setAttribute('density', value), density);
    expect(
      await host.evaluate((el) => getComputedStyle(el).getPropertyValue('--cedar-control-line-height-default')),
    ).toBe('');
    await expect(page.locator('.cee-spec-box').first()).toBeVisible();
    expect(await lineHeight(page, '.cee-spec-box')).toBe('21px');

    await open(page, '04-controlled-terms', 'readonly', '04-controlled-terms-instance');
    await host.evaluate((element, value) => element.setAttribute('density', value), density);
    await expect(page.locator('.cee-term-link').first()).toBeVisible();
    expect(await lineHeight(page, '.cee-term-link')).toBe('21px');
  });
}

for (const [density, height] of [
  ['comfortable', 48],
  ['compact', 36],
  ['authoring', 32],
] as const) {
  test(`the decimal point is centred on its ${density} control row`, async ({ page }) => {
    await open(page, '09-temporal');
    await page
      .locator('cedar-embeddable-editor')
      .evaluate((element, value) => element.setAttribute('density', value), density);
    const field = page
      .locator('app-cedar-input-datetime')
      .filter({ has: page.locator('.cee-fraction-separator') })
      .first();
    const box = (await field.locator('.cee-fraction-field').boundingBox())!;
    expect(box.height).toBeCloseTo(height, 0);
    const middle = async (selector: string) => {
      const bounds = (await field.locator(selector).boundingBox())!;
      return bounds.y + bounds.height / 2;
    };
    expect(await middle('.cee-fraction-separator')).toBeCloseTo(await middle('.cee-time-input-shell'), 0);
  });
}
