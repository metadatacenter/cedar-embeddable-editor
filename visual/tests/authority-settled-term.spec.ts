/**
 * A selected external-authority term while nobody is editing its box.
 *
 * The box holds "Label - https://iri", and an `input` shows one line of it, cut wherever the box
 * ends. With a long label the identifier was what went out of view: a PubMed title did it at 1280px,
 * and every authority did it at 480px. Until the user enters the box it now shows the term as
 * read-only does, and the input over it still holds the text, so entering the box edits as before.
 *
 * Every authority wraps a long label the same way. PubMed once shortened its title to one line
 * instead, and on a phone that left the title, and in the editable box most of the identifier, out
 * of view.
 */
import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { open } from './support/host';
import { fieldBox } from './support/field-box';
import { WIDTH_INDEPENDENT } from './width-tags';

const values: Record<string, [label: string, iri: string]> = {
  _contributor_orcid: ['Josefina Maria Fernández-Castellanos de la Torre', 'https://orcid.org/0000-0002-1825-0097'],
  _institution_ror: [
    'Stanford University School of Medicine, Department of Biomedical Data Science',
    'https://ror.org/00f54p054',
  ],
  _chemical_pfas: [
    'Perfluorooctanesulfonic acid (heptadecafluorooctane-1-sulfonic acid)',
    'https://comptox.epa.gov/dashboard/chemical/details/DTXSID3031864',
  ],
  _citation_pmid: [
    'Ma-khwaen essential oil vapour suppresses potato sprouting under tropical ambient storage via GA(3)-ABA ' +
      'modulation, oxidative stress and carbohydrate metabolism.',
    'https://pubmed.ncbi.nlm.nih.gov/42834477/',
  ],
  _resource_rrid: [
    'Glial Fibrillary Acidic Protein (GFAP) antibody, rabbit polyclonal, Dako Z0334',
    'https://scicrunch.org/resolver/RRID:AB_10013382',
  ],
  _award_nih: [
    'Center for Expanded Data Annotation and Retrieval: metadata authoring for biomedical research',
    'https://reporter.nih.gov/project-details/U54AI117925',
  ],
  _dataset_doi: [
    'Single-cell transcriptomic atlas of the human retina across development and disease',
    'https://doi.org/10.5281/zenodo.1234567890',
  ],
};

/** Labels short enough for one line beside their identifiers at a desktop width. */
const shortValues: Record<string, [label: string, iri: string]> = Object.fromEntries(
  Object.entries(values).map(([property, [, iri]]) => [property, ['Short', iri]]),
);

/** The authority fixture's instance, every field holding one of the given terms. */
async function openWithTerms(
  page: Page,
  terms: Record<string, [label: string, iri: string]>,
  preset?: 'readonly',
): Promise<void> {
  const instance = JSON.parse(readFileSync(new URL('../fixtures/08-authority-instance.json', import.meta.url), 'utf8'));
  for (const [property, [label, iri]] of Object.entries(terms))
    instance[property] = { '@id': iri, 'rdfs:label': label };
  await page.route('**/fixtures/08-authority-instance.json', (route) => route.fulfill({ json: instance }));
  await open(page, '08-authority', preset, '08-authority-instance');
}

const openWithLongTerms = (page: Page) => openWithTerms(page, values);

const box = (page: Page, property: string) =>
  page.locator('mat-form-field').filter({ has: fieldBox(page, property.slice(1)) });

test('every authority shows its whole identifier while its box is not being edited', async ({ page }) => {
  await openWithLongTerms(page);
  for (const [property, [label, iri]] of Object.entries(values)) {
    const field = box(page, property);
    const term = field.locator('.cee-settled-term');
    await expect(term, property).toBeVisible();
    // The input still holds the whole text, for assistive technology and for the edit a click starts.
    await expect(field.locator('input')).toHaveValue(`${label} - ${iri}`);
    const shown = await term.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      const identifier = element.querySelector('.cee-settled-term-iri')!;
      const at = identifier.getBoundingClientRect();
      const name = element.querySelector('.cee-settled-term-label')!;
      return {
        identifier: identifier.textContent,
        inside: at.left >= bounds.left - 0.5 && at.right <= bounds.right + 0.5,
        // Inline spans have no client box. Firefox still reports their scroll width, so comparing
        // it with clientWidth (zero) would call fully visible text clipped. The bounds above check
        // wrapping inline text; scroll dimensions apply to the flex item's own box.
        clipped:
          getComputedStyle(identifier).display !== 'inline' && identifier.scrollWidth > identifier.clientWidth + 1,
        ellipsized: getComputedStyle(name).display !== 'inline' && name.scrollWidth > name.clientWidth + 1,
        lines: Math.round(bounds.height / parseFloat(getComputedStyle(element).lineHeight)),
      };
    });
    // A long label wraps rather than shortening, whichever authority it comes from.
    expect(shown, property).toMatchObject({ identifier: iri, inside: true, clipped: false, ellipsized: false });
  }
});

/**
 * How a term's parts sit in the box that draws it: the settled term over an editable box, or the
 * read-only term link. The label and the identifier are each whole and inside the box, and `lines`
 * counts the lines the whole term takes.
 */
