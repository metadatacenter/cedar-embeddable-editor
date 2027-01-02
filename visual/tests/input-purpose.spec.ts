import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, test, type Locator, type Page } from './support/test';
import { BUNDLE_VERSION, open } from './support/host';
import { fieldBox } from './support/field-box';
import type { CeeConfig, CedarEmbeddableFieldConfig } from '../../src/app/cee-public-api';

const require = createRequire(import.meta.url);
const AXE_INJECT_SCRIPT =
  readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8') +
  ";window.axe.configure({allowedOrigins:['<same_origin>'],branding:{application:'playwright'}});";

/** Mount a fresh `<cedar-embeddable-editor>` on the blank host shell with custom `config`. */
async function mountEditor(
  page: Page,
  fixture: string,
  config: CeeConfig,
  options: { configAfterTemplate?: boolean; instanceFixture?: string } = {},
): Promise<string[]> {
  await page.goto(`/host.html?b=${BUNDLE_VERSION}`);
  await page.waitForFunction(() => customElements.get('cedar-embeddable-editor') !== undefined, null, {
    timeout: 30_000,
  });
  return page.evaluate(
    async ({ fixtureName, instanceName, cfg, afterTemplate }) => {
      const template = await (await fetch(`./fixtures/${fixtureName}.json`)).json();
      const instance = instanceName ? await (await fetch(`./fixtures/${instanceName}.json`)).json() : null;
      const errors: string[] = [];
      let resolveReady!: () => void;
      const ready = new Promise<void>((resolve) => {
        resolveReady = resolve;
      });
      const frame = document.querySelector('#frame')!;
      frame.replaceChildren();
      const editor = document.createElement('cedar-embeddable-editor');
      editor.eventHandler = {
        error: (label) => errors.push(label),
        ready: () => resolveReady(),
      };
      frame.appendChild(editor);
      if (afterTemplate) {
        if (instance) {
          editor.templateAndInstanceObject = { templateObject: template, instanceObject: instance };
        } else {
          editor.templateObject = template;
        }
        await ready;
        editor.config = cfg;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      } else {
        editor.config = cfg;
        if (instance) {
          editor.templateAndInstanceObject = { templateObject: template, instanceObject: instance };
        } else {
          editor.templateObject = template;
        }
        await ready;
      }
      return errors;
    },
    {
      fixtureName: fixture,
      instanceName: options.instanceFixture ?? null,
      cfg: config,
      afterTemplate: options.configAfterTemplate === true,
    },
  );
}

/** Check `axe-core`'s WCAG 1.3.5 `autocomplete-valid` rule on the rendered page. */
async function expectAutocompleteValid(page: Page): Promise<void> {
  await page.addScriptTag({ content: AXE_INJECT_SCRIPT });
  const results = await new AxeBuilder({ page }).withRules(['autocomplete-valid']).analyze();
  expect(results.violations, 'axe autocomplete-valid violations').toEqual([]);
}

/**
 * Verify both the HTML attribute and browser IDL autofill parsing.
 * Chromium and WebKit reflect validated autofill tokens verbatim on `HTMLInputElement.autocomplete`
 * (and collapse unknown tokens to `""`); Firefox only reflects `"on"`/`"off"` on the IDL property
 * while reading the attribute directly in its autofill engine.
 */
async function expectAutocomplete(locator: Locator, expected: string, browserName: string): Promise<void> {
  await expect(locator).toHaveAttribute('autocomplete', expected);
  if (browserName !== 'firefox' || expected === 'off') {
    await expect(locator).toHaveJSProperty('autocomplete', expected);
  }
}

