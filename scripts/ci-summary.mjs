#!/usr/bin/env node
// Writes a pass/fail table for a test or audit JSON report to the GitHub Actions job summary (and stdout).
//   node scripts/ci-summary.mjs vitest     reports/vitest.json        "Unit & integration tests"
//   node scripts/ci-summary.mjs playwright test-results/results.json  "End-to-end tests"
//   node scripts/ci-summary.mjs audit      audit.json                 "Dependency audit"
import { appendFileSync, existsSync, readFileSync } from 'node:fs';

const [kind, file, title = kind] = process.argv.slice(2);
const write = (s) => { if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${s}\n`); console.log(s); };

if (!file || !existsSync(file)) {
  write(`### ${title}\n\nNo report at \`${file}\`: the step did not run or crashed before writing it.`);
  process.exit(0);
}
const r = JSON.parse(readFileSync(file, 'utf8'));
let cols = {};
const notes = [];

if (kind === 'vitest') {
  cols = { Passed: r.numPassedTests, Failed: r.numFailedTests, Skipped: (r.numPendingTests ?? 0) + (r.numTodoTests ?? 0), Total: r.numTotalTests };
  for (const f of r.testResults ?? []) {
    for (const a of f.assertionResults ?? []) if (a.status === 'failed') notes.push(`failed: ${[...a.ancestorTitles, a.title].join(' › ')}`);
  }
} else if (kind === 'playwright') {
  const s = r.stats;
  cols = { Passed: s.expected, Failed: s.unexpected, Flaky: s.flaky, Skipped: s.skipped, Total: s.expected + s.unexpected + s.flaky + s.skipped };
  const walk = (suite, trail) => {
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests) if (t.status !== 'expected' && t.status !== 'skipped') notes.push(`${t.status === 'flaky' ? 'flaky (passed on retry)' : 'failed'}: [${t.projectName}] ${[...trail, spec.title].join(' › ')}`);
    }
    for (const child of suite.suites ?? []) walk(child, [...trail, child.title]);
  };
  for (const suite of r.suites ?? []) walk(suite, []);
} else if (kind === 'audit') {
  const v = r.metadata?.vulnerabilities ?? {};
  cols = { Critical: v.critical ?? 0, High: v.high ?? 0, Moderate: v.moderate ?? 0, Low: v.low ?? 0 };
  for (const [name, x] of Object.entries(r.vulnerabilities ?? {})) {
    if (x.severity !== 'critical' && x.severity !== 'high') continue;
    const fix = typeof x.fixAvailable === 'object' ? ` (fix: ${x.fixAvailable.name}@${x.fixAvailable.version}${x.fixAvailable.isSemVerMajor ? ', major upgrade' : ''})` : '';
    notes.push(`${x.severity}: ${name}${fix}`);
  }
  if (cols.Critical + cols.High > 0) {
    console.log(`::warning title=Dependency audit::${cols.Critical} critical and ${cols.High} high severity advisories in production dependencies. See the job summary.`);
  }
} else {
  console.error(`unknown report kind: ${kind}`);
  process.exit(1);
}

write(`### ${title}\n\n| ${Object.keys(cols).join(' | ')} |\n|${Object.keys(cols).map(() => ' --- |').join('')}\n| ${Object.values(cols).join(' | ')} |`);
if (notes.length) write(`\n${notes.map((n) => `- ${n}`).join('\n')}`);
