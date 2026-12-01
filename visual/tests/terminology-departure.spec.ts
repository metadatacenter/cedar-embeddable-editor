import { createServer } from 'node:http';
import { expect, test } from '@playwright/test';
import { open } from './support/host';
import { fieldBox } from './support/field-box';
import { WIDTH_INDEPENDENT } from './width-tags';

for (const departure of ['navigate', 'stay', 'restore']) {
  test(`terminology lookup handles ${departure} ${WIDTH_INDEPENDENT}`, async ({ page, context, browserName }) => {
    // Chromium treats an intercepted host document as public address space.
    // This fixture intentionally uses a real loopback HTTP service.
    if (browserName === 'chromium')
      await context.grantPermissions(['local-network-access'], { origin: 'http://127.0.0.1:4455' });
    let pending = 0,
      cancelled = 0,
      resumed = false;
    const errors: string[] = [],
      failures: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error' && message.text().includes('CEE ERROR: terminology lookup failed'))
        failures.push(message.text());
    });
    const server = createServer((request, response) => {
      response.setHeader('Access-Control-Allow-Origin', '*');
      response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      response.setHeader('Content-Type', 'application/json');
      if (request.method === 'OPTIONS') {
        response.writeHead(204).end();
        return;
      }
      let body = '';
      request.on('data', (chunk) => (body += chunk));
      request.on('end', () => {
        if (!request.url?.endsWith('/bioportal/integrated-search')) {
          response.end('{}');
          return;
        }
        const query = JSON.parse(body).parameterObject.inputText;
        if (query === 'pending' && !resumed) {
          pending++;
          response.on('close', () => cancelled++);
          return;
        }
        if (query === 'failure') {
          response.writeHead(503).end('{}');
          return;
        }
        response.end(JSON.stringify({ collection: query ? [{ '@id': 'urn:term', prefLabel: query }] : [] }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address() as { port: number };
    const base = `http://127.0.0.1:${address.port}/`;
    try {
      // Change only the fixture host's public endpoint setting. Requests use real
      // browser HTTP, so unsubscribe must close the pending transport itself.
      await page.route('**/host.html?*', async (route) => {
        const response = await route.fetch();
        await route.fulfill({
          response,
          body: (await response.text()).replaceAll('http://127.0.0.1:47888/unused/', base),
        });
      });
      await open(page, '04-controlled-terms');
      const field = fieldBox(page, 'organism');
      await field.fill('pending');
      await expect.poll(() => pending).toBe(1);
      if (departure === 'navigate') {
        await page.route('**/departure-target', (route) =>
          route.fulfill({ contentType: 'text/html', body: '<h1>Another page</h1>' }),
        );
        await page.goto('/departure-target');
        await expect(page.getByRole('heading', { name: 'Another page' })).toBeVisible();
      } else if (departure === 'stay') {
        expect(
          await page.evaluate(() => {
            window.addEventListener('beforeunload', (event) => event.preventDefault(), { once: true });
            return window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
          }),
        ).toBe(false);
      } else {
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
      }
      await expect.poll(() => cancelled).toBe(1);
      expect(errors).toEqual([]);
      expect(failures).toEqual([]);
      if (departure === 'restore') {
        resumed = true;
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
        await field.click();
        await expect(page.getByRole('option', { name: 'pending', exact: true })).toBeVisible({ timeout: 6000 });
      } else if (departure === 'stay') {
        await field.fill('failure');
        await expect(page.locator('.lookup-failed').first()).toBeVisible({ timeout: 6000 });
        await expect.poll(() => failures.length).toBe(1);
        await field.fill('retry');
        await expect(page.getByRole('option', { name: 'retry', exact: true })).toBeVisible({ timeout: 6000 });
        await expect(page.locator('.lookup-failed')).toHaveCount(0);
      }
    } finally {
      await page.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
}
