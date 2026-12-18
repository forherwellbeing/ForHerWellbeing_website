#!/usr/bin/env node
'use strict';
// The website quality gate. Two suites:
//
//   node qa/run.js live  [--base URL] [--only a,b] [--wait-for-deploy MINUTES] [--self-test KIND]
//       The real website. READ-ONLY (GET requests only): safe to run any time, nothing is created or sent.
//       --self-test KIND points the same checks at a local copy broken on purpose instead (the live site is not contacted).
//
//   node qa/run.js local [--self-test price|missing-page|consent|booking|all] [--only a,b] [--modes year-end,founding]
//       A throwaway copy of the site started from this checkout, with payments and email replaced by stand-ins.
//       --self-test breaks a COPY of the site on purpose to prove the checks turn red; the checkout itself is never touched.
//
// Exit code 0 = everything passed (warnings allowed), 1 = something failed, 2 = bad command line.
// Results: qa/results/<suite>.json (and the GitHub run summary page when run in GitHub Actions).
//
// A run always ENDS (added 18 Dec 2026). The live suite first checks that the site answers at all (checks/reach.js); when it gives no answer the other
// checks are skipped. And every run has a time limit of its own (the live suite: the deploy wait plus 6 minutes, the local suite 14 minutes): when it is
// reached the run stops with a clear failure and keeps the results so far. Before this, a site that went silent made the job run into GitHub's own limit,
// GitHub called the job "cancelled", and "cancelled" was read as "a newer run replaced it", so nobody was told. QA_DEADLINE_SECONDS replaces the limit.
// QA_RESULTS_DIR writes the results somewhere else (the monitor test runs this runner as a child and must not touch the real results).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Report } = require('./lib/report');
const { Context, EXPECT, expectedPricing } = require('./lib/context');

const PROJECT_DIR = path.resolve(__dirname, '..');
const RESULTS_DIR = process.env.QA_RESULTS_DIR || path.join(__dirname, 'results');

// What the time limit needs to know when it fires: the recorder of the suite that is running and the name of the check that is running.
let activeReport = null;
let currentCheck = '';

function parseArgs(argv) {
  const a = { suite: argv[0], only: null, base: null, waitForDeploy: 0, selfTest: null, modes: ['year-end', 'founding'] };
  for (let i = 1; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--only') a.only = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (k === '--base') a.base = argv[++i];
    else if (k === '--wait-for-deploy') a.waitForDeploy = Number(argv[++i]) || 0;
    else if (k === '--self-test') a.selfTest = argv[++i];
    else if (k === '--modes') a.modes = argv[++i].split(',').map((x) => x.trim()).filter(Boolean);
    else { console.error('Unknown option: ' + k); process.exit(2); }
  }
  return a;
}

// Runs one check. A check that crashes counts as a failure: a silent skip must never look like a pass.
async function run(rep, name, fn, only) {
  if (only && !only.includes(name)) return;
  currentCheck = name;
  const t0 = Date.now();
  try { await fn(); } catch (e) {
    rep.section('Check crashed: ' + name);
    rep.fail(`the "${name}" check crashed instead of answering`, String((e && e.stack) || e).split('\n').slice(0, 4).join(' | '));
  }
  if (process.env.QA_TIMINGS) console.log(`   (${name}: ${((Date.now() - t0) / 1000).toFixed(1)} s)`);
}

