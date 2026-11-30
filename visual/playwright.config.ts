import { defineConfig, devices } from '@playwright/test';
import { NARROW_ONLY, WIDTH_INDEPENDENT } from './tests/width-tags';
import { PIXEL_ONLY } from './tests/browser-policy';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

// macOS 27 refuses Firefox its Application Support folder unless the app that started the run
// has been granted access, and Firefox then exits with "Could not find profile folder". On macOS
// it gets a home folder of its own; the profile Playwright gives it is unchanged. Firefox marks
// the Downloads and Library folders it creates there undeletable, so the home is a fixed folder
// beside Playwright's browser cache, never one a build's temporary directory would remove.
const firefoxHome = join(homedir(), 'Library', 'Caches', 'playwright-firefox-home');
if (process.platform === 'darwin') mkdirSync(firefoxHome, { recursive: true });
const firefoxLaunch =
  process.platform === 'darwin'
    ? { env: { ...process.env, CFFIXED_USER_HOME: firefoxHome } as Record<string, string> }
    : {};

/**
 * Visual baseline for the built web component.
 *
 * Points at `public/`, which holds the concatenated bundle exactly as an
 * embedder would consume it — not the dev server. That distinction matters:
 * the thing shipped to hosts is the concat of runtime + polyfills + main, and
 * an upgrade that breaks the bundle while leaving `ng serve` working is
 * precisely the failure this is here to catch.
 */
