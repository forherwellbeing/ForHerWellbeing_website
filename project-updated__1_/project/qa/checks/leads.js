'use strict';
// Lead to client (the system built on 14 Dec 2026): where each woman came from, one record per woman, the funnel by source, the reply
// clock, the owner's step marks, the "log a woman" form, the stale-lead alert and the review request.
//   money/leads-unit.js       the logic of server/leads.js on its own: no server, no network
//   money/ctwa-check.js       click-to-WhatsApp ads: the code in her first message, the signed WavesFlo link, the two polls, ad set and city, the
//                             15-minute target for a paid-ad woman (one more test site, plus the default site above to prove the link is off)
//   money/leadflow-check.js   the whole flow on four throwaway test sites (stand-in Razorpay and Resend, made-up names and numbers):
//                               main      fast timers, review request on
//                               default   no extra settings: proves every new switch is OFF by default
//                               held      timed emails on but the review request not among the kinds: proves a held kind stays held
//                               none      timed emails on, no kinds named: proves nothing goes
// Never runs against the live site: it creates leads and orders. Runs once per run (the first pricing version), because it does not
// depend on prices except one amount, which is taken from the pricing version under test.
const { spawn } = require('child_process');
const crypto = require('crypto');
const path = require('path');

const short = (arr, n = 3) => arr.slice(0, n).concat(arr.length > n ? ['... +' + (arr.length - n) + ' more'] : []);
const rand = (n) => crypto.randomBytes(n).toString('hex');
const REVIEW_LINK = 'https://g.page/r/test-review-link/review'; // a made-up link: the test looks for it in the email text

function runScript(file, env, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(__dirname, '..', 'money', file)], { env: { PATH: process.env.PATH, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => { out += '\nTIMEOUT: the script did not finish in time'; child.kill('SIGKILL'); }, timeoutMs);
    child.on('exit', (code) => { clearTimeout(timer); resolve({ code, out }); });
  });
}

// Feeds a script's PASS / FAIL lines into the report; a script that stopped early (or reported too little) is a failure of its own.
function absorbScript(rep, name, result, minLines) {
  const before = rep.rows.length;
  rep.absorb(result.out);
  const lines = rep.rows.length - before;
  const failedHere = rep.rows.slice(before).some((r) => r.status === 'fail');
  if (result.code !== 0 && !failedHere) rep.fail(`${name} stopped before it finished`, `exit ${result.code}: ${result.out.trim().split('\n').slice(-3).join(' | ')}`);
  rep.ok(lines >= minLines, `${name} ran its checks (${lines} reported)`, `expected at least ${minLines}`);
}

module.exports = async function leads(ctx) {
  const { rep, expect } = ctx;
  if (ctx.kind !== 'local') throw new Error('the lead-to-client checks only run against local test sites');

  // 1. The logic on its own.
  rep.section('Lead to client: the logic on its own (sources, India working time, one record per woman, funnel, reply times)');
  const unit = await runScript('leads-unit.js', { QA_LEADS_JS: path.join(ctx.projectDir, 'server', 'leads.js') }, 60000);
  absorbScript(rep, 'leads-unit.js', unit, 110); // it reports 124 today; fewer means part of it did not run

  // 2. The whole flow on four test sites that share one set of made-up keys.
  rep.section('Lead to client: the whole flow on test sites (sources, one record per woman, funnel, owner steps, stale alert, review request)');
  const { start } = require('../lib/localserver');
  const resultsDir = path.join(__dirname, '..', 'results');
  const secrets = { adminKey: rand(16), rzpSecret: rand(12), webhookSecret: rand(12), crmKey: 'crm-test-key' };
  const common = { projectDir: ctx.projectDir, pricing: ctx.pricing, secrets };
  const timed = { TIMED_TICK_SEC: '1', AUTO_EMAILS: 'on', GBP_REVIEW_URL: REVIEW_LINK, REVIEW_ASK_DAYS: '0.00002' };
  const sites = [];
  try {
    const main = await start({ ...common, resultsDir, name: 'leads-main', env: {
      ...timed, AUTO_EMAILS_KINDS: 'unfinished,review3', STALE_TICK_SEC: '1', WORK_HOURS: '0-24', WORK_DAYS: '0-6',
      REPLY_TARGET_MIN: '0.05', REPLY_BREACH_MIN: '0.15', HEARD_QUESTION: 'on',
    } });
    sites.push(main);
    const plain = await start({ ...common, resultsDir, name: 'leads-default' });
    sites.push(plain);
    const held = await start({ ...common, resultsDir, name: 'leads-held', env: { ...timed, AUTO_EMAILS_KINDS: 'unfinished' } });
    sites.push(held);
    const none = await start({ ...common, resultsDir, name: 'leads-none', env: { ...timed } });
    sites.push(none);
    const consult = (expect.planAmounts[ctx.pricing] || {}).consult;
    const flow = await runScript('leadflow-check.js', {
      QA_BASE: main.base, QA_DATA_DIR: main.dataDir, QA_BASE_DEFAULT: plain.base,
      QA_BASE_HELD: held.base, QA_DATA_DIR_HELD: held.dataDir, QA_BASE_NONE: none.base, QA_DATA_DIR_NONE: none.dataDir,
      QA_ADMIN_KEY: secrets.adminKey, QA_RZP_SECRET: secrets.rzpSecret, ...(consult ? { QA_CONSULT_PAISE: String(consult * 100) } : {}),
    }, 240000);
    absorbScript(rep, 'leadflow-check.js', flow, 70); // it reports 76 today; a skipped site (default, held or none) is 2 to 4 fewer each
    // 3. Click-to-WhatsApp ads. A fifth site has the WavesFlo link on; the default site above proves it is off without its secret. Runs after the
    // flow check, so nothing here can disturb that one's counts.
    rep.section('Lead to client: click-to-WhatsApp ads (the code in her first message, the signed WavesFlo link, the two polls, ad set and city, the 15-minute target)');
    const wfSecret = rand(12);
    const ctwa = await start({ ...common, resultsDir, name: 'leads-ctwa', env: {
      WAVESFLO_SIGNING_SECRET: wfSecret, WAVESFLO_ACCOUNT_IDS: 'session_1', WAVESFLO_MAX_NEW_PER_DAY: '12', WAVESFLO_IGNORE_NUMBERS: '+919876550099', STALE_TICK_SEC: '1', WORK_HOURS: '0-24', WORK_DAYS: '0-6',
      REPLY_TARGET_MIN: '60', REPLY_BREACH_MIN: '600', ADS_REPLY_TARGET_MIN: '0.05', ADS_REPLY_BREACH_MIN: '0.15',
    } });
    sites.push(ctwa);
    const wa = await runScript('ctwa-check.js', {
      QA_BASE: ctwa.base, QA_DATA_DIR: ctwa.dataDir, QA_BASE_DEFAULT: plain.base, QA_ADMIN_KEY: secrets.adminKey, QA_WAVESFLO_SECRET: wfSecret,
    }, 180000);
    absorbScript(rep, 'ctwa-check.js', wa, 65); // it reports 74 today (72 if this account can write into a read-only folder)
    const blocked = sites.flatMap((s) => s.blockedCalls());
    if (blocked.length) rep.warn('a lead-to-client test site tried to reach outside addresses (blocked by the test stand-in)', short([...new Set(blocked)]));
  } finally {
    for (const s of sites) await s.stop();
  }
};
