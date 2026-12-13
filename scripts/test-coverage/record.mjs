/** @file Records the exact LCOV inputs only after all three package suites have exited successfully. */

import { mkdirSync, writeFileSync } from 'node:fs';
import { packageCoverage } from './lines.mjs';

const { fingerprint } = packageCoverage();
mkdirSync('coverage', { recursive: true });
writeFileSync('coverage/packages.sha256', fingerprint);
