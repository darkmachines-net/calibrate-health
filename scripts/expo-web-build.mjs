/** @file Builds the Expo release or an isolated, source-mapped export for browser coverage. */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { createExpoCliEnvironment } from './expo-cli-environment.mjs';
import { enhanceExpoWebServiceWorker, inspectExpoWebExport } from './expo-web-release.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mobileDir = path.join(repoRoot, 'mobile');
const coverage = process.argv.includes('--coverage');
const distDir = coverage ? path.join(repoRoot, 'coverage', 'browser', 'export') : path.join(mobileDir, 'dist');
const expoCli = path.join(repoRoot, 'node_modules', 'expo', 'bin', 'cli');

// The generated directory is fixed and asserted before cleanup so stale hashed bundles cannot ship.
if (distDir !== path.join(mobileDir, 'dist') && distDir !== path.join(repoRoot, 'coverage', 'browser', 'export')) {
  throw new Error(`Refusing to clean unexpected Expo output directory: ${distDir}`);
}
fs.rmSync(distDir, { recursive: true, force: true });

const options = coverage ? ['--source-maps', 'external', '--output-dir', path.relative(mobileDir, distDir)] : [];
const result = spawnSync(process.execPath, [expoCli, 'export', '--platform', 'web', ...options], {
  cwd: mobileDir,
  env: createExpoCliEnvironment(repoRoot),
  stdio: 'inherit',
});
if (result.status !== 0) process.exit(result.status ?? 1);

enhanceExpoWebServiceWorker(distDir);
const artifact = inspectExpoWebExport(distDir);
console.log(
  `Built Expo web ${artifact.exportMode} ${coverage ? 'coverage' : 'release'} artifact: ${artifact.bundleCount} reachable bundles; ` +
  `${artifact.precacheCount} precached paths.`,
);
