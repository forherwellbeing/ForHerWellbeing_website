'use strict';
// Server safety fixes (18 Dec 2026). LOCAL COPY ONLY: it starts its own throwaway servers with stand-in Razorpay and Resend, so nothing real is used or sent.
// Why it exists: the "devil's advocate" pass of 17 Dec listed six ways the live server could be abused, or could hurt itself. Each one is held in place here:
//   Mail to strangers   /api/lead and /api/verify-email/send mail whatever address is typed. An address gets the free guide by email once a day (asking again still
//                       opens the guide, but nothing is saved, mailed or sent a second time; if the first email did not go she may ask again); verification codes have an
//                       hourly limit for everyone together.
//   Unpaid orders       one address cannot have more than 40 unpaid orders started in an hour (a new phone and email each time did not help before; a whole workshop booking
//                       from one Wi-Fi is still served); an order that gets paid stops counting, the owner's own Rs 1 test is never held up; at most ABANDON_ALERTS_PER_DAY
//                       "did not pay" alert emails go out a day (counted by emails sent, so one woman starting again and again cannot get round it), the rest stay on the owner list.
//   Wrong keys          20 wrong owner keys lock /api/inquiries and the owner tools together; 20 wrong CRM keys lock /api/crm/webhook; the right key is refused until the window passes.
//   Data files          a saved file edited by hand into the wrong shape (an object where a list belongs, null, a number, a list holding numbers) no longer stops the server at
//                       start; a copy of the damaged file is kept once, not on every read.
//   Email code switch   CHECKOUT_EMAIL_OTP=on really switches the checkout email code on (a hidden character in the pattern made every value fail), the whole flow works in the
//                       booking window, and no hidden character sits next to ordinary code in server/*.js or js/*.js.
//   Waiting             a Razorpay or Resend that never answers ends in a plain failure within seconds, not a spinner for minutes.
// Browser (the booking window with the code step): Playwright's own, or QA_BROWSER_CHANNEL=chrome for Google Chrome (the same as the booking check).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { start } = require('../lib/localserver');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) {
    let v = false;
    try { v = await fn(); } catch (e) { v = false; }
    if (v) return v;
    if (Date.now() > end) return false;
    await sleep(60);
  }
}
async function api(base, p, { method, body, headers, timeout = 8000 } = {}) {
  const t0 = Date.now();
  try {
    const r = await fetch(base + p, { method: method || (body ? 'POST' : 'GET'), headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(headers || {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeout) });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) { /* not JSON */ }
    return { status: r.status, json, text, ms: Date.now() - t0 };
  } catch (e) { return { status: 0, json: null, text: String(e.message), ms: Date.now() - t0 }; }
}
const serve = (ctx, extra) => start({ projectDir: ctx.projectDir, pricing: 'year-end', resultsDir: null, ...(extra || {}) });
const adminKey = (s) => ({ 'x-admin-key': s.secrets.adminKey });
const records = (s, file) => { try { const x = JSON.parse(fs.readFileSync(path.join(s.dataDir, file), 'utf8')); return Array.isArray(x) ? x : []; } catch (e) { return []; } };
const mailsTo = (s, addr) => s.mails().filter((m) => [].concat(m.to || []).includes(addr));
const flagOn = (s, f) => fs.writeFileSync(path.join(s.dataDir, 'mail.log.' + f), '1');
const flagOff = (s, f) => { try { fs.renameSync(path.join(s.dataDir, 'mail.log.' + f), path.join(s.dataDir, 'mail.log.' + f + '.off')); } catch (e) { /* already off */ } };
const phoneOf = (n) => '98765' + String(100000 + n).slice(1); // 10 digits, an Indian mobile
// One booking started from the pay window of the site (the stand-in Razorpay answers at once).
const order = (s, n, extra) => api(s.base, '/api/orders', { body: { planId: 'consult', name: 'Test Woman ' + n, email: `unpaid${n}@example.test`, phone: phoneOf(n), lang: 'en', page: '/consult.html', ...(extra || {}) } });
async function payOrder(s, orderId) {
  const pid = 'pay_T' + crypto.randomBytes(5).toString('hex');
  const sig = crypto.createHmac('sha256', s.secrets.rzpSecret).update(`${orderId}|${pid}`).digest('hex');
  return api(s.base, '/api/orders/verify', { body: { razorpay_order_id: orderId, razorpay_payment_id: pid, razorpay_signature: sig } });
}
const RZP_STUB = 'window.Razorpay = function (o) { window.__rzp = o; this.on = function () {}; this.open = function () { window.__rzpOpened = true; }; };';

