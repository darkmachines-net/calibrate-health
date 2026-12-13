/** @file Verifies package-relative LCOV, cross-runner attribution and Metro mapping with synthetic V8 samples. */

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { addBrowserRun, applyBundle } from './browser.mjs';
import { addBrowserHits, readLcov, sourcePath, summarize } from './lines.mjs';

test('LCOV uses package roots, keeps untouched files, and counts shared hits once per executable line', () => {
  const inventory = readLcov([
    'SF:..\\shared\\goals.ts', 'DA:3,7', 'DA:4,0', 'DA:6,0', 'LF:3', 'LH:1', 'end_of_record',
    'SF:src\\index.ts', 'DA:1,0', 'LF:1', 'LH:0', 'end_of_record',
  ].join('\r\n'), 'backend');
  const counters = {
    statementMap: [3, 4, 4, 5, 6].map(line => ({ start: { line } })),
    s: [1, 0, 2, 1, 0],
  };
  addBrowserHits(inventory, { 'shared/goals.ts': counters, 'node_modules/other.ts': counters });
  assert.equal(inventory.size, 2);
  assert.deepEqual(summarize(inventory.get('shared/goals.ts')), {
    total: 3, unit: 1, browser: 2, browserOnly: 1, covered: 2, missed: [6],
  });
  assert.deepEqual(summarize(inventory.get('backend/src/index.ts')).missed, [1]);
  assert.throws(() => readLcov('SF:src/index.ts\nDA:1,1\nLF:2\nLH:1', 'backend'), /LCOV totals/);
});

/** Isolate sample, source and bundle files from actual developer reports. */
function fixture(t) {
  // Metro maps resolve from the repository root, so keep the synthetic module under that root.
  mkdirSync('coverage', { recursive: true });
  const root = mkdtempSync(join('coverage', 'fixture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'samples'));
  return root;
}

test('indexed Expo maps credit only the executed web statement and reject stale source or offsets', async t => {
  const root = fixture(t);
  const native = sourcePath(join(root, 'Picker.tsx'));
  const web = sourcePath(join(root, 'Picker.web.tsx'));
  const inventory = new Map([native, web].map(path => [
    path, new Map([1, 2].map(line => [line, { unit: false, browser: false }])),
  ]));
  const source = 'show();\nhide();';
  const code = '// prelude\n' + source;
  const bundle = join(root, 'index.js');
  const map = { version: 3, sources: ['/' + web], names: [], sourcesContent: [source], mappings: 'AAAA;AACA' };
  writeFileSync(web, source.replace('\n', '\r\n'));
  writeFileSync(bundle, code);
  writeFileSync(bundle + '.map', JSON.stringify({ version: 3, sections: [{ offset: { line: 1, column: 0 }, map }] }));
  const samples = [{ url: 'index.js', functions: [{ functionName: '', isBlockCoverage: true, ranges: [
    { startOffset: 0, endOffset: code.length, count: 1 },
    { startOffset: code.indexOf('hide'), endOffset: code.length, count: 0 },
  ] }] }];
  await applyBundle(inventory, bundle, samples);
  assert.deepEqual(summarize(inventory.get(web)).missed, [2]);
  assert.deepEqual(summarize(inventory.get(native)).missed, [1, 2]);

  writeFileSync(bundle, code + '\n');
  await assert.rejects(applyBundle(inventory, bundle, samples), /Mismatched browser sample/);
  writeFileSync(web, 'changed();');
  await assert.rejects(applyBundle(inventory, bundle, samples), /Source map differs/);
});

test('an unfinished run, empty collection or invalid bundle cannot contribute browser coverage', async t => {
  const root = fixture(t);
  await assert.rejects(addBrowserRun(new Map(), root), /passed.json/);
  writeFileSync(join(root, 'passed.json'), JSON.stringify({ args: [], samples: [] }));
  await assert.rejects(addBrowserRun(new Map(), root), /No Expo application hits/);
  writeFileSync(join(root, 'passed.json'), JSON.stringify({ args: [], samples: ['one.json.gz'] }));
  await assert.rejects(addBrowserRun(new Map(), root), /Incomplete browser samples/);
  writeFileSync(join(root, 'samples', 'one.json.gz'), gzipSync(JSON.stringify([{ url: '../other.js' }])));
  await assert.rejects(addBrowserRun(new Map(), root), /Unexpected Expo bundle/);
});