async function liveSuite(args) {
  const rep = new Report(args.selfTest ? `Self-test: the live-site checks against a broken copy (${args.selfTest})` : 'Live site (read-only)');
  activeReport = rep;
  let base = (args.base || EXPECT.liveBase).replace(/\/$/, '');
  let projectDir = PROJECT_DIR, server = null, tmp = null;
  if (args.selfTest) {
    // The live-site checks run (GET only) against a local server that serves a copy broken on purpose. The live site is not contacted.
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fhw-qa-'));
    const { breakCopy } = require('./selftest/break');
    projectDir = breakCopy(PROJECT_DIR, path.join(tmp, 'broken'), args.selfTest);
    server = await require('./lib/localserver').start({ projectDir, pricing: expectedPricing(), resultsDir: null });
    base = server.base;
    console.log(`SELF-TEST: the live-site checks are pointed at a local copy broken on purpose (${args.selfTest}), at ${base}. The real site is not contacted.`);
  }
  try {
    const ctx = new Context({ rep, base, kind: 'live', projectDir, pricing: expectedPricing() });
    console.log(`Live site check of ${base}, pricing mode expected today: ${ctx.pricing}. GET requests only.`);
    const checks = {
      reach: () => require('./checks/reach')(ctx), // first: when the site gives no answer at all, ctx.silent is set and the rest are skipped (they could only time out)
      drift: () => require('./checks/drift').waitForDeploy(ctx, args.waitForDeploy),
      pages: () => require('./checks/pages')(ctx),
      seo: () => require('./checks/seo')(ctx),
      telugu: () => require('./checks/telugu')(ctx),
      noprice: () => require('./checks/noprice')(ctx),
      health: () => require('./checks/health')(ctx),
      security: () => require('./checks/security')(ctx),
      consent: () => require('./checks/consent').live(ctx),
      vendor: () => require('./checks/vendor')(ctx), // after consent: its one browser visit stands down when the host is refusing visits
      booking: () => require('./checks/booking')(ctx), // after consent: it stands down when the host is refusing visits
    };
    const skipped = [];
    for (const [name, fn] of Object.entries(checks)) {
      if (ctx.silent) { if (!args.only || args.only.includes(name)) skipped.push(name); continue; }
      await run(rep, name, fn, args.only);
    }
    if (skipped.length) console.log(`\nThe live site gave no answer, so these checks were not run: ${skipped.join(', ')}.`);
  } finally {
    if (server) await server.stop();
    if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* temp files */ } }
  }
  return rep;
}

async function localSuite(args) {
  const rep = new Report(args.selfTest ? `Self-test: broken copy (${args.selfTest})` : 'This commit (local copy, stand-in payments)');
  activeReport = rep;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fhw-qa-'));
  let projectDir = PROJECT_DIR;
  if (args.selfTest) {
    const { breakCopy } = require('./selftest/break');
    projectDir = breakCopy(PROJECT_DIR, path.join(tmp, 'broken'), args.selfTest);
    console.log(`SELF-TEST: a copy of the site was broken on purpose (${args.selfTest}). The real files are untouched.`);
  }
  const { start } = require('./lib/localserver');
  // Both pricing modes are exercised on every run, so the switch on 1 January is tested long before it happens.
  for (const [i, pricing] of args.modes.entries()) {
    rep.prefix = `[${pricing} prices] `;
    const server = await start({ projectDir, pricing, resultsDir: RESULTS_DIR });
    try {
      const ctx = new Context({ rep, base: server.base, kind: 'local', projectDir, pricing, tmpDir: tmp });
      ctx.server = server;
      console.log(`\n##### Local copy on ${server.base}, pricing mode ${pricing}`);
      const checks = {
        pages: () => require('./checks/pages')(ctx),
        seo: () => require('./checks/seo')(ctx),
        telugu: () => require('./checks/telugu')(ctx),
        noprice: () => require('./checks/noprice')(ctx),
        health: () => require('./checks/health')(ctx),
        booking: () => require('./checks/booking')(ctx),
        security: () => require('./checks/security')(ctx),
        drift: () => require('./checks/drift').once(ctx),
        // Hosted libraries (18 Dec 2026): the journey page's animation library is served from our own server; its two files are pinned, no page loads code from outside.
        vendor: () => require('./checks/vendor')(ctx),
        // The journey page's first screen at laptop, tablet and phone sizes (18 Dec 2026): nothing overlaps, the button is on the first screen. Does not depend on prices: once per run.
        layout: () => (i === 0 ? require('./checks/layout')(ctx) : null),
        money: () => require('./checks/money')(ctx),
        // The lead-to-client flow takes about 40 s of real waiting (fast timers) and does not depend on prices: once per run.
        leads: () => (i === 0 ? require('./checks/leads')(ctx) : null),
        // Forms, windows and hostile input (phone rule, a huge email value, check-in and "Ask us" when things go wrong, keyboard focus): does not depend on prices, once per run.
        forms: () => (i === 0 ? require('./checks/forms')(ctx) : null),
        // The email allowance guard (18 Dec 2026): alert emails pause before the day's free allowance is gone, payments never do, and Resend's own refusals are believed. Its own servers; does not depend on prices: once per run.
        emailguard: () => (i === 0 ? require('./checks/emailguard')(ctx) : null),
        // Server safety fixes (18 Dec 2026): mail to strangers, unpaid orders, wrong keys, saved files of the wrong shape, the checkout email code switch, a service that never answers. Its own throwaway servers; does not depend on prices: once per run.
        hardening: () => (i === 0 ? require('./checks/hardening')(ctx) : null),
        // The monitor itself (18 Dec 2026): a site that never answers is reported in seconds as one clear failure, the owner is told (a cancelled job on the daily watch too), a run that cannot finish stops itself. Its own fake sites and child runs; once per run.
        monitor: () => (i === 0 ? require('./checks/monitor')(ctx) : null),
        consent: () => require('./checks/consent').local(ctx, { full: i === 0 }),
      };
      for (const [name, fn] of Object.entries(checks)) await run(rep, name, fn, args.only);
      const blocked = server.blockedCalls();
      if (blocked.length) rep.warn('the local server tried to reach outside addresses (blocked by the test stand-in)', blocked.slice(0, 3));
    } finally {
      await server.stop();
    }
  }
  rep.prefix = '';
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* temp files */ }
  return rep;
}

