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

  // 4. The key check (14 Dec 2026): /api/health says whether Razorpay and Resend ACCEPT the keys, not only that the keys are set. On 14 Dec
  // both were set and both refused for days, and nothing noticed. Two throwaway servers: one answers fast (the flag files switch the
  // stand-in providers), one keeps the real 10-minute memory to prove a visitor cannot make the site call a provider again and again.
  rep.section('Key check: the health page says whether Razorpay and Resend accept the keys');
  const fs = require('fs');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const kc = await start({ projectDir: ctx.projectDir, pricing: ctx.pricing, env: { KEYCHECK_OK_MS: '250', KEYCHECK_RETRY_MS: '250' } });
  try {
    const flagFile = (n) => path.join(kc.dataDir, 'mail.log.' + n);
    const setFlags = (...names) => {
      for (const n of ['rzp401', 'rzp503', 'rzp403', 'resend401', 'resend503', 'resend403', 'resend403s']) { try { fs.rmSync(flagFile(n)); } catch (e) { /* not set */ } }
      for (const n of names) fs.writeFileSync(flagFile(n), '1');
    };
    const health = async (q = '?strict=1') => {
      const r = await fetch(kc.base + '/api/health' + q);
      let json = null; try { json = await r.json(); } catch (e) { json = null; }
      return { status: r.status, json: json || {} };
    };
    // The saved answer lasts 250 ms here and is checked again by the first request after that: ask until the page shows the state we expect (at most about 4 s).
    const settle = async (pred, q) => { let r = null; for (let i = 0; i < 25; i++) { await sleep(160); r = await health(q); if (pred(r)) return r; } return r; };
    // How many times the site has asked a provider (the stand-in counts every such question), and: ask until one more question has been made, then read.
    const probeCount = (who) => { try { return fs.readFileSync(flagFile('probes'), 'utf8').split('\n').filter((l) => l === who).length; } catch (e) { return 0; } };
    const afterNextCheck = async (who, q) => { const n = probeCount(who); let r = null; for (let i = 0; i < 25; i++) { await sleep(160); r = await health(q); if (probeCount(who) > n) return r; } return r; };
    const bothTrue = (r) => r.json.razorpayAccepted === true && r.json.emailKeyAccepted === true;
    const show = (x) => `HTTP ${x.status} razorpayAccepted=${x.json.razorpayAccepted} emailKeyAccepted=${x.json.emailKeyAccepted}`;

    const good = await health();
    rep.ok(good.status === 200 && good.json.razorpayAccepted === true && good.json.emailKeyAccepted === true, 'both providers accept the keys: the health page says true and the monitor check answers 200', show(good));
    rep.ok(good.json.razorpayMode === 'test', 'the Razorpay mode comes from the Key ID prefix (the local copy holds a test Key ID)', good.json.razorpayMode);
    rep.ok(typeof good.json.keysCheckedAt === 'string' && Date.now() - Date.parse(good.json.keysCheckedAt) < 60000, 'the health page says when the keys were last checked', good.json.keysCheckedAt);
    rep.ok(kc.mails().length === 0, 'the key check sends no email', kc.mails().length);
    const secretsSeen = [kc.secrets.rzpSecret, kc.secrets.adminKey, kc.secrets.webhookSecret, 're_local_test'].filter((s) => JSON.stringify(good.json).includes(s));
    rep.ok(secretsSeen.length === 0, 'the public health answer carries no key or secret', secretsSeen.length);

    setFlags('rzp401');
    const rzpBad = await settle((r) => r.json.razorpayAccepted === false && r.json.emailKeyAccepted === true);
    rep.ok(rzpBad.status === 503 && rzpBad.json.razorpayAccepted === false && rzpBad.json.emailKeyAccepted === true, 'Razorpay refuses the keys: the monitor check answers 503 and names Razorpay', show(rzpBad));
    const plain = await health('');
    rep.ok(plain.status === 200 && plain.json.ok === true, 'the plain health page still answers 200 while a key is refused (the site itself is up)', show(plain));
    const sumRes = await fetch(kc.base + '/api/admin/summary', { headers: { 'x-admin-key': kc.secrets.adminKey } });
    const sum = await sumRes.json().catch(() => ({}));
    rep.ok(sumRes.status === 200 && /Authentication failed/.test((sum.keyWhy || {}).razorpay || ''), 'the owner page is told why Razorpay refuses (in plain words)', (sum.keyWhy || {}).razorpay);
    const leak = [kc.secrets.rzpSecret, kc.secrets.webhookSecret, kc.secrets.crmKey, 're_local_test'].filter((s) => JSON.stringify(sum).includes(s));
    rep.ok(leak.length === 0, 'the owner summary, reasons included, carries no key or secret', leak.length);
    const mailText = await (await fetch(kc.base + '/api/admin/summary?as=email', { headers: { 'x-admin-key': kc.secrets.adminKey } })).text();
    rep.ok(/Razorpay is refusing the site's keys/.test(mailText), 'the morning email warns that nobody can pay while Razorpay refuses the keys');

    // A refusal is not cleared by an outage: Razorpay refused the key, now it does not answer at all. The monitor stays red until Razorpay says yes.
    setFlags('rzp503');
    const outageAfterRefusal = await afterNextCheck('razorpay');
    rep.ok(outageAfterRefusal.status === 503 && outageAfterRefusal.json.razorpayAccepted === false, 'a refusal is not cleared by an outage: Razorpay stops answering, the monitor stays red', show(outageAfterRefusal));

    setFlags('resend401');
    const mailBad = await settle((r) => r.json.emailKeyAccepted === false && r.json.razorpayAccepted === true);
    rep.ok(mailBad.status === 503 && mailBad.json.emailKeyAccepted === false && mailBad.json.razorpayAccepted === true, 'Resend refuses the key: the monitor check answers 503 and names Resend', show(mailBad));

    setFlags('resend403s'); // the state is already "refused" from the step before, so wait for the NEXT check call before reading it
    const suspended = await afterNextCheck('resend');
    rep.ok(suspended.status === 503 && suspended.json.emailKeyAccepted === false, 'Resend says the key is suspended: refused, the monitor answers 503', show(suspended));
    const sumSusp = await (await fetch(kc.base + '/api/admin/summary', { headers: { 'x-admin-key': kc.secrets.adminKey } })).json().catch(() => ({}));
    rep.ok(/suspended/.test((sumSusp.keyWhy || {}).email || ''), 'the owner page is told the email key is suspended', (sumSusp.keyWhy || {}).email);

    setFlags(); await settle(bothTrue); // a refusal is only cleared by a definite "accepted", so go back to green before the next kind of answer
    setFlags('rzp403', 'resend403');
    const firewall = await settle((r) => r.json.razorpayAccepted === null && r.json.emailKeyAccepted === null);
    rep.ok(firewall.status === 200 && firewall.json.razorpayAccepted === null && firewall.json.emailKeyAccepted === null, 'a firewall answer (a bare 403) is "not checked", never "refused": the monitor stays green', show(firewall));

    setFlags(); await settle(bothTrue);
    setFlags('rzp503', 'resend503');
    const down = await settle((r) => r.json.razorpayAccepted === null && r.json.emailKeyAccepted === null);
    rep.ok(down.status === 200 && down.json.razorpayAccepted === null && down.json.emailKeyAccepted === null, 'a provider that does not answer is "not checked", never "refused": the monitor stays green', show(down));

    setFlags();
    const back = await settle(bothTrue);
    rep.ok(back.status === 200 && back.json.razorpayAccepted === true && back.json.emailKeyAccepted === true, 'when the keys are accepted again the page says so and the monitor is green again', show(back));
  } finally {
    await kc.stop();
  }
  // A key pasted with a line break inside cannot be sent at all; the check must say so, in words that never quote the key.
  const lb = await start({ projectDir: ctx.projectDir, pricing: ctx.pricing, env: { RESEND_API_KEY: 're_linebreak\nkeyfragment' } });
  try {
    const h = await (await fetch(lb.base + '/api/health?strict=1')).json().catch(() => ({}));
    const hs = await fetch(lb.base + '/api/health?strict=1');
    const sumLb = await (await fetch(lb.base + '/api/admin/summary', { headers: { 'x-admin-key': lb.secrets.adminKey } })).json().catch(() => ({}));
    rep.ok(hs.status === 503 && h.emailKeyAccepted === false, 'an email key with a line break inside is "refused" (it can never be sent): the monitor answers 503', `HTTP ${hs.status} emailKeyAccepted=${h.emailKeyAccepted}`);
    rep.ok(/line break/.test((sumLb.keyWhy || {}).email || '') && !/keyfragment|re_linebreak/.test(JSON.stringify(sumLb) + JSON.stringify(h)), 'the reason says so without quoting any part of the key', (sumLb.keyWhy || {}).email);
  } finally {
    await lb.stop();
  }
  const slow = await start({ projectDir: ctx.projectDir, pricing: ctx.pricing });
  try {
    for (let i = 0; i < 8; i++) await fetch(slow.base + '/api/health?strict=1');
    await sleep(300);
    let calls = [];
    try { calls = fs.readFileSync(path.join(slow.dataDir, 'mail.log.probes'), 'utf8').trim().split('\n').filter(Boolean); } catch (e) { calls = []; }
    const n = (who) => calls.filter((c) => c === who).length;
    rep.ok(n('razorpay') === 1 && n('resend') === 1, 'eight health requests make exactly one check call to each provider (the answer is kept for 10 minutes)', `razorpay ${n('razorpay')}, resend ${n('resend')}`);
  } finally {
    await slow.stop();
  }
};
