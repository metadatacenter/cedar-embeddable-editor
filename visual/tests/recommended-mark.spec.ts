import type { Page } from '@playwright/test';
import { expect, test } from './support/test';
import { hermetic, open } from './support/host';

const NAME = 'Participant identifier';

/** The first text field of the input-type form, recommended and named, in an editor of this width. */
async function openRecommended(page: Page, { width = 600, preset = '', flags = '', repeated = false } = {}) {
  await hermetic(page);
  await open(page, '01-input-types', preset || undefined, undefined, undefined, flags);
  await page.evaluate(
    async ({ width, name, repeated }) => {
      const template = await (await fetch('./fixtures/01-input-types.json')).json();
      const text = template.properties._text;
      text._valueConstraints.requiredValue = false;
      text._valueConstraints.recommendedValue = true;
      template._ui.propertyLabels._text = name;
      if (repeated) template.properties._text = { type: 'array', minItems: 1, maxItems: 3, items: text };
      const editor = document.querySelector('cedar-embeddable-editor')!;
      editor.style.display = 'block';
      editor.style.width = `${width}px`;
      editor.templateObject = template;
    },
    { width, name: NAME, repeated },
  );
  const header = page.locator('app-cedar-component-header').filter({ hasText: NAME }).first();
  await expect(header.locator('.recommended-mark')).toBeVisible();
  return header;
}

for (const [preset, word] of [
  ['', 'recommended'],
  ['hu', 'ajánlott'],
] as const) {
  test(`a recommended field says "${word}" after its name and carries no asterisk`, async ({ page }) => {
    const header = await openRecommended(page, { preset });
    await expect(header.locator('.recommended-mark')).toHaveText(word);
    await expect(header.locator('.required-mark')).toHaveCount(0);
    // The word stands beside the name and is not part of it, so the box keeps its own name.
    await expect(page.getByRole('textbox', { name: NAME, exact: true })).toHaveCount(1);
  });
}

test('an empty recommended field gives no warning once it is left', async ({ page }) => {
  await openRecommended(page);
  const box = page.getByRole('textbox', { name: NAME, exact: true });
  await box.fill('x');
  await box.fill('');
  await box.blur();
  await expect(box).toHaveAttribute('aria-invalid', 'false');
});

for (const flags of ['', '&f=wrapFieldNames,readOnlyMode'])
  for (const repeated of [false, true])
    test(`the word stays inside a narrow header (${flags || 'editing'}, repeated=${repeated})`, async ({ page }) => {
      const header = await openRecommended(page, { width: 260, flags, repeated });
      const box = (await header.boundingBox())!;
      const word = (await header.locator('.recommended-mark').boundingBox())!;
      expect(word.x).toBeGreaterThanOrEqual(box.x);
      expect(word.x + word.width).toBeLessThanOrEqual(box.x + box.width + 1);
      expect(await header.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    });
