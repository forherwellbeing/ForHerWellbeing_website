'use strict';
// The email allowance guard (18 Dec 2026). LOCAL COPY ONLY: it starts its own throwaway servers with a stand-in Resend, so it never sends a real email.
// Why it exists: Resend's free plan allows 100 emails a day (the day ends at midnight UTC, 05:30 India time), shared by every lead alert, receipt and owner alert.
// A rush of alerts, or a stranger posting the forms again and again, could use the day up, and then the receipt for a woman who had just paid would not go out.
// The guard keeps the last emails of the day for payments. What this check holds in place:
//   The guard on its own   (clock moved by hand) payments are never held; alerts stop at the limit minus the reserve; a burst cannot overshoot; a failed send
//                          uses nothing; a new UTC day starts clean; Resend's own "allowance used up" answer pauses the alerts and the first email it accepts again
//                          clears that (but "too many a second" pauses nothing); a damaged file is ignored; the reserve never swallows the whole allowance.
//   On a real server       (limit 10, reserve 4) after 6 alerts the 7th is held, yet the woman is still saved and still told "ok"; the owner gets ONE notice; a payment
//                          still sends the receipt and the owner's alert; the owner's summary shows the numbers; the public health page shows two yes/no answers and no
//                          counts; a restart remembers the count; yesterday's numbers reach the morning summary; a damaged file does not stop the site.
//   Resend refuses         the allowance is gone: alerts are held without trying, payments are still tried, a started-booking alert waits (no try used up) and goes
//                          when the allowance is back.
//   Switched off           EMAIL_DAILY_LIMIT=0 (a paid plan): no pause, no notice, nothing counted.
//   Owner page             in a browser, the pause notice and the "kept for payments" line show.
// Browser: Playwright's own, or QA_BROWSER_CHANNEL=chrome for Google Chrome (the same as the booking check).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { start } = require('../lib/localserver');

