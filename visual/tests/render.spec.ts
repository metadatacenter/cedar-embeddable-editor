import { expectPixelBaseline, PIXEL_ONLY, pixelBaselinesEnabled } from './browser-policy';
/**
 * Visual baseline.
 *
 * This is the half of the test strategy the domain harness deliberately does
 * not cover. `harness/` imports no Angular precisely so it survives the
 * framework upgrade untouched — which also means it cannot see a single thing
 * about how CEE *looks*. Material 15 rewrote every component's DOM structure
 * and CSS class names, while CEE still has 42 SCSS files and substantial
 * Material theming inside its shadow boundary. Only pixels catch that.
 *
 * Capture these baselines BEFORE the 14 → 15 hop. Afterwards they are just a
 * record of whatever the migration did.
 */
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { elementIrisOf, literalNode, literalOf, termOf, valueOf } from './values';
import { NARROW_ONLY, WIDTH_INDEPENDENT } from './width-tags';
import { fileURLToPath } from 'node:url';
import type { CedarEmbeddableEditorElement } from '../../src/app/cee-public-api';
import {
  BUNDLE_VERSION,
  FROZEN,
  addAttributeRow,
  changeDetails,
  currentMetadata,
  expectNoStrayHosts,
  hermetic,
  open,
  openTwoEditors,
  recordChanges,
} from './support/host';
import { fieldBox } from './support/field-box';

const FIXTURES = [
  ['01-input-types', 'every simple input type'],
  ['02-choices', 'radio, checkbox and list widgets'],
  ['03-nested-multi', 'multi-instance elements nested two deep'],
  ['04-controlled-terms', 'controlled term and external authority widgets'],
  ['05-static-paged', 'static content and page breaks'],
  ['06-validation', 'fields that can show validation errors'],
  ['07-timezone', 'temporal field with the timezone picker'],
  ['08-authority', 'every external authority widget'],
  ['09-temporal', 'temporal fields at every granularity'],
  ['10-attribute-values', 'attribute-value fields, whose names come from the user'],
  ['12-render-decision', 'whether a multi field renders its content, in all three cases'],
  ['13-paged-choice', 'a choice field inside a multi-instance element'],
  ['22-multi-field-values', 'multi-instance fields, whose pager shares the title row'],
] as const;

test.describe('host style isolation', () => {
  test('host and editor styles do not cross the custom-element boundary', async ({ page }) => {
    await open(page, '01-input-types');
    await page.addStyleTag({
      content: `
        cedar-embeddable-editor input {
          background: rgb(255, 0, 0) !important;
          font-size: 2px !important;
        }
      `,
    });

    const inputStyle = await fieldBox(page, 'text').evaluate((input) => {
      const style = getComputedStyle(input);
      return { background: style.backgroundColor, fontSize: style.fontSize };
    });
    expect(inputStyle.background).not.toBe('rgb(255, 0, 0)');
    expect(inputStyle.fontSize).not.toBe('2px');

    const hostProbe = await page.evaluate(() => {
      const probe = document.createElement('span');
      probe.className = 'material-icons';
      probe.textContent = 'host text';
      document.body.appendChild(probe);
      const style = getComputedStyle(probe);
      return { display: style.display, fontFamily: style.fontFamily };
    });
    expect(hostProbe.display).toBe('inline');
    expect(hostProbe.fontFamily).not.toContain('Material Icons');
  });

  /**
   * The host's root font size, which is the one thing a shadow boundary does not
   * keep out.
   *
   * `rem` resolves against the host document's root element, not the shadow root,
   * so every rem in CEE was a ratio applied to a number the embedder chose —
   * often without meaning to. `html { font-size: 62.5% }` is a common reset idiom,
   * and under it a section-break heading declared at `1.25rem` rendered at
   * 12.5px instead of 20px, and every rem-sized gap and column shrank with it.
   * CEE could neither see that nor report it.
   *
   * Measured against 62.5% rather than a plausible-looking value, because it is
   * the idiom that actually appears in host stylesheets.
   *
   * Scoped to what CEE states, which is what it can fix. Angular Material's own
   * stylesheet still carries rem — a button's metrics among them — so under 62.5%
   * a Material button narrows while the text inside it does not move. That is a
   * residue in a dependency, not in CEE, and it is the reason the widths below are
   * CEE's own boxes rather than every box on the page: the template title sits in a
   * `1fr` grid column beside the header's controls and inherits their shrinkage.
   */
  test('the host page cannot resize CEE by changing its root font size', async ({ page }) => {
    // The description is off in `base`, and it is the only consumer of
    // `$cee-font-size-lead` — so it is turned on rather than left uncovered.
    await open(page, '17-real-flat', undefined, undefined, undefined, '&f=showTemplateDescription');

    const measure = () =>
      page.evaluate(() => {
        const root = document.querySelector('cedar-embeddable-editor')!.shadowRoot!;
        const read = (selector: string, what: 'type' | 'box') => {
          const element = root.querySelector(selector);
          if (!element) return null;
          if (what === 'type') return getComputedStyle(element).fontSize;
          const rect = element.getBoundingClientRect();
          return `${Math.round(rect.width)}x${Math.round(rect.height)}`;
        };
        return {
          // Every size CEE states, which is the reviewer's symptom.
          typeSectionBreak: read('.section-break-header', 'type'),
          typeTemplateLabel: read('.template-label', 'type'),
          typeTemplateDescription: read('.template-description', 'type'),
          typeVersion: read('.cee-version', 'type'),
          typeFieldLabel: read('app-cedar-component-header .title', 'type'),
          typeValue: read('app-cedar-input-text input', 'type'),
          typeHint: read('mat-hint', 'type'),
          typeClock: read('.cee-time-segment', 'type'),
          // And the boxes CEE sizes itself.
          boxSectionBreak: read('.section-break-header', 'box'),
          boxVersion: read('.cee-version', 'box'),
          boxDate: read('.cee-temporal-date', 'box'),
          boxOffset: read('.cee-temporal-offset', 'box'),
          boxClock: read('.cee-time-input-shell', 'box'),
        };
      });

    const before = await measure();
    // Every entry has to be present, or the comparison proves nothing.
    expect(Object.entries(before).filter(([, value]) => value === null)).toEqual([]);

    await page.addStyleTag({ content: 'html { font-size: 62.5% }' });
    await page.waitForTimeout(200);

    expect(await measure(), 'a host root font size must not resize the editor').toEqual(before);
  });

  /**
   * A text field is the same height in every template.
   *
   * It was not. `timezone-picker.component.scss` carried
   * `::ng-deep .mat-mdc-form-field-infix`, and Angular scopes the part of a
   * selector *before* `::ng-deep` — so with nothing before it the rule was
   * emitted with no scoping attribute and applied to every form field in the
   * editor, beating the compact rule in `styles-own.scss` from later in the
   * cascade at equal specificity.
   *
   * What made it invisible is that component styles are injected when the
   * component is first instantiated, so the rule only existed once a timezone
   * picker did. A template with a timezone-enabled temporal field rendered all of
   * its fields at 48px; a template without one rendered them at 36px. No
   * stylesheet in the repository claimed that, and no screenshot could show it,
   * because each fixture has only ever been compared against itself.
   *
   * Which is the general shape of the bug and the reason this test compares two
   * fixtures rather than measuring one: a leaked rule looks completely normal
   * anywhere it is the only rule.
   */
  test('a field box is the same height whatever else the template contains', async ({ page }) => {
    const textFieldHeight = async (fixture: string) => {
      await open(page, fixture);
      return page
        .locator('app-cedar-input-text .mat-mdc-form-field-infix')
        .first()
        .evaluate((infix) => {
          const style = getComputedStyle(infix);
          return `${style.minHeight} ${style.paddingTop}/${style.paddingBottom}`;
        });
    };

    // `01-input-types` holds no temporal field with a timezone; `17-real-flat`
    // holds two, and a text field to compare.
    const withoutOffset = await textFieldHeight('01-input-types');
    const withOffset = await textFieldHeight('17-real-flat');

    expect(withOffset, 'a timezone picker elsewhere on the page resized this field').toBe(withoutOffset);
  });

  /**
   * A field box is the same height empty and filled.
   *
   * It was not, and this is what settled the height question. CEE draws a clear
   * action in every widget that can hold a value, shown `@if` the value is there,
   * and Material's icon button is 48px — taller than the 36px compact infix the
   * theme asked for, so the flex row grew the moment a user typed. Measured before
   * the density change: text, email, link and phone each 36px empty and 48px
   * filled, numeric 36px throughout because its suffix is a unit label rather than
   * a button. The form reflowed field by field as it was completed, and the
   * "compact" height was only ever the height of a blank form.
   *
   * Asserted on the page rather than on one widget, because the defect was the
   * mix: a filled form held both heights at once.
   */
  test('a field box is the same height empty and filled', async ({ page }) => {
    await open(page, '01-input-types');

    const heights = () =>
      page.locator('app-cedar-input-text, app-cedar-input-email, app-cedar-input-link').evaluateAll((widgets) =>
        widgets.map((widget) => {
          const input = widget.querySelector('input');
          const box = input?.closest('.mat-mdc-text-field-wrapper');
          return box ? Math.round(box.getBoundingClientRect().height) : null;
        }),
      );

    const empty = await heights();

    await fieldBox(page, 'text').fill('a filled value');
    await fieldBox(page, 'email').fill('someone@example.org');
    await fieldBox(page, 'link').fill('https://example.org/thing');
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.waitForTimeout(300);

    expect(await heights(), 'a field changed height when it gained a value').toEqual(empty);
  });

  /**
   * The guarantee, not the mechanism that used to deliver it.
   *
   * What matters is that overlay content renders inside the editor's shadow root
   * and never lands in the host document — that is what keeps CEE's styles reaching
   * it and keeps it out of an embedder's way. It used to be asserted by looking for
   * the content inside `.cee-overlay-container`, which was true right up until
   * Angular Material 21 stopped routing `mat-select` through the CDK overlay at all
   * and began rendering its panel inline.
   *
   * Nothing was broken by that — the options are still in the shadow root, still
   * nowhere in `body` — but the old assertion failed, having pinned one
   * implementation of the guarantee rather than the guarantee.
   *
   * The container is still doing its job for everything that does use it, so that
   * is checked too, on the datepicker: 151 elements land there and none in `body`.
   * If Material ever routes those inline as well, this notices.
   */
  test('Material overlays stay inside the editor shadow root', async ({ page }) => {
    await open(page, '02-choices');
    await page.locator('mat-select').first().click();
    await expect(page.locator('mat-option').first()).toBeVisible();

    const panel = await page.evaluate(() => {
      const editor = document.querySelector('cedar-embeddable-editor') as HTMLElement;
      return {
        inShadowRoot: editor.shadowRoot?.querySelectorAll('mat-option').length ?? 0,
        leakedToBody: document.body.querySelectorAll(':scope > .cdk-overlay-container').length,
      };
    });
    expect(panel.inShadowRoot, 'the select panel rendered outside the editor').toBeGreaterThan(0);
    expect(panel.leakedToBody, 'an overlay container was attached to the host document').toBe(0);

    await open(page, '09-temporal');
    await page.locator('mat-datepicker-toggle button').first().click();
    await page.waitForTimeout(300);

    const calendar = await page.evaluate(() => {
      const editor = document.querySelector('cedar-embeddable-editor') as HTMLElement;
      return {
        inCeeContainer: editor.shadowRoot?.querySelectorAll('.cee-overlay-container *').length ?? 0,
        leakedToBody: document.body.querySelectorAll(':scope > .cdk-overlay-container').length,
      };
    });
    expect(calendar.inCeeContainer, 'the datepicker no longer uses CEE overlay container').toBeGreaterThan(0);
    expect(calendar.leakedToBody, 'an overlay container was attached to the host document').toBe(0);
  });

  /**
   * Teardown, which used to be a unit spec and could not stay one.
   *
   * `CedarOverlayContainer` extends the CDK's `OverlayContainer`, and from Angular
   * 19 that base resolves its dependencies in field initializers — including a
   * private `_CdkPrivateStyleLoader`. Constructing it outside an injection context
   * throws, and satisfying that by hand means providing CDK internals that are not
   * API and will move again. The unit spec was deleted rather than propped up; the
   * unit setup deliberately has no TestBed and no zone, and one spec is not worth
   * patching globals for all 107 others.
   *
   * Nothing is lost by asserting it here instead. The container's whole purpose is
   * to live in a real shadow root, so the real element is the honest place to check
   * that destroying the editor takes the container with it. A container left behind
   * would leak a detached overlay host into any host page that mounts CEE twice.
   */
  test('destroying the editor removes its overlay container', async ({ page }) => {
    await open(page, '02-choices');
    await page.locator('mat-select').first().click();
    await expect(page.locator('mat-option').first()).toBeVisible();

    const counts = await page.evaluate(() => {
      const editor = document.querySelector('cedar-embeddable-editor') as HTMLElement;
      const before = editor.shadowRoot?.querySelectorAll('.cee-overlay-container').length ?? 0;
      editor.remove();
      return { before, afterInDocument: document.querySelectorAll('.cee-overlay-container').length };
    });

    expect(counts.before, 'the overlay container should exist while the editor does').toBe(1);
    expect(counts.afterInDocument, 'the overlay container outlived the editor').toBe(0);
  });
});

test.describe('multiple editor instances', () => {
  test('keep language paths and preferences isolated, and invent no element IRIs', async ({ page }) => {
    const languageRequests: string[] = [];
    await page.route('**/served/languages/**', async (route) => {
      languageRequests.push(route.request().url());
      await route.fulfill({ status: 404, body: '' });
    });

    await openTwoEditors(page, '03-nested-multi');
    await expect
      .poll(() => languageRequests.some((request) => request.includes('/languages/first/en.json')))
      .toBe(true);
    await expect
      .poll(() => languageRequests.some((request) => request.includes('/languages/second/en.json')))
      .toBe(true);

    const instances = await page.evaluate(() => {
      const first = document.querySelector<CedarEmbeddableEditorElement>('#editor-first')!;
      const second = document.querySelector<CedarEmbeddableEditorElement>('#editor-second')!;
      return { first: first.currentMetadata, second: second.currentMetadata };
    });
    const firstElementIds = elementIrisOf(instances.first);
    const secondElementIds = elementIrisOf(instances.second);
    /*
     * Neither editor invents an identity for an occurrence.
     *
     * This asserted that the two minted under the prefixes their host had configured.
     * CEE mints nothing now — an `@id` on an element occurrence only ever arrives in a
     * loaded instance — so what the two editors have in common here is that they add
     * none, which is the property a per-editor prefix existed to keep apart.
     */
    expect(firstElementIds).toEqual([]);
    expect(secondElementIds).toEqual([]);

    /*
     * Read-only is per instance, and configured rather than toggled. It used to be
     * driven here by clicking the preferences menu's own switch; that switch is gone,
     * because host configuration reaching the widgets through a UI control is what let
     * the control override it. The harness configures the second editor read-only and
     * the first not, which asks the same question of the service carrying it: it is
     * provided on the element rather than shared, so one editor's mode must not be the
     * other's.
     */
    const firstInput = page.locator('#editor-first input').first();
    await expect(firstInput).not.toHaveAttribute('readonly', '');
    // The read-only one has no controls to make read-only: with no instance behind it, each field
    // states its specification in a box instead. Which is the stronger form of the same claim.
    await expect(page.locator('#editor-second input')).toHaveCount(0);
    await expect(page.locator('#editor-second .cee-spec-box').first()).toBeVisible();
  });

  test('keep terminology and authority endpoints isolated', async ({ page }) => {
    await page.route('**/isolation/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ found: true, results: {}, collection: [] }),
      });
    });
    await page.route('**/served/languages/**', async (route) => route.fulfill({ status: 404, body: '' }));

    await openTwoEditors(page, '04-controlled-terms');
    const terminologyRequest = page.waitForRequest((request) => request.url().includes('/isolation/first/terminology'));
    await fieldBox(page.locator('#editor-first'), 'organism').pressSequentially('human', { delay: 40 });
    expect((await terminologyRequest).url()).toContain('/isolation/first/terminology');

    await openTwoEditors(page, '08-authority');
    const authorityRequest = page.waitForRequest((request) =>
      request.url().includes('/isolation/first/ext-auth/comp-tox/search-by-name'),
    );
    await fieldBox(page.locator('#editor-first'), 'chemical_pfas').pressSequentially('chemical', { delay: 40 });
    expect((await authorityRequest).url()).toContain('/isolation/first/ext-auth/comp-tox/search-by-name');
  });
});

for (const [fixture, description] of FIXTURES) {
  test(`${fixture} — ${description}`, { tag: PIXEL_ONLY }, async ({ page }) => {
    await open(page, fixture);
    // An attribute-value field starts with no rows; the baseline shows it with one, added as a user would.
    if (fixture === '10-attribute-values') await addAttributeRow(page);
    await expectPixelBaseline(page, `${fixture}.png`, { fullPage: true });
  });
}