// ---- hidden characters -------------------------------------------------------------------------------------------------------------------------
const INVISIBLE = new Set(['​', '‌', '‍', '⁠', '﻿', '­']);
async function hiddenCharacters(ctx) {
  const { rep, projectDir } = ctx;
  rep.section('Hidden characters: none sits next to ordinary code in the server or the booking script');
  const found = [];
  let files = 0;
  const plain = (c) => Boolean(c) && c.charCodeAt(0) < 128 && !/\s/.test(c);
  for (const dir of ['server', 'js']) {
    let names = [];
    try { names = fs.readdirSync(path.join(projectDir, dir)).filter((n) => n.endsWith('.js')); } catch (e) { /* folder missing */ }
    for (const name of names) {
      files++;
      const t = fs.readFileSync(path.join(projectDir, dir, name), 'utf8');
      for (let i = 0; i < t.length; i++) {
        if (INVISIBLE.has(t[i]) && (plain(t[i - 1]) || plain(t[i + 1]))) found.push(`${dir}/${name} line ${t.slice(0, i).split('\n').length}`);
      }
    }
  }
  rep.ok(files >= 4, 'the server and booking scripts were found and read', `${files} files`);
  rep.ok(found.length === 0, 'no zero-width character touches an ordinary character in server/*.js or js/*.js (one in a pattern made the checkout email-code switch impossible to turn on; Telugu text keeps its own joiners)', found.slice(0, 5));
  // The owner's CSV export begins with a byte-order mark so a spreadsheet reads the Telugu names. It is written as an escape in the code now (it was a hidden character);
  // the bytes sent must be exactly the same.
  const s = await serve(ctx);
  try {
    const r = await fetch(s.base + '/api/admin/export/leads', { headers: adminKey(s), signal: AbortSignal.timeout(8000) });
    const b = new Uint8Array(await r.arrayBuffer());
    rep.ok(r.status === 200 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf, 'the owner\'s CSV export still begins with the three bytes a spreadsheet needs (EF BB BF)', `${r.status}, first bytes ${Array.from(b.slice(0, 3)).map((x) => x.toString(16)).join(' ')}`);
  } finally { await s.stop(); }
}

// ---- wrong keys ----------------------------------------------------------------------------------------------------------------------------------
async function wrongKeys(ctx) {
  const { rep } = ctx;
  rep.section('Wrong keys: too many wrong owner keys or CRM keys lock the door, the right key included');
  const a = await serve(ctx);
  try {
    const inquiries = (key) => api(a.base, '/api/inquiries', { headers: { 'x-admin-key': key } });
    const first = await inquiries(a.secrets.adminKey);
    rep.ok(first.status === 200 && Array.isArray(first.json), 'the owner key opens /api/inquiries', String(first.status));
    const few = [];
    for (let i = 0; i < 5; i++) few.push((await inquiries('not-the-key-' + i)).status);
    const stillOk = await inquiries(a.secrets.adminKey);
    rep.ok(few.every((x) => x === 404) && stillOk.status === 200, 'a few wrong keys are just refused (404) and do not lock the owner out', JSON.stringify(few) + ' then ' + stillOk.status);
    for (let i = 0; i < 20; i++) await inquiries('still-not-the-key-' + i);
    const locked = await inquiries(a.secrets.adminKey);
    rep.ok(locked.status === 404, 'after 25 wrong keys from one address even the right key is refused on /api/inquiries (until the 10 minutes pass)', String(locked.status));
    const login = await api(a.base, '/api/admin/login', { body: { key: a.secrets.adminKey } });
    rep.ok(login.status === 401, 'the wrong tries on /api/inquiries count against the owner tools too (one shared list), so the owner login is locked as well', String(login.status));
  } finally { await a.stop(); }
  const b = await serve(ctx);
  try {
    const crm = (key) => api(b.base, '/api/crm/webhook', { body: { masterclass_en: 'Sunday 4 January, 11 am IST' }, headers: { 'x-crm-key': key } });
    const ok1 = await crm(b.secrets.crmKey);
    rep.ok(ok1.status === 200 && ok1.json && ok1.json.ok === true, 'the CRM key accepts a schedule push', String(ok1.status));
    const few = [];
    for (let i = 0; i < 5; i++) few.push((await crm('not-the-crm-key-' + i)).status);
    const still = await crm(b.secrets.crmKey);
    rep.ok(few.every((x) => x === 404) && still.status === 200, 'a few wrong CRM keys are refused (404) and do not lock it', JSON.stringify(few) + ' then ' + still.status);
    for (let i = 0; i < 20; i++) await crm('still-not-the-crm-key-' + i);
    const locked = await crm(b.secrets.crmKey);
    rep.ok(locked.status === 404, 'after 25 wrong CRM keys from one address even the right CRM key is refused', String(locked.status));
    const owner = await api(b.base, '/api/inquiries', { headers: adminKey(b) });
    rep.ok(owner.status === 200, 'the CRM lock does not lock the owner key (each secret keeps its own list of wrong tries)', String(owner.status));
  } finally { await b.stop(); }
}

