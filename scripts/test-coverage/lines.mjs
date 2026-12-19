/** @file Uses each package's LCOV executable lines as the stable denominator for cross-runner coverage. */

import { createHash } from 'node:crypto';
import { globSync, readFileSync, statSync } from 'node:fs';
import { relative, resolve } from 'node:path';

const packages = [
  ['backend', ['backend/src/**/*.ts', 'shared/*.ts']],
  ['packages/api-client', ['packages/api-client/src/client.ts']],
  ['mobile', ['mobile/{app,src,modules}/**/*.{ts,tsx}', 'mobile/plugins/**/*.js']],
];

/** Normalize paths from package-local LCOV or remapped bundles without collapsing platform suffixes. */
export function sourcePath(filename, base = '.') {
  return relative('.', resolve(base, filename.replaceAll('\\', '/'))).replaceAll('\\', '/');
}

/** Read package-relative source and line records, rejecting incomplete or inconsistent per-file totals. */
export function readLcov(data, base) {
  const files = new Map();
  for (const record of data.split('end_of_record')) {
    if (!record.trim()) continue;
    const source = /^SF:(.+)$/m.exec(record)?.[1];
    if (!source) throw new Error('Missing LCOV source in ' + base);
    const path = sourcePath(source, base);
    const lines = new Map();
    let hits = 0;
    for (const [, line, count] of record.matchAll(/^DA:(\d+),(\d+)/gm)) {
      lines.set(Number(line), { unit: Number(count) > 0, browser: false });
      if (Number(count) > 0) hits++;
    }
    if (files.has(path) || lines.size !== Number(/^LF:(\d+)/m.exec(record)?.[1])
      || hits !== Number(/^LH:(\d+)/m.exec(record)?.[1])) {
      throw new Error('Invalid LCOV totals or duplicate file for ' + path);
    }
    files.set(path, lines);
  }
  return files;
}

/** Check the full configured source set and fingerprint the reports so a failing rerun cannot replace just one. */
export function packageCoverage() {
  const inventory = new Map();
  const digest = createHash('sha256');
  for (const [base, patterns] of packages) {
    const report = base + '/coverage/lcov.info';
    const data = readFileSync(report, 'utf8');
    const files = readLcov(data, base);
    const measuredAt = statSync(report).mtimeMs;
    digest.update(String(measuredAt)).update(data);
    const sources = globSync(patterns).filter(file => !/\.(?:d\.ts|test\.tsx?)$/.test(file));
    for (const source of sources) {
      const path = sourcePath(source);
      if (!files.has(path) || statSync(source).mtimeMs > measuredAt) {
        throw new Error('Missing or stale coverage for ' + path + '. Run npm run test:coverage.');
      }
      inventory.set(path, files.get(path));
    }
    if (sources.length !== files.size) throw new Error('Unexpected source entries in ' + report);
  }
  return { inventory, fingerprint: digest.digest('hex') };
}

/** Credit each executed statement's starting line only when the original runner measures that line. */
export function addBrowserHits(inventory, counters) {
  for (const [filename, { statementMap, s }] of Object.entries(counters)) {
    const lines = inventory.get(sourcePath(filename));
    if (!lines) continue;
    for (const [id, statement] of Object.entries(statementMap)) {
      const line = lines.get(statement.start.line);
      if (line && s[id] > 0) line.browser = true;
    }
  }
}

/** Distinguish overlapping execution from newly covered lines and retain exact gaps for investigation. */
export function summarize(lines) {
  const missed = [];
  let unit = 0, browser = 0, browserOnly = 0;
  for (const [number, hit] of lines) {
    if (hit.unit) unit++;
    if (hit.browser) browser++;
    if (hit.browser && !hit.unit) browserOnly++;
    if (!hit.unit && !hit.browser) missed.push(number);
  }
  return { total: lines.size, unit, browser, browserOnly, covered: unit + browserOnly, missed };
}