test.describe('field type markers', () => {
  test('simple fields render shared SVGs without adding accessible noise', async ({ page }) => {
    await open(page, '01-input-types');
    const slots = page.locator('[data-field-type-icon]');
    await expect(slots).toHaveCount(7);
    const names = [
      'field-text',
      'field-paragraph',
      'field-number',
      'field-email',
      'field-phone',
      'field-link',
      'field-date',
    ];
    for (let i = 0; i < names.length; i++) {
      const slot = slots.nth(i);
      await expect(slot).toHaveAttribute('aria-hidden', 'true');
      const svg = slot.locator('svg');
      await expect(svg).toHaveAttribute('data-cedar-icon', names[i]);
      await expect(svg).toHaveAttribute('stroke', 'currentColor');
      await expect(svg).toHaveAttribute('stroke-width', '2');
      await expect(svg).toBeVisible();
    }
  });

  test('controlled terms and authorities use shared semantic icons', async ({ page }) => {
    await open(page, '04-controlled-terms');
    await expect(page.locator('.ontology-icon-slot svg')).toHaveAttribute('data-cedar-icon', 'field-controlled');
    await expect(page.locator('.ontology-icon-slot')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(page.locator('[data-cedar-icon="authority-person"]')).toHaveCount(1);
    await expect(page.locator('[data-cedar-icon="authority-organization"]')).toHaveCount(1);
    await expect(page.locator('[data-field-type-icon]')).toHaveCount(3);
  });

  test('fields and elements expose their property IRI from a quiet non-link marker', async ({ page }) => {
    await open(page, '03-nested-multi');

    // An element's marks follow its panel header, a button, rather than sit in it.
    const elementMarker = page.locator('mat-expansion-panel > app-cedar-component-marks [data-property-iri]').first();
    const iri = await elementMarker.getAttribute('data-property-iri');
    expect(iri).toMatch(/^https:\/\/schema\.metadatacenter\.org\/properties\//);
    await expect(elementMarker).toHaveAttribute('aria-label', `Property IRI: ${iri}`);
    await expect(elementMarker.locator('svg')).toHaveAttribute('data-cedar-icon', 'property');
    await expect(elementMarker.locator('a')).toHaveCount(0);
    // The glyph takes the icon role like every other icon; quiet means no link and no badge.
    await expect(elementMarker.locator('svg')).toHaveCSS('color', 'rgb(15, 118, 134)');

    const alignment = await elementMarker.evaluate((marker) => {
      const markerBox = marker.getBoundingClientRect();
      const headingBox = marker
        .closest('mat-expansion-panel')!
        .querySelector(':scope > mat-expansion-panel-header .flex-container')!
        .getBoundingClientRect();
      return headingBox.right - markerBox.right;
    });
    expect(alignment).toBe(0);

    await elementMarker.hover();
    await expect(page.locator('.mat-mdc-tooltip').filter({ hasText: iri! })).toBeVisible();

    const fieldMarkers = page.locator('.non-iterable-component app-cedar-component-header [data-property-iri]');
    expect(await fieldMarkers.count()).toBeGreaterThan(0);
  });
});

/**
 * Two templates a person authored in the Template Designer, exported from a running
 * CEDAR stack and committed unedited.
 *
 * Every other fixture here is generated by the CEDAR Model TypeScript Library, which
 * makes the whole visual suite an argument CEE has with itself: the generator emits
 * what the library thinks a template is, and CEE renders what it thinks that is. The
 * long tail of `_ui` metadata, key ordering and cardinality that the Template Designer
 * actually writes is on neither side of it. The domain harness closed the same gap for
 * *parsing* with the corpus and HuBMAP suites; nothing closed it for *rendering*.
 *
 * These are the two templates the Angular 14 → 22 upgrade was being eyeballed against
 * by hand, in OpenView and the Metadata Editor, once per hop. A screenshot answers the
 * same question eight times without anyone looking.
 *
 * Between them they carry 21 distinct input types, one flat at 39 fields and one
 * nesting elements two deep across 68 multi-instance fields — which is the case a
 * generated fixture reaches least convincingly, and the one Material's MDC rewrite has
 * the most surface to disturb.
 *
 * Both pages are far taller than a screen, and they used to be judged by a 1% ratio —
 * which on a 1280x4418 page is a budget of some 56,000 pixels, so a small localised
 * change did not move it. Four such changes went green against these two baselines in a
 * single day. Every screenshot now has the same absolute 120-pixel budget, and the config
 * carries the measurements. Localised widget rendering is still covered clipped as well,
 * under `widgets, clipped`, because a failure there names the widget.
 *
 * They omit NIH Grant ID and DOI because the Template Designer cannot render those two
 * (TEMPLATE-DESIGNER-ROADMAP item 1), not because CEE cannot — it does, and
 * `08-authority` covers all seven authorities.
 */
test.describe('real templates', () => {
  const REAL = [
    ['17-real-flat', '39 fields, 21 input types, no nesting'],
    ['18-real-nested', 'elements nested two deep, 68 multi-instance fields'],
  ] as const;

  /**
   * Both templates carry a page break, and everything that distinguishes them is
   * behind it: the four nested elements, and the static rich text, image and video.
   * Page one of the two is very nearly the same document, so screenshotting only the
   * default view would have produced two baselines that differ in a section-break
   * position and nothing else — a gate that looks like two and is worth one.
   *
   * Nothing else in this suite pages a template. `05-static-paged` is captured on its
   * first page, and the static widgets behind its break are reached clipped instead.
   */
  const gotoPage = async (page: Page, n: number): Promise<void> => {
    await page
      .locator('.page-break-paginator-container mat-chip-option', { hasText: String(n) })
      .first()
      .click();
    await page.waitForTimeout(300);
  };

  /**
   * Wait for what the screenshot draws, rather than for the network to fall quiet.
   *
   * Static images are decoded when the browser paints rather than before `__ceeReady`.
   * The YouTube embeds load lazily, so only those near the viewport load at all, and a
   * loaded stub draws the same blank card as a frame that never loaded. Each embed that
   * has started loading is waited for, so that no navigation finishes mid-capture.
   *
   * `waitForLoadState('networkidle')` stood here and hung in a quarter of attempts when
   * twelve ran at once. Playwright 1.63 clears a frame's idle state when a request starts,
   * but will not restart the frame's idle timer once the frame has reported idle. The
   * controlled-term field's opening lookup starts 0.4 to 2.4 seconds after the field
   * renders and fails at once against the suite's unreachable terminology host. When it
   * starts after page 1 has gone idle, the main frame cannot go idle again. The iframe
   * page 2 adds then makes Playwright recompute idleness across frames and withdraw the
   * event, and nothing restores it. The same sequence hangs a blank page with no CEE in it.
   */
  const mediaSettled = async (page: Page): Promise<void> => {
    await page
      .locator('cedar-embeddable-editor img')
      .evaluateAll((images) => Promise.all(images.map((image) => (image as HTMLImageElement).decode())));
    const embeds = page.frames().filter((frame) => frame !== page.mainFrame() && frame.url() !== 'about:blank');
    await Promise.all(embeds.map((frame) => frame.waitForLoadState('load')));
  };

  for (const [fixture, description] of REAL) {
    test(`${fixture} — ${description}`, async ({ page }) => {
      const stray = await hermetic(page);
      await open(page, fixture);

      if (pixelBaselinesEnabled()) await mediaSettled(page);
      await expectPixelBaseline(page, `${fixture}-page-1.png`, { fullPage: true });

      await gotoPage(page, 2);
      if (pixelBaselinesEnabled()) await mediaSettled(page);
      await expectPixelBaseline(page, `${fixture}-page-2.png`, { fullPage: true });

      expectNoStrayHosts(stray);
    });
  }
});

test('multi-instance pager renders its chips without covering a narrow expansion header', async ({
  page,
}, testInfo) => {
  await open(page, '03-nested-multi');
  // The pager is the most Material-dependent control in the editor: chips,
  // ripples and an icon button row. Screenshot it in isolation so a diff here
  // is unambiguous.
  const pager = page.locator('app-cedar-multi-pager').first();
  await expect(pager).toBeVisible();

  const geometry = await page.evaluate(() => {
    const root = document.querySelector('cedar-embeddable-editor')!.shadowRoot!;
    const panel = root.querySelector('mat-expansion-panel')!;
    const header = panel.querySelector('mat-expansion-panel-header')!.getBoundingClientRect();
    const controls = panel.querySelector('app-cedar-multi-pager')!.firstElementChild!.getBoundingClientRect();
    const chip = panel.querySelector('app-cedar-multi-pager mat-chip-option')!.getBoundingClientRect();
    const label = getComputedStyle(panel.querySelector('app-cedar-multi-pager .mat-mdc-chip-action-label')!);
    const action = panel.querySelector('app-cedar-multi-pager button[mat-icon-button]')!.getBoundingClientRect();
    return {
      header: { top: header.top, bottom: header.bottom, center: header.top + header.height / 2 },
      controls: { top: controls.top, center: controls.top + controls.height / 2 },
      chip: { width: chip.width, height: chip.height, center: chip.top + chip.height / 2 },
      label: { font: label.fontSize, line: label.lineHeight },
      action: { height: action.height, center: action.top + action.height / 2 },
    };
  });
  if (!testInfo.project.name.endsWith('narrow')) {
    expect(Math.abs(geometry.header.center - geometry.controls.center)).toBeLessThan(1);
  } else {
    expect(geometry.controls.top, 'the pager should form a separate row below a narrow header').toBeGreaterThanOrEqual(
      geometry.header.bottom,
    );
  }
  expect(geometry.chip.height).toBe(26);
  expect(geometry.label).toEqual({ font: '12px', line: '18px' });
  expect(geometry.action.height).toBe(32);
  expect(Math.abs(geometry.chip.center - geometry.action.center)).toBeLessThan(1);

  await expectPixelBaseline(pager, 'pager.png');
});

/**
 * At a narrow width an element's pager takes a row of its own and keeps to the right of it. Editing,
 * the delete button is centred under the mark that ends the element's heading. Reading, the last chip
 * ends where the heading does. Both used to start at the left, under the element's name.
 */
for (const mode of ['editable', 'readonly'] as const)
  for (const width of [320, 375, 480]) {
    test(
      `a narrow element's ${mode} pager ends under its heading's last mark at ${width}px`,
      { tag: NARROW_ONLY },
      async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await open(page, '03-nested-multi', mode === 'readonly' ? 'readonly' : undefined);

        const elements = await page.evaluate(() => {
          const root = document.querySelector('cedar-embeddable-editor')!.shadowRoot!;
          return Array.from(root.querySelectorAll('mat-expansion-panel'), (panel) => {
            const header = panel.querySelector(':scope > mat-expansion-panel-header app-cedar-component-header')!;
            // The marks follow the header, drawn over the room it keeps for them.
            const marks = panel.querySelectorAll(':scope > app-cedar-component-marks mat-icon');
            const mark = marks[marks.length - 1].getBoundingClientRect();
            // The panel's own pager precedes the nested panels in document order.
            const pager = panel.querySelector('.aligned-up')!;
            const chips = pager.querySelectorAll('.mat-mdc-chip');
            const remove = pager.querySelector('button[aria-label="Delete current"] mat-icon')?.getBoundingClientRect();
            return {
              headerRight: header.getBoundingClientRect().right,
              markCenter: mark.left + mark.width / 2,
              removeCenter: remove ? remove.left + remove.width / 2 : null,
              chipRight: chips[chips.length - 1].getBoundingClientRect().right,
            };
          });
        });

        expect(elements, 'both elements repeat').toHaveLength(2);
        for (const element of elements) {
          if (mode === 'editable') {
            expect(Math.abs(element.removeCenter! - element.markCenter), JSON.stringify(element)).toBeLessThan(1);
          } else {
            expect(Math.abs(element.chipRight - element.headerRight), JSON.stringify(element)).toBeLessThan(1);
          }
        }
      },
    );
  }

test('multi-instance actions track cardinality and always expose tooltips', async ({ page }) => {
  await open(page, '10-attribute-values');

  // The field allows 0 to 4 attributes. It starts with none, so there is nothing to delete.
  const renderer = page
    .locator('app-cedar-component-renderer')
    .filter({ hasNot: page.locator('app-cedar-component-renderer') })
    .filter({ has: page.getByRole('button', { name: 'Add empty instance here', exact: true }) });
  const add = renderer.getByRole('button', { name: 'Add empty instance here', exact: true });
  const copy = renderer.getByRole('button', { name: 'Add copy of this instance', exact: true });
  const remove = renderer.getByRole('button', { name: 'Delete current', exact: true });

  await expect(add).toBeEnabled();
  await expect(remove).toBeDisabled();

  await add.click();
  await expect(copy).toBeEnabled();
  await expect(remove).toBeEnabled();

  await add.click();
  await add.click();
  await add.click();
  await expect(add).toBeDisabled();
  await expect(copy).toBeDisabled();
  await expect(remove).toBeEnabled();

  for (const [button, tooltip] of [
    [add, 'Add empty instance here'],
    [copy, 'Add copy of this instance'],
    [remove, 'Delete current'],
  ] as const) {
    // Park the pointer away from the buttons before each hover. A tooltip opens
    // on `mouseenter`, which does not fire for a pointer already inside the
    // element — and the clicks above leave it on the first button, so hovering
    // that one was a move within an element the pointer had never left. Later
    // iterations were safe only because the previous one parked the pointer.
    await page.mouse.move(0, 0);
    await button.locator('xpath=parent::span').hover();
    const surface = page.locator('.mat-mdc-tooltip-surface', { hasText: tooltip });
    await expect(surface).toBeVisible();
    await page.mouse.move(0, 0);
    await expect(surface).toBeHidden();
  }
});

test('attribute-value labels stay distinct and its pager aligns responsively', async ({ page }, testInfo) => {
  await open(page, '10-attribute-values');
  await addAttributeRow(page);

  const name = page.locator('input[aria-label="Attribute Name"]');
  const value = page.locator('input[aria-label="Attribute Value"]');
  await expect(name).toHaveCount(1);
  await expect(value).toHaveCount(1);
  await name.fill('Attribute Value Field3');
  await expect(name).toHaveValue('Attribute Value Field3');

  const renderer = name.locator('xpath=ancestor::app-cedar-component-renderer');
  expect(
    await renderer
      .locator('mat-form-field')
      .evaluateAll((fields) =>
        fields.slice(0, 2).map((field) => field.querySelector('.mdc-floating-label--float-above') !== null),
      ),
    'Name and Value labels should occupy the same floating-label row',
  ).toEqual([true, true]);

  // The fixture starts at its minimum of one value; add a second so both the
  // page chips and all three actions are present, matching the deployed state.
  await renderer.locator('app-cedar-multi-pager button[mat-icon-button]').first().click();
  const geometry = await renderer.evaluate((element) => {
    const header = element.querySelector('app-cedar-component-header')!.getBoundingClientRect();
    const controls = element.querySelector('app-cedar-multi-pager')!.firstElementChild!.getBoundingClientRect();
    const action = element.querySelector('app-cedar-multi-pager button[mat-icon-button]')!.getBoundingClientRect();
    return {
      header: { bottom: header.bottom, center: header.top + header.height / 2 },
      controls: { top: controls.top },
      labelGap:
        Math.min(
          ...Array.from(
            element.querySelectorAll('app-cedar-input-attribute-value .mdc-floating-label'),
            (label) => label.getBoundingClientRect().top,
          ),
        ) - controls.bottom,
      actionCenter: action.top + action.height / 2,
      actionHeight: action.height,
      controlsHeight: controls.height,
    };
  });
  expect(geometry.labelGap, 'floating attribute labels need clearance below the pager').toBeGreaterThanOrEqual(6);
  if (!testInfo.project.name.endsWith('narrow')) {
    expect(Math.abs(geometry.header.center - geometry.actionCenter), JSON.stringify(geometry)).toBeLessThan(1);
  } else {
    expect(
      geometry.controls.top,
      'the pager should form a separate row below a narrow field title',
    ).toBeGreaterThanOrEqual(geometry.header.bottom);
  }
});

test('a new attribute-value row starts empty beneath its labels, not with redundant placeholders', async ({ page }) => {
  await open(page, '10-attribute-values');
  await addAttributeRow(page);

  const renderer = page.locator('app-cedar-component-renderer').filter({
    has: page.locator('input[aria-label="Attribute Name"]'),
  });
  const add = renderer.locator('app-cedar-multi-pager button[aria-label="Add empty instance here"]');
  await add.click();

  const name = renderer.locator('input[aria-label="Attribute Name"]');
  const value = renderer.locator('input[aria-label="Attribute Value"]');
  await expect(renderer.locator('mat-label')).toHaveText(['Attribute Name', 'Attribute Value']);
  await expect(name).toHaveValue('');
  expect(await name.getAttribute('placeholder')).toBeNull();
  await expect(value).toHaveValue('');
  expect(await value.getAttribute('placeholder')).toBeNull();
});

test('an unsafe attribute name stays visible with a local explanation', async ({ page }) => {
  await open(page, '10-attribute-values');
  await addAttributeRow(page);

  const name = page.locator('input[aria-label="Attribute Name"]');
  await name.fill('@context');

  await expect(name).toHaveValue('@context');
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('mat-error')).toHaveText('Attribute name "@context" is reserved for instance metadata.');

  await name.fill('safe attribute');
  await expect(name).toHaveAttribute('aria-invalid', 'false');
  await expect(page.locator('mat-error')).toHaveCount(0);
});

test('cloning an attribute value copies it and preserves the source page', async ({ page }) => {
  await open(page, '10-attribute-values');
  await addAttributeRow(page);

  const renderer = page.locator('app-cedar-component-renderer').filter({
    has: page.locator('input[aria-label="Attribute Name"]'),
  });
  const name = renderer.locator('input[aria-label="Attribute Name"]');
  const value = renderer.locator('input[aria-label="Attribute Value"]');
  await name.fill('a1');
  await value.fill('v1');

  await renderer.getByRole('button', { name: 'Add copy of this instance', exact: true }).click();
  await expect(name).toHaveValue('a1 copy');
  await expect(value).toHaveValue('v1');

  const emitted = await page.evaluate(() => document.querySelector('cedar-embeddable-editor')!.currentMetadata);
  expect(emitted._attribute).toEqual(['a1', 'a1 copy']);
  expect(valueOf(emitted, 'a1')).toBe('v1');
  expect(valueOf(emitted, 'a1 copy')).toBe('v1');

  const pages = renderer.getByRole('option');
  await expect(pages.filter({ hasText: '2' })).toHaveAttribute('aria-selected', 'true');
  await renderer.getByRole('option', { name: '1', exact: true }).click();
  await renderer.getByRole('option', { name: '2', exact: true }).click();
  await expect(name).toHaveValue('a1 copy');
  await renderer.getByRole('button', { name: 'Add copy of this instance', exact: true }).click();
  await expect(name).toHaveValue('a1 copy copy');
  await expect(value).toHaveValue('v1');
  await expect(pages.filter({ hasText: '2' })).toHaveAttribute('aria-selected', 'false');
  await expect(pages.filter({ hasText: '3' })).toHaveAttribute('aria-selected', 'true');

  await renderer.getByRole('option', { name: '1', exact: true }).click();
  await expect(name).toHaveValue('a1');
  await expect(value).toHaveValue('v1');
});

test('an attribute-value field survives save and reload', async ({ page }) => {
  await open(page, '10-attribute-values');
  await addAttributeRow(page);

  const name = page.locator('input[aria-label="Attribute Name"]');
  const value = page.locator('input[aria-label="Attribute Value"]');
  await name.fill('colour');
  await value.fill('blue');

  const saved = await page.evaluate(() => {
    const editor = document.querySelector('cedar-embeddable-editor')!;
    const instance = structuredClone(editor.currentMetadata);
    editor.instanceObject = instance;
    return instance;
  });

  expect(saved).toHaveProperty('@context');
  expect(saved).toHaveProperty('colour.@value', 'blue');
  expect(saved).not.toHaveProperty('dataContainer');
  expect(JSON.stringify(saved)).not.toContain('"_values"');
  expect(JSON.stringify(saved)).not.toContain('"_iris"');

  await expect(name).toHaveValue('colour');
  await expect(value).toHaveValue('blue');
  await expect(page.locator('app-cedar-embeddable-metadata-editor')).toBeVisible();
});

test('paging back to an unnamed attribute clears the preceding occurrence', async ({ page }) => {
  await open(page, '10-attribute-values');
  await addAttributeRow(page);

  const renderer = page.locator('app-cedar-component-renderer').filter({
    has: page.locator('input[aria-label="Attribute Name"]'),
  });
  const name = renderer.locator('input[aria-label="Attribute Name"]');
  const value = renderer.locator('input[aria-label="Attribute Value"]');
  await name.fill('colour');
  await value.fill('blue');
  await renderer.getByRole('button', { name: 'Add empty instance here', exact: true }).click();
  await expect(name).toHaveValue('');
  await expect(value).toHaveValue('');

  await renderer.getByRole('option', { name: '1', exact: true }).click();
  await expect(name).toHaveValue('colour');
  await expect(value).toHaveValue('blue');
  await renderer.getByRole('option', { name: '2', exact: true }).click();

  await expect(name, 'the unnamed page kept the preceding attribute name').toHaveValue('');
  await expect(value, 'the unnamed page kept the preceding attribute value').toHaveValue('');
});

test('an expansion panel collapses and expands', async ({ page }) => {
  await open(page, '03-nested-multi');
  const header = page.locator('mat-expansion-panel-header').first();
  await expect(header).toBeVisible();

  /**
   * A normal centre-click is deliberate. At narrow widths the pager used to
   * cover this point, switching instances instead of collapsing the panel.
   * The responsive pager row must leave the whole header as its own target.
   */
  await header.click();
  await page.waitForTimeout(400);
  await expectPixelBaseline(page, 'nested-collapsed.png', { fullPage: true });
});

for (const preset of [undefined, 'readonly'] as const) {
  test(`an element heading lines up with its fields${preset ? ' when read' : ''}`, async ({ page }) => {
    await open(page, '03-nested-multi', preset);
    // The element's name starts where a field's type icon does, the chevron leads the heading's
    // trailing marks, and those marks end where a field's end.
    const geometry = await page.evaluate(() => {
      const root = document.querySelector('cedar-embeddable-editor')!.shadowRoot!;
      const panel = root.querySelector('mat-expansion-panel')!;
      const heading = panel.querySelector('mat-expansion-panel-header')!;
      const field = panel.querySelector('.cee-element-content app-cedar-component-header')!;
      const box = (scope: Element, selector: string) => scope.querySelector(selector)!.getBoundingClientRect();
      const trailing = heading.querySelector('.header-trailing')!;
      // The marks follow the header, drawn over the room its trailing slot keeps for them.
      const drawn = panel.querySelector(':scope > app-cedar-component-marks')!;
      const marks = [trailing.firstElementChild!, ...drawn.children].map((mark) => mark.getBoundingClientRect());
      return {
        icon: box(field, '[data-field-type-icon]').left,
        title: box(heading, '.title-label').left,
        bodyLine: getComputedStyle(field.querySelector('.title-label')!).lineHeight,
        headingLine: getComputedStyle(heading.querySelector('.title-label')!).lineHeight,
        headerHeight: heading.getBoundingClientRect().height,
        chevronIsFirstMark: trailing.firstElementChild!.hasAttribute('data-disclosure'),
        chevronRight: box(heading, '[data-disclosure]').right,
        nextMarkLeft: marks.length > 1 ? marks[1].left : Infinity,
        headingEnd: box(drawn, '.property-iri').right,
        fieldEnd: box(field, '.property-iri').right,
      };
    });
    expect(Math.abs(geometry.title - geometry.icon)).toBeLessThan(1);
    expect(geometry.bodyLine).toBe('21px');
    expect(geometry.headingLine).toBe('24px');
    expect(geometry.headerHeight).toBe(48);
    expect(geometry.chevronIsFirstMark).toBe(true);
    expect(geometry.chevronRight).toBeLessThanOrEqual(geometry.nextMarkLeft);
    expect(Math.abs(geometry.headingEnd - geometry.fieldEnd)).toBeLessThan(1);
  });
}

test('a required field shows its indicator', async ({ page }) => {
  await open(page, '01-input-types');
  // `text` is the one deployed with withRequiredValue(true).
  await expect(page.getByText('text', { exact: false }).first()).toBeVisible();
  await expectPixelBaseline(page, 'required-indicator.png', { fullPage: true });
  // The raised mark must not make a required heading taller than an optional one, or the type icon
  // centred beside it no longer lines up with the label.
  const heights = await page.evaluate(() =>
    [...document.querySelector('cedar-embeddable-editor')!.shadowRoot!.querySelectorAll('app-cedar-component-header')]
      .filter((header) => header.querySelector('[data-field-type-icon]'))
      .map((header) => ({
        required: !!header.querySelector('.required-mark'),
        height: header.getBoundingClientRect().height,
      })),
  );
  const required = heights.filter((h) => h.required).map((h) => h.height);
  const optional = heights.filter((h) => !h.required).map((h) => h.height);
  expect(required.length).toBeGreaterThan(0);
  expect(new Set([...required, ...optional])).toEqual(new Set([optional[0]]));
});

/**
 * State coverage.
 *
 * The fixture screenshots above all capture an empty form in its default
 * configuration. That leaves whole Material surfaces unrendered — an audit of
 * the baselines against CEE's templates found 13 element types appearing in no
 * screenshot at all, led by `mat-error` (30 template occurrences) and
 * `mat-option` (26). Both only exist in a state a default-state screenshot
 * never reaches: a touched control, and an open overlay.
 *
 * That matters specifically for the Angular 15 hop. MDC restructured the
 * `mat-form-field` subscript wrapper, where errors and hints live, and moved
 * overlay positioning — so the two biggest gaps sat exactly on the two biggest
 * risks.
 */
test.describe('validation states', () => {
  /**
   * Touch each required field and leave it empty.
   *
   * Material's default ErrorStateMatcher only shows `mat-error` once a control
   * is touched or its form is submitted, so focusing and blurring is the whole
   * trick — no invalid input is needed for the `required` case.
   */
  test('required fields show warnings once touched', async ({ page }) => {
    await open(page, '06-validation');

    // Fields are addressed by aria-label, which carries the template property
    // name. Type attributes are not usable here: CEE renders email, link and
    // phone fields as `type="text"` and validates them on the FormControl.
    const names = ['required_text', 'short_text', 'an_email', 'a_link', 'a_phone'];
    for (const name of names) {
      const input = fieldBox(page, name);
      await expect(input).toBeVisible();
      await input.focus();
      await input.blur();
    }
    await page.waitForTimeout(300);

    await expect(page.locator('mat-error').first()).toBeVisible();
    await expectPixelBaseline(page, 'validation-required.png', { fullPage: true });
  });

  test('typed format errors appear immediately and clear live', async ({ page }) => {
    await open(page, '06-validation');

    const cases = [
      { name: 'short_text', invalid: 'abc', valid: 'abcdefgh' },
      { name: 'an_email', invalid: 'not-an-email', valid: 'valid@example.org' },
      { name: 'a_link', invalid: 'example', valid: 'https://example.org' },
      { name: 'a_phone', invalid: 'letters', valid: '+1 (650) 555-0100' },
    ];

    for (const entry of cases) {
      const input = fieldBox(page, entry.name);
      const error = input.locator('xpath=ancestor::mat-form-field').locator('mat-error');

      await input.fill(entry.invalid);
      await expect(input).toBeFocused();
      await expect(error, `${entry.name} did not report its error while typing`).toBeVisible();

      await input.fill(entry.valid);
      await expect(error, `${entry.name} did not clear its error as soon as the value became valid`).toBeHidden();
    }
  });

  test('an invalid email shows its own error', async ({ page }) => {
    await open(page, '06-validation');

    const email = fieldBox(page, 'an_email');
    await email.fill('not-an-email');
    await email.blur();
    await page.waitForTimeout(300);

    await expect(page.locator('mat-error').first()).toBeVisible();
    await expectPixelBaseline(page, 'validation-email.png', { fullPage: true });
  });

  test('text below its minLength shows the length error', async ({ page }) => {
    await open(page, '06-validation');

    // `short_text` carries withMinLength(8).
    const short = fieldBox(page, 'short_text');
    await short.fill('abc');
    await short.blur();
    await page.waitForTimeout(300);

    const error = short.locator('xpath=ancestor::mat-form-field').locator('mat-error');
    await expect(error).toBeVisible();
    await expect(error).toContainText('8');
    await expectPixelBaseline(page, 'validation-minlength.png', { fullPage: true });
  });
});

test.describe('open overlays', () => {
  /**
   * `mat-option` renders only while a panel is open, and overlays are attached
   * to the CDK overlay container rather than in place — a separate positioning
   * path from everything else in these baselines.
   */
  test('a select panel renders its options', async ({ page }) => {
    await open(page, '02-choices');

    await page.locator('mat-select').first().click();
    await page.waitForTimeout(400);

    await expect(page.locator('mat-option').first()).toBeVisible();
    await expectPixelBaseline(page, 'overlay-select-open.png', { fullPage: true });
  });
});

test.describe('filled state', () => {
  test('values render in the fields that hold them', async ({ page }) => {
    await open(page, '01-input-types');

    await fieldBox(page, 'text').fill('a filled value');
    await fieldBox(page, 'textarea', 'textarea').fill('a longer\nfilled value');
    await fieldBox(page, 'numeric').fill('42');
    await fieldBox(page, 'email').fill('someone@example.org');
    await fieldBox(page, 'link').fill('https://example.org/thing');
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.waitForTimeout(300);

    await expect(fieldBox(page, 'text')).toHaveValue('a filled value');
    await expect(fieldBox(page, 'textarea', 'textarea')).toHaveValue('a longer\nfilled value');
    await expect(fieldBox(page, 'numeric')).toHaveValue('42');
    await expect(fieldBox(page, 'email')).toHaveValue('someone@example.org');
    await expect(fieldBox(page, 'link')).toHaveValue('https://example.org/thing');
    await expectPixelBaseline(page, 'filled-values.png', { fullPage: true });
  });
});

test('temporal placeholders and decimal seconds fit without clipping', async ({ page }) => {
  await open(page, '09-temporal');

  /*
   * The shell, before its segments.
   *
   * Measuring each segment against its own box misses the failure that actually
   * shipped: the boxes were the right size and the shell around them was not.
   * It sat in a flex row that inherited `min-width: 0`, so a row a few pixels
   * short took them from here and cut the right stroke off `MM` — recorded in a
   * baseline as `HH:MN` and read by nobody as a defect.
   */
  const shells = page.locator('.cee-time-input-shell');
  expect(await shells.count()).toBeGreaterThan(0);
  const squeezed = await shells.evaluateAll((elements: HTMLElement[]) =>
    elements
      .filter((shell) => shell.scrollWidth > shell.clientWidth + 1)
      .map((shell) => `${shell.scrollWidth}px of content in ${shell.clientWidth}px`),
  );
  expect(squeezed, 'a clock shell must not be shrunk below the boxes it holds').toEqual([]);

  /*
   * The placeholders, measured as text.
   *
   * `scrollWidth` was what this compared against, and `scrollWidth` cannot see a
   * clipped placeholder: an empty input has nothing to scroll, so the assertion
   * passed while `MM` — 24.4px of text in a 23.6px box — lost the right stroke of
   * its second stem. Rendering the text on a canvas in the segment's own font is
   * what makes the comparison the one intended.
   */
  const segments = page.locator('.cee-time-segment');
  expect(await segments.count()).toBeGreaterThan(0);
  const clipped = await segments.evaluateAll((inputs: HTMLInputElement[]) => {
    const measure = document.createElement('canvas').getContext('2d')!;
    return inputs
      .map((input) => {
        const style = getComputedStyle(input);
        measure.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const available = input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        return { placeholder: input.placeholder, available, needed: measure.measureText(input.placeholder).width };
      })
      .filter((segment) => segment.needed > segment.available)
      .map((segment) => `${segment.placeholder} needs ${segment.needed.toFixed(1)}px, has ${segment.available}px`);
  });
  expect(clipped, 'a placeholder is wider than the box that shows it').toEqual([]);

  const fraction = page.getByRole('textbox', { name: /, select decimal seconds$/ });
  await fraction.fill('999');
  const fractionFit = await fraction.evaluate((input: HTMLInputElement) => ({
    clientWidth: input.clientWidth,
    scrollWidth: input.scrollWidth,
  }));
  expect(fractionFit.scrollWidth).toBeLessThanOrEqual(fractionFit.clientWidth + 1);
});

