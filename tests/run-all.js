#!/usr/bin/env node
/* Runs every suite and sums the results.
 *   node tests/run-all.js            all of them
 *   node tests/run-all.js unit       just the fast ones, no browser needed
 * Suites do not depend on each other (each has its own port and its own fake
 * data), so a few run at once; TEST_JOBS=1 runs them one by one.
 * Set CHROMIUM to a browser binary if Playwright cannot find one. */
'use strict';
const { execFile } = require('child_process');
const path = require('path'), fs = require('fs'), os = require('os');

const only = process.argv[2];
const suites = [];
const add = (dir, kind) => fs.readdirSync(path.join(__dirname, dir))
  .filter(f => f.endsWith('.js') && !f.startsWith('_') && f !== 'run-all.js')
  .sort()
  .forEach(f => suites.push({ kind, file: path.join(__dirname, dir, f), name: `${kind}/${f}` }));

add('unit', 'unit');
if (only !== 'unit') add('browser', 'browser');

let total = 0, failed = 0, broke = 0;
const JOBS = Math.max(1, Number(process.env.TEST_JOBS) || Math.min(3, Math.max(1, os.cpus().length - 1)));

/* stderr is captured, not shown: the function logs refused writes on purpose
   during the negative tests, and those traces are not failures. */
const run = (s) => new Promise((resolve) => {
  execFile(process.execPath, [s.file], { cwd: path.dirname(s.file), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    (err, stdout, stderr) => resolve({ err, out: err ? (stdout || '') + (stderr || '') : stdout }));
});

function report(s, { err, out }) {
  if (err && !/\d+ passed/.test(out)) {
    broke++;
    console.log(`  ✗ ${s.name}  did not run\n${out.trim().split('\n').slice(-4).map(l => '      ' + l).join('\n')}`);
    return;
  }
  const m = out.match(/(\d+) passed, (\d+) failed/);
  if (!m) {                       // suites that only print observations
    console.log(`  · ${s.name}  ran, no assertions reported`);
    return;
  }
  total += +m[1]; failed += +m[2];
  console.log(`  ${+m[2] ? '✗' : '✓'} ${s.name.padEnd(26)} ${m[1]} passed${+m[2] ? `, ${m[2]} FAILED` : ''}`);
  if (+m[2]) out.split('\n').filter(l => /FAIL/.test(l)).forEach(l => console.log('      ' + l.trim()));
}

(async () => {
  const results = suites.map(() => null);
  let next = 0, shown = 0;
  await Promise.all(Array.from({ length: JOBS }, async () => {
    while (next < suites.length) {
      const i = next++;
      results[i] = await run(suites[i]);
      /* reported in order, whatever order they finish in */
      while (shown < suites.length && results[shown]) { report(suites[shown], results[shown]); shown++; }
    }
  }));
  console.log(`\n${total} passed, ${failed} failed${broke ? `, ${broke} suite(s) did not run` : ''}`);
  process.exit(failed || broke ? 1 : 0);
})();
