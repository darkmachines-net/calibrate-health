# Validation policy and diagnostic manifests

The repository uses a **single-user pre-release** policy: three PR checks cover
lint, build and tests, and the owner chooses additional confidence work for a distribution.
`release-acceptance-plan.json` describes capabilities and workflow/job references,
not outcomes or permission to launch. `npm run release:acceptance` validates it.
There is no evidence-only commit, receipt ledger or extra external-launch gate.

## Automated and optional checks

`npm test` covers backend, API client and Expo tests; `npm run lint` runs zero-warning
ESLint, Kotlin documentation lint, and all TypeScript surfaces. Kotlin lint uses Java 17+
and the isolated [Detekt tool](../tools/kotlin-lint/README.md). `npm run test:lint`
tests the ESLint enforcement.

### Combined test coverage

Run `npm run test:coverage:all` from the root after `npm run setup`. Open
`coverage/combined/index.html` to filter by file, inspect missed lines and see
what Chromium adds beyond the package tests. The same directory holds
`coverage-summary.json` and a line-only `lcov.info` with repository-relative paths.
Coverage is diagnostic and has no release threshold.

The default browser selection runs release smoke, food-log productivity and
barcode recovery on desktop and compact-phone Chrome. For a different selection,
run the following commands. Playwright arguments replace the default selection.

```sh
npm run test:coverage
npm run test:coverage:web -- --project=desktop-chrome e2e/expo-web/nested-settings-routes.spec.ts
npm run coverage:report
```

Each browser run replaces the previous samples. It builds a local source-mapped
Expo export under `coverage/browser/export` and leaves `mobile/dist` alone.
The reporter checks the package reports against the last successful
`npm run test:coverage`, verifies the browser sample list and checks embedded
sources against the checkout. After changing a package report, refresh all
three with `npm run test:coverage`. After source edits, rerun the full command.

The package LCOV files define the executable lines. Chromium adds a hit when
a mapped statement starts on one of those lines. The report counts each path
and line once, keeping web and native implementations distinct. Minification
can move or remove statements. Browser API fixtures do not exercise backend
handlers. Device runs, service workers and skipped tests add no browser hits.
Check the skip counts in the test output.

### Package coverage

`npm run test:coverage` runs the three packages without a browser. Each prints
a summary and writes its own `coverage/lcov.info`. Use those reports for branch
and function counts, which differ across runners.

| Command | Scope | Additional reports |
| --- | --- | --- |
| `npm run test:coverage:backend` | c8 counts backend `src` and shared TypeScript, including untouched files | `backend/coverage/index.html` and `coverage-summary.json` |
| `npm run test:coverage:api-client` | Node measures the API transport in `src/client.ts`. Type declarations, generated schemas and the re-export file are outside this scope | Uncovered lines in the terminal |
| `npm run test:coverage:mobile` | Jest counts Expo routes, client source, module bindings and plugins, including untouched files | `mobile/coverage/lcov-report/index.html` and `coverage-summary.json` |

Before adding a screen test, check the assertions and selected projects in
[`e2e/expo-web`](../e2e/expo-web). A browser journey can already cover a screen
that Jest never imports. Follow the route to the implementation Expo loads on
each platform. For example, the Health Connect web fixture cannot exercise
native sync cancellation. Test that behavior by mounting the native provider
and changing accounts while a sync is pending.

### Other checks

PRs run the Lint, Build and Tests checks described in [workflows](../.github/workflows/README.md).
Fresh database migrations and critical browser smoke stay in Tests; populated upgrades
and rollback rehearsals are manual. Dependency audits and production-image scans are
scheduled/manual maintenance. The shared Release workflow owns publication validation.

Manual Extended Validation scopes `web`, `native`, `web-and-native`, or `configuration-only`
expose full browser/data-state/UX checks, Android/iOS/Wear compilation, emulator runs
and optional same-signer upgrade diagnostics. An upgrade baseline must be an exact full lowercase source SHA. Artifacts
are short-lived diagnostics, not release receipts. Performance timing is local/field diagnostic work, not a shared-runner release signal.

`risk-evidence.json` maps concrete tests and commands to six areas: auth/isolation,
offline reconciliation, schema/portability, domain math, sensitive diagnostics/config,
and critical client flows. `npm run test:risk-evidence` validates references and gaps;
it does not rerun those suites. Changes in these areas should update focused tests.
Device, store, legal, alert transport and rollout checks remain owner-selected.
Do not equate browser, emulator, physical-device, signed-artifact and deployment evidence.

## Optional physical phone and watch protocol

This is an execution protocol, not a claim that any device passed. Use a clean pushed
source commit, synthetic account, canonical phone/Wear artifacts and one permanent
signer. Capture explicit transient physical Samsung handset/watch ADB targets; never
retain serials, personal/health data, credentials, absolute paths, raw adb/logcat or
private Console links. A changed source makes earlier evidence historical.

Obtain the exact paired artifacts and provenance from the protected build, then use
`node scripts/native-release-devices.mjs --skip-build --candidate <full-sha> --phone-serial <target> --watch-serial <target> --evidence-observation <external-file>`.
Evidence mode requires `BUNDLETOOL_JAR`, exact source/manifest/provenance/hash matches,
physical handset/watch class, lower same-signer installed versions, and `adb install -r`.
Do not uninstall, clear data, downgrade, or replace an incompatible signer to claim an
in-place upgrade. The [native guide](../scripts/README.md#versions-artifacts-and-installation)
owns artifact paths and setup.

Exercise these checkpoint groups against the exact candidate:

- Phone: authentication/restart, onboarding, Today, food create/edit/delete/undo/copy,
  barcode, weight/trend, notification routing/dedupe, Health Connect partial
  permissions/reconnect, session revocation, deletion cleanup and in-place upgrade.
- Phone isolation: offline write, force-stop, reconnect and two relaunches yield one
  mutation; old queued work cannot cross accounts or servers.
- Watch: exact-node/account/server pairing, snapshot/quick actions, allowed phone/legal
  handoffs, session revoke/delete cleanup and same-signer upgrade. Also inspect Tile,
  rotary/round-screen reachability, stale/ambient states and reminder dedupe.
- Watch recovery: queue with both transports absent, restart/reconnect and verify one
  mutation plus bounded refresh in the same account/server scope.

For an optional finalized result, use the exact checkpoint IDs/capability enums exported
by `scripts/native-release-evidence.mjs`. Records contain only `commandId`, `capabilityId`
and boolean `outcome`; do not mark unperformed checks true. Physical command IDs use
`protocol-<checkpoint-key>`; gate IDs map to the named repository commands. OTA success
requires actual publication/download/reopen, not just dry-run. Hosted/disposable emulator
results cannot stand in for physical checks.

`node scripts/native-release-evidence.mjs finalize --observation <external-file> --checkpoints <external-file> --output <external-result> --owner <handle> --executed-on YYYY-MM-DD --synthetic-account`
derives capabilities only from complete valid records. `verify --result <file> --candidate <full-sha>`
checks the result. Keep point-in-time results outside Git. If updating a machine-consumed
risk diagnostic, retain only sanitized evidence allowed by its schema and replace a gap
only when every claimed capability is supported. Such evidence is never release authority.

## Baselines

`performance-budgets.json` pins comparable runtime identities, reviewed references and
budgets; [scripts](../scripts/README.md#operations) owns measurement/update commands.
Reviewed Playwright golden images live beside their tests. Generated reports and ad hoc
screenshots go to ignored output or the PR, not a documentation archive.