test('radio selection uses primary color and keeps Clear on the selected row', async ({ page }) => {
  await open(page, '02-choices');

  const selected = page.getByRole('radio', { checked: true });
  await expect(selected).toHaveAccessibleName('Beta');
  const row = selected.locator('xpath=ancestor::div[contains(@class, "choice-option-row")]');
  const clear = row.getByRole('button', { name: 'Clear', exact: true });
  await expect(clear).toBeVisible();

  const geometry = await row.evaluate((element) => {
    const radio = element.querySelector('mat-radio-button')!.getBoundingClientRect();
    const button = element.querySelector('button')!.getBoundingClientRect();
    const radioButton = element.querySelector('mat-radio-button')!;
    return {
      centers: [radio.top + radio.height / 2, button.top + button.height / 2],
      selectedColor: getComputedStyle(radioButton.querySelector('.mdc-radio__inner-circle')!).backgroundColor,
    };
  });
  expect(Math.abs(geometry.centers[0] - geometry.centers[1])).toBeLessThan(1);
  expect(geometry.selectedColor).toBe('rgb(15, 118, 134)');
});

/**
 * A required checkbox group states that it needs an answer.
 *
 * The widget decides this — `atLeastOneChecked` on its group — and for as long as
 * the template carried no `mat-error` the verdict was reached and shown to
 * nobody, which every stage but this one reports as working. Not one checkbox
 * field in any other fixture is required, so no baseline could have caught it.
 */
/**
 * A required checkbox group says so once it has been left empty, and not before.
 *
 * Every other widget waits for a touched or dirty control before stating a requirement, and this
 * one used to speak on first render — an empty form opened with red notices under its required
 * checkbox groups and nowhere else. Leaving a box is what makes it speak, as it is for a text field.
 */
test('a required checkbox group says so once it has been left empty, until an option is ticked', async ({ page }) => {
  await open(page, '25-required-choices');

  const group = page.locator('app-cedar-input-checkbox').first();
  const notice = group.locator('mat-error');
  await expect(notice, 'a form nobody has touched states no requirement').toHaveCount(0);

  const agree = group.getByRole('checkbox', { name: 'Agree' });
  await agree.focus();
  await agree.blur();
  await expect(notice).toBeVisible();
  await expect(notice).toHaveText(/at least one/i);

  await agree.click();
  await expect(notice).toHaveCount(0);

  await agree.click();
  await expect(group.locator('mat-error')).toBeVisible();
});

test('an optional checkbox group says nothing', async ({ page }) => {
  await open(page, '02-choices');

  await expect(page.locator('app-cedar-input-checkbox').first().locator('mat-error')).toHaveCount(0);
});

test('an unanswered required multi-select is invalid despite its model placeholder slot', async ({ page }) => {
  await open(page, '25-required-choices');

  const select = page.locator('app-cedar-input-select').first();
  const trigger = select.locator('mat-select');
  await expect(trigger).toHaveAttribute('aria-required', 'true');
  await expect(trigger).toHaveClass(/ng-invalid/);

  // Material exposes the error state after the user has visited the field.
  await trigger.focus();
  await trigger.blur();
  await expect(trigger).toHaveAttribute('aria-invalid', 'true');
  await expect(select.locator('mat-error')).toBeVisible();
  await expect(select.locator('mat-error')).toHaveText(/required/i);
});

/**
 * Read-only, a multiple-choice field reads as a list.
 *
 * Its chosen labels went into a text input through the form control, and the DOM
 * coerced the array on the way into `value`: `North,South`, with no space and
 * nothing to say it is more than one value. The only other read-only choice
 * baseline opens a template with no instance behind it, where the field holds
 * nothing at all, so the coercion appeared in no screenshot.
 */
test('a read-only multiple-choice field reads its values as a list', async ({ page }) => {
  await open(page, '25-required-choices', 'readonly', '25-required-choices-instance');

  const shown = page.locator('app-cedar-input-select input');
  await expect(shown).toHaveValue('North · South');
  await expectPixelBaseline(page.locator('app-cedar-input-select'), 'widget-select-multi-readonly.png');
});

test('a populated multi-select uses the focus color rather than the error color', async ({ page }) => {
  await open(page, '02-choices');

  const multi = page.locator('mat-select[aria-label="multi_list"]');
  await multi.click();
  await page.locator('mat-option').filter({ hasText: 'North' }).click();
  await page.locator('mat-option').filter({ hasText: 'South' }).click();
  await page.keyboard.press('Escape');

  await expect(multi.locator('mat-select-trigger')).toHaveText('North · South');

  const state = await page.evaluate(() => {
    const root = document.querySelector('cedar-embeddable-editor')!.shadowRoot!;
    const resolvedColor = (value: string) => {
      const probe = document.createElement('span');
      probe.style.color = value;
      root.appendChild(probe);
      const resolved = getComputedStyle(probe).color;
      probe.remove();
      return resolved;
    };
    const read = (label: string) => {
      const select = root.querySelector(`mat-select[aria-label="${label}"]`)!;
      const field = select.closest('mat-form-field')!;
      const arrow = select.querySelector('.mat-mdc-select-arrow')!;
      const style = getComputedStyle(select);
      return {
        invalid: field.classList.contains('mat-form-field-invalid'),
        arrowColor: getComputedStyle(arrow).color,
        focusColor: resolvedColor(style.getPropertyValue('--mat-sys-primary').trim()),
        errorColor: resolvedColor(style.getPropertyValue('--mat-sys-error').trim()),
      };
    };
    return { single: read('single_list'), multi: read('multi_list') };
  });

  expect(state.multi.invalid, 'two declared options made the multi-select invalid').toBe(false);
  expect(state.multi.arrowColor, 'the focused multi-select did not use the primary focus color').toBe(
    state.multi.focusColor,
  );
  expect(state.multi.arrowColor, "the valid multi-select used Material's error color").not.toBe(state.multi.errorColor);
  expect(state.single.invalid).toBe(false);
});

test('a bounded multi-select rejects its first over-limit pick without erasing loaded answers', async ({ page }) => {
  await open(page, '02-choices', undefined, '02-choices-bounded-instance');
  await recordChanges(page);

  const select = page.locator('mat-select[aria-label="bounded_list"]');
  await expect(select).toContainText('Up');
  await expect(select).toContainText('Down');
  await select.click();
  await page.locator('mat-option').filter({ hasText: 'Sideways' }).click();
  await page.keyboard.press('Escape');

  await expect(select).toContainText('Up');
  await expect(select).toContainText('Down');
  await expect(select).not.toContainText('Sideways');
  const metadata = await currentMetadata(page);
  expect(((metadata._bounded_list ?? []) as unknown[]).map(literalOf)).toEqual(['Up', 'Down']);
  expect(await changeDetails(page), 'a rejected pick changed the serialized instance').toEqual([]);
});

test.describe('config presets', () => {
  /**
   * The base preset hides the header and footer so diffs reflect the form. This
   * covers them, and with them `mat-toolbar`, which appears in no other baseline.
   */

  /**
   * Read-only mode swaps inputs for plain text in several widgets and
   * suppresses every `mat-error`. The domain suite covers the flag; nothing
   * covered what it looks like.
   */
  test('readonly: inputs are not editable', async ({ page }) => {
    await open(page, '01-input-types', 'readonly');
    const paragraph = page.locator('.non-iterable-component').filter({ hasText: 'textarea property description' });
    // A field's type icon names its type, so reading does not repeat it as text.
    await expect(paragraph.locator('[data-field-type-icon]')).toHaveCount(1);
    await expect(page.locator('.cee-field-type')).toHaveCount(0);
    await expect(paragraph.locator('.cee-spec-box')).toBeEmpty();
    await expectPixelBaseline(page, 'preset-readonly.png', { fullPage: true });
  });

  /**
   * The screenshot beside this pins the whole read-only page, which makes it the thing that
   * moves when any pixel does. What a numeric field calls its type is worth stating in words
   * as well, because that is a decision rather than a rendering.
   */
  test('readonly: a numeric field names no XSD type', async ({ page }) => {
    await open(page, '01-input-types', 'readonly');

    await expect(page.locator('app-cedar-spec-box').filter({ hasText: 'integer' })).toHaveCount(1);
    await expect(page.getByText('xsd:'), "no reader should meet the template's type vocabulary").toHaveCount(0);
  });

  test('readonly: choice widgets', async ({ page }) => {
    await open(page, '02-choices', 'readonly');
    const choices = page.getByRole('radio').or(page.getByRole('checkbox'));
    await expect(choices).toHaveCount(5);
    for (const choice of await choices.all()) await expect(choice).toBeDisabled();
    await expect(page.getByRole('combobox')).toHaveCount(0);
    await expect(page.getByRole('radio', { name: 'Beta (default)', exact: true })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: 'One (default)', exact: true })).toBeChecked();
    await expectPixelBaseline(page, 'preset-readonly-choices.png', { fullPage: true });
  });
});

test('the editor shrinks to its host without horizontal overflow', async ({ page }) => {
  await open(page, '17-real-flat');

  const layout = await page.evaluate(() => {
    const host = document.querySelector('cedar-embeddable-editor');
    const header = host?.shadowRoot?.querySelector('.template-header');
    const actions = host?.shadowRoot?.querySelector('.template-actions');
    const rect = (element: Element | null | undefined) => element?.getBoundingClientRect();

    return {
      viewportWidth: document.documentElement.clientWidth,
      documentWidth: document.documentElement.scrollWidth,
      host: rect(host),
      header: rect(header),
      actions: rect(actions),
    };
  });

  expect(layout.documentWidth, 'CEE must not make the embedding document wider than its viewport').toBeLessThanOrEqual(
    layout.viewportWidth,
  );
  expect(layout.host).toBeTruthy();
  expect(layout.header).toBeTruthy();
  expect(layout.actions).toBeTruthy();
  expect(layout.header!.left).toBeGreaterThanOrEqual(layout.host!.left);
  expect(layout.header!.right).toBeLessThanOrEqual(layout.host!.right);
  expect(layout.actions!.left).toBeGreaterThanOrEqual(layout.host!.left);
  expect(layout.actions!.right).toBeLessThanOrEqual(layout.host!.right);
});

test('element headings establish hierarchy without doubling the first content gap', async ({ page }) => {
  await open(page, '18-real-nested', 'readonly');
  await page.locator('.page-break-paginator-container mat-chip-option', { hasText: '2' }).first().click();
  await page.waitForTimeout(300);

  const panel = page.locator('mat-expansion-panel', { hasText: 'Wrapper then Nested (single)' }).first();
  const readMetrics = () =>
    panel.evaluate((element) => {
      const header = element.querySelector(':scope > mat-expansion-panel-header')!.getBoundingClientRect();
      const title = element.querySelector(':scope > mat-expansion-panel-header mat-panel-title')!;
      const firstFieldHeader = element
        .querySelector(
          ':scope > .mat-expansion-panel-content-wrapper > .mat-expansion-panel-content > .mat-expansion-panel-body > .cee-element-content > app-cedar-component-renderer:first-of-type > .non-iterable-component > app-cedar-component-header',
        )!
        .getBoundingClientRect();
      const titleStyle = getComputedStyle(title);
      return {
        fontSize: titleStyle.fontSize,
        fontWeight: titleStyle.fontWeight,
        headerHeight: header.height,
        contentGap: firstFieldHeader.top - header.bottom,
      };
    });

  expect(await readMetrics()).toEqual({ fontSize: '18px', fontWeight: '500', headerHeight: 48, contentGap: 4 });
});

test('page navigation keeps its controls in a compact row', async ({ page }) => {
  await open(page, '17-real-flat', 'readonly');

  const pager = await page.locator('.page-break-paginator-container').evaluate((element) => {
    const box = element.getBoundingClientRect();
    const rangeLabel = element.querySelector('.mat-mdc-paginator-range-label');
    const rangeStyle = rangeLabel ? getComputedStyle(rangeLabel) : null;
    return {
      height: box.height,
      hiddenRangeMargin: rangeStyle?.margin ?? null,
    };
  });

  expect(pager.height, 'page controls should fit in one 48px row').toBeLessThanOrEqual(48);
  expect(pager.hiddenRangeMargin, 'the hidden Material range label must not reserve space').toBe('0px');
});

test('numeric units are inset from the input outline', async ({ page }) => {
  // Editable, because a read-only field with no instance behind it states its specification in a
  // box instead of rendering a numeric control for the unit to sit in.
  await open(page, '17-real-flat');

  const unitInset = await page.locator('.cee-numeric-unit', { hasText: 'mg' }).evaluate((unit) => {
    const field = unit.closest('mat-form-field')!.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(unit);
    const text = range.getBoundingClientRect();
    return field.right - text.right;
  });

  expect(unitInset, 'unit text should not touch the field outline').toBeGreaterThanOrEqual(10);
});

/**
 * The bounds hint, as a reader meets it.
 *
 * It used to read `min: 0; max: 100;` — abbreviated, semicolon-delimited and
 * assembled from string fragments in the component while every other visible
 * string came from a language bundle. Asserting the rendered text is what makes
 * the wording a commitment rather than an implementation detail, and it covers
 * the three shapes independently: both bounds, a decimal limit alone, and all
 * three at once.
 */
test('numeric fields state their bounds in words', async ({ page }) => {
  await open(page, '17-real-flat');

  // Fields are addressed by aria-label, as elsewhere in this suite.
  const hintFor = (label: string) =>
    page
      .locator('app-cedar-input-numeric')
      .filter({ has: fieldBox(page, label) })
      .locator('mat-hint');

  await expect(hintFor('Numeric Field')).toHaveText('Minimum: 0, Maximum: 100');
  await expect(hintFor('Numeric Decimal (4 dp)')).toHaveText('Decimal places: 4');
  await expect(hintFor('Numeric Decimal (2 dp)')).toHaveText('Minimum: 0, Maximum: 1000, Decimal places: 2');
});

/**
 * The spinner steps a numeric field by the precision the field declares.
 *
 * The browser's default step is one, which is right for an integer and wrong for a field declaring
 * two decimal places: the arrows stepped past every value the field is for and snapped a typed
 * `1.25` to a whole number. The step is derived from the declared type and places, so the arrows
 * move by the smallest amount the field records.
 */
test('the spinner steps a numeric field by its declared precision', async ({ page }) => {
  await open(page, '17-real-flat');

  const twoPlaces = fieldBox(page, 'Numeric Decimal (2 dp)');
  const fourPlaces = fieldBox(page, 'Numeric Decimal (4 dp)');
  await expect(twoPlaces).toHaveAttribute('step', '0.01');
  await expect(fourPlaces).toHaveAttribute('step', '0.0001');

  await twoPlaces.fill('1.25');
  await twoPlaces.press('ArrowUp');

  await expect(twoPlaces).toHaveValue('1.26');
});

/**
 * One type size for a field's label and for the value inside it.
 *
 * They were two. CEE's chrome is `$cee-font-size`, and Material's typography
 * config named only a font family — so a form field took M2's `subtitle-1` and
 * `body-1`, both 16px, for the text a user types. A temporal row showed a 14px
 * label, a 16px date and a 14px clock in the same row.
 *
 * Asserted as an equality between the two rather than against a number, so it
 * stays true if the size is ever changed and false if only one of them is. It
 * It had to be a DOM assertion: this changed the type size of every field on the
 * page and both corpus baselines still passed, the budget then being a ratio on
 * pages thousands of pixels tall. The budget is absolute now, so a repeat would be
 * caught in pixels too — the assertion stays because it names the property that must
 * hold, which a screenshot never does.
 */
test('a field states its label and its value at one size', async ({ page }) => {
  await open(page, '17-real-flat');

  const mismatched = await page.locator('input, textarea').evaluateAll((controls: HTMLInputElement[]) =>
    controls
      // Radio and checkbox inputs are Material's own, visually hidden behind a
      // drawn control, and carry a size nobody sees.
      .filter((control) => control.type !== 'radio' && control.type !== 'checkbox')
      .map((control) => {
        const renderer = control.closest('app-cedar-component-renderer');
        const label = renderer?.querySelector(':scope > * > app-cedar-component-header .title');
        if (!label) {
          return null;
        }
        const labelSize = getComputedStyle(label).fontSize;
        const valueSize = getComputedStyle(control).fontSize;
        return labelSize === valueSize ? null : `${label.textContent!.trim()}: label ${labelSize}, value ${valueSize}`;
      })
      .filter((problem): problem is string => problem !== null),
  );

  expect(mismatched, 'a label and the value under it should be one size').toEqual([]);
});

/**
 * One clipped screenshot per widget.
 *
 * The twelve full-page fixtures above are the wrong instrument for a widget-level
 * regression, and the footer rebrand proved it: a new logo, a new organisation
 * name and a new link changed 0.708% of the desktop page and 0.897% of the
 * narrow one, against the 1% ratio the config applied at the time, and
 * `preset-chrome` reported green. Nothing about that is specific to footers. A single
 * widget is a small fraction of any of these pages, so a widget that rendered wrong
 * after the Material 15 MDC rewrite could move every pixel it owned and still come in
 * under the page's budget.
 *
 * The ratio is gone — every screenshot carries the same absolute budget now — so this
 * is no longer the only sensitive instrument. Clipping still buys two things a page
 * shot cannot: a failure names the widget instead of handing
 * over a full-page diff to search, and the baselines are small enough to review.
 *
 * Mutation-tested, because a claim like that is worth checking rather than
 * asserting. Shifting the section break's left padding from 10px to 14px — its
 * own text moves 4px, nothing else on the page moves, which is the shape of an
 * MDC restyle — changes 674 pixels. That is 0.059% of the desktop `05-static-paged`
 * page and 0.107% of the narrow one, so **both full-page baselines pass**, in both
 * projects, while both clipped section-break baselines fail. That is the whole
 * gap, in one measurement.
 *
 * `nth` is here because two widgets share a component: a text field and a
 * textarea are both `app-cedar-input-text`, and a single- and multi-select list
 * are both `app-cedar-input-select`. Each entry asserts its own element exists
 * before shooting, so a table that drifts out of step with a fixture fails
 * loudly rather than silently screenshotting the wrong element.
 *
 * Not listed, deliberately:
 *  - `app-time-picker` and `app-date-picker` are children of
 *    `app-cedar-input-datetime`, so its clip already contains them, and the time
 *    picker has its own tests below.
 *  - `app-cedar-multi-pager` already has `pager.png`, clipped for this reason.
 *  - `app-cedar-static-youtube` is covered semantically in
 *    `cross-browser-smoke.spec.ts`, where the iframe navigation is intercepted.
 *    A screenshot of third-party YouTube UI would depend on live network content
 *    and would not be a stable assertion about CEE.
 *  - `app-orcid-details` and `app-ror-details` only render after a term is
 *    selected, which needs a reachable authority service.
 */
const WIDGETS: { name: string; selector: string; fixture: string; nth: number; touched?: boolean }[] = [
  { name: 'input-text', selector: 'app-cedar-input-text', fixture: '01-input-types', nth: 0 },
  { name: 'input-textarea', selector: 'app-cedar-input-text', fixture: '01-input-types', nth: 1 },
  { name: 'input-numeric', selector: 'app-cedar-input-numeric', fixture: '01-input-types', nth: 0 },
  { name: 'input-email', selector: 'app-cedar-input-email', fixture: '01-input-types', nth: 0 },
  { name: 'input-phone', selector: 'app-cedar-input-phone', fixture: '01-input-types', nth: 0 },
  { name: 'input-link', selector: 'app-cedar-input-link', fixture: '01-input-types', nth: 0 },
  { name: 'input-datetime', selector: 'app-cedar-input-datetime', fixture: '01-input-types', nth: 0 },
  { name: 'input-checkbox', selector: 'app-cedar-input-checkbox', fixture: '02-choices', nth: 0 },
  // The same widget with an answer required of it, which is the only state that
  // draws its notice — once the group has been left empty, so the first box is
  // focused and left before the photograph. Every other checkbox fixture leaves
  // the field optional.
  {
    name: 'input-checkbox-required',
    selector: 'app-cedar-input-checkbox',
    fixture: '25-required-choices',
    nth: 0,
    touched: true,
  },
  { name: 'input-multiple-choice', selector: 'app-cedar-input-multiple-choice', fixture: '02-choices', nth: 0 },
  { name: 'input-select', selector: 'app-cedar-input-select', fixture: '02-choices', nth: 0 },
  { name: 'input-select-multi', selector: 'app-cedar-input-select', fixture: '02-choices', nth: 1 },
  // Same widget, with a maximum the template declared. Its hint states the
  // number; the unbounded one above shows no hint at all.
  { name: 'input-select-multi-bounded', selector: 'app-cedar-input-select', fixture: '02-choices', nth: 2 },
  { name: 'input-controlled', selector: 'app-cedar-input-controlled', fixture: '04-controlled-terms', nth: 0 },
  { name: 'input-orcid', selector: 'app-cedar-input-orcid', fixture: '08-authority', nth: 0 },
  { name: 'input-ror', selector: 'app-cedar-input-ror', fixture: '08-authority', nth: 0 },
  { name: 'input-pfas', selector: 'app-cedar-input-pfas', fixture: '08-authority', nth: 0 },
  { name: 'input-pmid', selector: 'app-cedar-input-pmid', fixture: '08-authority', nth: 0 },
  { name: 'input-rrid', selector: 'app-cedar-input-rrid', fixture: '08-authority', nth: 0 },
  { name: 'input-nih-grant', selector: 'app-cedar-input-nih-grant', fixture: '08-authority', nth: 0 },
  { name: 'input-doi', selector: 'app-cedar-input-doi', fixture: '08-authority', nth: 0 },
  {
    name: 'input-attribute-value',
    selector: 'app-cedar-input-attribute-value',
    fixture: '10-attribute-values',
    nth: 0,
  },
  { name: 'static-rich-text', selector: 'app-cedar-static-rich-text', fixture: '05-static-paged', nth: 0 },
  { name: 'static-section-break', selector: 'app-cedar-static-section-break', fixture: '05-static-paged', nth: 0 },
  { name: 'static-page-break', selector: 'app-cedar-static-page-break', fixture: '05-static-paged', nth: 0 },
  { name: 'static-image', selector: 'app-cedar-static-image', fixture: '05-static-paged', nth: 0 },
  { name: 'timezone-picker', selector: 'app-timezone-picker', fixture: '07-timezone', nth: 0 },
] as const;

/*
 * No budget of its own any more.
 *
 * These clipped shots carried `maxDiffPixels: 120` while the config allowed every
 * other screenshot 1% of its own area — the absolute budget was introduced here,
 * for the smallest images, and the tall pages that most needed it kept the ratio.
 * The config now applies the same 120 to everything, so an override here would
 * only restate it. `playwright.config.ts` holds the number and the reasoning.
 */

test.describe('widgets, clipped', () => {
  for (const widget of WIDGETS) {
    test(`${widget.name} renders as recorded`, { tag: PIXEL_ONLY }, async ({ page }) => {
      await open(page, widget.fixture);
      if (widget.fixture === '10-attribute-values') await addAttributeRow(page);

      const all = page.locator(widget.selector);
      expect(
        await all.count(),
        `${widget.fixture} has no ${widget.selector}[${widget.nth}] — the WIDGETS table is out of step with the fixture`,
      ).toBeGreaterThan(widget.nth);

      const element = all.nth(widget.nth);
      await expect(element).toBeVisible();
      if (widget.touched) {
        const box = element.getByRole('checkbox').first();
        await box.focus();
        await box.blur();
        await expect(element.locator('mat-error')).toBeVisible();
      }
      await expectPixelBaseline(element, `widget-${widget.name}.png`);
    });
  }
});

