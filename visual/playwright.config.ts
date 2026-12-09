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
 * Points at `public/`, which holds the single-file packaged bundle produced by
 * `make-bundle.mjs` exactly as an embedder consumes it — not the dev server —
 * so packaging regressions are caught even when `ng serve` works.
 */
export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  workers: process.env.CEDAR_TEST_WORKERS ? Number(process.env.CEDAR_TEST_WORKERS) : undefined,
  forbidOnly: !!process.env.CI,
  /**
   * Zero retries locally and in CI: a flake is treated as a failure, and CI's
   * shard-union gate also refuses any retried execution. `host.html` cache-busts
   * the bundle by mtime and `serve-public.mjs` sends `Cache-Control: no-store`.
   * Use `npm run flake-hunt` (`RUNS=n`) to stress-test stability.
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
       * Zero-pixel diff budget and strict 0.02 per-pixel threshold.
       *
       * `visual/run-in-container.sh` runs both local and CI comparisons in the
       * same pinned Playwright Linux image, eliminating cross-OS rasterisation
       * variance so consecutive runs agree to the pixel. A tighter threshold
       * (0.02 vs Playwright's 0.2 default) prevents subtle light-grey/white text
       * or border regressions from slipping past unchanged. Moving the image pin
       * in `run-in-container.sh` requires deliberately re-recording baselines.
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
    // Node-based static server (`serve-public.mjs`) avoids external runtime or npm
    // dependencies and sends `Cache-Control: no-store`.
    command: 'node serve-public.mjs 4455',
    url: 'http://127.0.0.1:4455/host.html',
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
