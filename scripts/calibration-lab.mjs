/** @file Serve the local Plan check preview from the shared React Native Web and Expo sources. */

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild-wasm';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(scriptDirectory, '..');
const assetDirectory = resolve(repositoryRoot, 'tools', 'calibration-lab');
const responseAssets = new Map([
  ['/', { path: resolve(assetDirectory, 'index.html'), contentType: 'text/html; charset=utf-8' }],
  ['/styles.css', { path: resolve(assetDirectory, 'styles.css'), contentType: 'text/css; charset=utf-8' }]
]);

/** Build the browser preview in memory and reject if esbuild fails or produces no JavaScript. */
export async function buildCalibrationLabBundle() {
  const result = await build({
    absWorkingDir: repositoryRoot,
    entryPoints: ['tools/calibration-lab/main.tsx'],
    bundle: true,
    jsx: 'automatic',
    write: false,
    platform: 'browser',
    format: 'iife',
    target: ['es2022'],
    banner: {
      js: 'var process = globalThis.process ?? { env: { NODE_ENV: "development" } };'
    },
    alias: {
      'react-native': 'react-native-web'
    },
    conditions: ['browser', 'react-native', 'default'],
    mainFields: ['browser', 'module', 'main'],
    resolveExtensions: ['.web.tsx', '.web.ts', '.tsx', '.ts', '.web.jsx', '.web.js', '.jsx', '.js', '.json'],
    define: {
      __DEV__: 'true',
      global: 'globalThis',
      'process.env.NODE_ENV': '"development"',
      'process.env.EXPO_OS': '"web"'
    },
    loader: {
      '.js': 'jsx',
      '.ttf': 'dataurl',
      '.woff': 'dataurl',
      '.woff2': 'dataurl',
      '.png': 'dataurl'
    },
    plugins: [{
      name: 'browser-only-expo',
      setup(builder) {
        // Expo's compiled global declarations import type-only names as runtime values.
        // Let esbuild erase them from the original TypeScript without changing other Expo modules.
        builder.onResolve({ filter: /^expo-modules-core$/ }, () => ({
          path: resolve(dirname(createRequire(import.meta.url).resolve('expo-modules-core/package.json')), 'src/index.ts')
        }));
        builder.onResolve({ filter: /^node:async_hooks$/ }, () => ({
          path: 'async-hooks-browser-stub',
          namespace: 'calibration-lab'
        }));
        builder.onLoad({ filter: /.*/, namespace: 'calibration-lab' }, () => ({
          contents: 'export class AsyncLocalStorage { getStore() { return undefined; } run(_store, callback) { return callback(); } }',
          loader: 'js'
        }));
      }
    }],
    logLevel: 'silent'
  });
  const output = result.outputFiles?.[0];
  if (!output) throw new Error('Plan check lab browser bundle was not generated.');
  return output.contents;
}

/** Serve the in-memory preview and static assets on the lab server. Edited data stays in the browser. */
export function createCalibrationLabServer(browserBundle) {
  return createServer(async (request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://localhost');
    if (request.method === 'GET' && pathname === '/main.js') {
      response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' });
      response.end(browserBundle);
      return;
    }
    const asset = request.method === 'GET' && responseAssets.get(pathname);
    if (!asset) {
      response.writeHead(404).end();
      return;
    }
    try {
      const content = await readFile(asset.path);
      response.writeHead(200, { 'content-type': asset.contentType, 'cache-control': 'no-store' });
      response.end(content);
    } catch {
      response.writeHead(500).end('Unable to load preview asset.');
    }
  });
}

async function start() {
  const port = Number.parseInt(process.env.CALIBRATION_LAB_PORT ?? '5173', 10);
  const browserBundle = await buildCalibrationLabBundle();
  const server = createCalibrationLabServer(browserBundle);
  server.listen(port, '127.0.0.1', () => {
    process.stdout.write(`Plan check lab: http://127.0.0.1:${port}\n`);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await start();
}