/**
 * The version stamp, which the screenshots deliberately cannot see.
 *
 * screenshot.css hides it so the baselines survive a version bump, and that
 * removed the only thing watching it — a stamp that silently stopped rendering,
 * or rendered `undefined`, would now cost nothing. Asserted here instead, where
 * the check is about the text rather than about pixels, and where it can compare
 * against the manifest rather than against a hard-coded string that would have to
 * be edited at every hop.
 */
test.describe('the version stamp', { tag: WIDTH_INDEPENDENT }, () => {
  const declared = JSON.parse(readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8'))
    .version as string;

  test("is published on window and rendered in the form's title block", async ({ page }) => {
    await open(page, '01-input-types');

    expect(
      await page.evaluate(() => (window as { cedarEmbeddableEditorVersion?: string }).cedarEmbeddableEditorVersion),
    ).toBe(declared);

    const stamp = page.locator('.cee-version');
    await expect(stamp).toHaveText(declared);
    // Hidden from the screenshot, not from the page: an embedder still sees it.
    await expect(stamp).toBeVisible();
  });

  test('links the CEE identity to its npm package', async ({ page }) => {
    await open(page, '01-input-types');

    const productLink = page.locator('.logo-block');
    await expect(productLink).toHaveAttribute('href', 'https://www.npmjs.com/package/cedar-embeddable-editor');
    await expect(productLink).toHaveAttribute('target', '_blank');
  });
});

/**
 * The mark, with CEE's name and version stamp beside it.
 *
 * The identity is no taller than the mark: the name and the stamp share a left edge to its right and
 * sit within its height. Beside a title with a description it keeps to the top of the row, level with
 * the title. At a narrow width it takes a row of its own, so the title has the full width below it.
 */
test(
  'identity and artifact version remain separate in a narrow embedding pane',
  { tag: WIDTH_INDEPENDENT },
  async ({ page }) => {
    await open(page, '01-input-types');
    const editor = page.locator('cedar-embeddable-editor');
    await editor.evaluate((el) => {
      (el as HTMLElement).style.width = '175px';
    });
    const logo = page.locator('.logo-block');
    const provenance = page.locator('.template-provenance');
    await expect(provenance).toBeVisible();
    await expect
      .poll(async () => {
        const identity = (await logo.boundingBox())!;
        const version = (await provenance.boundingBox())!;
        return version.y - identity.y - identity.height;
      })
      .toBeGreaterThanOrEqual(0);
    const version = (await provenance.boundingBox())!;
    const header = (await page.locator('.template-header').boundingBox())!;
    expect(version.x + version.width).toBeLessThanOrEqual(header.x + header.width + 1);
  },
);

test.describe('the identity', { tag: WIDTH_INDEPENDENT }, () => {
  for (const width of [1280, 480]) {
    test(`sets the name and the stamp beside the mark at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page, '17-real-flat', undefined, undefined, undefined, '&f=showTemplateDescription');
      const box = async (selector: string) => (await page.locator(selector).boundingBox())!;
      const [mark, name, stamp, title] = await Promise.all(
        ['.header-image', '.cee-name', '.cee-version', '.template-label'].map(box),
      );

      // Browser coordinate conversion can add a few millionths of a CSS pixel.
      expect(mark.width).toBeCloseTo(40, 5);
      expect(mark.height).toBeCloseTo(40, 5);
      expect(name.x).toBeCloseTo(mark.x + mark.width + 8, 5);
      expect(stamp.x).toBeCloseTo(name.x, 5);
      expect(stamp.y).toBeGreaterThanOrEqual(name.y + name.height);
      expect(name.y).toBeGreaterThanOrEqual(mark.y);
      expect(stamp.y + stamp.height).toBeLessThanOrEqual(mark.y + mark.height);
      if (width === 1280) expect(mark.y).toBeCloseTo(title.y, 0);
      else expect(title.y).toBeGreaterThanOrEqual(mark.y + mark.height);
    });
  }
});

/*
 * Expand All, Collapse All and the download menu, ending where the fields' marks end.
 *
 * Between 520px and 1100px the header stacks and those buttons take a row of
 * their own, shared with the paginator when the template has page breaks. That
 * row used to be `space-between`, which reads as "paginator left, buttons right"
 * only while there are two things in it: a template with no page breaks put its
 * buttons at the left edge instead.
 *
 * No baseline covers that band — the two screenshot projects sit at 1280 and 480,
 * either side of it — so the width is set here, and the claim is a measurement
 * rather than an image.
 *
 * In preview mode the host supplies the heading, and the header holds the actions
 * alone. It was a flex row there, which shrank the actions to their content and
 * put the buttons at the left edge at every width above 520px.
 */
test.describe('the header actions', { tag: WIDTH_INDEPENDENT }, () => {
  const rightEdges = (page: Page) =>
    page.locator('.template-header').evaluate((header) => {
      const root = header.getRootNode() as ShadowRoot;
      const glyphs = [...header.querySelectorAll('.expand-buttons svg')];
      return {
        // The column the fields' marks share ends with a field's property glyph.
        field: Math.round(root.querySelector('.template-content .property-iri svg')!.getBoundingClientRect().right),
        buttons: Math.round(glyphs.at(-1)!.getBoundingClientRect().right),
      };
    });

  for (const [fixture, arrangement] of [
    ['01-input-types', 'alone in their row'],
    ['05-static-paged', 'sharing the row with a paginator'],
  ] as const) {
    test(`reach the right edge ${arrangement}`, async ({ page }) => {
      await page.setViewportSize({ width: 900, height: 900 });
      await open(page, fixture);

      const edges = await rightEdges(page);
      expect(edges.buttons, "the last action ends where a field's property glyph ends").toBe(edges.field);
    });

    for (const width of [900, 1280])
      test(`reach the right edge ${arrangement} in preview at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await open(page, fixture, undefined, undefined, undefined, '&f=previewMode');

        const edges = await rightEdges(page);
        expect(edges.buttons, "the last action ends where a field's property glyph ends").toBe(edges.field);
      });
  }
});

/**
 * Wait until the lookup that typing started has finished.
 *
 * A lookup starts 400 ms after the last keystroke and then takes a random share of up to
 * half a second for an authority and two seconds for a controlled term, so no fixed pause
 * covers it. The fixtures configure no lookup service, so every lookup ends in the failure
 * row, which only a finished lookup can draw. The absence checks that follow then see the
 * state the finished lookup left rather than the state before it.
 */
const lookupSettled = (page: Page): Promise<void> =>
  expect(page.locator('mat-option.lookup-failed'), 'the lookup the typing started did not finish').toBeVisible({
    timeout: 10_000,
  });

test.describe('external authority fields', { tag: WIDTH_INDEPENDENT }, () => {
  test('typing does not raise an error', async ({ page }) => {
    await open(page, '04-controlled-terms');

    const orcid = fieldBox(page, 'contributor');
    await expect(orcid).toBeVisible();
    await orcid.pressSequentially('dav', { delay: 60 });
    await lookupSettled(page);

    await expect(page.locator('mat-error'), 'a partly typed search term is not an invalid value').toHaveCount(0);
  });

  test('the character typed is not swallowed', async ({ page }) => {
    await open(page, '04-controlled-terms');

    const orcid = fieldBox(page, 'contributor');
    await orcid.pressSequentially('dav', { delay: 60 });
    await lookupSettled(page);

    await expect(orcid).toHaveValue('dav');
  });

  /**
   * The message is real, at the right moment: free text that names no term is
   * discarded on blur, and *then* the field says so.
   */
  test('free text is reported once it has actually been discarded', async ({ page }) => {
    await open(page, '04-controlled-terms');

    const orcid = fieldBox(page, 'contributor');
    await orcid.pressSequentially('not a real researcher', { delay: 20 });
    await lookupSettled(page);
    await orcid.blur();

    // The notice appears once the text has been discarded, so the checks after it see the result.
    await expect(page.locator('.input-warning')).toHaveCount(1);
    await expect(orcid).toHaveValue('');
    await expect(page.locator('mat-error')).toHaveCount(0);
  });
});

/**
 * All seven authority widgets, on the one fixture that carries them.
 *
 * `04-controlled-terms` has only ORCID and ROR, and the other five are copies
 * of those two that had drifted — which is why a defect present in six of them
 * went unseen. Parameterised so a new authority type is covered by adding one
 * line to `generate-fixtures.mjs`.
 */
const AUTHORITY_FIELDS = [
  ['contributor_orcid', 'ORCID'],
  ['institution_ror', 'ROR'],
  ['chemical_pfas', 'PFAS'],
  ['citation_pmid', 'PubMed'],
  ['resource_rrid', 'RRID'],
  ['award_nih', 'NIH Grant'],
  ['dataset_doi', 'DOI'],
] as const;

test.describe('every external authority widget', { tag: WIDTH_INDEPENDENT }, () => {
  for (const [name, label] of AUTHORITY_FIELDS) {
    /**
     * REGRESSION: a validator pointed at the search control instead of the
     * stored value rejected every intermediate state, so the field said "not a
     * valid X and has been cleared" on the first keystroke — over a field that
     * had not been cleared, above a working autocomplete.
     */
    test(`${label}: typing raises no error and keeps the text`, async ({ page }) => {
      await open(page, '08-authority');

      const input = fieldBox(page, name);
      await expect(input).toBeVisible();
      await input.pressSequentially('dav', { delay: 40 });
      await lookupSettled(page);

      await expect(page.locator('mat-error')).toHaveCount(0);
      await expect(input).toHaveValue('dav');
    });

    /**
     * REGRESSION: six of the seven left free text in the box on blur, over an
     * instance holding nothing — the field looked filled and read back blank.
     * ORCID was the only one that reconciled; ROR had the machinery but never
     * bound it to a blur event, and the other five had no blur handler at all.
     */
    test(`${label}: free text is discarded on blur, and said so`, async ({ page }) => {
      await open(page, '08-authority');

      const input = fieldBox(page, name);
      await input.pressSequentially('zzz nonsense', { delay: 15 });
      await lookupSettled(page);
      await input.blur();

      await expect(page.locator('.input-warning')).toHaveCount(1);
      await expect(input, 'text naming no term cannot be saved, so it must not linger').toHaveValue('');
      await expect(page.locator('mat-error')).toHaveCount(0);
      await expect(page.locator('.input-warning')).toHaveCSS('color', 'rgb(180, 83, 9)');
    });

    test(`${label}: missing lookup configuration shows a visible search error`, async ({ page }) => {
      await open(page, '08-authority');
      const input = fieldBox(page, name);
      await input.fill('test search');
      await expect(page.locator('mat-option.lookup-failed')).toContainText('Search failed');
      await input.fill('another search');
      await expect(page.locator('mat-option.lookup-failed')).toContainText('Search failed');
    });

    /** Each widget's message names its own authority. */
    test(`${label}: the message names the right authority`, async ({ page }) => {
      await open(page, '08-authority');

      const input = fieldBox(page, name);
      await input.pressSequentially('zzz nonsense', { delay: 15 });
      await lookupSettled(page);
      await input.blur();

      await expect(page.locator('.input-warning')).toContainText(label);
    });
  }
});

/**
 * The cache-busting itself, because it is the kind of fix that can silently stop
 * working.
 *
 * The first attempt did exactly that: it resolved the bundle path with
 * `__dirname`, which does not exist in this package, and a `try/catch` turned the
 * failure into a constant — so every run requested the same URL and nothing was
 * busted. It passed 86 tests while doing nothing.
 */
test.describe('the served bundle', { tag: WIDTH_INDEPENDENT }, () => {
  test('is fetched at a URL keyed to its mtime', async ({ page }) => {
    const requested: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('cedar-embeddable-editor.js')) {
        requested.push(r.url());
      }
    });

    await open(page, '01-input-types');

    expect(requested, 'the bundle should be fetched exactly once').toHaveLength(1);
    expect(requested[0], 'the URL carries the bundle version').toContain(`?b=${BUNDLE_VERSION}`);
    expect(BUNDLE_VERSION, 'the version is the real mtime, not a fallback').toMatch(/^\d+/);
  });
});

/**
 * Two behaviours ported here from Angular component specs, which are now deleted.
 *
 * Of forty legacy specs, thirty-eight asserted `expect(component).toBeTruthy()` and
 * went. Two looked like real coverage. The domain harness deliberately loads no
 * Angular, so a component method guarded by a template `*ngIf` is beyond it by
 * construction — which is what both of these were — so they came here.
 *
 * Browser tests rather than harness reproductions, because both original specs
 * drove their methods directly with `jasmine.createSpyObj`, asserting that a method
 * returned what it returned. Asserting through what a user would see instead means
 * a test cannot pass while the feature is broken in a way the mocks did not model.
 *
 * Both ports are mutation-verified, and neither was on the first attempt. The
 * render-decision test kills a mutant that makes the content always render. The two
 * choice tests killed nothing until the mechanism behind them was traced — every
 * single-line mutant was masked by a redundant second path — and the mutants that do
 * kill them are named in their comment. Mutation testing is the difference between a
 * port and a hope; on both counts here it changed what got deleted and when.
 */
test.describe('ported from the deleted component specs', { tag: WIDTH_INDEPENDENT }, () => {
  /**
   * Where a choice field's value comes from, traced — because these two tests
   * initially killed no mutant, and the reason turned out to be worth writing down.
   *
   * What matters to a user: a template default fills an empty choice field, and a
   * value the document already holds is **not** overwritten by that default. Getting
   * the second wrong is data loss that looks like a working form, because the field
   * still shows *a* value, just not theirs.
   *
   * The actual sequence, from instrumenting the paths and reading the console:
   *
   *  1. `DataObjectBuilderHandler` seeds `selectedByDefault` into the instance. The
   *     default is applied by the **data layer**, before any widget exists.
   *  2. The widget's `populateItemsOnLoad` then reads the data object, finds the
   *     seeded value already there, takes its "existing `@value`" branch and sets the
   *     control. Its own default-applying loop is never reached in this path.
   *  3. An injected instance arrives **after** the widget has initialised —
   *     `populateItemsOnLoad` runs once and sees the seeded default, never the
   *     injected value. What puts the injected value on screen is
   *     `ActiveComponentRegistryService.updateViewToModel`, which pushes the model
   *     into the widget through `setCurrentValue`.
   *
   * So every mechanism here is doubly covered, and that is why single mutants all
   * survived. Disabling `populateItemsOnLoad`'s guard is an *equivalent* mutant: it
   * falls through to the default loop, which applies the same value the guard would
   * have set, because the data layer had already seeded it. Disabling that loop is
   * masked by the seeding; disabling the seeding is masked by the loop.
   *
   * **The mutants that do kill these tests**, both confirmed by rebuilding and
   * running — quote them to anyone who suspects these assertions of being decorative:
   *
   *   - `default fills empty`: disable the seeding in `DataObjectBuilderHandler`
   *     **and** the default loop in `populateItemsOnLoad`. Either alone is masked.
   *   - `injected value is not overwritten`: disable the literal push in
   *     `ActiveComponentRegistryService.updateViewToModel`.
   *
   * Which is what retired `cedar-input-multiple-choice.component.spec.ts`. It
   * asserted that `populateItemsOnLoad` did not call a `jasmine.createSpyObj` mock
   * with the default — a claim about a method whose every branch is redundant with
   * something else. These assert the outcome instead, through the real
   * `instanceObject` entry point.
   */
  test('a template default fills an empty choice field', async ({ page }) => {
    await open(page, '11-choice-default');

    const checked = page.getByRole('radio', { checked: true });
    await expect(checked).toHaveCount(1);
    await expect(checked).toHaveAccessibleName('Limited');
  });

  test('an injected value is not overwritten by the template default', async ({ page }) => {
    await open(page, '11-choice-default', undefined, '11-choice-default-instance');

    const checked = page.getByRole('radio', { checked: true });
    await expect(checked, 'exactly one option selected').toHaveCount(1);
    await expect(checked, "the instance says Private; the template's default is Limited").toHaveAccessibleName(
      'Private',
    );
  });

  /**
   * From `cedar-component-renderer.component.spec.ts`, whose three cases covered
   * every branch of `shouldRenderContentOfNonIterable`.
   *
   * `isMultiPage()` is `!(checkbox || list)`. So a list field is multiple but not
   * paged and always shows its content, while a paged field with no instances shows
   * none — there is no occurrence to show, and its pager says so in edit mode.
   * The fixture puts all three cases on one page in this order, and the
   * observable consequence is whether a content area exists inside each field
   * container.
   */
  test('a multi field renders its content only when it has something to show', async ({ page }) => {
    await open(page, '12-render-decision');

    const fields = page.locator('.non-iterable-component');
    await expect(fields, 'fixture should render three fields').toHaveCount(3);

    const expected = [
      ['list_no_values', 1, 'a list field is multi but not paged, so it always shows its content'],
      ['paged_no_instances', 0, 'paged with no instances: nothing to show, so no content area'],
      ['paged_one_instance', 1, 'paged with one instance: content shown'],
    ] as const;

    for (const [name, count, why] of expected) {
      const field = fields.nth(expected.findIndex((e) => e[0] === name));
      await expect(field.locator('app-cedar-component-header'), `field order changed: expected ${name}`).toContainText(
        name,
      );
      await expect(field.locator('.child-component-content'), `${name}: ${why}`).toHaveCount(count);
    }
  });

  test('read-only empty multi fields keep their specification label without editor-only instance messaging', async ({
    page,
  }) => {
    await open(page, '12-render-decision');

    const emptyEditableField = page.locator('.non-iterable-component').nth(1);
    await expect(emptyEditableField.locator('app-cedar-component-header')).toContainText('paged_no_instances');
    await expect(emptyEditableField).toContainText('No instances yet');

    await open(page, '12-render-decision', 'readonly');

    const emptyReadOnlyField = page.locator('.non-iterable-component').nth(1);
    await expect(emptyReadOnlyField.locator('app-cedar-component-header')).toContainText('paged_no_instances');
    await expect(emptyReadOnlyField.locator('.child-component-content')).toHaveCount(1);
    await expect(emptyReadOnlyField).not.toContainText('No instances yet');
    await expect(emptyReadOnlyField.locator('mat-chip-listbox')).toHaveCount(0);
  });
});

test.describe('declared non-enumerated defaults', { tag: WIDTH_INDEPENDENT }, () => {
  test('editable: a new instance starts with text, numeric, temporal and controlled-term defaults', async ({
    page,
  }) => {
    await open(page, '23-declared-defaults');

    await expect(fieldBox(page, 'title')).toHaveValue('Draft record');
    await expect(fieldBox(page, 'measurement')).toHaveValue('42.5');
    await expect(page.getByRole('textbox', { name: /, select date$/ })).not.toHaveValue('');
    await expect(fieldBox(page, 'organism')).toHaveValue('Homo sapiens');

    const metadata = await page.evaluate(() => document.querySelector('cedar-embeddable-editor')!.currentMetadata);
    expect(valueOf(metadata, '_title')).toBe('Draft record');
    expect(valueOf(metadata, '_measurement')).toBe('42.5');
    expect(valueOf(metadata, '_collected_on')).toBe('2026-08-20');
    expect(termOf(metadata, '_organism')).toEqual({
      iri: 'http://purl.obolibrary.org/obo/NCBITaxon_9606',
      label: 'Homo sapiens',
    });
  });

  test('rendering does not overwrite fields a supplied instance left blank', async ({ page }) => {
    await open(page, '23-declared-defaults', undefined, '23-declared-defaults-blank-instance');

    await expect(fieldBox(page, 'title')).toHaveValue('');
    await expect(fieldBox(page, 'measurement')).toHaveValue('');
    await expect(page.locator('app-cedar-input-datetime input')).toHaveValue('');
    await expect(fieldBox(page, 'organism')).toHaveValue('');

    const metadata = await page.evaluate(() => document.querySelector('cedar-embeddable-editor')!.currentMetadata);
    expect(JSON.stringify(metadata)).not.toContain('Draft record');
    expect(JSON.stringify(metadata)).not.toContain('42.5');
    expect(JSON.stringify(metadata)).not.toContain('2026-08-20');
    expect(JSON.stringify(metadata)).not.toContain('Homo sapiens');
    expect(JSON.stringify(metadata)).not.toContain('NCBITaxon_9606');
  });

  test('read-only template view states numeric, temporal and term defaults as specification facts', async ({
    page,
  }) => {
    await open(page, '23-declared-defaults', 'readonly');

    const measurement = page.locator('.non-iterable-component').filter({ hasText: 'measurement' });
    const collectedOn = page.locator('.non-iterable-component').filter({ hasText: 'collected_on' });
    await expect(measurement.locator('.cee-spec-box')).toContainText('default 42.5');
    await expect(collectedOn.locator('.cee-spec-box')).toContainText('default 2026-08-20');
    await expect(measurement.locator('input')).toHaveCount(0);
    await expect(collectedOn.locator('input')).toHaveCount(0);
    // A term default names its ontology after it, inside its link, as a branch does.
    const organism = page.locator('.non-iterable-component').filter({ hasText: 'organism' });
    const term = organism.locator('.cee-spec-box-link').filter({ hasText: 'Homo sapiens' });
    await expect(term).toHaveText('Homo sapiens (NCBITAXON)');
    await expect(term).toHaveAttribute('href', /\/ontologies\/NCBITAXON\?p=classes&conceptid=/);
  });

  // An instance page shows what was recorded. The specification in a blank field's box read as a
  // recorded value: a controlled-term field listed each class its constraint permits, where a chosen
  // term would appear. A blank field is an empty box, as it is in an editable instance.
  test('read-only supplied instance shows explicitly blank fields as empty boxes', async ({ page }) => {
    await open(page, '23-declared-defaults', 'readonly', '23-declared-defaults-blank-instance');

    await expect(page.locator('.cee-spec-box')).toHaveCount(0);
    // Read-only, a text value is drawn in a box that grows, so that a long value wraps.
    await expect(fieldBox(page, 'title', 'textarea')).toHaveValue('');
    await expect(fieldBox(page, 'measurement')).toHaveValue('');
    await expect(page.locator('app-cedar-input-datetime input')).toHaveValue('');
    await expect(fieldBox(page, 'organism')).toHaveValue('');
    await expect(fieldBox(page, 'organism')).toBeVisible();
    const organism = page.locator('.non-iterable-component').filter({ hasText: 'organism' });
    await expect(organism).not.toContainText('Homo sapiens');
    await expect(organism).not.toContainText('NCBITAXON');
    // Nor does the template's declared default stand in for the value the instance left blank.
    for (const declared of ['Draft record', '42.5', '2026-08-20']) {
      await expect(page.locator('cedar-embeddable-editor')).not.toContainText(declared);
    }
  });
});

/**
 * Every route a value can arrive by, now that no widget populates itself.
 *
 * `CedarInputMultipleChoiceComponent.populateItemsOnLoad` is gone. It read the data
 * object in `ngOnInit` and set its control from it, which was redundant: every load
 * path — `templateObject`, `instanceObject`, `templateAndInstanceObject`, and the
 * sample-template loader, which assembles the combined object and funnels into it —
 * ends at `initDataFromInstance` → `renderInstance`, and that sweeps
 * `ActiveComponentRegistryService.updateViewToModel` across every child. One
 * mechanism, uniformly applied.
 *
 * Deleting it was checked path by path first, comparing both the checked radio and
 * `currentMetadata` before and after: identical on all six cases below. These tests
 * hold that, so the redundancy cannot quietly stop being redundant.
 *
 * The paged cases are the ones that earn their place. A widget created *after* the
 * initial sweep — by paging to another occurrence — was never part of it, so if
 * anything still depended on a widget populating itself in `ngOnInit`, reading the
 * second occurrence is where it would show. Its two occurrences hold `Public` and
 * `Private`, neither of them the template's default of `Limited`, so a default
 * leaking through is visible rather than coincidentally right.
 *
 * Note the sibling `CedarInputSelectComponent.populateItemsOnLoad` survives and must:
 * same name, unrelated job — it fills the dropdown's *option list*, not a value.
 */
