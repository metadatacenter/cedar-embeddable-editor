import { test, expect, type Page } from './support/test';
import { open } from './support/host';

const iri = (name: string) => `https://example.org/properties/${name}`;
const text = (value: string) => ({ '@value': value });

/** Three authors with two, one and three affiliations, which the form shows one at a time. */
const AUTHORS = [
  { name: 'Amara Okafor', affiliations: ['Harbour Institute', 'Tide Survey'] },
  { name: 'Bence Kovács', affiliations: ['Lake Observatory'] },
  { name: 'Chiara Rossi', affiliations: ['Reef Centre', 'Delta Lab', 'Marine Archive'] },
];

async function serveAuthors(page: Page, authors = AUTHORS): Promise<void> {
  await page.route('**/fixtures/03-nested-multi-instance.json', async (route) => {
    const response = await page.request.get(new URL('fixtures/03-nested-multi.json', page.url()).href);
    const template = (await response.json()) as { '@id': string };
    await route.fulfill({
      json: {
        '@context': {
          schema: 'http://schema.org/',
          pav: 'http://purl.org/pav/',
          oslc: 'http://open-services.net/ns/core#',
          'schema:isBasedOn': { '@type': '@id' },
          _author: iri('author'),
        },
        '@id': 'https://repo.metadatacenter.org/template-instances/2f0f7f3e-7b0a-4a53-9a6f-3d7e5a0f0a01',
        'schema:isBasedOn': template['@id'],
        'schema:name': 'Printed authors',
        'schema:description': '',
        _author: authors.map((author) => ({
          '@context': { _name: iri('name'), _email: iri('email'), _affiliation: iri('affiliation') },
          _name: text(author.name),
          _email: text(`${author.name.split(' ')[0].toLowerCase()}@example.org`),
          _affiliation: author.affiliations.map((name) => ({
            '@context': { _name: iri('affiliation-name') },
            _name: text(name),
          })),
        })),
      },
    });
  });
}

const beforePrint = async (page: Page): Promise<void> => {
  await page.emulateMedia({ media: 'print' });
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
};
const afterPrint = async (page: Page): Promise<void> => {
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await page.emulateMedia({ media: 'screen' });
};

const live = (page: Page) => page.locator('.template-content:not(.cee-print-copy)');
const printed = (page: Page) => page.locator('.cee-print-copy');
/** Every value on the form, in reading order. */
const values = (page: Page) =>
  live(page)
    .locator('textarea, input')
    .evaluateAll((controls) => controls.map((control) => (control as HTMLInputElement).value));

test('a print of metadata holds every entry of every repeating group', async ({ page }) => {
  await page.goto('/host.html');
  await serveAuthors(page);
  await open(page, '03-nested-multi', 'readonly', '03-nested-multi-instance');
  // The reader has turned to the third author and that author's second affiliation.
  await live(page).locator('app-cedar-multi-pager').first().getByRole('option', { name: '3', exact: true }).click();
  await expect.poll(() => values(page)).toContain('Chiara Rossi');
  await live(page).locator('app-cedar-multi-pager').nth(1).getByRole('option', { name: '2', exact: true }).click();
  await expect.poll(() => values(page)).toEqual(['Chiara Rossi', 'chiara@example.org', 'Delta Lab']);
  const shown = await values(page);

  await beforePrint(page);
  await expect(live(page)).toBeHidden();
  await expect(printed(page)).toBeVisible();
  await expect(printed(page).locator('.cee-print-text')).toHaveText(
    AUTHORS.flatMap((author) => [
      author.name,
      `${author.name.split(' ')[0].toLowerCase()}@example.org`,
      ...author.affiliations,
    ]),
  );
  await expect(printed(page).locator('.cee-print-entry')).toHaveText([
    '1 / 3',
    '1 / 2',
    '2 / 2',
    '2 / 3',
    '3 / 3',
    '1 / 3',
    '2 / 3',
    '3 / 3',
  ]);
  await expect(page.locator('.template-actions')).toBeHidden();

  await afterPrint(page);
  await expect(printed(page)).toBeEmpty();
  await expect(live(page)).toBeVisible();
  expect(await values(page), 'the reader is back on the entries they were reading').toEqual(shown);
});

test('a print of metadata lets a long value wrap instead of cutting it off', async ({ page }) => {
  const name = 'Station-'.repeat(40);
  await page.goto('/host.html');
  await serveAuthors(page, [{ name, affiliations: ['One', 'Two'] }, ...AUTHORS]);
  await open(page, '03-nested-multi', 'readonly', '03-nested-multi-instance');
  await beforePrint(page);
  const value = printed(page).locator('.cee-print-text').first();
  await expect(value).toHaveText(name);
  const box = await value.evaluate((node) => ({
    wide: node.scrollWidth - node.clientWidth,
    tall: node.scrollHeight - node.clientHeight,
    lines: node.getBoundingClientRect().height / parseFloat(getComputedStyle(node).lineHeight),
  }));
  expect(box.wide).toBeLessThanOrEqual(1);
  expect(box.tall).toBeLessThanOrEqual(1);
  expect(box.lines).toBeGreaterThan(1.5);
});

test('a group the reader closed prints once, closed', async ({ page }) => {
  await page.goto('/host.html');
  await serveAuthors(page);
  await open(page, '03-nested-multi', 'readonly', '03-nested-multi-instance');
  await live(page).locator('mat-expansion-panel-header').first().click();
  await expect(live(page).locator('mat-expansion-panel').first()).not.toHaveClass(/mat-expanded/);
  await beforePrint(page);
  await expect(printed(page).locator(':scope > app-cedar-component-renderer')).toHaveCount(1);
  await expect(printed(page).locator('.cee-print-text').first()).toBeHidden();
});

test('a print of a form in pages holds every page', async ({ page }) => {
  await open(page, '05-static-paged', 'readonly');
  await expect(live(page)).toContainText('first');
  await expect(live(page)).not.toContainText('second');
  await beforePrint(page);
  await expect(printed(page)).toContainText('first');
  await expect(printed(page)).toContainText('second');
  await afterPrint(page);
  await expect(live(page)).toContainText('first');
  await expect(live(page)).not.toContainText('second');
});

test('a copied choice leaves the choice on screen as it was', async ({ page }) => {
  await open(page, '13-paged-choice', 'readonly', '13-paged-choice-instance');
  const checked = () =>
    live(page)
      .locator('input[type="radio"]')
      .evaluateAll((radios) => radios.map((radio) => (radio as HTMLInputElement).checked));
  const before = await checked();
  expect(before).toContain(true);
  await beforePrint(page);
  expect(await checked()).toEqual(before);
  await afterPrint(page);
  expect(await checked()).toEqual(before);
});

test('an editable form prints as it is on screen', async ({ page }) => {
  await open(page, '03-nested-multi');
  await beforePrint(page);
  await expect(live(page)).toBeVisible();
  await expect(printed(page)).toHaveCount(0);
});
