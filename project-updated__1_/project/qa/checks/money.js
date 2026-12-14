'use strict';
// The money path and the date-feed guard, against a throwaway local copy of the server with stand-ins for Razorpay and Resend
// (qa/money/mock-net.js). Never runs against the live site: it creates orders and posts to the server.
//   flow.js            whole paid-order path: owner sign-in, leads, checkout, forged payment refused, webhook, receipts, owner totals, erase
//   schedule-check.js  text pushed from the CRM that carries a price never reaches a page; owner-page dates win (own fresh server:
//                      flow.js saves owner-page dates, which would win over everything the guard test pushes)
//   plan amounts       an order for each plan is charged exactly the amount of the current pricing version
const { spawn } = require('child_process');
const path = require('path');

const short = (arr, n = 5) => arr.slice(0, n).concat(arr.length > n ? ['... +' + (arr.length - n) + ' more'] : []);

function runScript(file, env, timeoutMs = 120000) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(__dirname, '..', 'money', file)], { env: { PATH: process.env.PATH, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => { out += '\nTIMEOUT: the script did not finish in time'; child.kill('SIGKILL'); }, timeoutMs);
    child.on('exit', (code) => { clearTimeout(timer); resolve({ code, out }); });
  });
}

async function post(base, p, body) {
  const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  let json = null; try { json = await r.json(); } catch (e) { json = null; }
  return { status: r.status, json };
}

module.exports = async function money(ctx) {
  const { rep, expect, server } = ctx;
  if (ctx.kind !== 'local' || !server) throw new Error('the money checks only run against a local test server');
  const env = {
    QA_BASE: server.base, QA_DATA_DIR: server.dataDir, QA_ADMIN_KEY: server.secrets.adminKey, QA_RZP_SECRET: server.secrets.rzpSecret,
    QA_WEBHOOK_SECRET: server.secrets.webhookSecret, QA_CRM_KEY: server.secrets.crmKey, QA_PRICING: ctx.pricing,
  };

  // 1. The paid-order path.
  rep.section('Money path: checkout, payment, webhook, receipts, owner desk (stand-in Razorpay and Resend)');
  const flow = await runScript('flow.js', env);
  const before = rep.rows.length;
  rep.absorb(flow.out);
  const lines = rep.rows.length - before;
  if (flow.code !== 0 && !rep.failures.some((f) => rep.rows.indexOf(f) >= before)) rep.fail('flow.js stopped before it finished', `exit ${flow.code}: ${flow.out.trim().split('\n').slice(-3).join(' | ')}`);
  rep.ok(lines >= 20, `flow.js ran its checks (${lines} reported)`, lines);

  // 2. The date feed guard. It needs a server whose owner page has no dates saved yet (flow.js saves some), so it gets its own.
  rep.section('Schedule guard: a price in a pushed date never reaches a page');
  const { start } = require('../lib/localserver');
  const fresh = await start({ projectDir: ctx.projectDir, pricing: ctx.pricing });
  try {
    const sched = await runScript('schedule-check.js', { ...env, QA_BASE: fresh.base, QA_DATA_DIR: fresh.dataDir, QA_ADMIN_KEY: fresh.secrets.adminKey, QA_RZP_SECRET: fresh.secrets.rzpSecret, QA_WEBHOOK_SECRET: fresh.secrets.webhookSecret, QA_CRM_KEY: fresh.secrets.crmKey });
    const before2 = rep.rows.length;
    rep.absorb(sched.out);
    const lines2 = rep.rows.length - before2;
    if (sched.code !== 0 && !rep.failures.some((f) => rep.rows.indexOf(f) >= before2)) rep.fail('schedule-check.js stopped before it finished', `exit ${sched.code}: ${sched.out.trim().split('\n').slice(-3).join(' | ')}`);
    rep.ok(lines2 >= 12, `schedule-check.js ran its checks (${lines2} reported)`, lines2);
  } finally {
    await fresh.stop();
  }

  // 3. Every plan is charged its amount, on a clean second server so the flow's own counts are not disturbed.
  rep.section('Plan amounts: each order is charged the amount of the current pricing version');
  const second = await start({ projectDir: ctx.projectDir, pricing: ctx.pricing });
  try {
    const ladder = expect.planAmounts[ctx.pricing];
    const wrong = [];
    for (const [id, amt] of Object.entries(ladder)) {
      const o = await post(second.base, '/api/orders', { planId: id, name: 'Price Test', email: 'price@example.test', phone: '9876500099', lang: 'en', page: '/programme.html' });
      if (!(o.status === 200 && o.json && o.json.amount === amt * 100)) wrong.push(`${id}: expected ${amt * 100} paise, got ${o.json && o.json.amount} (HTTP ${o.status})`);
    }
    rep.ok(wrong.length === 0, `orders are charged ${Object.entries(ladder).map(([k, v]) => k + ' ' + v).join(', ')} (${ctx.pricing} prices)`, short(wrong));
    const stranger = await post(second.base, '/api/orders', { planId: 'owner-test', name: 'Stranger', email: 's@example.test', phone: '9876500098' });
    rep.ok(stranger.status === 400, 'a stranger cannot use the Rs 1 owner test plan', stranger.status);
    const unknown = await post(second.base, '/api/orders', { planId: 'does-not-exist', name: 'Nobody', email: 'n@example.test', phone: '9876500097' });
    rep.ok(unknown.status === 400, 'an order for a plan that does not exist is refused', unknown.status);
  } finally {
    await second.stop();
  }
};
