/** @file Validates Expo source maps and attributes merged Chromium samples to authored TypeScript lines. */

import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { mergeScriptCovs } from '@bcoe/v8-coverage';
import { AnyMap, encodedMap } from '@jridgewell/trace-mapping';
import { parse } from 'acorn';
import { convert } from 'ast-v8-to-istanbul';
import { addBrowserHits, sourcePath } from './lines.mjs';

/** Metro's leading slash is relative to the monorepo. Verify the embedded code before assigning any hits. */
function expoMap(raw, inventory) {
  const map = encodedMap(AnyMap(raw));
  map.sources = map.sources.map(source => resolve((source ?? '').replace(/^\//, '')));
  let authored = false;
  for (const [index, filename] of map.sources.entries()) {
    const path = sourcePath(filename);
    if (!inventory.has(path)) continue;
    authored = true;
    if (map.sourcesContent?.[index]?.replaceAll('\r\n', '\n') !== readFileSync(filename, 'utf8').replaceAll('\r\n', '\n')) {
      throw new Error('Source map differs from ' + path + '. Rebuild browser coverage.');
    }
  }
  return authored ? map : null;
}

/** Parse each bundle just once. External-only bundles have no source lines in the package reports. */
export async function applyBundle(inventory, filename, samples) {
  const sourceMap = expoMap(JSON.parse(readFileSync(filename + '.map', 'utf8')), inventory);
  if (!sourceMap) return;
  const code = readFileSync(filename, 'utf8');
  const coverage = mergeScriptCovs(samples);
  coverage.url = pathToFileURL(filename).href;
  if (coverage.functions[0]?.ranges[0]?.endOffset !== code.length) {
    throw new Error('Mismatched browser sample for ' + filename);
  }
  const ast = parse(code, { ecmaVersion: 'latest', locations: true, sourceType: 'module' });
  addBrowserHits(inventory, await convert({ code, coverage, sourceMap, ast }));
}

/** Consume only the last successful local run. Bound memory when many pages load the same bundle. */
export async function addBrowserRun(inventory, root) {
  const { args, samples } = JSON.parse(readFileSync(join(root, 'passed.json'), 'utf8'));
  const batches = new Map();
  const directory = join(root, 'samples');
  const files = readdirSync(directory).filter(name => name.endsWith('.json.gz'));
  const expected = new Set(samples);
  if (files.length !== expected.size || files.some(name => !expected.has(name))) {
    throw new Error('Incomplete browser samples. Run npm run test:coverage:web again.');
  }
  for (const name of files) {
    const pages = JSON.parse(gunzipSync(readFileSync(join(directory, name))).toString());
    for (const script of pages) {
      if (!/^[\w.-]+\.js$/.test(script.url)) throw new Error('Unexpected Expo bundle name');
      const filename = resolve(root, 'export/_expo/static/js/web', script.url);
      const batch = batches.get(filename) ?? [];
      batch.push(script);
      batches.set(filename, batch.length >= 8 ? [mergeScriptCovs(batch)] : batch);
    }
  }
  for (const [filename, samples] of batches) await applyBundle(inventory, filename, samples);
  if (![...inventory].some(([path, lines]) => path.startsWith('mobile/') && [...lines.values()].some(line => line.browser))) {
    throw new Error('No Expo application hits found. Run npm run test:coverage:web with a browser journey.');
  }
  return { args, samples: files.length };
}