const termLayout = (term: Locator, parts: { label: string; identifier: string }) =>
  term.evaluate((element, { label: labelSelector, identifier: identifierSelector }) => {
    const bounds = element.getBoundingClientRect();
    const within = (part: Element) => {
      const at = part.getBoundingClientRect();
      return at.width > 0 && at.left >= bounds.left - 0.5 && at.right <= bounds.right + 0.5;
    };
    // An inline span has no client box, so only a block or flex item can report itself clipped.
    const cut = (part: Element) =>
      getComputedStyle(part).display !== 'inline' &&
      (part.scrollWidth > part.clientWidth + 1 || getComputedStyle(part).textOverflow === 'ellipsis');
    // The lines a part's text occupies: its text boxes, a box starting below the line before it
    // starting a line of its own. Flex items on one line need not share a top or a bottom.
    const lineCount = (part: Element) => {
      const range = document.createRange();
      range.selectNodeContents(part);
      const boxes = [...range.getClientRects()].filter((box) => box.width > 0).sort((a, b) => a.top - b.top);
      let lines = 0;
      let bottom = -Infinity;
      for (const box of boxes) {
        if (box.top >= bottom - 1) {
          lines++;
          bottom = box.bottom;
        } else bottom = Math.max(bottom, box.bottom);
      }
      return lines;
    };
    const label = element.querySelector(labelSelector)!;
    const identifier = element.querySelector(identifierSelector)!;
    return {
      label: label.textContent?.trim(),
      identifier: identifier.textContent?.trim(),
      inside: within(label) && within(identifier),
      cut: cut(label) || cut(identifier),
      height: bounds.height,
      lines: lineCount(element),
    };
  }, parts);

/** A read-only term: the group named by its field's label. */
const termLink = (page: Page, property: string) =>
  page.getByRole('group', { name: property.slice(1), exact: true }).and(page.locator('.cee-term-link'));

const SETTLED = { label: '.cee-settled-term-label', identifier: '.cee-settled-term-iri' };
const READ_ONLY = { label: '.cee-term-link-label', identifier: '.cee-term-link-iri' };

test(
  'on a phone, every authority wraps a long label and grows its box, editable and read-only',
  { tag: WIDTH_INDEPENDENT },
  async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openWithLongTerms(page);
    for (const [property, [label, iri]] of Object.entries(values)) {
      const shown = await termLayout(box(page, property).locator('.cee-settled-term'), SETTLED);
      expect(shown, property).toMatchObject({ label, identifier: iri, inside: true, cut: false });
      expect(shown.lines, `${property} lines`).toBeGreaterThan(1);
    }

    await openWithTerms(page, values, 'readonly');
    for (const [property, [label, iri]] of Object.entries(values)) {
      const shown = await termLayout(termLink(page, property), READ_ONLY);
      expect(shown, property).toMatchObject({ label, identifier: iri, inside: true, cut: false });
      expect(shown.lines, `${property} lines`).toBeGreaterThan(1);
      // The box grows past the one-line read-only height to hold the wrapped term.
      expect(shown.height, property).toBeGreaterThan(36);
    }
  },
);

test('a short term keeps its one-line box, editable and read-only', { tag: WIDTH_INDEPENDENT }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openWithTerms(page, shortValues);
  for (const [property, [label, iri]] of Object.entries(shortValues)) {
    const shown = await termLayout(box(page, property).locator('.cee-settled-term'), SETTLED);
    expect(shown, property).toMatchObject({ label, identifier: iri, inside: true, cut: false, lines: 1 });
  }

  await openWithTerms(page, shortValues, 'readonly');
  for (const [property, [label, iri]] of Object.entries(shortValues)) {
    const shown = await termLayout(termLink(page, property), READ_ONLY);
    expect(shown, property).toMatchObject({ label, identifier: iri, inside: true, cut: false, lines: 1, height: 36 });
  }
});

test('entering the box edits the whole text, and leaving it shows the term again', async ({ page }) => {
  await openWithLongTerms(page);
  const [label, iri] = values._citation_pmid;
  const field = box(page, '_citation_pmid');
  const input = field.locator('input');
  await field.click();
  await expect(input).toBeFocused();
  await expect(field.locator('.cee-settled-term')).toHaveCount(0);
  await expect(input).toHaveCSS('opacity', '1');
  await page.keyboard.press('End');
  expect(await input.evaluate((element: HTMLInputElement) => element.selectionStart)).toBe(`${label} - ${iri}`.length);
  await input.blur();
  await expect(field.locator('.cee-settled-term')).toBeVisible();
  await expect(input).toHaveValue(`${label} - ${iri}`);
});

test('Tab reaches the box under the term, as it reached the input before', async ({ page }) => {
  await openWithLongTerms(page);
  const before = box(page, '_chemical_pfas');
  const field = box(page, '_citation_pmid');
  await before.locator('input').focus();
  await page.keyboard.press('Tab');
  // The PFAS box's own open and clear controls come first.
  const focused = () =>
    field
      .locator('input')
      .evaluate((element) => element === (element.getRootNode() as ShadowRoot | Document).activeElement);
  for (let presses = 0; presses < 5 && !(await focused()); presses++) await page.keyboard.press('Tab');
  expect(await focused()).toBe(true);
  await expect(field.locator('.cee-settled-term')).toHaveCount(0);
  await expect(field.locator('input')).toHaveCSS('opacity', '1');
});