// ---- mail to strangers -----------------------------------------------------------------------------------------------------------------------
async function strangers(ctx) {
  const { rep } = ctx;
  rep.section('Mail to strangers: one guide email per address a day, and an hourly limit on verification codes');
  const guide = (srv, name, email) => api(srv.base, '/api/lead', { body: { name, email, phone: '9876543210', consent: true } });
  // GUIDE_MAILS_PER_HOUR=3 and VERIFY_MAILS_PER_HOUR=3: small numbers so the limits can be reached in a test.
  const s = await serve(ctx, { env: { GUIDE_MAILS_PER_HOUR: '3', VERIFY_MAILS_PER_HOUR: '3' } });
  try {
    const a1 = await guide(s, 'Asha Rao', 'asha.guide@example.test');
    await until(() => mailsTo(s, 'asha.guide@example.test').length >= 1);
    const a2 = await guide(s, 'Asha Rao', 'Asha.Guide@Example.test'); // the same address, typed with capitals
    await sleep(700); // the emails go out just after the answer
    rep.ok(a1.status === 200 && a2.status === 200 && a1.json && a2.json && a2.json.url && a1.json.url === a2.json.url, 'asking for the guide again with the same address still opens the guide on the page', JSON.stringify([a1.status, a2.status, a2.json]));
    rep.ok(mailsTo(s, 'asha.guide@example.test').length === 1 && mailsTo(s, 'Asha.Guide@Example.test').length === 0, 'but the second ask sends her no second email (one guide email per address a day)', `${mailsTo(s, 'asha.guide@example.test').length} email(s) to her`);
    const ownerAlerts = s.mails().filter((m) => /^Guide download/.test(m.subject || '') && /Asha/.test(m.subject || '')).length;
    rep.ok(ownerAlerts === 1, 'and the owner is not alerted twice for the same address', `${ownerAlerts} alert(s)`);
    rep.ok(records(s, 'leads.json').filter((x) => /^Asha/.test(x.name || '')).length === 1, 'and the repeat is not saved again, so repeating one address cannot fill the saved list', `${records(s, 'leads.json').length} saved`);
    const b = await guide(s, 'Bina Test', 'bina.guide@example.test');
    const c = await guide(s, 'Chitra Test', 'chitra.guide@example.test');
    rep.ok(b.status === 200 && c.status === 200, 'the repeat did not use up the hour\'s guide emails (three an hour here: Asha, Bina and Chitra all go)', `${b.status}, ${c.status}`);
    const d = await guide(s, 'Divya Test', 'divya.guide@example.test');
    await sleep(500);
    rep.ok(d.status === 429 && mailsTo(s, 'divya.guide@example.test').length === 0, 'the fourth different address in the hour is refused and gets nothing', `${d.status}, ${mailsTo(s, 'divya.guide@example.test').length} email(s)`);

    const code = (email) => api(s.base, '/api/verify-email/send', { body: { email } });
    const sent = [await code('v1@example.test'), await code('v2@example.test'), await code('v3@example.test')];
    rep.ok(sent.every((x) => x.status === 200 && x.json && x.json.ok === true) && mailsTo(s, 'v1@example.test').length === 1, 'verification codes go out to three different addresses (three an hour here)', JSON.stringify(sent.map((x) => x.status)));
    const v4 = await code('v4@example.test');
    rep.ok(v4.status === 429 && mailsTo(s, 'v4@example.test').length === 0, 'the fourth address in the hour is refused and no code is sent (everyone together, not only one visitor)', `${v4.status}, ${mailsTo(s, 'v4@example.test').length} email(s)`);
  } finally { await s.stop(); }

  // If the first guide email did not go (here the stand-in Resend refuses it), the day is not used up: she may ask again and get it.
  const t = await serve(ctx);
  try {
    flagOn(t, 'fail');
    const f1 = await guide(t, 'Esha Test', 'esha.guide@example.test');
    await until(() => mailsTo(t, 'esha.guide@example.test').length >= 1);
    await sleep(300);
    flagOff(t, 'fail');
    const f2 = await guide(t, 'Esha Test', 'esha.guide@example.test');
    await until(() => mailsTo(t, 'esha.guide@example.test').length >= 2);
    rep.ok(f1.status === 200 && f2.status === 200 && mailsTo(t, 'esha.guide@example.test').length === 2, 'a guide email that did not go does not use up her day: asking again sends it', `${f1.status}, ${f2.status}, ${mailsTo(t, 'esha.guide@example.test').length} attempt(s)`);
  } finally { await t.stop(); }
}

