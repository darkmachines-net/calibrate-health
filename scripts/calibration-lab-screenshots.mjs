/** @file Capture local Plan check presets and check narrow preview overflow in disposable screenshot output. */

import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { scenarios } from '../tools/calibration-lab/history.mjs';

const CAPTURE_ENABLED = process.env.CALIBRATE_CAPTURE_SCREENSHOTS === '1';
const LAB_URL = process.env.CALIBRATE_CALIBRATION_LAB_URL?.trim() || 'http://127.0.0.1:5173';
const OUTPUT_DIRECTORY = path.resolve('.codex-screenshots/plan-check');
const VIEWPORT = { width: 1440, height: 1100 };
const COMPACT_VIEWPORT = { width: 390, height: 844 };

if (!CAPTURE_ENABLED) {
  throw new Error(
    'Set CALIBRATE_CAPTURE_SCREENSHOTS=1 to replace the synthetic Plan check screenshots.',
  );
}

await fs.mkdir(OUTPUT_DIRECTORY, { recursive: true });

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({
    colorScheme: 'light',
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
    viewport: VIEWPORT,
  });
  const page = await context.newPage();

  for (const [index, scenario] of scenarios.entries()) {
    if (!scenario || typeof scenario.id !== 'string' || typeof scenario.name !== 'string') {
      throw new Error('Scenario ' + (index + 1) + ' is missing a stable id or name.');
    }

    const scenarioUrl = new URL('/', LAB_URL);
    scenarioUrl.searchParams.set('scenario', scenario.id);
    await page.goto(scenarioUrl.href, { waitUntil: 'networkidle' });
    await page.locator('.preview-state', { hasText: 'Live preview' }).waitFor();
    await page.getByText('Plan check', { exact: true }).waitFor();
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    await page.addStyleTag({
      content: [
        '.workspace { display: none !important; }',
        'main { padding-bottom: 28px !important; }',
        '* { caret-color: transparent !important; }',
      ].join('\n'),
    });

    const sequence = String(index + 1).padStart(2, '0');
    const filename = sequence + '-' + scenario.id + '.png';
    await page.locator('main').screenshot({
      animations: 'disabled',
      path: path.join(OUTPUT_DIRECTORY, filename),
    });
    process.stdout.write('Captured ' + filename + ': ' + scenario.name + '\n');
  }

  await page.setViewportSize(COMPACT_VIEWPORT);
  const compactUrl = new URL('/', LAB_URL);
  compactUrl.searchParams.set('scenario', 'full-history');
  await page.goto(compactUrl.href, { waitUntil: 'networkidle' });
  await page.locator('.preview-state', { hasText: 'Live preview' }).waitFor();
  await page.getByText('Plan check', { exact: true }).waitFor();
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.addStyleTag({
    content: [
      'header, .preview-heading, .workspace { display: none !important; }',
      'main, .preview-panel, .product-preview { padding: 0 !important; margin: 0 !important; }',
      '* { caret-color: transparent !important; }',
    ].join('\n'),
  });
  const compactFilename = 'full-history-compact.png';
  await page.locator('.product-preview').screenshot({
    animations: 'disabled',
    path: path.join(OUTPUT_DIRECTORY, compactFilename),
  });
  process.stdout.write('Captured ' + compactFilename + ': compact trend summary\n');

  await page.setViewportSize({ width: 320, height: COMPACT_VIEWPORT.height });
  const waitingUrl = new URL('/', LAB_URL);
  waitingUrl.searchParams.set('scenario', 'not-ready');
  await page.goto(waitingUrl.href, { waitUntil: 'networkidle' });
  await page.locator('.preview-state', { hasText: 'Live preview' }).waitFor();
  await page.getByText('Your first trend summary appears after 7 days of tracking.', { exact: true }).waitFor();
  await page.addStyleTag({
    content: [
      'header, .preview-heading, .workspace { display: none !important; }',
      'main, .preview-panel, .product-preview { padding: 0 !important; margin: 0 !important; }',
    ].join('\n'),
  });
  const waitingFilename = 'waiting-narrow.png';
  await page.locator('.product-preview').screenshot({
    animations: 'disabled',
    path: path.join(OUTPUT_DIRECTORY, waitingFilename),
  });
  const overflows = await page.locator('[data-testid="plan-check-section"]').evaluate((panel) =>
    Array.from(panel.querySelectorAll('*')).some((element) => {
      const rect = element.getBoundingClientRect();
      return rect.right > window.innerWidth + 1 || rect.left < -1;
    }),
  );
  if (overflows) throw new Error('Waiting card content overflows the 320px viewport.');
  process.stdout.write('Captured ' + waitingFilename + ': narrow waiting card\n');

  await context.close();
} finally {
  await browser.close();
}

process.stdout.write(
  'Captured ' + scenarios.length + ' Plan check scenarios plus desktop and compact review evidence in ' +
    OUTPUT_DIRECTORY + '.\n',
);
