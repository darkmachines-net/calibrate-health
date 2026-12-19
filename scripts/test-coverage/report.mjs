/** @file Writes a local, source-annotated report of unique lines reached by package tests and Chromium. */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { addBrowserRun } from './browser.mjs';
import { packageCoverage, summarize } from './lines.mjs';

const { inventory, fingerprint } = packageCoverage();
if (!existsSync('coverage/packages.sha256') || readFileSync('coverage/packages.sha256', 'utf8') !== fingerprint) {
  throw new Error('Missing or changed package reports. Run npm run test:coverage first.');
}
const run = await addBrowserRun(inventory, 'coverage/browser');
const files = [...inventory].map(([path, lines]) => ({ path, ...summarize(lines) }))
  .sort((a, b) => b.missed.length - a.missed.length || a.path.localeCompare(b.path));

function totals(rows) {
  const result = { total: 0, unit: 0, browser: 0, browserOnly: 0, covered: 0 };
  for (const row of rows) {
    for (const key of Object.keys(result)) result[key] += row[key];
  }
  return result;
}

const areas = {};
for (const [name, prefix] of Object.entries({
  Backend: 'backend/', Shared: 'shared/', 'API client': 'packages/api-client/', Expo: 'mobile/',
})) {
  areas[name] = totals(files.filter(file => file.path.startsWith(prefix)));
}
const total = totals(files);
function percent(row) {
  return row.total ? (100 * row.covered / row.total).toFixed(2) + '%' : '—';
}

function escape(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function sourceView(file) {
  const lines = inventory.get(file.path);
  const body = readFileSync(file.path, 'utf8').split(/\r?\n/).map((source, index) => {
    const hit = lines.get(index + 1);
    let label = '';
    if (hit?.unit) label = 'Package';
    if (hit?.browser) label = hit.unit ? 'Both' : 'Browser';
    if (hit && !label) label = 'Missed';
    return `<span class="${label}">${String(index + 1).padStart(5)}  ${label.padEnd(9)}${escape(source)}</span>`;
  }).join('\n');
  return `<details><summary><b>${percent(file)}</b> ${escape(file.path)}
    <small>${file.missed.length} missed · +${file.browserOnly} browser</small></summary><pre>${body}</pre></details>`;
}

const title = `Combined line coverage ${percent(total)} (${total.covered}/${total.total})`;
const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${title}</title>
<style>
body{font:15px/1.5 system-ui;color:#192f32;margin:2rem auto;max-width:1100px;padding:0 1rem}
table{border-collapse:collapse;width:100%}td,th{padding:.5rem;text-align:right;border-bottom:1px solid #d8e3e2}
th:first-child{text-align:left}tr:last-child{font-weight:bold;background:#edf5f5}
summary{cursor:pointer;padding:.5rem 0;border-top:1px solid #d8e3e2;overflow-wrap:anywhere}
input{font:inherit;padding:.3rem;margin:.5rem 0}small{float:right}b{display:inline-block;min-width:5em}
pre,section{overflow:auto}pre{font-size:13px}span{display:inline-block;min-width:100%}
.Missed{background:#ffebe8}.Both,.Package{background:#e2f4ea}.Browser{background:#ddecff}
</style>
<h1>${title}</h1>
<p>Chromium added <strong>${total.browserOnly} distinct lines</strong> beyond the package tests.
Browser API fixtures do not exercise the backend. Device code and skipped tests receive no credit from browser visits.</p>
<section><table><tr><th>Area</th><th>Package</th><th>Chromium</th><th>Browser only</th><th>Combined</th><th>Missed</th></tr>
${Object.entries({ ...areas, Total: total }).map(([name, row]) => `<tr><th>${name}</th>
<td>${row.unit}</td><td>${row.browser}</td><td>+${row.browserOnly}</td>
<td>${row.covered}/${row.total} (${percent(row)})</td><td>${row.total - row.covered}</td></tr>`).join('')}
</table></section>
<details><summary>Browser selection · ${run.samples} tests with samples</summary>
<pre>npm run test:coverage:web -- ${escape(run.args.join(' '))}</pre></details>
<h2>Source files</h2>
<p>Ordered by missed lines. Expand a file to see each runner’s contribution. Unmarked lines are outside the package's measured lines.</p>
<label>Filter by path <input type="search" id="filter"></label>
<main>${files.map(sourceView).join('\n')}</main>
<script>
document.getElementById('filter').addEventListener('input', event => {
  const query = event.target.value.toLowerCase();
  for (const file of document.querySelectorAll('main details')) {
    file.hidden = !file.firstElementChild.textContent.toLowerCase().includes(query);
  }
});
</script></html>`;

// LCOV consumers need repo-relative paths and binary line hits, since call counts differ by runner.
const lcov = [...inventory].map(([path, lines]) => {
  const records = [...lines].map(([line, hits]) => `DA:${line},${Number(hits.unit || hits.browser)}`);
  return [`SF:${path}`, ...records, `LF:${lines.size}`, `LH:${summarize(lines).covered}`, 'end_of_record'].join('\n');
});
const output = 'coverage/combined';
mkdirSync(output, { recursive: true });
writeFileSync(output + '/lcov.info', lcov.join('\n') + '\n');
writeFileSync(output + '/coverage-summary.json', JSON.stringify({ total, areas, run, files }, null, 2));
writeFileSync(output + '/index.html', html);
console.log(title, `with ${total.browserOnly} new browser lines. See ${output}/index.html`);