// ---- unpaid orders ---------------------------------------------------------------------------------------------------------------------------
async function unpaidOrders(ctx) {
  const { rep } = ctx;
  rep.section('Unpaid orders: one address cannot pile them up, paying frees a place, the owner\'s test is never held up');
  // ORDERS_UNPAID_PER_IP=12: a small cap so it can be reached in a test (40 on the live site).
  const s = await serve(ctx, { env: { ORDERS_UNPAID_PER_IP: '12' } });
  try {
    const made = [];
    for (let n = 1; n <= 12; n++) made.push(await order(s, n));
    rep.ok(made.every((x) => x.status === 200 && x.json && x.json.orderId), 'twelve different women (a new phone and email each) can start a booking from one address in an hour', JSON.stringify(made.map((x) => x.status)));
    const t13 = await order(s, 13);
    rep.ok(t13.status === 429 && /WhatsApp/.test((t13.json || {}).error || ''), 'the 13th unpaid one from the same address is refused, with the plain "message us on WhatsApp" answer', `${t13.status} ${(t13.json || {}).error || ''}`);
    rep.ok(records(s, 'orders.json').length === 12, 'and nothing is made or saved for it (12 orders saved)', `${records(s, 'orders.json').length} saved`);
    const test = await api(s.base, '/api/orders', { body: { planId: 'owner-test', name: 'Owner Test', email: 'owner.test@example.test', phone: phoneOf(90) }, headers: adminKey(s) });
    rep.ok(test.status === 200 && test.json && test.json.orderId, 'the owner\'s own Rs 1 test is never held up by it', String(test.status));
    const paid = await payOrder(s, made[0].json.orderId);
    rep.ok(paid.status === 200, 'one of the twelve is paid', String(paid.status));
    const t14 = await order(s, 14);
    const t15 = await order(s, 15);
    rep.ok(t14.status === 200 && t15.status === 429, 'a paid order stops counting: one new place opens (the 14th goes, the 15th is refused again)', `${t14.status}, ${t15.status}`);
  } finally { await s.stop(); }
  // The live size: a whole workshop booking from one venue Wi-Fi (thirty women, each with her own phone and email) is served.
  const w = await serve(ctx);
  try {
    const all = [];
    for (let n = 1; n <= 30; n++) all.push(await order(w, n));
    rep.ok(all.every((x) => x.status === 200 && x.json && x.json.orderId), 'at the normal setting thirty women booking from one venue Wi-Fi are all served (the live cap is 40 an hour)', JSON.stringify(all.map((x) => x.status).filter((x) => x !== 200)));
  } finally { await w.stop(); }
}

