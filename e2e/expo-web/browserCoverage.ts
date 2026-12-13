/** @file Collects Chromium counters for local Expo bundles without retaining page data or network traffic. */

import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { Page } from '@playwright/test';

/** Keep primary and secondary page counters together until the test and its assertions have passed. */
export function createBrowserCoverage() {
  const directory = process.env.CALIBRATE_WEB_COVERAGE_DIR;
  const sessions = new Map<Page, () => Promise<void>>();
  const samples: unknown[] = [];

  async function start(page: Page) {
    if (!directory) return;
    const session = await page.context().newCDPSession(page);
    await session.send('Profiler.enable');
    await session.send('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
    const prefix = process.env.CALIBRATE_EXPO_WEB_BASE_URL + '/_expo/static/js/web/';
    async function snapshot() {
      const { result } = await session.send('Profiler.takePreciseCoverage');
      for (const script of result) {
        if (!script.url.startsWith(prefix)) continue;
        const filename = script.url.slice(prefix.length);
        if (/^[\w.-]+\.js$/.test(filename)) samples.push({ ...script, url: filename });
      }
    }

    // Chromium discards the old document's counters before navigation events reliably reach the host.
    // Wrap only this fixture's page, retaining its identity for Playwright and the diagnostics WeakMap.
    function checkpoint<Args extends unknown[], Result>(navigate: (...args: Args) => Promise<Result>) {
      return async (...args: Args) => {
        if (page.url() !== 'about:blank') await snapshot();
        return navigate.apply(page, args);
      };
    }
    const { goto, reload, goBack, goForward } = page;
    page.goto = checkpoint(goto);
    page.reload = checkpoint(reload);
    page.goBack = checkpoint(goBack);
    page.goForward = checkpoint(goForward);
    sessions.set(page, async () => {
      Object.assign(page, { goto, reload, goBack, goForward });
      try {
        await snapshot();
      } finally {
        await session.detach();
      }
    });
  }

  async function stop(page: Page) {
    await sessions.get(page)?.();
    sessions.delete(page);
  }

  async function save() {
    if (!directory) return;
    for (const page of sessions.keys()) await stop(page);
    if (samples.length) {
      await writeFile(join(directory, randomUUID() + '.json.gz'), gzipSync(JSON.stringify(samples), { level: 1 }));
    }
  }

  return { start, stop, save };
}