test.describe('WCAG 1.3.5 input purpose', () => {
  test('keeps autocomplete="off" by default on all controls when undeclared', async ({ page, browserName }) => {
    await open(page, '01-input-types');
    for (const label of ['text', 'numeric', 'email', 'phone', 'link']) {
      await expectAutocomplete(fieldBox(page, label), 'off', browserName);
    }
    await expectAutocomplete(
      page.locator('textarea').and(page.getByLabel('textarea', { exact: true })),
      'off',
      browserName,
    );
  });

  test('applies explicit scoped tokens to matching controls and rejects invalid tokens', async ({
    page,
    browserName,
  }) => {
    const errors = await mountEditor(page, '01-input-types', {
      inputPurposes: [
        { path: ['_text'], autocomplete: 'Given-Name' },
        { path: ['_textarea'], autocomplete: 'street-address' },
        { path: ['_email'], autocomplete: 'Work  Email' },
        { path: ['_phone'], autocomplete: 'section-submitter mobile tel' },
        { path: ['_link'], autocomplete: 'url' },
        { path: ['_numeric'], autocomplete: 'bday-year' },
        // Rejected invalid token — must report an error and not enable autofill.
        { path: ['_date'], autocomplete: 'on' },
      ],
    });

    expect(errors).toEqual([expect.stringContaining('not "on" or "off"')]);
    await expectAutocomplete(fieldBox(page, 'text'), 'given-name', browserName);
    await expectAutocomplete(
      page.locator('textarea').and(page.getByLabel('textarea', { exact: true })),
      'street-address',
      browserName,
    );
    await expectAutocomplete(fieldBox(page, 'email'), 'work email', browserName);
    await expectAutocomplete(fieldBox(page, 'phone'), 'section-submitter mobile tel', browserName);
    await expectAutocomplete(fieldBox(page, 'link'), 'url', browserName);
    await expectAutocomplete(fieldBox(page, 'numeric'), 'bday-year', browserName);
    await expectAutocompleteValid(page);
  });

  test('keeps incompatible input-type tokens at autocomplete="off"', async ({ page, browserName }) => {
    const errors = await mountEditor(page, '01-input-types', {
      inputPurposes: [
        { path: ['_email'], autocomplete: 'tel' },
        { path: ['_phone'], autocomplete: 'email' },
        { path: ['_link'], autocomplete: 'given-name' },
        { path: ['_numeric'], autocomplete: 'email' },
      ],
    });

    expect(errors).toEqual([]);
    await expectAutocomplete(fieldBox(page, 'email'), 'off', browserName);
    await expectAutocomplete(fieldBox(page, 'phone'), 'off', browserName);
    await expectAutocomplete(fieldBox(page, 'link'), 'off', browserName);
    await expectAutocomplete(fieldBox(page, 'numeric'), 'off', browserName);
  });

  test('scopes repeating and nested instances by active occurrence tuple', async ({ page, browserName }) => {
    const errors = await mountEditor(page, '03-nested-multi', {
      inputPurposes: [
        // Unscoped rule on a repeating path must NOT apply to repeating entries.
        { path: ['_author', '_name'], autocomplete: 'name' },
        // Scoped strictly to Author 1 (index 0) and Author 1's Affiliation 1 (index [0, 0]).
        { path: ['_author', '_email'], occurrences: [0], autocomplete: 'email' },
        { path: ['_author', '_affiliation', '_name'], occurrences: [0, 0], autocomplete: 'organization' },
      ],
    });

    expect(errors).toEqual([]);
    const nameBoxes = page.locator('cedar-embeddable-editor').getByRole('textbox', { name: 'name', exact: true });
    const authorName = nameBoxes.nth(0);
    const affilName = nameBoxes.nth(1);
    const authorEmail = page.locator('cedar-embeddable-editor').getByRole('textbox', { name: 'email', exact: true });

    await expectAutocomplete(authorName, 'off', browserName);
    await expectAutocomplete(authorEmail, 'email', browserName);
    await expectAutocomplete(affilName, 'organization', browserName);
    await expectAutocompleteValid(page);

    // Add a second Affiliation inside Author 1 -> moves Affiliation cursor to [0, 1].
    const pagers = page.locator('cedar-embeddable-editor app-cedar-multi-pager');
    const authorPager = pagers.nth(0);
    const affilPager = pagers.nth(1);
    await affilPager.getByRole('button', { name: 'Add empty instance here', exact: true }).click();
    await expectAutocomplete(authorEmail, 'email', browserName);
    await expectAutocomplete(affilName, 'off', browserName);

    // Return to Affiliation 1 ([0, 0]).
    await affilPager.getByRole('option', { name: '1', exact: true }).click();
    await expectAutocomplete(affilName, 'organization', browserName);

    // Add Author 2 -> moves Author cursor to [1] (another person); autofill turns off on both.
    await authorPager.getByRole('button', { name: 'Add empty instance here', exact: true }).click();
    await expectAutocomplete(authorEmail, 'off', browserName);
    await expectAutocomplete(affilName, 'off', browserName);

    // Return to Author 1 -> scoped autofill resumes.
    await authorPager.getByRole('option', { name: '1', exact: true }).click();
    await expectAutocomplete(authorEmail, 'email', browserName);
    await expectAutocomplete(affilName, 'organization', browserName);
  });

  test('forces autocomplete="off" in read-only mode even when inputPurposes is configured', async ({
    page,
    browserName,
  }) => {
    await mountEditor(
      page,
      '01-input-types',
      {
        readOnlyMode: true,
        inputPurposes: [
          { path: ['_text'], autocomplete: 'given-name' },
          { path: ['_email'], autocomplete: 'email' },
          { path: ['_phone'], autocomplete: 'tel' },
        ],
      },
      { instanceFixture: '01-input-types-instance' },
    );
    const controls = page.locator('cedar-embeddable-editor input, cedar-embeddable-editor textarea');
    expect(await controls.count()).toBeGreaterThan(0);
    for (const control of await controls.all()) {
      await expectAutocomplete(control, 'off', browserName);
    }
  });

  test('updates already-mounted OnPush widgets when config arrives after templateObject', async ({
    page,
    browserName,
  }) => {
    const errors = await mountEditor(
      page,
      '01-input-types',
      {
        inputPurposes: [{ path: ['_email'], autocomplete: 'work email' }],
      },
      { configAfterTemplate: true },
    );
    expect(errors).toEqual([]);
    await expectAutocomplete(fieldBox(page, 'email'), 'work email', browserName);
    await expectAutocomplete(fieldBox(page, 'text'), 'off', browserName);
  });

  test('applies inputPurpose on cedar-embeddable-field and isolates sibling elements', async ({
    page,
    browserName,
  }) => {
    await page.goto(`/host.html?b=${BUNDLE_VERSION}`);
    await page.waitForFunction(() => customElements.get('cedar-embeddable-field') !== undefined, null, {
      timeout: 30_000,
    });

    await page.evaluate(async () => {
      const template = await (await fetch('./fixtures/01-input-types.json')).json();
      const { field: emailField } = window.ceeStandaloneField(template.properties._email);
      const { field: phoneField } = window.ceeStandaloneField(template.properties._phone);
      const frame = document.querySelector('#frame')!;
      frame.replaceChildren();

      const mount = (
        id: string,
        artifact: Record<string, unknown>,
        cfg: CedarEmbeddableFieldConfig,
        value?: { kind: 'literal'; value: string },
      ): Promise<void> =>
        new Promise((resolve) => {
          const el = document.createElement('cedar-embeddable-field');
          el.id = id;
          el.eventHandler = { ready: () => resolve() };
          el.config = cfg;
          el.fieldObject = artifact as never;
          if (value) el.value = value;
          frame.appendChild(el);
        });

      await Promise.all([
        mount('cef-email-scoped', emailField, { inputPurpose: 'work email' }),
        mount('cef-email-default', emailField, {}),
        mount('cef-phone-incompatible', phoneField, { inputPurpose: 'email' }),
        mount(
          'cef-email-readonly',
          emailField,
          { readOnlyMode: true, inputPurpose: 'email' },
          {
            kind: 'literal',
            value: 'user@example.org',
          },
        ),
      ]);
    });

    await expectAutocomplete(page.locator('#cef-email-scoped input'), 'work email', browserName);
    await expectAutocomplete(page.locator('#cef-email-default input'), 'off', browserName);
    await expectAutocomplete(page.locator('#cef-phone-incompatible input'), 'off', browserName);
    await expectAutocomplete(page.locator('#cef-email-readonly textarea'), 'off', browserName);
    await expectAutocompleteValid(page);
  });
});