async function doNotPayAlerts(ctx) {
  const { rep } = ctx;
  rep.section('"Started booking, did not pay" alerts: a ceiling a day, and nothing is lost');
  const alertsOf = (srv) => srv.mails().filter((m) => /^Started booking, did not pay/.test(m.subject || ''));
  // ABANDON_ALERTS_PER_DAY=3, and the check runs every second (ABANDON_TICK_SEC is for this test only).
  const s = await serve(ctx, { env: { ABANDON_TICK_SEC: '1', ABANDON_ALERTS_PER_DAY: '3' } });
  try {
    for (let n = 1; n <= 7; n++) await order(s, n);
    await until(() => alertsOf(s).length >= 3, 9000);
    await sleep(3500); // three more checks: a fourth alert would show now
    rep.ok(alertsOf(s).length === 3, 'seven unpaid orders, a ceiling of three alerts a day: exactly three "did not pay" alerts go out', `${alertsOf(s).length} alerts`);
    const list = await api(s.base, '/api/admin/abandoned', { headers: adminKey(s) });
    const rows = Array.isArray(list.json) ? list.json : [];
    rep.ok(rows.length === 7 && rows.filter((x) => !x.alerted).length === 4, 'the other four are not lost: all seven are on the owner list, four of them still waiting', `${rows.length} listed, ${rows.filter((x) => !x.alerted).length} waiting`);
  } finally { await s.stop(); }
  // One woman who starts the same booking again and again (the same phone each time) is counted by the emails sent, so she cannot get round the ceiling either.
  const r = await serve(ctx, { env: { ABANDON_TICK_SEC: '1', ABANDON_ALERTS_PER_DAY: '2' } });
  try {
    for (let i = 0; i < 4; i++) { await order(r, 60); await sleep(1300); } // each attempt would be alerted at the next check, a second later
    await sleep(1500);
    rep.ok(alertsOf(r).length === 2, 'one woman who starts and abandons the same booking four times gets the two alerts of the ceiling and no more (it counts emails sent, not people)', `${alertsOf(r).length} alerts`);
  } finally { await r.stop(); }
}

// ---- saved files of the wrong shape ------------------------------------------------------------------------------------------------------------
const LISTS = ['inquiries.json', 'orders.json', 'leads.json', 'intake.json', 'checkins.json', 'research.json', 'manual-leads.json'];
const OBJECTS = ['schedule.json', 'state.json', 'wa-answers.json', 'settings.json'];
const ANYTHING = ['emailguard.json', 'erased-numbers.json'];
const REAL = { id: 'real1', name: 'Real One', phone: '+919876543210', submittedAt: '2026-12-01T00:00:00.000Z', createdAt: '2026-12-01T00:00:00.000Z', status: 'created', planId: 'consult', planName: 'Consult', amount: 100000 };
const SHAPES = [
  ['an object where a list belongs, and a list where an object belongs', (kind) => (kind === 'list' ? '{"oops":1}' : '["oops"]')],
  ['"null"', () => 'null'],
  ['plain words', () => '"just words"'],
  ['a bare number', () => '7'],
  ['a list holding numbers and nulls next to one real record', (kind) => (kind === 'list' ? JSON.stringify([1, null, 'x', [2], REAL]) : '{}')],
];
const seedAll = (shape) => (dir) => {
  for (const f of LISTS) fs.writeFileSync(path.join(dir, f), shape('list'));
  for (const f of OBJECTS) fs.writeFileSync(path.join(dir, f), shape('object'));
  for (const f of ANYTHING) fs.writeFileSync(path.join(dir, f), shape('object'));
};