test.describe('a choice value reaches the widget by every load path', { tag: WIDTH_INDEPENDENT }, () => {
  const checkedRadio = (page: import('@playwright/test').Page) => page.getByRole('radio', { checked: true });

  test('templateObject alone applies the template default', async ({ page }) => {
    await open(page, '11-choice-default');
    await expect(checkedRadio(page)).toHaveCount(1);
    await expect(checkedRadio(page)).toHaveAccessibleName('Limited');
  });

  test('the combined templateAndInstanceObject input keeps the instance value', async ({ page }) => {
    await open(page, '11-choice-default', undefined, '11-choice-default-instance', 'combined');
    await expect(checkedRadio(page), 'exactly one option selected').toHaveCount(1);
    await expect(checkedRadio(page), 'the combined input takes a different branch in the editor').toHaveAccessibleName(
      'Private',
    );
  });

  for (const mode of ['separate', 'combined'] as const) {
    test(`each occurrence shows its own value (${mode} inputs)`, async ({ page }) => {
      await open(page, '13-paged-choice', undefined, '13-paged-choice-instance', mode);

      await expect(checkedRadio(page), 'first occurrence').toHaveAccessibleName('Public');

      const chips = page.locator('app-cedar-multi-pager mat-chip-option');
      await expect(chips, 'the fixture declares two occurrences').toHaveCount(2);
      await chips.nth(1).click();
      await page.waitForTimeout(400);

      // The widget for this occurrence was not part of the initial sweep, so this is
      // the assertion that would fail if anything still needed a widget to populate
      // itself on init.
      await expect(checkedRadio(page), 'second occurrence, after paging').toHaveAccessibleName('Private');
    });
  }
});

/**
 * A configuration CEE cannot use is reported, not swallowed.
 *
 * The shipped declarations catch a misspelled key for a TypeScript host writing a
 * literal, and can say nothing about the likelier route in: a JavaScript host, whose
 * configuration has been type-checked by nobody. That used to be answered with
 * silence, and a key that is silently ignored looks exactly like one that works.
 *
 * Driven through the real custom element rather than the validator directly —
 * `config-validation.spec.ts` covers the rules — because what is being asserted
 * here is that the check is *wired to the boundary* at all.
 */
test.describe('an unusable configuration', { tag: WIDTH_INDEPENDENT }, () => {
  const errorsWhileLoading = async (page: import('@playwright/test').Page, extra: string): Promise<string[]> => {
    const errors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error' && message.text().includes('CEE ERROR')) {
        errors.push(message.text());
      }
    });
    await open(page, '01-input-types', undefined, undefined, undefined, extra);
    return errors;
  };

  test('names an unknown key and suggests the one meant', async ({ page }) => {
    const errors = await errorsWhileLoading(page, '&n=readOnlyMod');
    expect(errors.join('\n'), 'a misspelled key should be reported').toContain(
      'Unknown configuration key "readOnlyMod"',
    );
    expect(errors.join('\n'), 'and the near miss named').toContain('Did you mean "readOnlyMode"?');
  });

  test('says nothing about a configuration it can use', async ({ page }) => {
    const errors = await errorsWhileLoading(page, '&f=readOnlyMode');
    expect(errors.join('\n'), 'a valid configuration must not be reported').not.toContain('configuration key');
  });
});

/**
 * The other half of the trust boundary: markup a *template* author wrote.
 *
 * `markup in an instance value` below asserts that instance-authored HTML is
 * sanitized. This asserts the same for template-authored HTML, which used to be
 * rendered verbatim on the strength of an assumption no embedder was told about —
 * that the host, not its users, chooses which template loads.
 *
 * Assertion-only, and `19-template-markup` is deliberately absent from `FIXTURES`:
 * its content is adversarial rather than representative, and a screenshot would
 * record what a sanitizer's output happens to look like rather than what it must
 * never do.
 */
test.describe('template rich text', { tag: WIDTH_INDEPENDENT }, () => {
  const shadowHtml = (page: import('@playwright/test').Page): Promise<string> =>
    page.evaluate(() => document.querySelector('cedar-embeddable-editor')!.shadowRoot!.innerHTML);

  test('cannot execute, and keeps its formatting, under the default policy', async ({ page }) => {
    await open(page, '19-template-markup');
    // The broken image has had time to fail, which is what would fire its handler.
    await page.waitForTimeout(500);

    const ran = await page.evaluate(() => window.__templateMarkupRan === true);
    expect(ran, 'a handler from template rich text executed').toBe(false);

    const html = await shadowHtml(page);
    expect(html, 'an event handler survived sanitizing').not.toContain('onerror');
    expect(html, 'a javascript: URL survived sanitizing').not.toContain('javascript:');
    expect(html, 'an AngularJS directive survived sanitizing').not.toContain('ng-click');
    expect(html, 'an iframe survived sanitizing').not.toContain('<iframe');

    /*
     * The half that protects the feature rather than the origin. Angular's own
     * sanitizer would pass every assertion above and fail all of these, because it
     * has no `style` in its attribute allowlist — which is the entire reason this
     * field has a policy of its own.
     */
    expect(html, 'inline styles must survive: they are what rich text is for').toContain('rgb(12, 34, 56)');
    expect(html, 'font sizing must survive').toContain('font-size');
    expect(html, 'tables must survive').toContain('<table');
    expect(html, 'table attributes must survive').toContain('colspan');
    expect(html, 'lists must survive').toContain('<li');
    expect(html, 'inline data images must survive').toContain('data:image/png;base64');
    expect(html, 'safe links must survive').toContain('https://example.org/ok');
    expect(await page.locator('text=styled text').count(), 'the text itself must still render').toBeGreaterThan(0);
  });

  /**
   * `trustTemplateRichText` renders the author's markup as written.
   *
   * Asserted through an attribute the policy would have removed rather than by
   * letting a handler fire: the proof needed is that the key reaches the pipe, and
   * an assertion that waits for a failed image load to run script is a slower and
   * flakier way to learn the same thing.
   */
  test('renders verbatim when the host asks for it by name', async ({ page }) => {
    await open(page, '19-template-markup', undefined, undefined, undefined, '&f=trustTemplateRichText');

    const html = await shadowHtml(page);
    expect(html, 'trustTemplateRichText did not reach the rich-text pipe').toContain('ng-click');
    expect(html, 'trusted markup should be verbatim').toContain('<iframe');
  });
});

/**
 * The rest of what a template author writes.
 *
 * Rich text is the only string rendered as HTML, so it is the only one with a
 * policy. Everything else an author controls reaches the page as interpolated text
 * or as a URL — a section break's label and help text, an image field's `src`, a
 * video field's link, and the messages the two resolvers produce when they refuse
 * one. Each is safe by a different mechanism, and each was a property of the code
 * that no test at render level held: the resolvers have unit coverage for hostile
 * input, which says what they return and nothing about what is drawn.
 *
 * `20-static-markup` is absent from `FIXTURES` for the same reason as
 * `19-template-markup`: a screenshot of a refusal records what a refusal happens to
 * look like.
 */
test.describe('template-authored strings that are not rich text', () => {
  const probes = (page: Page) =>
    page.evaluate(() => {
      const root = document.querySelector('cedar-embeddable-editor')!.shadowRoot!;
      return {
        html: root.innerHTML,
        heading: root.querySelector('.section-break-header')?.textContent ?? '',
        // An element carrying the attribute is one of the fixture's strings that
        // became markup. Counted page-wide, since a Material overlay can leave the
        // shadow root.
        becameMarkup: document.querySelectorAll('[data-static-markup]').length,
        images: root.querySelectorAll('img').length,
        frames: root.querySelectorAll('iframe').length,
      };
    });

  test('are shown as text, and never become markup or a URL the browser follows', async ({ page }) => {
    await open(page, '20-static-markup');
    // Long enough for the broken image to have failed, which is what would fire the
    // handler written into every one of these strings.
    await page.waitForTimeout(500);

    expect(
      await page.evaluate(() => window.__staticMarkupRan === true),
      'a handler from a template-authored string executed',
    ).toBe(false);

    const { html, heading, becameMarkup, images, frames } = await probes(page);
    expect(becameMarkup, 'a template-authored string was parsed as markup').toBe(0);
    expect(images, 'an image element was built from a URL that cannot address an image').toBe(0);
    expect(frames, 'an iframe was built from a host that merely ends in the YouTube one').toBe(0);

    // The other half: refusing to render it must not amount to hiding it. An author
    // fixes what they can see, so the label reads back exactly as it was typed.
    expect(heading, 'the section-break label should render as the text it is').toContain(
      'onerror="window.__staticMarkupRan = true"',
    );

    expect(html, 'the javascript: image URL should be refused by scheme').toContain('cannot address an image');
    expect(html, 'the data: image URL should be refused for not carrying an image').toContain('other than an image');
    expect(html, 'the lookalike host should be named').toContain('youtube.com.evil.example');
    expect(html, 'and refused as a video').toContain('only YouTube videos can be embedded');
    expect(html, 'a rejected data: URL should be named by media type, not quoted whole').not.toContain('PHNjcmlwdD');
  });

  /**
   * The section break's help text is the one string here that is not on screen
   * until it is asked for. It reaches a sighted reader as the tooltip Material
   * shows on hover and on keyboard focus, and a screen reader as the visually
   * hidden text after the heading. Both are checked, the second because a screen
   * reader has no other route to it.
   */
  test('reach the help tooltip as text too', async ({ page }) => {
    await open(page, '20-static-markup');

    // The section break's own help icon, rather than the first tooltip on the page:
    // the header's expand, collapse and download controls carry tooltips of their own.
    const help = page.locator('app-cedar-static-section-break mat-icon.icon-help').first();
    // Standalone CEE must compile the shared Sass size even when the host does
    // not provide the design-token CSS custom properties.
    await expect(help).toHaveCSS('width', '16px');
    await expect(help).toHaveCSS('height', '16px');
    await expect(help.locator('svg')).toHaveAttribute('data-cedar-icon', 'help');
    const bounds = await help.evaluate((host) => {
      const outer = host.getBoundingClientRect();
      const svg = host.querySelector('svg')!.getBoundingClientRect();
      return { width: svg.width, height: svg.height, top: svg.top - outer.top, left: svg.left - outer.left };
    });
    expect(bounds).toEqual({ width: 16, height: 16, top: 0, left: 0 });
    // The mark is named for what it holds, and the hidden text after the heading holds it. A
    // description on the mark as well would have a screen reader read it twice.
    await expect(help).toHaveAccessibleName('Description');
    await expect(help).toHaveAccessibleDescription('');
    const hidden = page.locator('app-cedar-static-section-break > .cdk-visually-hidden').first();
    await expect(hidden).toHaveText(/^Help .*onerror="window\.__staticMarkupRan = true"/);

    await help.hover();
    const tooltip = page.locator('.mat-mdc-tooltip-surface').first();
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText('onerror="window.__staticMarkupRan = true"');
    // The shared tooltip surface rather than Material's dark one, although this host declares no
    // CEDAR properties.
    await expect(tooltip).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(tooltip).toHaveCSS('color', 'rgba(0, 0, 0, 0.87)');
    await expect(tooltip).toHaveCSS('border-top-color', 'rgb(215, 224, 223)');

    const { becameMarkup } = await probes(page);
    expect(becameMarkup, 'the help text was parsed as markup').toBe(0);
  });

  test('does not repeat a section-break description behind a help icon in read-only mode', async ({ page }) => {
    await open(page, '20-static-markup', 'readonly');

    await expect(page.locator('app-cedar-static-section-break mat-icon.icon-help')).toHaveCount(0);
  });
});

/**
 * An attribute-value field the instance says nothing about.
 *
 * A template declares the property and an instance need not carry a slot for it, so
 * a field nobody has filled in arrives with no node at that path at all. CEE treated
 * that as data missing rather than as an unfilled field: the pager reported it from
 * `ngDoCheck`, once per change-detection pass for as long as the form stayed open,
 * and the add button had no list to splice into and turned the click away without
 * anything reaching the screen.
 *
 * Driven through the real element rather than the handlers, because what broke was
 * the whole path from the loaded document to the button — the handler tests would
 * have passed on an instance built with the slot already there.
 */
test.describe('an attribute-value field with no slot in the instance', { tag: WIDTH_INDEPENDENT }, () => {
  const ceeErrors = (page: Page): string[] => {
    const errors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error' && message.text().includes('CEE ERROR')) {
        errors.push(message.text());
      }
    });
    return errors;
  };

  const attributeRows = (page: Page): Promise<number> =>
    page.evaluate(
      () =>
        document
          .querySelector('cedar-embeddable-editor')!
          .shadowRoot!.querySelectorAll('app-cedar-input-attribute-value').length,
    );

  test('loads without reporting the absent slot as an error', async ({ page }) => {
    const errors = ceeErrors(page);
    await open(page, '10-attribute-values', undefined, '10-attribute-values-unfilled-instance');
    // `ngDoCheck` runs on every pass, so a report would arrive repeatedly rather than
    // once — long enough here for more than one.
    await page.waitForTimeout(500);

    expect(errors.join('\n'), 'an unfilled attribute-value field is not a missing instance').not.toContain(
      'data in instance',
    );
  });

  test('adds an attribute when asked, having had nowhere to add one', async ({ page }) => {
    const errors = ceeErrors(page);
    await open(page, '10-attribute-values', undefined, '10-attribute-values-unfilled-instance');

    expect(await attributeRows(page), 'the field starts with no attributes').toBe(0);

    await page.getByRole('button', { name: 'Add empty instance here' }).first().click();

    await expect.poll(() => attributeRows(page), { message: 'clicking add should produce an attribute row' }).toBe(1);
    await expect(page.getByRole('textbox', { name: 'Attribute Name' }).first()).toBeVisible();
    expect(errors.join('\n'), 'adding should raise nothing').not.toContain('data in instance');
  });
});

/**
 * Instance values are sanitized; template-authored rich text is not.
 *
 * `TrustHtmlPipe` (`keepHtml`) is `bypassSecurityTrustHtml`, and it used to be applied
 * to three things: the static rich-text field's body, a text field's own value when
 * `isRichText`, and pager labels built from values. The first is content a *template
 * author* wrote. The other two are **instance data**, arriving with whatever document
 * the host page loaded — and CEE is embedded in someone else's page, so trusting them
 * handed an instance author script execution in that origin.
 *
 * `isRichText` is set by `checkHTMLContent`, which asks whether the *value* looks like
 * HTML, from `onReadOnlyModeChange(true)`. So the trigger was the data and the gate was
 * read-only mode: a documented viewer mode, no exotic config needed. Verified before
 * the fix — an inert probe element was parsed into live DOM.
 *
 * The two instance sinks now use `safeHtml`, which sanitizes rather than bypasses. The
 * static rich-text field keeps `keepHtml`, deliberately: a template author is already
 * trusted with the form's structure, and stripping their formatting would break a
 * documented feature to no benefit.
 *
 * The probe value carries both halves, so one assertion distinguishes all three possible
 * behaviours. `<b>` is safe formatting and survives sanitization — its presence proves
 * the field was not simply escaped wholesale, which would have been a regression dressed
 * up as a fix. The `onerror` handler is what sanitization removes, and it sets a window
 * flag and nothing else.
 */
test.describe('markup in an instance value', { tag: WIDTH_INDEPENDENT }, () => {
  test('is escaped, not rendered, while the field is editable', async ({ page }) => {
    await open(page, '01-input-types', undefined, '14-markup-in-a-value');

    expect(await page.locator('[data-safe-markup]').count(), 'an editable field shows text').toBe(0);
    const asText = await page.evaluate(() =>
      Array.from(
        document.querySelector('cedar-embeddable-editor')!.shadowRoot!.querySelectorAll('input,textarea'),
      ).some((e) => (e as HTMLInputElement).value.includes('<b data-safe-markup')),
    );
    expect(asText, 'the field should hold the markup verbatim as its value').toBe(true);
  });

  test('is sanitized, not trusted, when read-only renders it as HTML', async ({ page }) => {
    const handlerRan: string[] = [];
    page.on('console', (m) => {
      if (m.text().includes('__handlerRan')) handlerRan.push(m.text());
    });

    await open(page, '01-input-types', 'readonly', '14-markup-in-a-value');

    // Safe formatting survives — this is still a rich-text render, not an escape.
    await expect(page.locator('b'), 'sanitizing must not strip safe formatting from a rich-text value').not.toHaveCount(
      0,
    );

    // The handler does not.
    const ran = await page.evaluate(() => window.__handlerRan === true);
    expect(ran, 'an event handler from an instance value executed').toBe(false);

    const handlers = await page.evaluate(
      () =>
        Array.from(document.querySelector('cedar-embeddable-editor')!.shadowRoot!.querySelectorAll('*')).filter((e) =>
          e.hasAttribute('onerror'),
        ).length,
    );
    expect(handlers, 'an onerror attribute survived sanitization').toBe(0);
    // The empty image exists only to carry the injection probe; its authored decorative alternative survives.
    await expect(page.locator('cedar-embeddable-editor img[src="data:,"]')).toHaveAttribute('alt', '');
    expect(handlerRan, 'the handler produced console output, so it ran').toEqual([]);
  });
});

/**
 * Each authority field asks its own endpoint.
 *
 * `ExternalAuthorityLookupService` replaced seven near-identical services with one,
 * which is a clear win and moved a per-field decision into a table: each descriptor
 * names the two paths its endpoints hang off. The table had no test. A descriptor
 * carrying another authority's path, or a widget wired to the wrong descriptor,
 * would send a field to the wrong service — and because every one of them answers
 * the same shape, the field would keep working against something live and fail only
 * in ways nobody would attribute to a table of paths.
 *
 * The `authority` preset points the base at an unroutable host, and this intercepts
 * the requests, so the assertion is on what CEE *asked for*. That covers the
 * descriptor table, the wiring, and the query parameter, without a live service and
 * without leaving the machine.
 *
 * Requests are fulfilled with an empty result rather than aborted: aborting surfaces
 * as a lookup error in the widget, which is a different behaviour from a search that
 * found nothing, and this test is about the request rather than the response.
 */
test.describe('external authority endpoints', { tag: WIDTH_INDEPENDENT }, () => {
  const FIELDS = [
    // The path segment, not the authority's name: PFAS is served under `comp-tox`
    // and NIH Grant under `nih-grant`. These are the bridge server's own routes,
    // which CEE now derives rather than being handed by a host, so asserting on
    // them is asserting on the real thing rather than on a harness invention.
    { label: 'contributor_orcid', authority: 'orcid' },
    { label: 'institution_ror', authority: 'ror' },
    { label: 'chemical_pfas', authority: 'comp-tox' },
    { label: 'citation_pmid', authority: 'pmid' },
    { label: 'resource_rrid', authority: 'rrid' },
    { label: 'award_nih', authority: 'nih-grant' },
    { label: 'dataset_doi', authority: 'doi' },
  ] as const;

  for (const { label, authority } of FIELDS) {
    test(`${label} searches the ${authority} endpoint`, async ({ page }) => {
      const asked: string[] = [];
      await page.route('**/ext-auth/**', async (route) => {
        asked.push(route.request().url());
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ found: 0, results: {} }),
        });
      });

      await open(page, '08-authority', 'authority');

      const field = fieldBox(page, label);
      await expect(field, `no field labelled ${label} in 08-authority`).toBeVisible();
      // Typed rather than filled: the widget searches on input, and `fill` can land as
      // a single event that the debounce swallows.
      await field.pressSequentially('probe', { delay: 40 });

      // Typing can issue partial queries before the final debounced request. Wait
      // for the complete query, rather than letting an earlier request satisfy
      // readiness and then inspecting the final query before it has been sent.
      await expect(async () => {
        expect(
          asked.some((u) => new URL(u).searchParams.get('q') === 'probe'),
          `${label} issued no search request for the complete query`,
        ).toBe(true);
      }).toPass({ timeout: 5000 });

      const wrong = asked.filter((u) => !u.includes(`/ext-auth/${authority}/`));
      expect(wrong, `${label} asked another authority's endpoint`).toEqual([]);
    });
  }

  /**
   * REGRESSION, and the reason this is parameterised.
   *
   * Clicking a suggestion blurs the input, and the blur arrives before Material
   * reports the selection — so a blur handler that reconciles immediately reads
   * no selection, decides the typed text names no term, and clears the value
   * being chosen. It emptied the box and pushed null to the host on 7 of 24
   * clicks.
   *
   * It went unfixed for a long time because this assertion covered PFAS alone
   * while the defect sat in the base class behind five widgets, so it read as
   * one flaky test rather than a bug in all of them. The blur assertion beside
   * it has always run over every authority; this one now does too. ORCID and ROR
   * used to carry their own copies of the flow, kept for the record panels they
   * alone had; with the panels gone all seven run the same base class, and this
   * loop is what holds them to it.
   */
  // `authority` is the path segment the bridge server serves that authority under,
  // which is what the route below has to match: PFAS is `comp-tox` and NIH Grant is
  // `nih-grant`.
  for (const { label: fieldName, authority, name } of [
    { label: 'contributor_orcid', authority: 'orcid', name: 'ORCID' },
    { label: 'institution_ror', authority: 'ror', name: 'ROR' },
    { label: 'chemical_pfas', authority: 'comp-tox', name: 'PFAS' },
    { label: 'citation_pmid', authority: 'pmid', name: 'PubMed' },
    { label: 'resource_rrid', authority: 'rrid', name: 'RRID' },
    { label: 'award_nih', authority: 'nih-grant', name: 'NIH Grant' },
    { label: 'dataset_doi', authority: 'doi', name: 'DOI' },
  ] as const) {
    test(`${name}: a returned term can be selected and reaches the host metadata`, async ({ page }) => {
      const id = `https://example.org/${authority}/DETERMINISTIC-1`;
      const label = `Deterministic ${name} result`;
      await page.route(`**/ext-auth/${authority}/search**`, async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ found: true, results: { [id]: { name: label } } }),
        });
      });

      await open(page, '08-authority', 'authority');
      const field = fieldBox(page, fieldName);
      await field.pressSequentially('deterministic', { delay: 40 });
      const option = page.locator('mat-option').filter({ hasText: label });
      await expect(option, 'the authority response did not become a selectable option').toBeVisible({ timeout: 5000 });
      await option.click();

      await expect(field, 'clicking a suggestion must not clear the field it selects').toHaveValue(`${label} - ${id}`);
      const metadata = await page.evaluate(() => document.querySelector('cedar-embeddable-editor')!.currentMetadata);
      expect(JSON.stringify(metadata), 'the selected authority term did not reach currentMetadata').toContain(id);
      expect(JSON.stringify(metadata)).toContain(label);

      /*
       * What the suffix control says it does, now there is a value for it to act
       * on. Every one of them read "Show Details" — which named no subject and did
       * not say where it went. The accessible name disagreed with the tooltip and
       * was untranslated English.
       *
       * All seven are links out now. ORCID and ROR used to expand a record panel in
       * place instead, and said "show" rather than "open"; the panels are gone, so
       * the branch that distinguished them is gone with them and this asserts one
       * rule over the whole set. Both strings are asserted to be the same one so
       * they cannot drift apart again.
       */
      const expected = `Open the ${name} page`;
      const suffix = page
        .locator('mat-form-field')
        .filter({ has: fieldBox(page, fieldName) })
        .locator('a[mat-icon-button]')
        .first();

      await expect(suffix, 'the record control names its authority').toHaveAttribute('aria-label', expected);
      await suffix.hover();
      await expect(
        page.locator('.mat-mdc-tooltip-surface'),
        'the tooltip and the accessible name are the same string',
      ).toHaveText(expected);

      /*
       * Clicking a field that already holds its term offers nothing.
       *
       * `inputFocused` re-emits the value to reopen the panel, so a populated field
       * arrived at `filter` with its own compound `Label - iri` as the query, and the
       * base returned `[selectedData]` — the panel opened with one suggestion that was
       * the value already in the box. Returning an empty list instead only moved the
       * problem: the template then read "No results found" over a term that had been
       * found. So the autocomplete is disabled while the box shows its own term.
       *
       * Asserted per authority rather than once, because this lives in the shared base
       * and the two widgets that used to hand-roll it are the ones a reader would
       * expect to differ.
       */
      await field.click();
      await expect(
        page.locator('mat-option'),
        'a settled field must not offer its own value back, nor claim it was not found',
      ).toHaveCount(0);

      // Editing it makes suggestions useful again, so they come back.
      await field.press('End');
      await field.press('Backspace');
      await expect(page.locator('mat-option'), 'editing the value must reopen the search').not.toHaveCount(0);
    });
  }
});

