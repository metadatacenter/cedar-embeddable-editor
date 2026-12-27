import { test, expect, type Locator, type Page } from './support/test';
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

test('a print of metadata keeps the description of its template', async ({ page }) => {
  await open(
    page,
    '17-real-flat',
    'readonly',
    undefined,
    undefined,
    '&f=previewMode,showTemplateDescription,readOnlyMode',
  );
  const description = await live(page).locator('.template-description').innerText();
  expect(description).not.toBe('');
  await beforePrint(page);
  await expect(printed(page).locator('.template-description')).toBeVisible();
  await expect(printed(page).locator('.template-description')).toHaveText(description);
  await afterPrint(page);
  await expect(live(page).locator('.template-description')).toBeVisible();
});

test('a form in pages prints its fields as the same form without pages does', async ({ page }) => {
  /** The size of every printed field, by the name it is printed under. */
  const print = async (): Promise<Array<{ name: string; width: number; height: number }>> => {
    await open(page, '01-input-types', 'readonly', '01-input-types-instance');
    await beforePrint(page);
    const sizes = await printed(page)
      .locator(':scope > app-cedar-component-renderer')
      .evaluateAll((fields) =>
        fields.map((field) => {
          const { width, height } = field.getBoundingClientRect();
          return { name: field.querySelector('.component-label, label, h2, h3')?.textContent ?? '', width, height };
        }),
      );
    await afterPrint(page);
    return sizes;
  };
  const whole = await print();
  expect(whole.length).toBeGreaterThan(5);

  // The first field alone on the first page, so the page on show brings no other field's styles.
  await page.route('**/fixtures/01-input-types.json', async (route) => {
    const template = await (await route.fetch()).json();
    const paged = await (await page.request.get(new URL('fixtures/05-static-paged.json', page.url()).href)).json();
    const [name, pageBreak] = Object.entries<{ _ui: { inputType?: string } }>(paged.properties).find(
      ([, property]) => property._ui?.inputType === 'page-break',
    )!;
    template.properties[name] = pageBreak;
    template._ui.order.splice(1, 0, name);
    template._ui.propertyLabels[name] = name;
    await route.fulfill({ json: template });
  });
  expect(await print()).toEqual(whole);
});

test('the number of a printed entry sits on the line of its heading', async ({ page }) => {
  await page.goto('/host.html');
  await serveAuthors(page);
  await open(page, '03-nested-multi', 'readonly', '03-nested-multi-instance');
  /** How far each group's first field is below its heading. */
  const gaps = (root: Locator) =>
    root.locator('mat-expansion-panel').evaluateAll((panels) =>
      panels.map((panel) => {
        const heading = panel.querySelector('mat-expansion-panel-header')!.getBoundingClientRect();
        const field = panel.querySelector('app-cedar-component-renderer')!.getBoundingClientRect();
        return Math.round(field.top - heading.top);
      }),
    );
  const [onScreen] = await gaps(live(page));
  await beforePrint(page);
  const offsets = await printed(page)
    .locator('.cee-print-entry')
    .evaluateAll((entries) =>
      entries.map((entry) => {
        const middle = (box: DOMRect) => (box.top + box.bottom) / 2;
        const panel = entry.closest('mat-expansion-panel')!;
        const heading = panel.querySelector('mat-expansion-panel-header mat-panel-title')!;
        return Math.abs(middle(entry.getBoundingClientRect()) - middle(heading.getBoundingClientRect()));
      }),
    );
  if ((page.viewportSize()?.width ?? 0) > 620) for (const offset of offsets) expect(offset).toBeLessThanOrEqual(2);
  const room = await printed(page)
    .locator('.cee-print-entry')
    .first()
    .evaluate((entry) => {
      const chevron = entry.closest('mat-expansion-panel')!.querySelector('mat-expansion-panel-header mat-icon')!;
      return chevron.getBoundingClientRect().left - entry.getBoundingClientRect().right;
    });
  if ((page.viewportSize()?.width ?? 0) > 620) expect(room).toBeGreaterThanOrEqual(4);
  expect((await gaps(printed(page)))[0]).toBe(onScreen);
});

test('a printed field stays on one sheet, and an element may break between its fields', async ({ page }) => {
  await page.goto('/host.html');
  await serveAuthors(page);
  await open(page, '03-nested-multi', 'readonly', '03-nested-multi-instance');
  await beforePrint(page);
  const breaks = await printed(page)
    .locator('app-cedar-component-renderer')
    .evaluateAll((parts) =>
      parts.map((part) => ({
        holdsOthers: part.querySelector('app-cedar-component-renderer') !== null,
        breakInside: getComputedStyle(part).breakInside,
      })),
    );
  expect(breaks.filter((part) => !part.holdsOthers).map((part) => part.breakInside)).toEqual(
    Array.from({ length: 12 }, () => 'avoid'),
  );
  expect(new Set(breaks.filter((part) => part.holdsOthers).map((part) => part.breakInside))).toEqual(new Set(['auto']));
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

/** Where a repeating group stands: the pager's numbers on screen, or `1 / 2` on paper. */
const POSITION = /^\d+( \/ \d+)?$/;
/** What `root` states to a reader, in reading order: its visible text and what its boxes hold. */
const stated = async (root: Locator): Promise<string[]> => {
  const words = await root.evaluate((element) => {
    const said: string[] = [];
    const read = (node: Node): void => {
      if (node instanceof HTMLElement && !node.checkVisibility({ visibilityProperty: true })) return;
      if (
        node instanceof HTMLTextAreaElement ||
        (node instanceof HTMLInputElement && node.type !== 'radio' && node.type !== 'checkbox')
      ) {
        said.push(node.value);
      } else if (node.nodeType === Node.TEXT_NODE) {
        said.push(node.textContent ?? '');
      } else {
        node.childNodes.forEach(read);
      }
    };
    read(element);
    return said.map((piece) => piece.replace(/\s+/g, ' ').trim());
  });
  return words.filter((piece) => piece !== '' && !POSITION.test(piece));
};

for (const [form, instance, repeats] of [
  ['01-input-types', '01-input-types-instance', false],
  ['02-choices', '02-choices-selected-instance', false],
  ['04-controlled-terms', '04-controlled-terms-instance', true],
  ['13-paged-choice', '13-paged-choice-instance', true],
] as const) {
  test(`a print of ${form} states what the screen states`, async ({ page }) => {
    await open(page, form, 'readonly', instance);
    const onScreen = await stated(live(page));
    expect(onScreen.length).toBeGreaterThan(3);
    await beforePrint(page);
    const onPaper = await stated(printed(page));
    // The other entries of a repeating group follow the one on screen.
    expect(onPaper.slice(0, onScreen.length)).toEqual(onScreen);
    if (repeats) expect(onPaper.length).toBeGreaterThan(onScreen.length);
    else expect(onPaper).toHaveLength(onScreen.length);
    const resizable = await printed(page)
      .locator('.cee-print-text')
      .evaluateAll((boxes) => boxes.filter((box) => getComputedStyle(box).resize !== 'none').length);
    expect(resizable, 'nothing on paper can be resized').toBe(0);
  });
}

test('an editable form prints as it is on screen', async ({ page }) => {
  await open(page, '03-nested-multi');
  await beforePrint(page);
  await expect(live(page)).toBeVisible();
  await expect(printed(page)).toHaveCount(0);
});