async function damagedFiles(ctx) {
  const { rep } = ctx;
  rep.section('Saved files edited into the wrong shape: the server still starts, still answers, keeps one copy');
  for (const [label, shape] of SHAPES) {
    let s = null;
    try {
      try { s = await serve(ctx, { seed: seedAll(shape) }); } catch (e) { rep.fail(`with every saved file holding ${label}, the server stops at start`, String(e.message).split('\n').slice(0, 3).join(' | ').slice(0, 300)); continue; }
      const admin = adminKey(s);
      const probes = [
        ['GET', '/api/health'], ['GET', '/api/plans'], ['GET', '/api/schedule'], ['GET', '/api/features'],
        ['GET', '/api/admin/summary', null, admin], ['GET', '/api/admin/funnel', null, admin], ['GET', '/api/admin/abandoned', null, admin], ['GET', '/api/inquiries', null, admin],
        ...['checkins', 'research', 'intake', 'inquiries', 'leads', 'orders', 'people'].flatMap((n) => [['GET', '/api/admin/export/' + n, null, admin], ['GET', '/api/admin/export/' + n, null, admin]]),
        ['POST', '/api/intake', { name: 'Shape Test', phone: '9876530001', ageBand: '25-34', city: 'Mumbai', concernText: 'PCOS', language: 'English', consent: true, page: '/pcos.html' }],
        ['POST', '/api/checkin', { name: 'Shape Test', phone: '9876530002', ageBand: '25 to 34', consentCare: true, consentResearch: true }],
        ['POST', '/api/lead', { name: 'Shape Test', email: 'shape@example.test', consent: true }],
        ['POST', '/api/orders', { planId: 'consult', name: 'Shape Test', email: 'shape.order@example.test', phone: '9876530003' }],
      ];
      const bad = [];
      for (const [method, p, body, headers] of probes) {
        const r = await api(s.base, p, { method, body: body || undefined, headers });
        if (r.status === 0 || r.status >= 500) bad.push(`${method} ${p} -> ${r.status}`);
      }
      rep.ok(bad.length === 0, `with every saved file holding ${label}: the server starts, and ${probes.length} requests (pages, owner tools, exports, forms, a booking) get no server error`, bad.slice(0, 4));
      const orders = records(s, 'orders.json'), intake = records(s, 'intake.json');
      const extra = label.startsWith('a list holding') ? 1 : 0; // the one real record is kept
      rep.ok(orders.length === 1 + extra && intake.length === 1 + extra, 'the next booking and the next "Ask us" are saved into a proper list again' + (extra ? ', next to the real record that was there' : ''), `${orders.length} order(s), ${intake.length} intake record(s)`);
      const copies = (f) => fs.readdirSync(s.dataDir).filter((n) => n.startsWith(f + '.damaged-')).length;
      rep.ok(copies('orders.json') >= 1 && copies('research.json') === 1 && copies('manual-leads.json') === 1, 'a copy of each damaged file is kept, once (research.json was read twice and has one copy), so nothing is lost', `orders ${copies('orders.json')}, research ${copies('research.json')}, manual ${copies('manual-leads.json')}`);
      if (extra) {
        const csv = await api(s.base, '/api/admin/export/intake', { headers: admin });
        rep.ok(/Real One/.test(csv.text), 'the real record in the damaged list still shows in the owner\'s export', csv.text.slice(0, 120));
      }
    } finally { if (s) await s.stop(); }
  }
}

// ---- the checkout email code switch --------------------------------------------------------------------------------------------------------
async function codeSwitch(ctx) {
  const { rep, projectDir } = ctx;
  rep.section('Checkout email code: CHECKOUT_EMAIL_OTP switches it on and off, and the whole flow works');
  let src = '';
  try { src = fs.readFileSync(path.join(projectDir, 'server', 'index.js'), 'utf8'); } catch (e) { /* reported below */ }
  const m = src.match(/const REQUIRE_EMAIL_OTP = [^\n]*;\n/);
  rep.ok(Boolean(m), 'the switch was found in server/index.js');
  if (m) {
    const eval1 = (v) => new Function('process', m[0] + '; return REQUIRE_EMAIL_OTP;')({ env: v === undefined ? {} : { CHECKOUT_EMAIL_OTP: v } });
    const ON = ['on', 'ON', 'On', '1', 'true', 'TRUE', 'yes', 'Yes', ' on ', 'on\n'];
    const OFF = [undefined, '', 'off', '0', 'false', 'no', 'onn', 'xon', 'ofn', '2', 'maybe'];
    const wrongOn = ON.filter((v) => eval1(v) !== true), wrongOff = OFF.filter((v) => eval1(v) !== false);
    rep.ok(wrongOn.length === 0, 'on, ON, 1, true, yes (also with spaces around) switch the code on', wrongOn.map((v) => JSON.stringify(v)).join(', '));
    rep.ok(wrongOff.length === 0, 'unset, empty, off, 0, false, no and typos leave it off', wrongOff.map((v) => JSON.stringify(v)).join(', '));
  }
  const plain = await api(ctx.base, '/api/plans');
  rep.ok(plain.json && plain.json.emailOtp === false, 'on the normal local copy (the setting not given) the code is off, so a booking needs no code', JSON.stringify(plain.json && plain.json.emailOtp));

  const s = await serve(ctx, { env: { CHECKOUT_EMAIL_OTP: 'on' } });
  try {
    const plans = await api(s.base, '/api/plans');
    rep.ok(plans.json && plans.json.emailOtp === true, 'with CHECKOUT_EMAIL_OTP=on the plan list tells the booking window to ask for the code', JSON.stringify(plans.json && plans.json.emailOtp));
    const email = 'code.test@example.test';
    const noCode = await order(s, 31, { email, phone: '9876500022' });
    rep.ok(noCode.status === 400 && /verify your email/i.test((noCode.json || {}).error || '') && records(s, 'orders.json').length === 0, 'a booking without the code is refused with a plain "verify your email" and nothing is made', `${noCode.status} ${(noCode.json || {}).error || ''}`);
    const sent = await api(s.base, '/api/verify-email/send', { body: { email } });
    const mail = await until(() => mailsTo(s, email).find((x) => /verification code: \d{6}/.test(x.subject || '')));
    const code = mail ? /verification code: (\d{6})/.exec(mail.subject)[1] : '';
    rep.ok(sent.status === 200 && code, 'the code is emailed to the address typed', `${sent.status}, ${mail ? 'email found' : 'no email'}`);
    const wrong = await api(s.base, '/api/verify-email/check', { body: { email, code: code === '111111' ? '222222' : '111111' } });
    rep.ok(wrong.status === 400, 'a wrong code is refused', String(wrong.status));
    const right = await api(s.base, '/api/verify-email/check', { body: { email, code } });
    rep.ok(right.status === 200 && right.json && right.json.token, 'the right code is swapped for a token', String(right.status));
    const withCode = await order(s, 31, { email, phone: '9876500022', verificationToken: right.json && right.json.token });
    rep.ok(withCode.status === 200 && withCode.json && withCode.json.orderId && (records(s, 'orders.json')[0] || {}).emailVerified === true, 'with the token the booking goes through, and the order says the email was verified', String(withCode.status));
    await codeWindow(ctx, s);
  } finally { await s.stop(); }
}