test.describe('controlled terminology selection', () => {
  test('a returned term can be selected and reaches the host metadata', async ({ page }) => {
    const id = 'http://purl.obolibrary.org/obo/NCBITaxon_9606';
    const label = 'Homo sapiens';
    // The harness sets `terminologyBaseUrl` to the discard port; CEE appends the
    // search path, which is its own and not the host's to move.
    await page.route('http://127.0.0.1:47888/unused/bioportal/integrated-search', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        // The terminology server's own wire keys, which is what CEE reads at that
        // boundary — `id` is a short identifier there and the IRI is under `@id`.
        body: JSON.stringify({ collection: [{ id, '@id': id, prefLabel: label }] }),
      });
    });

    await open(page, '04-controlled-terms');
    const field = fieldBox(page, 'organism');
    await field.pressSequentially('Homo', { delay: 40 });
    const option = page.locator('mat-option').filter({ hasText: label });
    await expect(option, 'the terminology response did not become a selectable option').toBeVisible({ timeout: 6000 });
    await option.click();

    await expect(field).toHaveValue(label);
    const metadata = await page.evaluate(() => document.querySelector('cedar-embeddable-editor')!.currentMetadata);
    expect(JSON.stringify(metadata), 'the selected controlled term did not reach currentMetadata').toContain(id);
    expect(JSON.stringify(metadata)).toContain(label);
  });

  /**
   * What a chosen term looks like, which is where the two families disagreed.
   *
   * Choosing one used to swap the widget for a bordered `div` whose whole value
   * was a hyperlink — the only value text in CEE that was one, so a controlled
   * term read as clickable while the ORCID beside it did not. It also cost the
   * field its Clear action and any way back to the search box.
   *
   * No baseline covered this: the substitute only appeared once a term had been
   * chosen, and every screenshot of this fixture is of an empty form. Replacing
   * it changed no pixel any baseline holds, which is the reason for asserting the
   * shape here rather than trusting the suite to have noticed.
   */
  test('a chosen term keeps its field, and offers BioPortal as a suffix link', async ({ page }) => {
    const id = 'http://purl.obolibrary.org/obo/NCBITaxon_9606';
    const label = 'Homo sapiens';
    await page.route('http://127.0.0.1:47888/unused/bioportal/integrated-search', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ collection: [{ id, '@id': id, prefLabel: label }] }),
      });
    });

    await open(page, '04-controlled-terms');
    const widget = page.locator('app-cedar-input-controlled').filter({
      has: fieldBox(page, 'organism'),
    });
    await widget.locator('input').pressSequentially('Homo', { delay: 40 });
    await page.locator('mat-option').filter({ hasText: label }).click();
    await page.waitForTimeout(300);

    await expect(widget.locator('.fake-input'), 'the imitation field is gone').toHaveCount(0);
    await expect(widget.locator('mat-form-field'), 'a chosen term stays in a real form field').toHaveCount(1);
    await expect(widget.locator('input')).toHaveValue(label);

    // The value is text, not a link. Nothing inside the field's own box is an
    // anchor except the suffix action.
    const link = widget.locator('a[mat-icon-button]');
    await expect(link, 'the BioPortal record is one suffix action').toHaveCount(1);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener');
    // The ontology constraint decides the path: NCBITAXON, under the configured prefix.
    await expect(link).toHaveAttribute(
      'href',
      `https://bioportal.bioontology.org/ontologies/NCBITAXON?p=classes&conceptid=${encodeURIComponent(id)}`,
    );

    await expect(
      widget.getByRole('button', { name: 'Clear', exact: true }),
      'clearing a chosen term used to be impossible',
    ).toHaveCount(1);
  });

  /**
   * A second pick from a list that still holds the first records the second.
   *
   * Material reports the deselection of the previous option through the same output as the
   * choice, and after it. This panel reopens on a click, and its list is only replaced once the
   * lookup for the newly chosen label answers — so a user who chose one term, clicked the box
   * again and chose another before that answer arrived had the first recorded over the second,
   * and the next blur then "reverted" the box to it. The lookup for the chosen label is left
   * unanswered here, which is that race made certain.
   */
  test('a second pick from the list the first pick left behind records the second term', async ({ page }) => {
    // Both name the word typed, because the widget narrows what the server returns to the query.
    const terms = [
      { id: 'http://purl.obolibrary.org/obo/NCBITaxon_9606', label: 'Homo sapiens' },
      { id: 'http://purl.obolibrary.org/obo/NCBITaxon_63221', label: 'Homo neanderthalensis' },
    ];
    await page.route('http://127.0.0.1:47888/unused/bioportal/integrated-search', async (route) => {
      const asked = route.request().postDataJSON()?.parameterObject?.inputText;
      if (asked === terms[0].label) {
        // The lookup for the chosen label. Unanswered, so the list is not replaced.
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          collection: terms.map((term) => ({ id: term.id, '@id': term.id, prefLabel: term.label })),
        }),
      });
    });

    await open(page, '04-controlled-terms');
    const field = fieldBox(page, 'organism');
    await field.pressSequentially('Homo', { delay: 40 });
    await page.locator('mat-option').filter({ hasText: terms[0].label }).click();
    await expect(field).toHaveValue(terms[0].label);

    await field.click();
    const second = page.locator('mat-option').filter({ hasText: terms[1].label });
    await expect(second, 'the list the first pick left behind').toBeVisible();
    await second.click();
    await field.blur();

    await expect(field, 'the second pick stands').toHaveValue(terms[1].label);
    await expect(page.locator('.input-warning'), 'and nothing was reverted').toHaveCount(0);
    expect(termOf(await currentMetadata(page), '_organism').iri).toBe(terms[1].id);
  });

  test('a labelless loaded term falls back to its IRI and can be cleared', async ({ page }) => {
    const iri = 'http://purl.obolibrary.org/obo/NCBITaxon_9606';
    await open(page, '04-controlled-terms', undefined, '04-controlled-terms-labelless-instance');

    const widget = page.locator('app-cedar-input-controlled').first();
    const field = fieldBox(widget, 'organism');
    await expect(field).toHaveValue(iri);
    await expect(field).toHaveAttribute('aria-invalid', 'false');
    const clear = widget.getByRole('button', { name: 'Clear', exact: true });
    await expect(clear, 'an empty rendering hid the only way to clear the loaded IRI').toBeVisible();

    await clear.click();

    await expect(field).toHaveValue('');
    expect(JSON.stringify(await currentMetadata(page))).not.toContain(iri);
  });

  test('an aborted suggestion press does not disable later blur reconciliation', async ({ page }) => {
    const id = 'http://purl.obolibrary.org/obo/NCBITaxon_9606';
    const label = 'Homo sapiens';
    await page.route('http://127.0.0.1:47888/unused/bioportal/integrated-search', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ collection: [{ id, '@id': id, prefLabel: label }] }),
      });
    });
    await open(page, '04-controlled-terms', undefined, '04-controlled-terms-instance');
    const field = fieldBox(page, 'organism');
    await field.fill('Homo');
    const option = page.locator('mat-option').filter({ hasText: label });
    await expect(option).toBeVisible({ timeout: 6000 });
    const box = await option.boundingBox();
    expect(box, 'the selectable term has no pointer target').not.toBeNull();
    if (box === null) return;

    // Press on the option, drag away, then release: mousedown has set CEE's
    // guard, but Material emits no selection event to clear it.
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(1, 1, { steps: 5 });
    await page.mouse.up();
    await page.getByRole('heading', { level: 1 }).click();
    await expect(field, 'cancelling the suggestion should restore the loaded term').toHaveValue('disease');

    await field.fill('names no term');
    await field.blur();

    await expect(field, 'the aborted press left every later blur disabled').toHaveValue('disease');
  });

  /**
   * REGRESSION: this widget searches BioPortal rather than an authority, and had
   * no blur handling at all — so text naming no term simply stayed in the box
   * over an instance holding nothing. It is the same defect the seven authority
   * widgets were fixed for, and this one was never part of that pass. Measured
   * before the fix: `zzz nonsense` left in the field, no message, empty
   * instance.
   */
  test('free text is discarded on blur, and said so', async ({ page }) => {
    await open(page, '04-controlled-terms');

    const field = fieldBox(page, 'organism');
    await field.pressSequentially('zzz nonsense', { delay: 15 });
    await lookupSettled(page);
    await field.blur();

    await expect(page.locator('.input-warning')).toHaveCount(1);
    await expect(field, 'text naming no term cannot be saved, so it must not linger').toHaveValue('');
    await expect(page.locator('mat-error')).toHaveCount(1);
    const metadata = await page.evaluate(() => document.querySelector('cedar-embeddable-editor')!.currentMetadata);
    expect(JSON.stringify(metadata), 'discarded text must not reach the instance').not.toContain('nonsense');
  });
});

/**
 * Take one download the way a developer does, and read what arrived.
 *
 * What each download *contains* is asserted in the domain harness, against every
 * shape the corpus has and without a browser. What only a browser can answer is
 * whether the click reaches the editor at all and whether a file comes back with
 * the right name — a page-initiated download is refusable, and there is no event
 * to observe when it is refused.
 */
const takeDownload = async (
  page: import('@playwright/test').Page,
  id: string,
): Promise<{ filename: string; body: string }> => {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    (async () => {
      await page.locator('.download-trigger').click();
      await page.locator(`[data-download="${id}"]`).click();
    })(),
  ]);
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk as Buffer);
  }
  return { filename: download.suggestedFilename(), body: Buffer.concat(chunks).toString('utf8') };
};

/**
 * A numeric field's type constraint, in the language CEE was configured with.
 *
 * The sentence used to be English written into the validator, so a Hungarian form
 * reported this one constraint in English beside messages that were not.
 */
test.describe('a numeric type error', { tag: WIDTH_INDEPENDENT }, () => {
  for (const [preset, expected] of [
    [undefined, 'The value should be an integer.'],
    ['hu', 'Az értéknek egész számnak kell lennie.'],
  ] as const) {
    test(`reads in ${preset ?? 'en'}`, async ({ page }) => {
      await open(page, '01-input-types', preset);
      const input = fieldBox(page, 'numeric');
      await input.fill('1.5');
      await input.blur();

      await expect(page.locator('mat-error').filter({ hasText: expected })).toBeVisible();
    });
  }
});

test('the download menu exposes only its supported artifact views', async ({ page }) => {
  await open(page, '01-input-types', undefined, undefined, undefined, '&f=showDownloadMenu');
  await page.locator('.download-trigger').click();

  const items = page.locator('[data-download]');
  await expect(items).toHaveCount(9);
  expect(await items.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-download')))).toEqual([
    'templateYaml',
    'templateYamlCompact',
    'templateSource',
    'instanceYaml',
    'instanceYamlCompact',
    'instance',
    'instanceTurtle',
    'instanceNQuads',
    'dataQuality',
  ]);
  await expect(page.getByText('Instance - Turtle', { exact: true })).toBeVisible();
  await expect(page.getByText('Instance - N-Quads', { exact: true })).toBeVisible();
  await expect(page.getByText('Template - JSON Schema', { exact: true })).toBeVisible();
  await expect(page.getByText('Instance - Compact YAML', { exact: true })).toBeVisible();
  await expect(page.getByText('Template - Compact YAML', { exact: true })).toBeVisible();
  await expect(page.getByText('JSON-LD - Instance - Core', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Template Rendering Data', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Multi-Instance Information', { exact: true })).toHaveCount(0);
});