export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  workers: process.env.CEDAR_TEST_WORKERS ? Number(process.env.CEDAR_TEST_WORKERS) : undefined,
  forbidOnly: !!process.env.CI,
  /**
   * No retry locally: a flake here is a failure, and should look like one.
   *
   * There was one. Two runs out of roughly a dozen failed a single screenshot
   * immediately after a fresh bundle and passed on every re-run, so a retry was
   * added to tell that apart from a real regression while the cause was unknown.
   *
   * The cause was very likely this: the dev server sends no `Cache-Control`, and
   * HTTP then lets a browser reuse a cached response *heuristically*, without
   * revalidating — so a run straight after a re-bundle could render the previous
   * build. `host.html` now loads the bundle at a URL keyed to its mtime, and a
   * test asserts the versioned URL is what actually gets fetched.
   *
   * The evidence for dropping the retry, rather than a feeling that it is fixed:
   *
   * - 40 consecutive runs at `--retries=0` on one bundle — clean.
   * - 15 consecutive runs at `--retries=0`, each preceded by a fresh
   *   `npm run bundle`, which is the condition the failures actually appeared
   *   under — clean.
   *
   * At the observed rate of roughly two in twelve, 55 clean runs has a
   * probability around 2e-5. `npm run flake-hunt` (RUNS=n) repeats the suite if
   * this needs re-establishing.
   *
   * CI follows the same zero-retry policy. Its shard-union gate also refuses
   * any retried execution, even if a caller overrides this setting.
   */
  retries: 0,
  // Stop a known-red CI/reactor run after its first failed test.
  maxFailures: process.env.CI ? 1 : 0,
  reporter: process.env.CI
    ? [
        ['json', { outputFile: `test-reports/cedar-playwright-${process.pid}.json` }],
        ['./shards/reporter.ts'],
        ['github'],
      ]
    : [
        ['json', { outputFile: `test-reports/cedar-playwright-${process.pid}.json` }],
        ['./shards/reporter.ts'],
        ['list'],
        ['html', { open: 'never' }],
      ],

  use: {
    baseURL: 'http://127.0.0.1:4455',
    // CI captures failure screenshots; full traces are opt-in to keep passing runs inexpensive.
    trace: process.env.CEDAR_TEST_TRACE === 'on' ? 'retain-on-failure' : 'off',
    screenshot: process.env.CI ? 'only-on-failure' : 'off',
  },

  expect: {
    toHaveScreenshot: {
      /*
       * No budget at all, because there is nothing left for one to absorb.
       *
       * A budget existed to swallow rasterisation variance, and the variance
       * existed because the baselines were compared across machines: recorded on
       * a developer's macOS laptop, checked on a macOS CI runner that rasterises
       * text slightly differently. Measured on 2026-08-16, that boundary moved 7
       * of 106 baselines by 124 to 393 pixels — every failure marginal, none of
       * them a rendering change, and none distinguishable from a real one.
       *
       * `visual/run-in-container.sh` removes the boundary: both sides run the
       * same Playwright image, so the only thing a diff can now report is a
       * change in what CEE draws. Two consecutive runs agree to the pixel.
       *
       * What the budget used to hide is the argument for zero. `maxDiffPixelRatio`
       * let a whole footer rebrand through at 0.708% of the desktop page. Its
       * replacement, an absolute 120, still absorbed four changes in one day
       * against a stale baseline — a decimal separator's colour and size, a
       * placeholder from `000` to `sss`, `AM` losing 100 of font weight, and an
       * occurrence chip shrinking 32px to 26px. The last two sat in `17-real-flat`
       * for two commits while both the app and the baseline reported agreement.
       * A baseline that passes while depicting the previous rendering is worse
       * than no baseline, because the next real diff arrives carrying it.
       *
       * A failure here is therefore a rendering change, and the only correct
       * responses are to fix it or to re-record deliberately. Moving the image
       * pin in `run-in-container.sh` is the one thing that will move every
       * baseline at once, exactly as an OS upgrade used to.
       *
       * The per-pixel threshold is lowered for the same reason. Playwright's
       * default of 0.2 counts a pixel as unchanged while its colour stays close,
       * and pale greys on white stay close. Measured on 2026-10-01, an image card
       * that lost 30px of height and two widgets whose text changed colour passed
       * against stale baselines, at differences of 0.10 to 0.15. Rasterisation
       * noise between two runs of the same code stayed below 0.005.
       */
      maxDiffPixels: 0,
      threshold: 0.02,
      animations: 'disabled',
      caret: 'hide',
      // Neutralises content that differs between two builds of the same code —
      // today just the version stamp. See screenshot.css for what may go in it.
      stylePath: './screenshot.css',
    },
  },

  // Repaint complete Chromium tiles. Partial rasterization alternated five phone-icon pixels
  // after validation shifted the page; the zero-diff screenshot gate must not depend on paint history.
  projects: [
    ...(['firefox', 'webkit'] as const).map((browserName) => ({
      name: browserName,
      // New functional/accessibility specs enter every engine without an inclusion list.
      grepInvert: new RegExp(`${PIXEL_ONLY}|${NARROW_ONLY}`),
      use: {
        browserName,
        viewport: { width: 1280, height: 900 },
        ...(browserName === 'firefox' ? { launchOptions: firefoxLaunch } : {}),
      },
    })),
    ...(['firefox', 'webkit'] as const).map((browserName) => ({
      name: `${browserName}-narrow`,
      grep: new RegExp(NARROW_ONLY),
      grepInvert: new RegExp(PIXEL_ONLY),
      use: {
        browserName,
        viewport: { width: 480, height: 900 },
        ...(browserName === 'firefox' ? { launchOptions: firefoxLaunch } : {}),
      },
    })),
    {
      name: 'desktop',
      testIgnore: /cross-browser-smoke\.spec\.ts/,
      // A test tagged narrow-only checks a layout that exists only at the narrow width.
      grepInvert: new RegExp(NARROW_ONLY),
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: { args: ['--disable-partial-raster'] },
        viewport: { width: 1280, height: 900 },
      },
    },
    {
      name: 'narrow',
      // These read nothing the viewport width changes, or set a viewport of their own, so a
      // second run at 480 px repeats the desktop run exactly. CEE's width-dependent styling is
      // container queries that change grid and flex layout and never visibility, and no script
      // reads the viewport. Specs that screenshot or measure keep running at both widths.
      testIgnore:
        /(?:cross-browser-smoke|presentation-matrix|surfaces|specification-theme|authority-search-status|host-change|layout-resilience)\.spec\.ts/,
      // A test tagged width-independent would only repeat its desktop run here.
      grepInvert: new RegExp(WIDTH_INDEPENDENT),
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: { args: ['--disable-partial-raster'] },
        viewport: { width: 480, height: 900 },
      },
    },
    {
      name: 'chromium-smoke',
      testMatch: /cross-browser-smoke\.spec\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: { args: ['--disable-partial-raster'] },
        viewport: { width: 1280, height: 900 },
      },
    },
  ],

  webServer: {
    // Was `python3 -m http.server`, on the reasoning that python3 ships with macOS.
    // GitHub's macos-15 image has no python3 on PATH, and the failure was invisible:
    // the process produced no output and Playwright reported only its generic
    // webServer timeout. serve-public.mjs depends on Node, which this suite already
    // requires, and adds no npm dependency.
    command: 'node serve-public.mjs 4455',
    url: 'http://127.0.0.1:4455/host.html',
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