// The booking window in a real browser with the code step on: the buttons, the code, then Pay opens the payment window.
async function codeWindow(ctx, s) {
  const { rep } = ctx;
  let browser;
  try {
    const { chromium } = require('playwright-core');
    browser = await chromium.launch({ headless: true, channel: process.env.QA_BROWSER_CHANNEL || undefined });
  } catch (e) { rep.warn('the booking window with the email-code step was not tried in a browser: no browser could be started', String(e.message).split('\n')[0]); return; }
  try {
    const own = new URL(s.base).host;
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'en-IN', serviceWorkers: 'block' });
    context.setDefaultTimeout(8000);
    await context.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.host === own) return route.continue();
      if (url.host === 'checkout.razorpay.com') return route.fulfill({ status: 200, contentType: 'application/javascript', body: RZP_STUB });
      return route.abort('blockedbyclient');
    });
    const page = await context.newPage();
    await page.goto(s.base + '/review.html', { waitUntil: 'load' });
    const essential = page.locator('button:has-text("Essential only"), button:has-text("అవసరమైనవి మాత్రమే")').first();
    if (await essential.count()) await essential.click({ timeout: 2000 }).catch(() => {});
    await page.evaluate(() => document.querySelector('header .btn.small').click());
    await page.waitForSelector('.co-overlay:not([hidden]) #coTitle:not(:empty)');
    const verifyShown = await page.locator('#coSendCode').isVisible();
    const payOff = await page.locator('.co-pay').isDisabled();
    rep.ok(verifyShown && payOff, 'in the booking window the "Verify email" button shows and Pay stays switched off until the email is verified', `verify button ${verifyShown}, Pay off ${payOff}`);
    await page.fill('#coName', 'Window Test');
    await page.fill('#coPhone', '9876500033');
    await page.fill('#coEmail', 'window.test@example.test');
    await page.check('input[name="consent"]');
    await page.click('#coSendCode');
    await page.waitForSelector('#coVBox:not([hidden])');
    const mail = await until(() => mailsTo(s, 'window.test@example.test').find((x) => /verification code: \d{6}/.test(x.subject || '')));
    const code = mail ? /verification code: (\d{6})/.exec(mail.subject)[1] : '';
    rep.ok(Boolean(code), 'pressing "Verify email" opens the code box and the code is emailed', mail ? 'sent' : 'no email');
    await page.fill('#coCode', code || '000000');
    await page.click('#coCheckCode');
    const enabled = await page.waitForFunction(() => { const b = document.querySelector('.co-pay'); return b && !b.disabled; }, null, { timeout: 5000 }).then(() => true, () => false);
    rep.ok(enabled, 'the right code switches Pay on', enabled ? '' : 'Pay stayed off');
    await page.click('.co-pay');
    const opened = await page.waitForFunction(() => window.__rzpOpened === true, null, { timeout: 6000 }).then(() => true, () => false);
    const o = opened ? await page.evaluate(() => window.__rzp) : {};
    rep.ok(opened && o && /^order_/.test(o.order_id || ''), 'Pay then makes the order and opens the payment window', JSON.stringify(o).slice(0, 140));
    await context.close();
  } catch (e) {
    rep.fail('the booking window with the email-code step stopped before it could finish', String(e.message).split('\n')[0]);
  } finally { await browser.close(); }
}