test('a read-only template-only download menu does not offer an instance file', async ({ page }) => {
  await open(page, '01-input-types', 'readonly', undefined, undefined, '&f=showDownloadMenu');
  await page.locator('.download-trigger').click();

  const items = page.locator('[data-download]');
  expect(await items.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-download')))).toEqual([
    'templateYaml',
    'templateYamlCompact',
    'templateSource',
  ]);
  await expect(page.getByText('Instance - YAML', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Instance - Compact YAML', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Instance - JSON-LD', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Instance - Turtle', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Instance - N-Quads', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Data Quality Report', { exact: true })).toHaveCount(0);
});

/**
 * The two output getters a host page reads.
 *
 * `currentMetadata` and `currentMetadataYaml` are how an embedding page gets the
 * edited document back out — the whole point of the component from the host's side.
 * The JSON one is exercised indirectly all over the domain harness; the YAML one was
 * touched by nothing, in either suite, despite being a separate serializer
 * (`InstanceSerializer.toYaml`) with its own failure modes.
 *
 * Asserted without a YAML parser, which `visual/` does not have and which is not worth
 * a dependency: the checks are that the two outputs agree about the document. Same
 * field values, same template IRI, and none of the shapes a broken serializer actually
 * produces — an empty string, `undefined`, or `[object Object]` where a nested node
 * should be. A structural check on agreement catches a serializer that has stopped
 * working; it does not need to re-verify YAML grammar the library already tests.
 */
test.describe('what a host page reads back', { tag: WIDTH_INDEPENDENT }, () => {
  const read = (page: import('@playwright/test').Page) =>
    page.evaluate(() => {
      const cee = document.querySelector('cedar-embeddable-editor')!;
      return { json: JSON.stringify(cee.currentMetadata), yaml: cee.currentMetadataYaml };
    });

  test('both outputs describe the instance that was injected', async ({ page }) => {
    await open(page, '11-choice-default', undefined, '11-choice-default-instance');
    const { json, yaml } = await read(page);

    expect(json, 'currentMetadata should carry the injected value').toContain('Private');
    expect(typeof yaml, 'currentMetadataYaml should be a string').toBe('string');
    expect(yaml.length, 'currentMetadataYaml is empty').toBeGreaterThan(0);
    expect(yaml, 'the YAML output should carry the same value as the JSON').toContain('Private');
    // The two failure shapes a broken serializer produces rather than throwing.
    expect(yaml).not.toContain('[object Object]');
    expect(yaml).not.toContain('undefined');
  });

  test('the YAML output keeps a nested multi-instance structure', async ({ page }) => {
    await open(page, '13-paged-choice', undefined, '13-paged-choice-instance');
    const { json, yaml } = await read(page);

    // Both occurrences, so a serializer that flattens or drops repeats is visible.
    for (const value of ['Public', 'Private']) {
      expect(json, `JSON output lost ${value}`).toContain(value);
      expect(yaml, `YAML output lost ${value}`).toContain(value);
    }
    expect(yaml).not.toContain('[object Object]');
  });

  test('an edit reaches both outputs', async ({ page }) => {
    await open(page, '01-input-types');
    await fieldBox(page, 'text').fill('typed into the form');
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.waitForTimeout(300);

    const { json, yaml } = await read(page);
    expect(json, 'an edit did not reach currentMetadata').toContain('typed into the form');
    expect(yaml, 'an edit did not reach currentMetadataYaml').toContain('typed into the form');
  });

  test('the instance download is a CEDAR document carrying what was typed', async ({ page }) => {
    await open(page, '10-attribute-values', undefined, undefined, undefined, '&f=showDownloadMenu');
    await addAttributeRow(page);

    await page.locator('input[aria-label="Attribute Name"]').fill('colour');
    await page.locator('input[aria-label="Attribute Value"]').fill('blue');

    const { filename, body } = await takeDownload(page, 'instance');

    expect(filename).toBe('AttributeValues-instance.json');
    expect(body).toContain('"@context"');
    expect(body).toContain('"colour"');
    expect(body).toContain('"blue"');
    expect(body, "CEE's working tree reached the file").not.toContain('"_values"');
  });

  test('the RDF downloads state a stored instance, as Turtle and as N-Quads', async ({ page }) => {
    await open(page, '11-choice-default', undefined, '11-choice-default-instance', undefined, '&f=showDownloadMenu');

    const turtle = await takeDownload(page, 'instanceTurtle');
    expect(turtle.filename).toBe('ChoiceDefault-instance.ttl');
    expect(turtle.body).toContain('@prefix schema: <http://schema.org/>.');
    expect(turtle.body).toContain('<https://example.org/instances/choice-default-1>');
    expect(turtle.body).toContain('"Private"');
    expect(turtle.body, 'a JSON-LD processor must not have been skipped').not.toContain('"@context"');

    const nquads = await takeDownload(page, 'instanceNQuads');
    expect(nquads.filename).toBe('ChoiceDefault-instance.nq');
    expect(nquads.body).toContain('"Private"');
    const lines = nquads.body.trim().split('\n');
    expect(lines.length).toBeGreaterThan(0);
    expect(
      lines.every((line) => line.endsWith(' .')),
      'every N-Quads line is one statement',
    ).toBe(true);
  });

  test('an attribute named before the save holds back the RDF download and says why', async ({ page }) => {
    await open(page, '10-attribute-values', undefined, undefined, undefined, '&f=showDownloadMenu');
    await addAttributeRow(page);
    await page.locator('input[aria-label="Attribute Name"]').fill('colour');
    await page.locator('input[aria-label="Attribute Value"]').fill('blue');

    const downloads: string[] = [];
    page.on('download', (download) => downloads.push(download.suggestedFilename()));
    const reason = page.waitForEvent('console', (message) => message.text().includes('has no property IRI yet'));
    await page.locator('.download-trigger').click();
    await page.locator('[data-download="instanceTurtle"]').click();

    expect((await reason).text()).toContain('"colour" has no property IRI yet');
    expect(downloads, 'a file that silently lacks the attribute must not be saved').toEqual([]);
  });

  test('a YAML download arrives as YAML, under its own extension', async ({ page }) => {
    await open(page, '10-attribute-values', undefined, undefined, undefined, '&f=showDownloadMenu');
    await addAttributeRow(page);

    // Both, as the JSON case does: filling the value is what takes focus off the
    // name and commits it. Filling the name alone downloads a form that has not
    // yet been told about it.
    await page.locator('input[aria-label="Attribute Name"]').fill('colour');
    await page.locator('input[aria-label="Attribute Value"]').fill('blue');

    const { filename, body } = await takeDownload(page, 'instanceYaml');

    expect(filename).toBe('AttributeValues-instance.yaml');
    expect(body).toContain('colour');
    expect(body, 'a YAML download must not be a JSON object').not.toMatch(/^\s*\{/);
  });

  test('compact instance YAML downloads with root identity but without provenance', async ({ page }) => {
    await open(page, '11-choice-default', undefined, '11-choice-default-instance', undefined, '&f=showDownloadMenu');

    const { filename, body } = await takeDownload(page, 'instanceYamlCompact');

    expect(filename).toBe('ChoiceDefault-instance-compact.yaml');
    expect(body).toContain('Private');
    expect(body).toContain('isBasedOn:');
    expect(body).toContain('id: "https://example.org/instances/choice-default-1"');
    expect(body).not.toContain('createdOn:');
  });

  test('compact template YAML downloads under its own name with identity but without repository metadata', async ({
    page,
  }) => {
    await open(page, '10-attribute-values', undefined, undefined, undefined, '&f=showDownloadMenu');

    const { filename, body } = await takeDownload(page, 'templateYamlCompact');

    expect(filename).toBe('AttributeValues-template-compact.yaml');
    expect(body).toContain('type: template');
    expect(body).toContain('children:');
    expect(body).not.toContain('modelVersion:');
    expect(body).toMatch(/(?:^|\n)\s*id:/);
  });

  test('dataQualityReport follows an invalid value and its correction', async ({ page }) => {
    await open(page, '06-validation');
    const email = fieldBox(page, 'an_email');
    await email.fill('not-an-email');
    await email.blur();

    const readProblems = () =>
      page.evaluate(() => document.querySelector('cedar-embeddable-editor')!.dataQualityReport.problems);
    await expect(async () => {
      expect((await readProblems()).some((problem) => problem.code === 'email')).toBe(true);
    }).toPass();

    await email.fill('valid@example.org');
    await email.blur();
    await expect(async () => {
      expect((await readProblems()).some((problem) => problem.code === 'email')).toBe(false);
    }).toPass();
  });
});

test.describe('host input timing', { tag: WIDTH_INDEPENDENT }, () => {
  test('template-first separate inputs keep the supplied instance value', async ({ page }) => {
    await open(page, '11-choice-default', undefined, '11-choice-default-instance', 'template-first');
    await expect(page.getByRole('radio', { checked: true })).toHaveAccessibleName('Private');
    const metadata = await page.evaluate(() => document.querySelector('cedar-embeddable-editor')!.currentMetadata);
    expect(JSON.stringify(metadata)).toContain('Private');
  });

  /**
   * REGRESSION, of a sort: this asserted the opposite until the host contract was
   * settled. Replacing an instance worked, and so did replacing a template and
   * reassigning `config`, which is what made the element impossible to reason
   * about — it only ever accumulated state, so the same assignments in a different
   * order gave a different editor and no host could return it to a known one.
   * Every input now takes one assignment. A host wanting a different instance
   * creates a new element.
   */
  test('replacing an instance is refused, and the first one stands', async ({ page }) => {
    await open(page, '11-choice-default', undefined, '11-choice-default-instance');
    const refused = await page.evaluate((node) => {
      const cee = document.querySelector('cedar-embeddable-editor')!;
      const errors: string[] = [];
      cee.eventHandler = { error: (label: string) => errors.push(label) };
      const replacement = structuredClone(cee.currentMetadata);
      replacement._access = node;
      cee.instanceObject = replacement;
      return errors;
    }, literalNode('Public'));

    expect(refused.join('\n'), 'the host should be told its assignment was ignored').toContain(
      '"instanceObject" ignored, because the instance is already set',
    );
    await expect(page.getByRole('radio', { checked: true })).toHaveAccessibleName('Private');
    const metadata = await page.evaluate(() => document.querySelector('cedar-embeddable-editor')!.currentMetadata);
    expect(valueOf(metadata, '_access'), 'the first instance should still be the one loaded').toBe('Private');
  });

  test('an unreadable instance is reported and can be corrected through either input path', async ({ page }) => {
    await open(page, '17-real-flat');

    const result = await page.evaluate(async () => {
      const template = await (await fetch('./fixtures/17-real-flat.json')).json();
      const seed = structuredClone(document.querySelector('cedar-embeddable-editor')!.currentMetadata);
      seed['schema:name'] = 'RECOVERED RECORD';
      seed.text_field = { '@value': 'data preserved by retry' };

      const exercise = async (mode: 'separate' | 'combined') => {
        const editor = document.createElement('cedar-embeddable-editor');
        const errors: string[] = [];
        let readyCount = 0;
        editor.eventHandler = {
          error: (label: string) => errors.push(label),
          ready: () => readyCount++,
        };
        document.querySelector('#frame')!.appendChild(editor);

        const malformed = structuredClone(seed);
        malformed['@id'] = {};
        if (mode === 'combined') {
          editor.templateAndInstanceObject = { templateObject: template, instanceObject: malformed };
        } else {
          editor.instanceObject = malformed;
          editor.templateObject = template;
        }
        await new Promise((resolve) => setTimeout(resolve, 300));
        const afterRejection = structuredClone(editor.currentMetadata);
        const renderedAfterRejection = editor.shadowRoot?.querySelector('app-cedar-embeddable-metadata-editor');
        const readyAfterRejection = readyCount;

        if (mode === 'combined') {
          editor.templateAndInstanceObject = { templateObject: template, instanceObject: seed };
        } else {
          editor.instanceObject = seed;
        }
        await new Promise((resolve) => setTimeout(resolve, 600));
        const afterCorrection = structuredClone(editor.currentMetadata);
        const correctedField = afterCorrection.text_field;

        return {
          errors,
          afterRejection,
          renderedAfterRejection: renderedAfterRejection !== null,
          readyAfterRejection,
          readyAfterCorrection: readyCount,
          correctedName: afterCorrection['schema:name'],
          correctedValue:
            typeof correctedField === 'object' &&
            correctedField !== null &&
            !Array.isArray(correctedField) &&
            '@value' in correctedField
              ? correctedField['@value']
              : undefined,
        };
      };

      return { separate: await exercise('separate'), combined: await exercise('combined') };
    });

    for (const [mode, observed] of Object.entries(result)) {
      expect(observed.errors.join('\n'), `${mode} did not report the rejected instance`).toContain(
        'rejected because it is not a readable CEDAR instance',
      );
      expect(observed.errors.join('\n'), `${mode} spent its claim on the rejected instance`).not.toContain('ignored');
      expect(observed.afterRejection, `${mode} exposed a replacement skeleton after rejection`).toEqual({});
      expect(observed.renderedAfterRejection, `${mode} rendered a blank form after rejection`).toBe(false);
      expect(observed.readyAfterRejection, `${mode} announced readiness after rejecting the instance`).toBe(0);
      expect(observed.readyAfterCorrection, `${mode} did not announce exactly one successful render`).toBe(1);
      expect(observed.correctedName, `${mode} did not load the corrected instance`).toBe('RECOVERED RECORD');
      expect(observed.correctedValue, `${mode} lost the corrected instance value`).toBe('data preserved by retry');
    }
  });

  /**
   * With an instance behind it. A template on its own may be replaced — a host driving a live
   * view of a template it is editing is re-rendering rather than swapping an artifact out from
   * under anyone — so the refusal is about the answers, not the template. This fixture loads an
   * instance, which is what makes the second template ambiguous and what the message says.
   */
  test('reassigning a template is refused once an instance stands behind it', async ({ page }) => {
    await open(page, '11-choice-default', undefined, '11-choice-default-instance');
    const refused = await page.evaluate(async () => {
      const cee = document.querySelector('cedar-embeddable-editor')!;
      const errors: string[] = [];
      cee.eventHandler = { error: (label: string) => errors.push(label) };
      cee.templateObject = await (await fetch('./fixtures/01-input-types.json')).json();
      return errors;
    });

    expect(refused.join('\n')).toContain(
      '"templateObject" ignored, because an instance is loaded against the template it would replace',
    );
    await expect(page.getByRole('radio', { checked: true })).toHaveAccessibleName('Private');
  });

  /**
   * The combined input against the two separate ones.
   *
   * `templateAndInstanceObject` supplies what both separate inputs supply, so it has
   * to spend both claims rather than one of its own — otherwise a host could set the
   * template twice by reaching it through two different names.
   */
  test('the combined input cannot be mixed with the separate ones', async ({ page }) => {
    await open(page, '11-choice-default', undefined, '11-choice-default-instance', 'combined');
    const refused = await page.evaluate(async () => {
      const cee = document.querySelector('cedar-embeddable-editor')!;
      const errors: string[] = [];
      cee.eventHandler = { error: (label: string) => errors.push(label) };
      const template = await (await fetch('./fixtures/01-input-types.json')).json();
      cee.templateObject = template;
      cee.instanceObject = {};
      cee.templateAndInstanceObject = { templateObject: template, instanceObject: {} };
      return errors;
    });

    expect(refused.join('\n')).toContain(
      '"templateObject" ignored, because an instance is loaded against the template it would replace',
    );
    expect(refused.join('\n')).toContain('"instanceObject" ignored, because the instance is already set');
    expect(refused.join('\n')).toContain(
      '"templateAndInstanceObject" ignored, because the template and instance are already set',
    );
  });

  test('configuration takes one assignment', async ({ page }) => {
    await open(page, '01-input-types');
    const refused = await page.evaluate(() => {
      const cee = document.querySelector('cedar-embeddable-editor')!;
      const errors: string[] = [];
      cee.eventHandler = { error: (label: string) => errors.push(label) };
      cee.config = { showDownloadMenu: true };
      return errors;
    });

    expect(refused.join('\n')).toContain('"config" ignored, because the editor is already configured');
    await expect(page.locator('.download-trigger'), 'the refused configuration must not take effect').toHaveCount(0);
  });
});

/**
 * A term a field holds, read rather than edited.
 *
 * The identifier used to be text inside a readonly `input`, so a reader who wanted to follow it had
 * to select and paste it — an `input` cannot contain an anchor, which is why. Read-only with a value
 * the control is replaced by the label and the identifier, the identifier addressable, and the
 * authority's own mark keeps its place before them. Two destinations for a controlled term: the IRI
 * is what the instance records, the BioPortal mark is the term's page in its ontology.
 */
test.describe('a term rendered as a value', () => {
  test('keeps the landing link usable when a supplied icon cannot load', async ({ page }) => {
    await open(page, '04-controlled-terms', 'readonly', '04-controlled-terms-instance');
    const controlled = page.locator('app-cedar-input-controlled').first();
    const link = controlled.locator('a[termLinkPrefix]');
    await expect(link.locator('img')).toBeVisible();
    const landingPage = await link.getAttribute('href');
    await link.locator('img').dispatchEvent('error');
    await expect(link.locator('img')).toHaveCount(0);
    await expect(link.locator('mat-icon')).toBeVisible();
    await expect(link).toHaveAttribute('href', landingPage!);
  });
  test('links the identifier and keeps the authority icon', async ({ page }) => {
    await open(page, '04-controlled-terms', 'readonly', '04-controlled-terms-instance');

    const controlled = page.locator('app-cedar-input-controlled').first();
    await expect(controlled.locator('.cee-term-link-label')).toHaveText('disease');
    const identifier = controlled.locator('a.cee-term-link-iri');
    await expect(identifier).toHaveAttribute('href', 'http://purl.obolibrary.org/obo/DOID_4');
    await expect(identifier).toHaveAttribute('rel', 'noopener');
    const authorityPage = controlled.locator('a.cee-authority-icon-link');
    expect(
      await authorityPage.getAttribute('href'),
      'the BioPortal mark goes to the term in its ontology, not to the IRI',
    ).toContain('bioportal.bioontology.org');
    await expect(authorityPage).toHaveAttribute('termLinkPrefix', '');
    const logo = await authorityPage.evaluate((element) => {
      const box = element.getBoundingClientRect();
      return {
        width: box.width,
        height: box.height,
        image: element.querySelector('img')?.getAttribute('src'),
      };
    });
    expect(logo.width).toBe(60);
    expect(logo.height).toBe(24);
    const artwork = await authorityPage.locator('img').boundingBox();
    expect(artwork?.width).toBe(60);
    expect(artwork?.height).toBe(20);
    expect(logo.image).toBe('https://terms.example/resources/icons/bioportal.png');
    await expect(authorityPage.locator('img')).toBeVisible();

    const orcid = page.locator('app-cedar-input-orcid').first();
    await expect(orcid.locator('a.cee-term-link-iri')).toHaveAttribute('href', 'https://orcid.org/0000-0002-1825-0097');
    const authorityAction = orcid.locator('a.cee-term-link-action');
    await expect(authorityAction).toHaveAttribute('aria-label', /ORCID/);
    const actionBox = await authorityAction.boundingBox();
    expect(actionBox?.width).toBe(24);
    expect(actionBox?.height).toBe(24);
    expect((await orcid.locator('.cee-term-link').boundingBox())?.height).toBe(36);
  });

  test('leaves no control behind where it renders a value', async ({ page }) => {
    await open(page, '04-controlled-terms', 'readonly', '04-controlled-terms-instance');

    // The form field stays in the tree so its state survives, and out of the layout. Both halves
    // showed at once when the class hiding it was defined in one widget's own stylesheet.
    const controls = page.locator('app-cedar-input-controlled input, app-cedar-input-orcid input');
    for (let index = 0; index < (await controls.count()); index++) {
      await expect(controls.nth(index)).toBeHidden();
    }
  });

  test('keeps the control where the field is editable', async ({ page }) => {
    await open(page, '04-controlled-terms', undefined, '04-controlled-terms-instance');

    await expect(fieldBox(page.locator('app-cedar-input-controlled'), 'organism')).toBeVisible();
    await expect(page.locator('app-cedar-input-controlled .cee-term-link')).toHaveCount(0);
  });
});

test.describe('a link rendered as a value', () => {
  test('offers both its recorded IRI and the compact link-out action in a supplied read-only instance', async ({
    page,
  }) => {
    await open(page, '01-input-types', 'readonly', '01-input-types-instance');

    const linkField = page.locator('app-cedar-input-link');
    const identifier = linkField.locator('a.cee-term-link-iri');
    await expect(identifier).toHaveAttribute('href', 'https://example.org/resource');

    const action = linkField.locator('a.cee-term-link-action');
    await expect(action).toHaveAttribute('href', 'https://example.org/resource');
    await expect(action).toHaveAttribute('aria-label', 'Open link');
    await expect(linkField.locator('input')).toBeHidden();
    expect((await linkField.locator('.cee-term-link').boundingBox())?.height).toBe(36);
  });

  test('describes an empty read-only template link in a visible field box', async ({ page }) => {
    await open(page, '01-input-types', 'readonly');

    const linkRenderer = page.locator('.non-iterable-component').filter({ hasText: 'link property description' });
    await expect(linkRenderer.locator('.cee-spec-box')).toBeEmpty();
    await expect(linkRenderer.locator('.cee-term-link')).toHaveCount(0);
    await expect(linkRenderer.locator('input')).toHaveCount(0);
  });
});

/*
 * The dash follows the title's last line where it fits there. A title that wraps fills its lines, so
 * the dash then starts the next line, at the title's left edge and its own margin.
 */
test('a PubMed IRI follows its title instead of being pushed to the far edge', async ({ page }) => {
  await open(page, '08-authority', 'readonly', '08-authority-instance');

  const pubmed = page.locator('app-cedar-input-pmid .cee-term-link');
  const geometry = await pubmed.evaluate((row) => {
    const title = row.querySelector('.cee-term-link-label')!;
    const label = title.getBoundingClientRect();
    const text = document.createRange();
    text.selectNodeContents(title);
    const lastLine = [...text.getClientRects()].filter((line) => line.width > 0).at(-1)!;
    const dash = row.querySelector('.cee-term-link-dash')!.getBoundingClientRect();
    const iri = row.querySelector('.cee-term-link-iri')!.getBoundingClientRect();
    const sameLine = dash.top < label.bottom - 1;
    return {
      dashAfterLabel: sameLine ? dash.left - lastLine.right : dash.left - label.left,
      iriAfterDash: iri.left - dash.right,
    };
  });

  expect(geometry.dashAfterLabel).toBeGreaterThanOrEqual(5);
  expect(geometry.dashAfterLabel).toBeLessThanOrEqual(7);
  expect(geometry.iriAfterDash).toBeGreaterThanOrEqual(5);
  expect(geometry.iriAfterDash).toBeLessThanOrEqual(7);
});

test.describe('a multi-instance field paging its values', () => {
  /*
   * Boxes through locators rather than `document.querySelectorAll` inside `evaluate`: the editor is a
   * custom element, and a query rooted at `document` stops at its shadow boundary, so the first
   * version of this test measured nothing and reported no chips rather than the overlap it was for.
   */
  const boxesOf = async (page: import('@playwright/test').Page, selector: string) => {
    const found = page.locator(selector);
    const total = await found.count();
    const out = [];
    for (let index = 0; index < total; index++) {
      const element = found.nth(index);
      if ((await element.textContent())?.trim() === '') {
        continue;
      }
      const box = await element.boundingBox();
      if (box) {
        out.push({ x: box.x, y: box.y, right: box.x + box.width, bottom: box.y + box.height });
      }
    }
    return out;
  };

  const overlapping = (a: { x: number; y: number; right: number; bottom: number }, b: typeof a) =>
    !(a.right <= b.x + 1 || b.right <= a.x + 1 || a.bottom <= b.y + 1 || b.bottom <= a.y + 1);

  test('states its range after the name without losing the occurrence chips', async ({ page }) => {
    await open(page, '22-multi-field-values', 'readonly', '22-multi-field-values-instance');

    const range = page.locator('.multi-instance-range').first();
    await expect(range).toHaveText('(0 .. ∞)');
    await expect(range).toHaveCSS('color', 'rgb(85, 85, 85)');
    const chips = await boxesOf(page, '.mat-mdc-chip');
    expect(chips.length, 'two values page, so there are chips to collide with').toBeGreaterThan(0);
    const ranges = await boxesOf(page, '.multi-instance-range');
    const collisions = ranges.flatMap((box) => chips.filter((chip) => overlapping(box, chip)));
    expect(collisions, 'a chip is drawn over the range').toEqual([]);
  });

  /**
   * A field's occurrence pager and the content after its name share the title row.
   *
   * Editable, that row holds the field's name and its grey occurrence range, so the chips are pulled
   * 33px up onto it to save a row. Read-only can also carry terse facts on the right — and the chips
   * were still pulled up, covering them. Nothing caught it: every other
   * multi fixture pages an *element*, whose pager sits on a panel header with nothing beside it, and a
   * field with no instance renders no pager at all.
   */
  test('shares a fact-free read-only title row with its chips', async ({ page }, testInfo) => {
    await open(page, '24-multi-authority-values', 'readonly', '24-multi-authority-values-instance');

    const renderer = page.locator('app-cedar-component-renderer').filter({
      has: page.locator('app-cedar-input-orcid'),
    });
    const geometry = await renderer.evaluate((element) => {
      const header = element.querySelector(':scope > .non-iterable-component > app-cedar-component-header')!;
      const pager = element.querySelector(':scope > .non-iterable-component > app-cedar-multi-pager')!;
      const h = header.getBoundingClientRect();
      const p = pager.getBoundingClientRect();
      return {
        headerCenter: h.top + h.height / 2,
        pagerCenter: p.top + p.height / 2,
        pagerTop: p.top,
        headerBottom: h.bottom,
      };
    });

    if (!testInfo.project.name.endsWith('narrow')) {
      expect(Math.abs(geometry.headerCenter - geometry.pagerCenter), 'the label and chips share one row').toBeLessThan(
        1,
      );
    } else {
      expect(geometry.pagerTop, 'a narrow field still gives the pager its own row').toBeGreaterThanOrEqual(
        geometry.headerBottom,
      );
    }
  });

  /**
   * At a narrow width an editable field's pager takes a row of its own and keeps to the right of it,
   * so the delete button stands under the property glyph that ends the field's heading. It used to
   * start at the left edge, under the field's name and away from the marks it sits with.
   */
  test('ends its own narrow row under the property glyph', { tag: NARROW_ONLY }, async ({ page }) => {
    await open(page, '24-multi-authority-values');

    const renderer = page
      .locator('app-cedar-component-renderer')
      .filter({ hasNot: page.locator('app-cedar-component-renderer') })
      .filter({ has: page.getByRole('button', { name: 'Delete current', exact: true }) });
    const geometry = await renderer.evaluate((element) => {
      const field = element.querySelector(':scope > .non-iterable-component')!;
      const header = field.querySelector(':scope > app-cedar-component-header')!.getBoundingClientRect();
      const pager = field.querySelector(':scope > app-cedar-multi-pager')!.getBoundingClientRect();
      const property = field.querySelector('.property-iri mat-icon')!.getBoundingClientRect();
      const remove = field.querySelector('button[aria-label="Delete current"] mat-icon')!.getBoundingClientRect();
      return {
        headerBottom: header.bottom,
        pagerTop: pager.top,
        propertyCenter: property.left + property.width / 2,
        removeCenter: remove.left + remove.width / 2,
      };
    });

    expect(geometry.pagerTop, 'the pager has a row of its own').toBeGreaterThanOrEqual(geometry.headerBottom);
    expect(
      Math.abs(geometry.removeCenter - geometry.propertyCenter),
      `the delete glyph is centred under the property glyph: ${JSON.stringify(geometry)}`,
    ).toBeLessThan(1);
  });

  /** Reading, no actions follow the chips, so the last chip ends where the field's heading does. */
  test('ends its own narrow read-only row where its heading does', { tag: NARROW_ONLY }, async ({ page }) => {
    await open(page, '24-multi-authority-values', 'readonly', '24-multi-authority-values-instance');

    const renderer = page.locator('app-cedar-component-renderer').filter({
      has: page.locator('app-cedar-input-orcid'),
    });
    const geometry = await renderer.evaluate((element) => {
      const field = element.querySelector(':scope > .non-iterable-component')!;
      const header = field.querySelector(':scope > app-cedar-component-header')!.getBoundingClientRect();
      const chips = field.querySelectorAll(':scope > app-cedar-multi-pager .mat-mdc-chip');
      return { headerRight: header.right, chipRight: chips[chips.length - 1].getBoundingClientRect().right };
    });

    expect(Math.abs(geometry.chipRight - geometry.headerRight), JSON.stringify(geometry)).toBeLessThan(1);
  });

  test('states the attribute it holds, one occurrence at a time', async ({ page }) => {
    await open(page, '22-multi-field-values', 'readonly', '22-multi-field-values-instance');

    // The name is data here, not template: the instance supplied both halves of each pair.
    await expect(page.locator('input[aria-label="Attribute Name"]').first()).toHaveValue('depth');
    await expect(page.locator('input[aria-label="Attribute Value"]').first()).toHaveValue('15 cm');

    await page.locator('.mat-mdc-chip', { hasText: '2' }).first().click();
    await expect(page.locator('input[aria-label="Attribute Name"]').first()).toHaveValue('colour');
    await expect(page.locator('input[aria-label="Attribute Value"]').first()).toHaveValue('blue');
  });
});

/**
 * Read-only is the host's alone.
 *
 * CEE offered the user a switch of its own, in a preferences menu, and it wrote
 * straight to the state the widgets read — so a form embedded as a viewer could be
 * made editable from inside it, and a host offering its own save button would then
 * store the edits. Host configuration reached those widgets through that same
 * control, which is why the control could override it, and why the menu had to stay
 * instantiated even when configured invisible or read-only never arrived at all. Both
 * the menu and the switch are gone, and `readOnlyMode` reaches the widgets directly.
 */
test.describe('read-only belongs to the host', () => {
  test('renders read-only from configuration alone', async ({ page }) => {
    await open(page, '01-input-types', 'readonly');

    // Nothing to type into, because a form read with no instance behind it states each field rather
    // than offering a box for it.
    await expect(fieldBox(page, 'text')).toHaveCount(0);
    await expect(page.locator('.cee-spec-box').first()).toBeVisible();
  });

  test('renders populated controls from a supplied instance, and none of them editable', async ({ page }) => {
    await open(page, '01-input-types', 'readonly', '14-markup-in-a-value');

    // A read-only email value is drawn in a box that grows, so that a long address wraps.
    await expect(fieldBox(page, 'email', 'textarea')).toHaveAttribute('readonly', 'true');
    await expect(fieldBox(page, 'numeric')).toHaveAttribute('readonly', 'true');
    await expect(
      page.locator('input[placeholder]:not([placeholder=""]), textarea[placeholder]:not([placeholder=""])'),
    ).toHaveCount(0);
  });

  /**
   * A radio group keeps its options in read-only, because a set of options is how a reader sees what
   * the field permits. It must not keep the behaviour with them.
   *
   * The value was already safe — a change is reverted before it reaches the instance — and that was
   * mistaken for the whole guarantee. The group was still in the tab order with a pointer cursor, so
   * it hovered, focused and flickered when clicked, and arrow keys moved the selection before it
   * snapped back. A viewer that flickers is not read-only, whatever it stores.
   */
  test('shows choice options without the behaviour of a control', async ({ page }) => {
    await open(page, '02-choices', 'readonly');

    const options = page.locator('mat-radio-button');
    const before = await page.evaluate(() =>
      JSON.stringify(document.querySelector('cedar-embeddable-editor')!.currentMetadata),
    );
    const checkedBefore = await page.locator('mat-radio-button.mat-mdc-radio-checked').allInnerTexts();

    await expect(options.first().locator('input[type="radio"]')).toHaveAttribute('tabindex', '-1');
    await expect(options.first()).toHaveAttribute('aria-disabled', 'true');
    expect(
      await options.first().evaluate((option) => getComputedStyle(option).pointerEvents),
      'the options take no pointer at all',
    ).toBe('none');

    // Forced, because an unhittable element is the point: the click lands on the page behind it.
    await options.last().click({ force: true });

    expect(await page.locator('mat-radio-button.mat-mdc-radio-checked').allInnerTexts()).toEqual(checkedBefore);
    expect(
      await page.evaluate(() => JSON.stringify(document.querySelector('cedar-embeddable-editor')!.currentMetadata)),
      'and nothing reached the instance',
    ).toBe(before);
  });

  /**
   * Nothing a reader does to a read-only form reaches the host.
   *
   * `readonly` on an input stops keystrokes and nothing else: focus and blur still arrive, and a
   * widget bound to a blur decides for itself whether it means anything. The attribute-value field
   * decided wrong — its name box rewrote the slot on every blur and dropped the field's own context
   * term doing it, so tabbing through a read-only form published a change event carrying an
   * instance nobody had edited. The instance here carries that term, as one saved by the workspace
   * does; on the suite's other attribute instance the rewrite produced an identical document and the
   * editor's own de-duplication hid the defect.
   */
  test('publishes nothing when a reader moves through a populated form', async ({ page }) => {
    await open(page, '22-multi-field-values', 'readonly', '22-multi-field-values-context-instance');
    await recordChanges(page);
    const before = JSON.stringify(await currentMetadata(page));
    expect(before, 'the instance arrived with its context term').toContain('properties/');

    for (const input of await page.locator('input').all()) {
      await input.focus();
      await input.blur();
    }
    await page.waitForTimeout(300);

    expect(await changeDetails(page), 'a read-only form has nothing to report').toEqual([]);
    expect(JSON.stringify(await currentMetadata(page))).toBe(before);
  });

  test('offers the user nothing that leaves read-only', async ({ page }) => {
    await open(page, '01-input-types', 'readonly');

    await expect(page.getByRole('button', { name: 'Open preferences menu' })).toHaveCount(0);
    await expect(page.locator('mat-slide-toggle')).toHaveCount(0);
    await expect(page.getByText('Readonly Mode')).toHaveCount(0);
  });

  test('leaves the form editable when the host does not ask for read-only', async ({ page }) => {
    await open(page, '01-input-types');

    await expect(fieldBox(page, 'text')).not.toHaveAttribute('readonly', '');
  });
});

/**
 * Every boolean config flag does something.
 *
 * Most of CEE's config keys appeared in no test at all. Breadth is the
 * point rather than depth: the failure this catches is a key that is silently ignored,
 * which is indistinguishable from a working one until someone relies on it. That is
 * not hypothetical — `eventHandler` is a documented input whose value is stored in
 * `MessageHandlerService` and never read, so a host page passing one gets silence, and
 * nothing said so.
 *
 * So each flag is loaded off and on, and the rendered DOM has to differ. A weak
 * assertion deliberately: it cannot say a flag does the *right* thing, and pinning
 * each one's exact output would be a large baseline for a small return. It can say the
 * flag is wired to something, which is the question that was unanswered for nineteen
 * of them.
 *
 */
test.describe('config flags are wired to something', { tag: WIDTH_INDEPENDENT }, () => {
  const FLAGS: ReadonlyArray<{ flag: string; withFlags?: string[]; fixture?: string }> = [{ flag: 'showDownloadMenu' }];

  /**
   * Strip the identifiers Angular generates, which say nothing about a config key.
   *
   * Comparing raw innerHTML made this whole sweep pass for the wrong reason on
   * Angular 14 and 15: the style-encapsulation prefix was random per bootstrap, so
   * `_nghost-hom-c24` and `_nghost-uwy-c24` made any two page loads "differ"
   * whether or not the flag did anything. Three flags were tested that way and
   * changed nothing at all. Angular 16 made the prefixes deterministic and the free
   * pass vanished, which is how they were finally caught.
   *
   * Normalising here is what makes the assertion mean what it says. A comparison
   * that can be satisfied by a random string is not a comparison.
   */
  const normaliseAngularIds = (html: string): string =>
    html
      .replace(/_nghost-[\w-]+/g, '_nghost')
      .replace(/_ngcontent-[\w-]+/g, '_ngcontent')
      .replace(/ng-tns-c\d+-\d+/g, 'ng-tns');

  const domOf = async (page: import('@playwright/test').Page, fixture: string, flags: string[], off: string[] = []) => {
    await page.clock.setFixedTime(FROZEN);
    const f = flags.length ? `&f=${flags.join(',')}` : '';
    const n = off.length ? `&n=${off.join(',')}` : '';
    await page.goto(`/host.html?t=${fixture}${f}${n}&b=${BUNDLE_VERSION}`);
    await expect
      .poll(() => page.evaluate(() => window.__ceeReady === true || window.__ceeError, null), {
        timeout: 20_000,
      })
      .toBeTruthy();
    expect(await page.evaluate(() => window.__ceeError)).toBeFalsy();
    await page.waitForTimeout(300);
    const html = await page.evaluate(
      () => (document.querySelector('cedar-embeddable-editor') as HTMLElement).shadowRoot?.innerHTML ?? '',
    );
    return normaliseAngularIds(html);
  };

  for (const { flag, withFlags = [], fixture = '01-input-types' } of FLAGS) {
    test(`${flag} changes what renders`, async ({ page }) => {
      // Both ends stated explicitly. Relying on the flag's absence as its off-state
      // is only correct for keys that default to false, and three here do not.
      const off = await domOf(page, fixture, withFlags, [flag]);
      const on = await domOf(page, fixture, [...withFlags, flag]);

      expect(on === off, `turning on ${flag} rendered byte-identical DOM — the key is probably ignored`).toBe(false);
    });
  }
});

/**
 * Each date picker formats with its own granularity.
 *
 * Each date picker provides its own DateTimeService, writes its own `dateFormat`
 * into it, and CustomDateAdapter formats the native Date from that local value.
 * The test protects that component boundary: a year field must not inherit the
 * day format from another picker on the same page.
 *
 * It matters because the failure is quiet and hard to reproduce from one field: a year
 * field showing `03/04/2026`, or a day field showing `2026`. Both are wrong, both look
 * like a date, and neither errors.
 *
 * `09-temporal` has three date pickers, so this is the shape that would expose it. The
 * two years differ and the day-of-month cannot be read as a month, so a value formatted
 * with the wrong pattern cannot coincidentally look right.
 */
test.describe('date display formats', () => {
  test('a year field and a day field each use their own format', async ({ page }) => {
    await open(page, '09-temporal', undefined, '15-date-formats-instance');

    const year = page.getByRole('textbox', { name: /, select year$/ }).first();
    const day = page.getByRole('textbox', { name: /, select date$/ }).first();

    await expect(year, 'the year field should render year granularity only').toHaveValue('2019');
    await expect(day, 'the day field should render a full date').toHaveValue('03/04/2026');

    // Stated as its own assertion because it is the actual question: the two must not
    // have collapsed onto one shared format.
    expect(await year.inputValue()).not.toBe(await day.inputValue());
  });
});

/**
 * Date, clock, fraction, offset and clear are separate components, but they are
 * perceived as one temporal control. Material would give the date field a taller
 * row than its neighbours as soon as the calendar action appeared, because that
 * action is an icon button. The compact adapter sizes suffix actions to the
 * control height instead, so every piece holds the same 36px row. Guard that
 * shared height so the pieces cannot drift back into the stepped baseline seen
 * in the filled migration template.
 */
test('temporal controls share one action-row height and wide-screen baseline', async ({ page }, testInfo) => {
  await open(page, '07-timezone');

  const composed = await page.evaluate(() => {
    const field = document
      .querySelector('cedar-embeddable-editor')!
      .shadowRoot!.querySelector('app-cedar-input-datetime')!;
    const boxes = [
      field.querySelector('.cee-temporal-date mat-form-field'),
      field.querySelector('.cee-time-input-shell'),
      field.querySelector('.cee-temporal-offset mat-form-field'),
    ].map((element) => {
      const rect = element!.getBoundingClientRect();
      return { height: rect.height, top: rect.top };
    });
    return boxes;
  });

  for (const box of composed) {
    expect(box.height, 'every visible temporal control uses the compact action-row height').toBeCloseTo(36, 0);
  }
  if (!testInfo.project.name.endsWith('narrow')) {
    expect(Math.max(...composed.map(({ top }) => top)) - Math.min(...composed.map(({ top }) => top))).toBeLessThan(1);
  }

  await open(page, '21-temporal-normalization', undefined, '21-temporal-normalization-instance');
  const filled = await page.evaluate(() => {
    const fields = document
      .querySelector('cedar-embeddable-editor')!
      .shadowRoot!.querySelectorAll('app-cedar-input-datetime');
    const measure = (element: Element | null) => {
      const rect = element!.getBoundingClientRect();
      return { height: rect.height, top: rect.top };
    };
    return {
      date: [
        measure(fields[0].querySelector('mat-form-field')),
        measure(fields[0].querySelector('.cee-temporal-clear')),
      ],
      fractionalTime: [
        measure(fields[4].querySelector('.cee-time-input-shell')),
        measure(fields[4].querySelector('.cee-fraction-field')),
        measure(fields[4].querySelector('.cee-temporal-clear')),
      ],
    };
  });

  for (const box of [...filled.date, ...filled.fractionalTime]) {
    expect(box.height).toBeCloseTo(36, 0);
  }
  if (!testInfo.project.name.endsWith('narrow')) {
    for (const row of [filled.date, filled.fractionalTime]) {
      expect(Math.max(...row.map(({ top }) => top)) - Math.min(...row.map(({ top }) => top))).toBeLessThan(1);
    }
  }
});

test('temporal input text and boundaries meet WCAG 2.2 AA contrast', async ({ page }) => {
  await open(page, '09-temporal');

  const colors = await page.evaluate(() => {
    const root = document.querySelector('cedar-embeddable-editor')!.shadowRoot!;
    const shell = root.querySelector('.cee-time-input-shell')!;
    const input = shell.querySelector('input')!;
    return {
      background: getComputedStyle(shell).backgroundColor,
      border: getComputedStyle(shell).borderTopColor,
      text: getComputedStyle(input).color,
      placeholder: getComputedStyle(input, '::placeholder').color,
    };
  });

  const channels = (color: string): number[] =>
    color
      .match(/[\d.]+/g)!
      .slice(0, 3)
      .map(Number);
  const luminance = (color: string): number => {
    const linear = channels(color).map((channel) => {
      const srgb = channel / 255;
      return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  };
  const contrast = (foreground: string, background: string): number => {
    const [lighter, darker] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
    return (lighter + 0.05) / (darker + 0.05);
  };

  expect(contrast(colors.text, colors.background), 'entered time text needs 4.5:1 contrast').toBeGreaterThanOrEqual(
    4.5,
  );
  expect(
    contrast(colors.placeholder, colors.background),
    'time placeholders need 4.5:1 contrast',
  ).toBeGreaterThanOrEqual(4.5);
  expect(
    contrast(colors.border, colors.background),
    'the time control boundary needs 3:1 contrast',
  ).toBeGreaterThanOrEqual(3);
});

/**
 * The date picker boundary uses native `Date` values now, but CEE's public value
 * remains the XSD lexical form dictated by the template granularity. Exercise
 * the Material calendar itself so a display-only success cannot hide a broken
 * selection event or an accidental local-date conversion.
 */
test.describe('date calendar selection', () => {
  const storedValue = async (page: import('@playwright/test').Page, field: string): Promise<unknown> =>
    valueOf(await page.evaluate(() => document.querySelector('cedar-embeddable-editor')!.currentMetadata), field);

  const openCalendar = async (input: import('@playwright/test').Locator): Promise<void> => {
    await input.locator('xpath=ancestor::mat-form-field').locator('.mat-datepicker-toggle button').click();
  };

  const chooseCell = async (page: import('@playwright/test').Page, accessibleName: string): Promise<void> => {
    await page.getByRole('dialog').getByRole('button', { name: accessibleName, exact: true }).click();
  };

  test('year selection stores January 1 at year granularity', async ({ page }) => {
    await open(page, '09-temporal');
    const year = page.getByRole('textbox', { name: /, select year$/ }).first();

    await openCalendar(year);
    await chooseCell(page, '2030');

    await expect(year).toHaveValue('2030');
    await expect.poll(() => storedValue(page, '_year_only')).toBe('2030-01-01');
  });

  test('month selection stores the first day at month granularity', async ({ page }) => {
    await open(page, '21-temporal-normalization', undefined, '21-temporal-normalization-instance');
    const month = page.getByRole('textbox', { name: /, select year and month$/ }).first();

    await openCalendar(month);
    await chooseCell(page, '2030');
    await chooseCell(page, '08/2030');

    await expect(month).toHaveValue('08/2030');
    await expect.poll(() => storedValue(page, '_date_month')).toBe('2030-08-01');
  });

  test('day selection stores exactly the selected local calendar day', async ({ page }) => {
    await open(page, '09-temporal', undefined, '15-date-formats-instance');
    const day = page.getByRole('textbox', { name: /, select date$/ }).first();

    await openCalendar(day);
    await chooseCell(page, '03/15/2026');

    await expect(day).toHaveValue('03/15/2026');
    await expect.poll(() => storedValue(page, '_day_only')).toBe('2026-03-15');
  });
});

test('every download menu icon renders shared SVG without font requests', async ({ page }) => {
  await open(page, '01-input-types', undefined, undefined, undefined, '&f=showDownloadMenu');
  await page.locator('.download-trigger').click();
  const menuIcons = page.locator('.cee-download-menu .mat-mdc-menu-item mat-icon');
  expect(await menuIcons.count()).toBeGreaterThan(0);
  for (const icon of await menuIcons.all()) {
    const colors = await icon.evaluate((node) => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--cedar-color-primary)';
      node.append(probe);
      const expected = getComputedStyle(probe).color;
      probe.remove();
      return { actual: getComputedStyle(node).color, expected };
    });
    expect(colors.actual).toBe(colors.expected);
  }
  const icons = page.locator('mat-icon');
  expect(await icons.count()).toBeGreaterThan(7);
  for (const icon of await icons.all()) {
    await expect(icon).toHaveClass(/cedar-icon/);
    await expect(icon.locator('svg[data-cedar-icon]')).toHaveCount(1);
    await expect(icon).toHaveText('');
  }
});

/**
 * A host page hears what CEE has to say.
 *
 * `eventHandler` is a documented input that was stored and read nowhere, so a host
 * passing one got silence. It now forwards `MessageHandlerService`'s traces and errors —
 * the narrow reading, since that service is where the value was always routed.
 *
 * Exercised through the real input on the real web component rather than the service in
 * isolation, which `harness/test/message-handler.spec.ts` already covers. The two halves
 * answer different questions: that one asks whether the contract holds, this one asks
 * whether the input is actually wired to it.
 *
 * No trigger is needed: CEE traces its config and its language-map choice on every load,
 * which is a real message from a real path rather than something contrived.
 */
test.describe('the host event handler', { tag: WIDTH_INDEPENDENT }, () => {
  test('receives CEE diagnostics through the web component input', async ({ page }) => {
    await open(page, '01-input-types', undefined, undefined, undefined, '&e=1');

    const events = await page.evaluate(() => window.__ceeEvents);
    expect(Array.isArray(events), 'the host page did not attach a handler').toBe(true);
    expect(events.length, 'CEE emitted nothing to the injected handler').toBeGreaterThan(0);
    expect(
      events.some((event) => String(event.label).includes('config set to')),
      `expected the config trace; got ${JSON.stringify(events.map((event) => String(event.label).slice(0, 40)))}`,
    ).toBe(true);
    expect(
      events.every((event) => event.kind === 'trace' || event.kind === 'error' || event.kind === 'ready'),
      'an event arrived under a kind the handler did not declare',
    ).toBe(true);
    expect(
      events.filter((event) => event.kind === 'ready'),
      'ready should describe one completed initial render',
    ).toHaveLength(1);
  });

  test('gets nothing when no handler is attached, and CEE still renders', async ({ page }) => {
    await open(page, '01-input-types', undefined, undefined, undefined, '&e=0');

    const events = await page.evaluate(() => window.__ceeEvents);
    expect(events, 'no handler was attached, so nothing should have been recorded').toEqual([]);
    // The point of the negative case: the same code path runs, and is harmless.
    await expect(fieldBox(page, 'text')).toBeVisible();
  });

  /**
   * A fresh element, because the assignment under test has to be the first one.
   *
   * The combined input needs both members, and the element loaded through `open`
   * already holds an accepted template. So this builds a fresh one whose first
   * assignment can exercise the malformed-input diagnostic.
   */
  test('receives a host-input error, not only startup traces', async ({ page }) => {
    await open(page, '01-input-types', undefined, undefined, undefined, '&e=1');
    const errors = await page.evaluate(async () => {
      const template = await (await fetch('./fixtures/01-input-types.json')).json();
      const fresh = document.createElement('cedar-embeddable-editor');
      const seen: string[] = [];
      fresh.eventHandler = { error: (label: string) => seen.push(label) };
      document.querySelector('#frame')!.appendChild(fresh);
      fresh.config = { defaultLanguage: 'en', fallbackLanguage: 'en' };
      // @ts-expect-error The malformed value is the input under test.
      fresh.templateAndInstanceObject = { templateObject: template };
      await new Promise((resolve) => setTimeout(resolve, 500));
      return seen;
    });

    expect(errors.join('\n')).toContain('Instance Object is missing');
  });
});

/**
 * The one host entry point that fetches.
 *
 * The sample-template loader is not a data input: CEE ends up with a template
 * **without being handed one**, which is the whole point and the reason it is worth
 * covering — a host that relies on it has no other way to find out it broke.
 *
 * `loadConfigFromURL` used to sit beside it and is gone. It was the second way to
 * spend the single configuration assignment, and it raced a host that also assigned
 * `config` directly; the code carried a note saying CEE should not need to know how
 * to fetch. A host that wants configuration from a URL fetches it and assigns the
 * result.
 */
test.describe('host inputs that fetch', () => {
  const openHost = async (page: import('@playwright/test').Page, query: string) => {
    await page.clock.setFixedTime(FROZEN);
    await page.goto(`/host.html?${query}&b=${BUNDLE_VERSION}`);
    await expect
      .poll(() => page.evaluate(() => window.__ceeReady === true || window.__ceeError, null), {
        timeout: 20_000,
      })
      .toBeTruthy();
    expect(await page.evaluate(() => window.__ceeError)).toBeFalsy();
  };

  /**
   * Translation is a third entry point that fetches, and the least covered.
   *
   * `FallbackTranslateLoader` asks `TranslateHttpLoader` for
   * `<languageMapPathPrefix><lang>.json` and falls back to the bundled map when that
   * fails. Every existing test took the fallback — the multi-editor route points at a
   * prefix that is not there, so it 404s on every run — which meant the fetch itself was
   * exercised only by failing. An external map that loads and wins was covered nowhere.
   *
   * That is the wrong half to leave untested. `@ngx-translate/http-loader` is a
   * third-party package on its own release schedule, and a loader that silently stops
   * fetching does not look broken: it looks like the built-in text, which is what CEE
   * shows when everything is fine.
   *
   * Both directions are asserted here, against the same string, so neither reading can
   * be mistaken for the other.
   */
  /*
   * `Generic.ExpandAll`, which names the expand control in the form's own title
   * block on every template and behind no configuration key.
   *
   * It was `App.Maintained` in the footer, chosen because the footer already had an
   * assertion on it. The footer belongs to the host now, so the only string either
   * branch could be read from went with it — and this coverage is the half that was
   * uncovered before someone added it, so it moves rather than lapses.
   *
   * Read from `aria-label` rather than from the button's text, since the control is
   * an icon and the translated string is its accessible name. That is the string a
   * screen reader announces, so the assertion is on what the translation is for.
   */
  const BUILT_IN_LABEL = 'Expand All';
  const SERVED_LABEL = 'Unfurl the lot';

  const loadTemplateIntoHost = (page: import('@playwright/test').Page) =>
    page.evaluate(async () => {
      const template = await (await fetch('./fixtures/01-input-types.json')).json();
      document.querySelector('cedar-embeddable-editor')!.templateObject = template;
    });

  test('an externally served language map is fetched and overrides the built-in one', async ({ page }) => {
    await openHost(page, 'host=lang');
    await loadTemplateIntoHost(page);

    const expand = page.locator('.expand-buttons button').first();
    await expect(expand, 'the served language map did not reach the rendered form').toHaveAttribute(
      'aria-label',
      SERVED_LABEL,
      { timeout: 10_000 },
    );
  });

  test('an unreachable language map falls back to the built-in one', async ({ page }) => {
    await openHost(page, 'host=lang&prefix=./served/no-such-languages/');
    await loadTemplateIntoHost(page);

    const expand = page.locator('.expand-buttons button').first();
    await expect(expand, 'a 404 on the language map should not blank the interface').toHaveAttribute(
      'aria-label',
      BUILT_IN_LABEL,
      { timeout: 10_000 },
    );
  });
});

test('read-only property markers align with the card edge when occurrence controls are absent', async ({ page }) => {
  await open(page, '18-real-nested', 'readonly');
  for (const pageNumber of [1, 2]) {
    if (pageNumber === 2) {
      await page.locator('.page-break-paginator-container mat-chip-option', { hasText: '2' }).first().click();
    }
    const cards = page.locator('.non-iterable-component');
    await expect(cards.first()).toBeVisible();
    const offsets = await cards.evaluateAll((elements) =>
      elements.flatMap((card) => {
        const marker = card.querySelector(':scope > app-cedar-component-header [data-property-iri]');
        if (!marker || !marker.getClientRects().length) return [];
        const pager = card.querySelector(':scope > app-cedar-multi-pager .pager-chips');
        if (pager?.getClientRects().length) return [];
        return [
          {
            name: marker.getAttribute('data-property-iri'),
            offset: card.getBoundingClientRect().right - marker.getBoundingClientRect().right,
          },
        ];
      }),
    );
    expect(offsets.length).toBeGreaterThan(5);
    for (const { name, offset } of offsets) expect(Math.abs(offset), name ?? '').toBeLessThanOrEqual(1);
  }
});

test('editable choice rows are compact and their controls do not overlap adjacent options', async ({ page }) => {
  await open(page, '02-choices');
  for (const selector of ['mat-radio-button', 'mat-checkbox']) {
    const options = page.locator(selector);
    const rows = await options.evaluateAll((elements) =>
      elements.map((element) => {
        const box = element.getBoundingClientRect();
        const input = element.querySelector('input')!.getBoundingClientRect();
        return { height: box.height, top: box.top, bottom: box.bottom, inputTop: input.top, inputBottom: input.bottom };
      }),
    );
    expect(rows.length).toBeGreaterThan(1);
    for (const row of rows) {
      expect(row.height).toBe(28);
      expect(row.inputTop).toBeGreaterThanOrEqual(row.top);
      expect(row.inputBottom).toBeLessThanOrEqual(row.bottom);
    }
    for (let i = 1; i < rows.length; i++) expect(rows[i].top - rows[i - 1].top).toBe(28);
  }
  const clear = page.getByRole('button', { name: 'Clear', exact: true }).first();
  expect((await clear.boundingBox())!.height).toBe(28);
});

test.describe('preview host heading', { tag: WIDTH_INDEPENDENT }, () => {
  for (const readOnly of [false, true]) {
    test(`preview omits identity header with readOnly=${readOnly}`, async ({ page }) => {
      await open(
        page,
        '01-input-types',
        undefined,
        undefined,
        undefined,
        '&f=previewMode,showTemplateDescription' + (readOnly ? ',readOnlyMode' : ''),
      );
      await expect(page.locator('.logo-block')).toHaveCount(0);
      await expect(page.locator('.template-title-block')).toHaveCount(0);
      await expect(page.locator('.template-provenance')).toHaveCount(0);
      await expect(page.locator('.template-content')).toHaveCSS('padding', '0px');
      await expect(page.locator('.template-description')).toHaveCount(1);
      if (!readOnly) await expect(fieldBox(page, 'text')).toBeEditable();
    });
  }
});

for (const width of [175, 260]) {
  for (const repeated of [false, true]) {
    test(
      `a long required label keeps its visible marker at ${width}px (repeated=${repeated})`,
      { tag: WIDTH_INDEPENDENT },
      async ({ page }) => {
        await open(page, '01-input-types');
        await page.evaluate(
          async ({ width, repeated }) => {
            const template = await (await fetch('./fixtures/01-input-types.json')).json();
            template._ui.propertyLabels._text = 'Participant identifier with a deliberately long display name';
            if (repeated)
              template.properties._text = { type: 'array', minItems: 1, maxItems: 3, items: template.properties._text };
            const editor = document.querySelector('cedar-embeddable-editor')!;
            editor.style.display = 'block';
            editor.style.width = `${width}px`;
            editor.templateObject = template;
          },
          { width, repeated },
        );
        const header = page
          .locator('app-cedar-component-header')
          .filter({ hasText: 'Participant identifier with a deliberately long display name' })
          .first();
        await expect(header.locator('.required-mark')).toBeVisible();
        if (repeated) await expect(header.locator('.multi-instance-range')).toHaveText('(1 .. 3)');
        const geometry = await header.evaluate((el) => {
          const label = el.querySelector('.title-label')!;
          const mark = el.querySelector('.required-mark')!;
          const rect = mark.getBoundingClientRect();
          const title = el.querySelector('.title')!.getBoundingClientRect();
          const clipping = [];
          for (let parent = mark.parentElement; parent && parent !== el.parentElement; parent = parent.parentElement) {
            const style = getComputedStyle(parent);
            if ([style.overflowX, style.overflowY].some((x) => ['hidden', 'clip', 'auto', 'scroll'].includes(x))) {
              const box = parent.getBoundingClientRect();
              if (
                rect.left < box.left - 1 ||
                rect.right > box.right + 1 ||
                rect.top < box.top - 1 ||
                rect.bottom > box.bottom + 1
              )
                clipping.push(parent.className);
            }
          }
          return {
            truncated: label.scrollWidth > label.clientWidth,
            clipping,
            left: rect.left,
            right: rect.right,
            titleLeft: title.left,
            titleRight: title.right,
            rangeRight: el.querySelector('.multi-instance-range')?.getBoundingClientRect().right ?? 0,
          };
        });
        expect(geometry.truncated).toBe(true);
        expect(geometry.clipping).toEqual([]);
        expect(geometry.left).toBeGreaterThanOrEqual(geometry.titleLeft);
        expect(geometry.right).toBeLessThanOrEqual(geometry.titleRight + 1);
        expect(geometry.rangeRight).toBeLessThanOrEqual(geometry.titleRight + 1);
      },
    );
  }
}

for (const width of [175, 260]) {
  for (const repeated of [false, true]) {
    test(
      `read-only Preview wraps a complete required field identity at ${width}px (repeated=${repeated})`,
      { tag: WIDTH_INDEPENDENT },
      async ({ page }) => {
        await open(page, '01-input-types', undefined, undefined, undefined, '&f=wrapFieldNames,readOnlyMode');
        await expect(page.locator('.logo-block')).toBeVisible();
        await page.evaluate(
          async ({ width, repeated }) => {
            const template = await (await fetch('./fixtures/01-input-types.json')).json();
            template._ui.propertyLabels._text = 'Participant identifier';
            if (repeated)
              template.properties._text = { type: 'array', minItems: 1, maxItems: 3, items: template.properties._text };
            const editor = document.querySelector('cedar-embeddable-editor')!;
            editor.style.display = 'block';
            editor.style.width = `${width}px`;
            editor.templateObject = template;
          },
          { width, repeated },
        );
        const header = page.locator('app-cedar-component-header').filter({ hasText: 'Participant identifier' }).first();
        await expect(header.locator('.title-label')).toHaveText('Participant identifier');
        await expect(header.locator('.required-mark')).toBeVisible();
        if (repeated) await expect(header.locator('.multi-instance-range')).toHaveText('(1 .. 3)');
        const geometry = await header.evaluate((el) => {
          const label = el.querySelector('.title-label')!;
          const range = document.createRange();
          range.selectNodeContents(label);
          const lines = [...range.getClientRects()].filter((r) => r.width > 0);
          const box = el.getBoundingClientRect();
          const mark = el.querySelector('.required-mark')!.getBoundingClientRect();
          const last = lines.at(-1)!;
          return {
            lines: lines.length,
            outside: lines.some((r) => r.left < box.left - 1 || r.right > box.right + 1),
            markerSameLine: mark.top < last.bottom && mark.bottom > last.top,
            overflow: el.scrollWidth > el.clientWidth + 1,
          };
        });
        expect(geometry.outside).toBe(false);
        expect(geometry.overflow).toBe(false);
        expect(geometry.markerSameLine).toBe(true);
        if (width === 175) expect(geometry.lines).toBeGreaterThan(1);
      },
    );
  }
}

test(
  'ordinary read-only embeds retain their heading layout unless wrapping is requested',
  { tag: WIDTH_INDEPENDENT },
  async ({ page }) => {
    await open(page, '01-input-types', undefined, undefined, undefined, '&f=readOnlyMode');
    await page.evaluate(async () => {
      const template = await (await fetch('./fixtures/01-input-types.json')).json();
      template._ui.propertyLabels._text = 'Participant identifier';
      template.properties._text = { type: 'array', minItems: 1, maxItems: 3, items: template.properties._text };
      const editor = document.querySelector('cedar-embeddable-editor')!;
      editor.style.display = 'block';
      editor.style.width = '175px';
      editor.templateObject = template;
    });
    const header = page.locator('app-cedar-component-header').filter({ hasText: 'Participant identifier' }).first();
    await expect(page.locator('.logo-block')).toBeVisible();
    await expect(header.locator('.required-mark')).toBeVisible();
    expect(await header.locator('.title-label').evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  },
);