// Saves the results, prints the summary and ends the process: exit code 0 when nothing failed, 1 otherwise.
function finish(rep, args) {
  const file = (args.selfTest ? 'selftest-' + args.suite + '-' + args.selfTest : args.suite);
  rep.save(RESULTS_DIR, file);
  const j = rep.toJSON();
  console.log(`\n==== ${rep.name}: ${j.passed} passed, ${j.failed} failed, ${j.warned} warnings in ${j.durationSeconds} s ====`);
  if (j.failed) {
    console.log('FAILED CHECKS:');
    for (const f of j.failures) console.log(` - ${f.section}: ${f.label}${f.detail ? ' -> ' + f.detail : ''}`);
  }
  process.exit(j.failed ? 1 : 0);
}

// The run's own time limit (see the top of this file). The timer is deliberately NOT unref'd: a promise that never settles, with nothing else
// holding Node open, would otherwise let the process end quietly with exit code 0, which would look like a pass.
function startTimeLimit(args) {
  const env = Number(process.env.QA_DEADLINE_SECONDS);
  const seconds = process.env.QA_DEADLINE_SECONDS && Number.isFinite(env) && env > 0 ? env : (args.suite === 'live' ? (args.waitForDeploy + 6) * 60 : 14 * 60);
  return setTimeout(() => {
    const limit = seconds >= 120 ? `${Math.round(seconds / 60)} minutes` : `${Math.round(seconds)} seconds`;
    console.log(`\nTIME LIMIT: the ${args.suite} checks did not finish within ${limit}. Stopping now and keeping the results so far.`);
    if (!activeReport) process.exit(1);
    activeReport.section('Time limit: the checks must finish in time');
    activeReport.fail(`the ${args.suite} check did not finish within ${limit}`,
      `It was stopped while running "${currentCheck || 'a set-up step'}", so the checks after it did not run. A site that stops answering part-way through is the usual cause; everything checked before that point is in the results.`);
    finish(activeReport, args);
  }, seconds * 1000);
}

(async () => {
  const args = parseArgs(process.argv.slice(2));
  if (args.suite !== 'live' && args.suite !== 'local') {
    console.error('Usage: node qa/run.js live|local [options]   (see the top of qa/run.js)');
    process.exit(2);
  }
  startTimeLimit(args);
  const rep = args.suite === 'live' ? await liveSuite(args) : await localSuite(args);
  finish(rep, args);
})().catch((e) => { console.error('The QA runner itself crashed:', e); process.exit(1); });