// ---- waiting on a service that never answers ------------------------------------------------------------------------------------------------
async function waiting(ctx) {
  const { rep } = ctx;
  rep.section('Waiting: Razorpay or Resend that never answers ends in a plain failure within seconds');
  // 1.5 seconds here, 15 on the live site (RAZORPAY_TIMEOUT_MS, RESEND_TIMEOUT_MS are for this test only).
  const s = await serve(ctx, { env: { RAZORPAY_TIMEOUT_MS: '1500', RESEND_TIMEOUT_MS: '1500' } });
  try {
    flagOn(s, 'rzp-hang');
    const stuck = await order(s, 41);
    rep.ok(stuck.status === 502 && stuck.ms < 7000 && stuck.json && stuck.json.ok === false, 'Razorpay that never answers: she gets a plain "could not start the payment" within seconds (1.5 s wait here, 15 s live)', `${stuck.status} after ${stuck.ms} ms`);
    rep.ok(records(s, 'orders.json').length === 0, 'and no half-made order is saved', `${records(s, 'orders.json').length} saved`);
    flagOff(s, 'rzp-hang');
    const again = await order(s, 41);
    rep.ok(again.status === 200 && again.json && again.json.orderId, 'when Razorpay answers again the same booking goes through (the server was not left stuck)', String(again.status));
    flagOn(s, 'rzp-empty');
    const cut = await order(s, 42);
    rep.ok(cut.status === 502 && records(s, 'orders.json').length === 1, 'an answer from Razorpay with no order in it (what a cut-off answer reads as) never becomes a saved order with no id', `${cut.status}, ${records(s, 'orders.json').length} saved`);
    flagOff(s, 'rzp-empty');

    flagOn(s, 'resend-hang');
    const code = await api(s.base, '/api/verify-email/send', { body: { email: 'slow.mail@example.test' }, timeout: 12000 });
    rep.ok(code.status === 200 && code.ms < 7000, 'an email service that never answers does not hold the "send me a code" request open (it ends within seconds)', `${code.status} after ${code.ms} ms`);
    flagOff(s, 'resend-hang');
    const health = await api(s.base, '/api/health');
    rep.ok(health.status === 200 && health.ms < 1500, 'and the server is still quick afterwards', `${health.status} in ${health.ms} ms`);
  } finally { await s.stop(); }
  // A silly timeout setting is ignored: Node's AbortSignal.timeout throws on 0.5 or on a huge number, which would have failed every order and every email.
  const odd = await serve(ctx, { env: { RAZORPAY_TIMEOUT_MS: '0.5', RESEND_TIMEOUT_MS: '99999999999' } });
  try {
    const o = await order(odd, 51);
    const c = await api(odd.base, '/api/verify-email/send', { body: { email: 'silly.setting@example.test' } });
    await until(() => mailsTo(odd, 'silly.setting@example.test').length >= 1);
    rep.ok(o.status === 200 && o.json && o.json.orderId && c.status === 200 && mailsTo(odd, 'silly.setting@example.test').length === 1, 'a silly timeout setting (0.5, or a huge number) is ignored: orders and emails still work', `${o.status}, ${c.status}, ${mailsTo(odd, 'silly.setting@example.test').length} email(s)`);
  } finally { await odd.stop(); }
}

module.exports = async function hardening(ctx) {
  await hiddenCharacters(ctx);
  await wrongKeys(ctx);
  await strangers(ctx);
  await unpaidOrders(ctx);
  await doNotPayAlerts(ctx);
  await damagedFiles(ctx);
  await codeSwitch(ctx);
  await waiting(ctx);
};
