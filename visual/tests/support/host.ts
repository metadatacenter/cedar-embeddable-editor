import { expect, type Page } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as url from 'node:url';
import type { CeeChangeDetail, CeeJsonObject } from '../../../src/app/cee-public-api';

export const BUNDLE_PATH = path.resolve(
  path.dirname(url.fileURLToPath(import.meta.url)),
  '../../public/cedar-embeddable-editor.js',
);

/** Stable across a run, and different as soon as the production bundle changes. */
export const BUNDLE_VERSION = String(fs.statSync(BUNDLE_PATH).mtimeMs);

/** CEE seeds temporal controls from the current time, so tests pin one instant. */
export const FROZEN = new Date('2026-01-01T09:30:00Z');

const describeStubReference = (p: Record<string, unknown>) => {
  const acronym = typeof p['sourceAcronym'] === 'string' ? p['sourceAcronym'] : '';
  const kind = typeof p['type'] === 'string' ? p['type'] : '';
  const term =
    typeof p['termIri'] === 'string' ? p['termIri'] : typeof p['termBaseIri'] === 'string' ? p['termBaseIri'] : '';
  const href =
    'https://bioportal.bioontology.org/ontologies/' +
    encodeURIComponent(acronym) +
    (['class', 'branch'].includes(kind) ? '?p=classes&conceptid=' + encodeURIComponent(term) : '');
  return {
    constraint: p,
    links: { landingPage: href, icon: 'https://terms.example/resources/icons/bioportal.png' },
  };
};

export const FAST_POLL = { intervals: [15, 25, 50, 100] };

const BIOPORTAL_ICON = fs.readFileSync(path.join(path.dirname(url.fileURLToPath(import.meta.url)), 'bioportal.png'));

const descriptionStubs = new WeakSet<Page>();
const stubDescriptions = async (page: Page): Promise<void> => {
  if (descriptionStubs.has(page)) return;
  descriptionStubs.add(page);
  await page.route('https://terms.example/resources/icons/bioportal.png', (route) =>
    route.fulfill({
      contentType: 'image/png',
      body: BIOPORTAL_ICON,
    }),
  );
  // Public descriptions are supplied by the terminology service, not inferred by the widget.
  await page.route('**/unused/resources/describe', (route) => {
    const body = route.request().postDataJSON() as { items?: { key: string; reference: Record<string, unknown> }[] };
    const items = Array.isArray(body?.items) ? body.items : [];
    return route.fulfill({
      json: {
        results: items.map((item) => ({
          key: item.key,
          description: describeStubReference(item.reference ?? {}),
        })),
      },
    });
  });
  await page.route('**/unused/resources/description', (route) => {
    const p = route.request().postDataJSON() as Record<string, unknown>;
    return route.fulfill({
      json: describeStubReference(p ?? {}),
    });
  });
};

/**
 * Load through the public host inputs. Poll in the runner: Angular patches the page's Promise,
 * and Firefox/WebKit can return that thenable from waitForFunction before its predicate succeeds.
 */
export const open = async (
  page: Page,
  fixture: string,
  preset?: string,
  instance?: string,
  mode?: 'separate' | 'combined' | 'template-first',
  extra?: string,
): Promise<void> => {
  await stubDescriptions(page);
  await page.clock.setFixedTime(FROZEN);
  await page.goto(
    `/host.html?t=${fixture}${preset ? `&c=${preset}` : ''}${instance ? `&i=${instance}` : ''}` +
      `${mode ? `&m=${mode}` : ''}${extra ?? ''}&b=${BUNDLE_VERSION}`,
  );
  // Wait for host ready (or error) and finite transitions in one fast-polled loop.
  let loadError: unknown = null;
  await expect
    .poll(
      async () => {
        const state = await page.evaluate(() => {
          if (window.__ceeError) return { error: window.__ceeError };
          if (window.__ceeReady !== true) return { ready: false };
          const settled = document
            .getAnimations()
            .every(
              (animation) =>
                animation.playState !== 'running' || animation.effect?.getComputedTiming().iterations === Infinity,
            );
          return { ready: true, settled };
        });
        if ('error' in state) {
          loadError = state.error;
          return true;
        }
        return state.ready && state.settled;
      },
      { timeout: 30_000, ...FAST_POLL },
    )
    .toBeTruthy();
  expect(loadError, `host page failed to load ${fixture}`).toBeFalsy();
};

type ChangeRecordingWindow = Window & { __ceeChanges?: CeeChangeDetail[] };

