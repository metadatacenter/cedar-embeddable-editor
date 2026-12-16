import { expect, test } from './support/test';
import { BUNDLE_VERSION, open } from './support/host';

test('Duration boxes write one typed value and preserve unrelated inexact answers', async ({ page }) => {
  await open(page, 'duration');
  const widgets = page.locator('app-cedar-input-duration');
  await expect(widgets).toHaveCount(5);
  const read = () => page.evaluate(() => document.querySelector('cedar-embeddable-editor')!.currentMetadata);
  const procedure = widgets.nth(0);
  const minutes = widgets.nth(1);
  const offset = widgets.nth(2);
  for (const [index, expected] of [
    'day hour minute',
    'minute',
    'year month day hour minute second',
    'hour minute',
    'year month day hour minute',
  ].entries()) {
    const widget = widgets.nth(index);
    expect(
      await widget
        .locator('[data-unit]')
        .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-unit')).join(' ')),
    ).toBe(expected);
    await expect(widget.locator('select,mat-select')).toHaveCount(0);
    expect(await widget.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  }
  const day = procedure.getByRole('textbox', { name: /Days/ });
  await day.fill('1');
  await day.press('Tab');
  await expect(procedure.locator('[data-unit=hour]')).toBeFocused();
  await page.keyboard.type('2');
  await procedure.locator('[data-unit=minute]').fill('30');
  await expect.poll(async () => (await read())._procedure).toEqual({ '@type': 'xsd:duration', '@value': 'P1DT2H30M' });
  await offset.getByRole('checkbox').check();
  await offset.locator('[data-unit=second]').fill('0.250000000000000001');
  await expect
    .poll(async () => (await read())._offset)
    .toEqual({ '@type': 'xsd:duration', '@value': '-PT0.250000000000000001S' });
  for (const literal of ['PT1H30M', 'PT30S']) {
    // CEE accepts one instance per element. Reopen the edited record on a fresh host.
    const instance = { ...(await read()), _elapsed: { '@type': 'xsd:duration', '@value': literal } };
    await page.route('**/fixtures/reopened.json', (route) => route.fulfill({ json: instance }), { times: 1 });
    await open(page, 'duration', undefined, 'reopened', 'template-first');
    expect((await read())._elapsed).toEqual(instance._elapsed);
    await expect(day).toHaveValue(literal === 'PT30S' ? '2' : '1');
    await expect(minutes.locator('[data-unit]')).toHaveValue(literal === 'PT30S' ? '' : '90');
    if (literal === 'PT30S') {
      await expect(minutes.locator('bdi')).toHaveText(literal);
      await expect(minutes.locator('mat-error')).toContainText('exactly');
    }
    await day.fill(literal === 'PT30S' ? '3' : '2');
    expect((await read())._elapsed).toEqual({ '@type': 'xsd:duration', '@value': literal });
  }
  await minutes.locator('[data-unit]').fill('1');
  await expect(minutes.locator('bdi,mat-error')).toHaveCount(0);
  await expect.poll(async () => (await read())._elapsed).toEqual({ '@type': 'xsd:duration', '@value': 'PT1M' });
});

test('CEF keeps invalid fractions editable and distinguishes zero from blank', async ({ page }) => {
  await page.goto('/host.html?host=field&t=duration&p=_offset&b=' + BUNDLE_VERSION);
  const field = page.locator('cedar-embeddable-field');
  const value = () => page.evaluate(() => document.querySelector('cedar-embeddable-field')!.currentValue);
  for (const unit of ['year', 'month', 'day', 'hour', 'minute']) {
    const box = field.locator('[data-unit=' + unit + ']');
    await box.fill('1.5');
    await expect(field.locator('mat-error')).toContainText('whole');
    await expect(box).toHaveValue('1.5');
    await box.fill('');
  }
  const seconds = field.locator('[data-unit=second]');
  await seconds.fill('0');
  await expect.poll(value).toEqual({ kind: 'duration', value: 'PT0S' });
  await seconds.fill('');
  await expect.poll(value).toEqual({ kind: 'none' });
});