const OWNER = 'owner@example.test';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 4000) {
  const end = Date.now() + ms;
  for (;;) {
    let v = false;
    try { v = await fn(); } catch (e) { v = false; }
    if (v) return v;
    if (Date.now() > end) return false;
    await sleep(60);
  }
}
async function api(base, p, { method = 'GET', body, headers } = {}) {
  try {
    const r = await fetch(base + p, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(headers || {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000) });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) { /* not JSON */ }
    return { status: r.status, json, text, headers: r.headers };
  } catch (e) { return { status: 0, json: null, text: String(e.message), headers: new Headers() }; }
}
const adminKey = (s) => ({ 'x-admin-key': s.secrets.adminKey });
const ask = (s, name, n) => api(s.base, '/api/intake', { method: 'POST', body: { name, phone: '9876500' + String(n).padStart(3, '0'), ageBand: '25-34', city: 'Mumbai', concernText: 'PCOS', language: 'English', consent: true, page: '/pcos.html' } });
const alertsOf = (s) => s.mails().filter((m) => /^Website assistant:/.test(m.subject));
const noticesOf = (s) => s.mails().filter((m) => /paused to keep the email allowance/.test(m.subject));
const refusedOf = (s) => { try { return fs.readFileSync(path.join(s.dataDir, 'mail.log.refused'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (e) { return []; } };
const flagOn = (s, f) => fs.writeFileSync(path.join(s.dataDir, 'mail.log.' + f), '1');
const flagOff = (s, f) => { try { fs.renameSync(path.join(s.dataDir, 'mail.log.' + f), path.join(s.dataDir, 'mail.log.' + f + '.off')); } catch (e) { /* already off */ } };
const records = (s, file) => { try { const x = JSON.parse(fs.readFileSync(path.join(s.dataDir, file), 'utf8')); return Array.isArray(x) ? x : []; } catch (e) { return []; } };
const allowance = async (s) => ((await api(s.base, '/api/admin/summary', { headers: adminKey(s) })).json || {}).emailAllowance || {};
const healthOf = async (s) => (await api(s.base, '/api/health')).json || {};
const dayUtc = (offsetDays) => new Date(Date.now() + offsetDays * 864e5).toISOString().slice(0, 10);
async function payOrder(s, name, n) {
  const o = await api(s.base, '/api/orders', { method: 'POST', body: { planId: 'root-plate-review', name, email: name.toLowerCase().replace(/\W+/g, '') + '@example.test', phone: '9876501' + String(n).padStart(3, '0'), lang: 'en', page: '/review.html' } });
  if (!o.json || !o.json.orderId) return { id: null, verify: o };
  const pid = 'pay_T' + crypto.randomBytes(5).toString('hex');
  const sig = crypto.createHmac('sha256', s.secrets.rzpSecret).update(`${o.json.orderId}|${pid}`).digest('hex');
  const verify = await api(s.base, '/api/orders/verify', { method: 'POST', body: { razorpay_order_id: o.json.orderId, razorpay_payment_id: pid, razorpay_signature: sig } });
  return { id: o.json.orderId, verify };
}
const orderMail = async (s, id) => ((await api(s.base, '/api/admin/order/' + id, { headers: adminKey(s) })).json || {}).mail || null;
const seedGuard = (state) => (dir) => fs.writeFileSync(path.join(dir, 'emailguard.json'), typeof state === 'string' ? state : JSON.stringify(state));
const guardState = (day, sent, held) => ({ day, sent, held, waiting: false, noticed: false, block: null, prev: null });

// ---- the guard on its own, with the clock in our hands -------------------------------------------------------------------------------------
function unit(ctx) {
  const { rep, projectDir } = ctx;
  rep.section('The guard on its own: payments are never held, alerts stop before the reserve, a new UTC day starts clean');
  let G;
  try { G = require(path.join(projectDir, 'server', 'emailguard.js')); } catch (e) { rep.fail('server/emailguard.js is missing or does not load', String(e.message).split('\n')[0]); return; }
  const T0 = Date.parse('2026-12-18T10:00:00Z');
  const make = (o) => {
    const x = o || {};
    const box = { t: x.t || T0, saved: x.saved === undefined ? null : x.saved, saves: 0 };
    const g = G.create({ limit: x.limit === undefined ? 100 : x.limit, reserve: x.reserve === undefined ? 30 : x.reserve, now: () => box.t, load: () => box.saved, save: (s) => { box.saved = JSON.parse(JSON.stringify(s)); box.saves += 1; } });
    return { g, box };
  };
  const sendOk = (g, payment, retry) => { const s = g.take(payment, retry); if (s) g.done(s, { ok: true }); return s; };
  const j = (v) => JSON.stringify(v);

  // settings read from the hosting environment: a typo must leave the guard ON
  const limits = [[undefined, 100], ['', 100], ['abc', 100], ['-3', 100], ['100', 100], ['250', 250], ['0', 0], ['off', 0], ['Unlimited', 0], [' 60 ', 60]];
  const badLimits = limits.filter(([i, want]) => G.limitFrom(i) !== want).map(([i, want]) => `${j(i)} gave ${G.limitFrom(i)}, wanted ${want}`);
  rep.ok(badLimits.length === 0, 'EMAIL_DAILY_LIMIT: unset, empty, a typo or a negative number keep the guard ON at 100; 0, off, none and unlimited switch it off', badLimits.join('; '));
  const reserves = [[undefined, 30], ['', 30], ['x', 30], ['-1', 30], ['5', 5], ['0', 0]];
  const badReserves = reserves.filter(([i, want]) => G.reserveFrom(i) !== want).map(([i, want]) => `${j(i)} gave ${G.reserveFrom(i)}, wanted ${want}`);
  rep.ok(badReserves.length === 0, 'EMAIL_RESERVED_FOR_PAYMENTS: unset or a typo means 30', badReserves.join('; '));
  const kinds = [['{"statusCode":429,"name":"daily_quota_exceeded","message":"x"}', 'daily'], ['{"name":"monthly_quota_exceeded"}', 'monthly'], ['{"name":"rate_limit_exceeded"}', null], ['', null], [undefined, null], ['<html>502</html>', null]];
  const badKinds = kinds.filter(([b, want]) => G.quotaKind(b) !== want).map(([b, want]) => `${j(b)} gave ${j(G.quotaKind(b))}, wanted ${j(want)}`);
  rep.ok(badKinds.length === 0, 'Resend\'s "daily quota" and "monthly quota" answers are told apart from "too many a second" and from a gateway page', badKinds.join('; '));

  { // 100 a day, 30 kept back
    const { g } = make();
    let alerts = 0;
    for (let i = 0; i < 80; i++) if (sendOk(g, false)) alerts += 1;
    rep.ok(alerts === 70, 'with 100 a day and 30 kept back, exactly 70 alert emails go', `${alerts} went`);
    const st = g.state();
    rep.ok(st.held === 10 && st.sent === 70 && st.alertsPaused === true, 'the other 10 are held back and counted, and the guard says alerts are paused', j(st));
    let pay = 0;
    for (let i = 0; i < 40; i++) if (sendOk(g, true)) pay += 1;
    rep.ok(pay === 40 && g.state().sent === 110, 'payment emails are never held back, not even past the day\'s 100 (they are counted)', `${pay} of 40 went, ${g.state().sent} counted`);
  }
  { // a burst, and a failed send
    const { g } = make({ limit: 10, reserve: 4 });
    const slots = [];
    for (let i = 0; i < 20; i++) slots.push(g.take(false));
    rep.ok(slots.filter(Boolean).length === 6, '20 alerts started at the same moment: only 6 are let through (the ones still being sent count, so a burst cannot overshoot)', `${slots.filter(Boolean).length} let through`);
    g.done(slots.find(Boolean), { ok: false });
    rep.ok(g.take(false) !== null && g.state().sent === 0, 'a send that failed gives its place back (Resend does not count a failed send)', j(g.state()));
  }
  { // alerts that will be tried again are not "dropped"; the owner is told once
    const { g, box } = make({ limit: 10, reserve: 4 });
    for (let i = 0; i < 6; i++) sendOk(g, false);
    rep.ok(g.wait() === true && g.state().waiting === true && g.state().held === 0, 'a caller with something to send later is told to wait, and nothing is counted as dropped', j(g.state()));
    rep.ok(g.take(false, true) === null && g.state().held === 0, 'an alert that will be tried again is not counted as dropped when it is held', j(g.state()));
    rep.ok(g.take(false) === null && g.state().held === 1, 'an alert that will not be tried again is counted as held back', j(g.state()));
    rep.ok(g.noticeDue() === true && g.noticeDue() === false, 'the owner is told once, not on every held email');
    box.t = Date.parse('2026-12-18T23:59:59Z');
    rep.ok(g.state().alertsPaused === true && g.state().sent === 6, 'one second before midnight UTC the count still stands', j(g.state()));
    box.t = Date.parse('2026-12-19T00:00:00Z');
    const s2 = g.state();
    rep.ok(s2.sent === 0 && s2.held === 0 && s2.alertsPaused === false && s2.prev && s2.prev.sent === 6 && s2.prev.held === 1 && s2.prev.day === '2026-12-18', 'at midnight UTC (05:30 India time) the count starts again, and the day just ended is kept for the morning summary', j(s2));
    for (let i = 0; i < 6; i++) sendOk(g, false);
    g.take(false);
    rep.ok(g.noticeDue() === true, 'the next day the owner can be told again');
    box.t = Date.parse('2026-12-21T09:00:00Z');
    rep.ok(g.state().prev === null, 'only yesterday is offered to the morning summary, never an older day', j(g.state().prev));
  }
  { // Resend says the allowance is used up
    const { g, box } = make();
    g.done(g.take(false), { ok: false, quota: 'daily' });
    let st = g.state();
    rep.ok(st.alertsPaused === true && st.blockedBy === 'daily' && st.sent === 0, 'when Resend says the DAILY allowance is used up, alerts pause at once, whatever our own count says', j(st));
    const p = g.take(true);
    rep.ok(p !== null, 'payments are still tried while the alerts are paused');
    g.done(p, { ok: true });
    rep.ok(g.state().alertsPaused === false && g.state().blockedBy === null, 'the first email Resend accepts again clears the pause');
    g.done(g.take(false), { ok: false, quota: 'daily' });
    box.t = Date.parse('2026-12-19T00:00:01Z');
    rep.ok(g.state().alertsPaused === false, 'a daily pause ends at midnight UTC');
    g.done(g.take(false), { ok: false, quota: 'monthly' });
    box.t += 23 * 3600e3;
    const still = g.state().alertsPaused;
    box.t += 2 * 3600e3;
    rep.ok(still === true && g.state().alertsPaused === false, 'a monthly pause holds for a day and then asks Resend again (its month need not start on the 1st)', `after 23 h paused=${still}, after 25 h paused=${g.state().alertsPaused}`);
    const t = make();
    t.g.done(t.g.take(false), { ok: false });
    t.g.done(t.g.take(false), { ok: false });
    rep.ok(t.g.state().alertsPaused === false && t.g.state().sent === 0, 'an ordinary failure (a 502, "too many a second") pauses nothing and uses nothing', j(t.g.state()));
  }
  { // memory, and a damaged file
    const a = make({ limit: 10, reserve: 4 });
    for (let i = 0; i < 5; i++) sendOk(a.g, false);
    const b = G.create({ limit: 10, reserve: 4, now: () => a.box.t, load: () => a.box.saved, save: () => {} });
    rep.ok(b.state().sent === 5, 'a restart remembers the count (it is kept in a file)', j(b.state()));
    const bad = ['banana', null, [], 7, { day: 5, sent: 'lots', held: -4, block: 'x', prev: 3 }, { sent: 1e12, held: 1.5 }, { day: '2026-12-18', sent: 4, block: { kind: 'daily', until: 'soon' } }];
    const worst = [];
    for (const x of bad) {
      try { const d = make({ saved: x }); const st = d.g.state(); sendOk(d.g, false); if (st.alertsPaused || st.sent > 4) worst.push(j(x)); } catch (e) { worst.push(j(x) + ' threw ' + e.message); }
    }
    rep.ok(worst.length === 0, 'a damaged or odd saved file is ignored: no crash, the alerts are not left paused', worst.join('; '));
    let threw = '';
    try { const t = G.create({ limit: 10, reserve: 4, now: () => T0, load: () => { throw new Error('disk gone'); }, save: () => { throw new Error('disk full'); } }); sendOk(t, false); t.state(); } catch (e) { threw = e.message; }
    rep.ok(!threw, 'a file that cannot be read or written never stops an email', threw);
  }
  { // switched off, and a reserve that is too big
    const { g, box } = make({ limit: 0 });
    let n = 0;
    for (let i = 0; i < 500; i++) if (sendOk(g, false)) n += 1;
    rep.ok(n === 500 && g.state().on === false && g.state().alertsPaused === false && g.wait() === false && g.noticeDue() === false && box.saves === 0, 'limit 0 switches the guard off: everything goes, nothing is counted or saved (a paid plan)', j(g.state()));
    const c = make({ limit: 5, reserve: 50 });
    let m = 0;
    for (let i = 0; i < 10; i++) if (sendOk(c.g, false)) m += 1;
    rep.ok(m === 1, 'a reserve bigger than the allowance can never swallow it all: one alert a day still goes', `${m} went`);
  }
}

// ---- on a real (throwaway) server -------------------------------------------------------------------------------------------------------------
async function onServer(ctx) {
  const { rep, projectDir } = ctx;
  const own = (extra) => start({ projectDir, pricing: 'year-end', resultsDir: null, ...extra });
  const noDash = (t) => !/—/.test(String(t));
  const servers = [];
  const keep = async (extra) => { const s = await own(extra); servers.push(s); return s; };
  const tight = { EMAIL_DAILY_LIMIT: '10', EMAIL_RESERVED_FOR_PAYMENTS: '4' };
  try {
    // 1. a busy day: limit 10, reserve 4, so six alerts may go
    rep.section('Email allowance on a server: a busy day (limit 10, 4 kept for payments)');
    const s1 = await keep({ env: tight });
    const h0 = await healthOf(s1);
    rep.ok(h0.emailGuard === true && h0.emailAlertsPaused === false, 'the public health page says the guard is on and the alerts are not paused', JSON.stringify({ g: h0.emailGuard, p: h0.emailAlertsPaused }));
    rep.ok(h0.emailAllowance === undefined && !/"(sent|held|limit|reserve)"/.test(JSON.stringify(h0)), 'the public health page shows two yes/no answers and no counts (how busy the day is stays private)');
    const answers = [];
    for (let i = 1; i <= 9; i++) answers.push(await ask(s1, 'Asha Test ' + i, i));
    rep.ok(answers.every((a) => a.status === 200 && a.json && a.json.ok === true), 'all nine women who used "Ask us" are told "ok", even after the alerts were paused', JSON.stringify(answers.map((a) => a.status)));
    await until(() => s1.mails().length >= 7);
    await sleep(500);
    rep.ok(alertsOf(s1).length === 6, 'six alert emails went to the owner (limit 10 minus 4 kept for payments)', `${alertsOf(s1).length} went`);
    rep.ok(records(s1, 'intake.json').length === 9, 'all nine women are saved, including the three whose alert was held back (nothing is lost)', `${records(s1, 'intake.json').length} saved`);
    const notices = noticesOf(s1);
    rep.ok(notices.length === 1 && [].concat(notices[0].to || []).includes(OWNER) && s1.mails().length === 7, 'the owner gets exactly ONE notice that the alerts are paused (three were held back, one notice)', `${notices.length} notices, ${s1.mails().length} emails in all`);
    const nt = notices[0] ? notices[0].text : '';
    rep.ok(/5:30 am India time/.test(nt) && /EMAIL_DAILY_LIMIT=0/.test(nt) && /\/owner/.test(nt) && /Nothing is lost/.test(nt) && noDash(nt + (notices[0] ? notices[0].subject : '')), 'the notice says when the allowance returns, that nothing is lost, where to look and how to lift the limit (no long dashes)', nt.slice(0, 200));
    rep.ok((await healthOf(s1)).emailAlertsPaused === true, 'the health page now says the alerts are paused');

    // 2. a payment while the alerts are paused
    const p1 = await payOrder(s1, 'Priya Rao', 1);
    rep.ok(p1.verify.status === 200 && p1.verify.json && p1.verify.json.ok === true, 'a woman can still pay while the alerts are paused', JSON.stringify(p1.verify.json).slice(0, 160));
    await until(() => s1.mails().filter((m) => /^Payment received/.test(m.subject)).length >= 2);
    const pm = s1.mails().filter((m) => /^Payment received/.test(m.subject));
    const toWoman = pm.filter((m) => [].concat(m.to || []).includes('priyarao@example.test'));
    const toOwner = pm.filter((m) => [].concat(m.to || []).includes(OWNER));
    rep.ok(toWoman.length === 1 && toOwner.length === 1, 'her receipt and the owner\'s "payment received" alert both go, although the alerts are paused', `${toWoman.length} receipt, ${toOwner.length} owner alert`);
    const flags = p1.id ? await orderMail(s1, p1.id) : null;
    rep.ok(flags && flags.owner === true && flags.customer === true, 'the order records that both emails went (so the owner page does not flag a missing receipt)', JSON.stringify(flags));
    await sleep(300);
    const a1 = await allowance(s1);
    rep.ok(a1.on === true && a1.limit === 10 && a1.reserve === 4 && a1.alertLimit === 6 && a1.sent === 9 && a1.held === 3 && a1.alertsPaused === true, 'the owner\'s summary shows the numbers: 9 sent (6 alerts, the notice, 2 payment emails), 3 held back, alerts paused', JSON.stringify(a1));
    const closed = await api(s1.base, '/api/admin/summary');
    rep.ok(closed.status === 404 && !/emailAllowance/.test(closed.text), 'those numbers are only for the owner (a stranger gets "not found")', String(closed.status));
    await ownerPage(ctx, s1);

    // 3. a restart remembers
    rep.section('Email allowance on a server: it remembers, a new day starts clean, a damaged file does not stop the site');
    const s2 = await keep({ env: tight, seed: seedGuard(guardState(dayUtc(0), 6, 0)) });
    rep.ok((await healthOf(s2)).emailAlertsPaused === true, 'a server that starts after six emails today still has the alerts paused (the count is remembered)');
    const r2 = await ask(s2, 'Meera Remember', 1);
    await sleep(500);
    rep.ok(r2.status === 200 && r2.json.ok === true && alertsOf(s2).length === 0 && noticesOf(s2).length === 1 && records(s2, 'intake.json').length === 1, 'the next woman is saved and told "ok", her alert is held back, the owner gets the notice', `${alertsOf(s2).length} alerts, ${noticesOf(s2).length} notices`);
    const s3 = await keep({ seed: seedGuard(guardState(dayUtc(-1), 80, 5)) });
    rep.ok((await healthOf(s3)).emailAlertsPaused === false, 'a count saved yesterday does not carry into today');
    await ask(s3, 'Nisha Newday', 1);
    await until(() => alertsOf(s3).length >= 1);
    rep.ok(alertsOf(s3).length === 1, 'today the alerts go again', `${alertsOf(s3).length} alerts`);
    const sm = (await api(s3.base, '/api/admin/summary?as=email', { headers: adminKey(s3) })).text;
    rep.ok(/Emails yesterday: 80 of the 100 the free plan allows\. 5 alert emails were held back to keep the last 30 for payments\./.test(sm) && noDash(sm), 'the morning summary says what yesterday held: 80 of 100 sent, 5 alerts held back', (sm.match(/Emails yesterday[^\n]*/) || ['(no such line)'])[0]);
    const s3b = await keep({ seed: seedGuard(guardState(dayUtc(-1), 20, 0)) });
    const sm2 = (await api(s3b.base, '/api/admin/summary?as=email', { headers: adminKey(s3b) })).text;
    rep.ok(!/Emails yesterday/.test(sm2), 'a quiet day adds nothing to the morning summary');
    const s4 = await keep({ seed: seedGuard('this is not json {') });
    const r4 = await ask(s4, 'Divya Damaged', 1);
    await until(() => alertsOf(s4).length >= 1);
    rep.ok(r4.status === 200 && alertsOf(s4).length === 1 && (await healthOf(s4)).emailGuard === true, 'a damaged guard file does not stop the site, and the alerts go', `${r4.status}, ${alertsOf(s4).length} alerts`);

    // 4. switched off
    rep.section('Email allowance on a server: switched off for a paid plan (EMAIL_DAILY_LIMIT=0)');
    const s5 = await keep({ env: { EMAIL_DAILY_LIMIT: '0' } });
    for (let i = 1; i <= 12; i++) await ask(s5, 'Free Plan ' + i, i);
    await until(() => alertsOf(s5).length >= 12);
    await sleep(300);
    const h5 = await healthOf(s5);
    rep.ok(alertsOf(s5).length === 12 && noticesOf(s5).length === 0 && h5.emailGuard === false && h5.emailAlertsPaused === false && !fs.existsSync(path.join(s5.dataDir, 'emailguard.json')), 'with the limit at 0 all twelve alerts go, there is no notice, and nothing is counted or saved', `${alertsOf(s5).length} alerts, ${noticesOf(s5).length} notices, guard=${h5.emailGuard}`);

    // 5. Resend says the allowance is gone
    rep.section('Email allowance on a server: Resend itself refuses (daily allowance used up)');
    const s6 = await keep({ env: { ABANDON_TICK_SEC: '1' }, seed: (dir) => fs.writeFileSync(path.join(dir, 'mail.log.quota-daily'), '1') });
    await ask(s6, 'First Refused', 1);
    await until(() => refusedOf(s6).length >= 1);
    rep.ok(refusedOf(s6).length >= 1 && alertsOf(s6).length === 0, 'Resend refused the first alert with "daily quota exceeded"', `${refusedOf(s6).length} refused`);
    const paused6 = await until(async () => (await healthOf(s6)).emailAlertsPaused === true, 3000);
    rep.ok(paused6, 'the site believes Resend: the alerts are now paused (the count was only 1 of 100)');
    await ask(s6, 'Second Held', 2);
    await sleep(500);
    const alertTries = refusedOf(s6).filter((x) => /^Website assistant:/.test(x.subject)).length;
    const a6 = await allowance(s6);
    rep.ok(alertTries === 1 && a6.held === 1 && a6.blockedBy === 'daily', 'the next alert is not even tried (Resend would only refuse it): it is held back and counted', `${alertTries} alert tries, held=${a6.held}, blockedBy=${a6.blockedBy}`);
    const w = await api(s6.base, '/api/orders', { method: 'POST', body: { planId: 'root-plate-review', name: 'Waiting Woman', email: 'waiting@example.test', phone: '9876501003', lang: 'en', page: '/review.html' } });
    await sleep(3200); // the started-booking alert looks every second here
    const waitingTries = refusedOf(s6).filter((x) => /^Started booking/.test(x.subject)).length;
    const wOrder = records(s6, 'orders.json').find((o) => o.id === (w.json && w.json.orderId)) || {};
    rep.ok(waitingTries === 0 && !wOrder.alertedAt && !wOrder.alertTries, 'a "started booking, did not pay" alert waits while the allowance is gone: it is not tried, and no try is used up', `${waitingTries} tries, alertTries=${wOrder.alertTries}, alertedAt=${wOrder.alertedAt}`);
    const p6 = await payOrder(s6, 'Pay While Paused', 1);
    await until(() => refusedOf(s6).filter((x) => /^Payment received/.test(x.subject)).length >= 2);
    const payTries = refusedOf(s6).filter((x) => /^Payment received/.test(x.subject)).length;
    const flags6 = p6.id ? await orderMail(s6, p6.id) : null;
    rep.ok(payTries === 2 && flags6 && flags6.owner === false && flags6.customer === false, 'a payment\'s emails are still TRIED while the alerts are paused (here Resend refuses them, so the order shows the receipt missing and the owner page flags it)', `${payTries} tries, flags=${JSON.stringify(flags6)}`);
    flagOff(s6, 'quota-daily');
    const p6b = await payOrder(s6, 'Pay After Return', 2);
    await until(() => s6.mails().filter((m) => /^Payment received/.test(m.subject)).length >= 2);
    const flags6b = p6b.id ? await orderMail(s6, p6b.id) : null;
    rep.ok(flags6b && flags6b.owner === true && flags6b.customer === true, 'when Resend accepts email again, the next payment\'s receipt and owner alert go', JSON.stringify(flags6b));
    rep.ok(await until(async () => (await healthOf(s6)).emailAlertsPaused === false, 3000), 'and the pause is cleared by that first accepted email');
    const late = await until(() => s6.mails().some((m) => /^Started booking, did not pay: Waiting Woman/.test(m.subject)), 6000);
    const wOrder2 = records(s6, 'orders.json').find((o) => o.id === (w.json && w.json.orderId)) || {};
    rep.ok(late && wOrder2.alertedAt && !wOrder2.alertTries, 'the waiting "started booking" alert goes out once the allowance is back, and is marked as told', `sent=${Boolean(late)}, alertedAt=${wOrder2.alertedAt}, alertTries=${wOrder2.alertTries}`);
    await ask(s6, 'Third After', 3);
    rep.ok(await until(() => alertsOf(s6).some((m) => /Third After/.test(m.subject)), 3000), 'new alerts go again');
    flagOn(s6, 'rate-limit');
    const before = refusedOf(s6).length;
    await ask(s6, 'Fourth Rate', 4);
    await until(() => refusedOf(s6).length > before);
    const h6 = await healthOf(s6);
    await ask(s6, 'Fifth Rate', 5);
    await sleep(500);
    const lastTwo = refusedOf(s6).slice(before);
    rep.ok(h6.emailAlertsPaused === false && lastTwo.length === 2 && lastTwo.every((x) => x.why === 'rate_limit_exceeded'), '"too many requests a second" is not an allowance: it pauses nothing, and the next alert is tried again', `paused=${h6.emailAlertsPaused}, ${lastTwo.length} tries`);
    flagOff(s6, 'rate-limit');
  } finally {
    for (const s of servers) { try { await s.stop(); } catch (e) { /* already stopped */ } }
  }
}

// ---- the owner page, in a browser --------------------------------------------------------------------------------------------------------------
async function ownerPage(ctx, s) {
  const { rep } = ctx;
  let browser;
  try {
    const { chromium } = require('playwright-core');
    browser = await chromium.launch({ headless: true, channel: process.env.QA_BROWSER_CHANNEL || undefined });
  } catch (e) {
    const msg = 'the owner page could not be tried in a browser here (no test browser: set QA_BROWSER_CHANNEL=chrome to use Google Chrome)';
    if (process.env.CI) rep.fail(msg, String(e.message).split('\n')[0]); else rep.warn(msg);
    return;
  }
  try {
    const host = new URL(s.base).host;
    const login = await fetch(s.base + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: s.secrets.adminKey }) });
    const cookie = (login.headers.getSetCookie()[0] || '').split(';')[0];
    const context = await browser.newContext({ viewport: { width: 1100, height: 900 }, serviceWorkers: 'block' });
    context.setDefaultTimeout(8000);
    await context.addCookies([{ name: cookie.split('=')[0], value: cookie.slice(cookie.indexOf('=') + 1), domain: '127.0.0.1', path: '/api' }]);
    await context.route('**/*', (route) => (new URL(route.request().url()).host === host ? route.continue() : route.abort('blockedbyclient')));
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 120)));
    await page.goto(s.base + '/owner', { waitUntil: 'load' });
    const shown = await page.waitForFunction(() => /Alert emails are paused/.test((document.getElementById('alerts') || {}).textContent || ''), null, { timeout: 8000 }).then(() => true, () => false);
    const alertText = shown ? await page.evaluate(() => document.getElementById('alerts').textContent) : '';
    const checkText = await page.evaluate(() => (document.getElementById('check') || {}).textContent || '');
    rep.ok(shown && /9 of 10 emails have gone today/.test(alertText) && /5:30 am India time/.test(alertText) && /Nothing is lost/.test(alertText), 'the owner page shows "Alert emails are paused" with the numbers, that nothing is lost, and when it comes back', alertText.slice(0, 220));
    rep.ok(/The last 4 of 10 emails a day are kept for payments/.test(checkText) && /9 sent so far today, 3 alert emails held back/.test(checkText), 'the owner page\'s site check lists the allowance: 9 sent so far, 3 alert emails held back', checkText.slice(0, 200));
    rep.ok(errors.length === 0, 'the owner page has no script errors', errors.join('; '));
    await context.close();
  } catch (e) {
    rep.fail('the owner page test could not run', String((e && e.message) || e).split('\n')[0]);
  } finally {
    await browser.close();
  }
}

module.exports = async function emailguard(ctx) {
  if (ctx.kind !== 'local') { ctx.rep.warn('the email allowance check only runs on a local copy (it starts its own servers and sends email through a stand-in)'); return; }
  unit(ctx);
  await onServer(ctx);
};
module.exports.unit = unit; // the guard on its own, run alone by the mutation proof (a copy of the guard with one rule broken must fail it)