/** Reset the host listener that is installed before artifact initialization. */
export const recordChanges = (page: Page): Promise<void> =>
  page.evaluate(() => {
    (window as ChangeRecordingWindow).__ceeChanges = [];
  });

/** Structured host events recorded by `host.html`, with the public contract type. */
export const changeDetails = (page: Page): Promise<CeeChangeDetail[]> =>
  page.evaluate(() => (window as ChangeRecordingWindow).__ceeChanges ?? []);

/** Current serialized instance through the package's typed custom-element contract. */
export const currentMetadata = (page: Page): Promise<CeeJsonObject> =>
  page.evaluate(() => document.querySelector('cedar-embeddable-editor')!.currentMetadata);

/** The stub served in place of every image a template points at an outside host. */
const STUB_IMAGE = fs.readFileSync(path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), './stub-image.png'));

/**
 * Serve the outside world from disk, and fail if a page reaches for anything else.
 *
 * Generated fixtures reference nothing off-origin. Templates written by a person do:
 * the two real ones here embed the CEDAR logo from the public site and a YouTube
 * video. Left alone, each screenshot would depend on a third party being reachable
 * and on neither of them restyling — a baseline that goes red for reasons no commit
 * in this repository caused. So both are answered locally, with fixed bytes.
 *
 * They are answered rather than blocked because CEE renders a *failed* image as an
 * error notice instead of a picture (`resolveStaticImageView`), which would take the
 * card out of the layout the screenshot is here to watch.
 *
 * The unmatched-host route is the part worth keeping, and it earned that on its first
 * run by finding a formerly external ROR icon. It aborts anything else and records it, so
 * `expectNoStrayHosts` fails a fixture that quietly starts depending on the network
 * instead of letting it become another silent one.
 */
export const hermetic = async (page: Page): Promise<string[]> => {
  const stray: string[] = [];

  // Registered first on purpose: Playwright tries the most recently added route
  // first, so the catch-all has to go down before the stubs that must outrank it.
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (route) => {
    stray.push(route.request().url());
    return route.abort();
  });

  await page.route('https://cedar.metadatacenter.org/**', (route) =>
    route.fulfill({ contentType: 'image/png', body: STUB_IMAGE }),
  );

  await page.route('https://www.youtube.com/embed/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>stub</title>' }),
  );

  return stray;
};

/** Assert the page reached for nothing beyond what `hermetic` answers. */
export const expectNoStrayHosts = (stray: string[]): void => {
  expect([...new Set(stray)], 'fixture reached an unstubbed external host').toEqual([]);
};

/**
 * Adds an unnamed row to the page's attribute-value field, as its add button does.
 *
 * An attribute-value field starts with no rows, because no template may require
 * attributes. The click is dispatched rather than performed, so the pointer does
 * not move and no hover state or tooltip reaches a screenshot.
 */
export const addAttributeRow = async (page: Page): Promise<void> => {
  await page
    .locator('app-cedar-component-renderer')
    .filter({ hasNot: page.locator('app-cedar-component-renderer') })
    .getByRole('button', { name: 'Add empty instance here', exact: true })
    .dispatchEvent('click');
  await expect(page.locator('input[aria-label="Attribute Name"]')).toBeVisible();
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          document
            .getAnimations()
            .every(
              (animation) =>
                animation.playState !== 'running' || animation.effect?.getComputedTiming().iterations === Infinity,
            ),
        ),
      { timeout: 30_000, ...FAST_POLL },
    )
    .toBeTruthy();
};

export const openTwoEditors = async (page: Page, fixture: string): Promise<void> => {
  await stubDescriptions(page);
  await page.clock.setFixedTime(FROZEN);
  await page.goto(`/host.html?host=multi&t=${fixture}&b=${BUNDLE_VERSION}`);
  let loadError: unknown = null;
  await expect
    .poll(
      async () => {
        const state = await page.evaluate(() =>
          window.__ceeError ? { error: window.__ceeError } : { ready: window.__ceeReady === true },
        );
        if ('error' in state) {
          loadError = state.error;
          return true;
        }
        return state.ready;
      },
      { timeout: 20_000, ...FAST_POLL },
    )
    .toBeTruthy();
  expect(loadError).toBeFalsy();
  await expect(page.locator('#editor-first app-cedar-embeddable-metadata-editor')).toBeVisible();
  await expect(page.locator('#editor-second app-cedar-embeddable-metadata-editor')).toBeVisible();
};
