// Lead to client, end to end, against local throwaway test sites: where each woman came from, one record per woman,
// the funnel by source, the owner's step marks, the "log a woman" form, the stale-lead alert and the review request.
// Nothing real is touched: email goes to <data folder>/mail.log (stand-in Resend), payments are mocked, every name and number is made up.
//
// Ported into the repository on 14 Dec 2026 from website-build/qa-harness/leadflow-check.js. THIS copy is the maintained one: it runs in
// GitHub on every push (qa/checks/leads.js starts the sites). The test body is unchanged; only the way the sites are named changed.
//
// Sites (all started by qa/checks/leads.js with the same test keys), passed in the environment:
//   QA_BASE, QA_DATA_DIR            the main site, with fast timers (STALE_TICK_SEC=1 TIMED_TICK_SEC=1 WORK_HOURS=0-24 WORK_DAYS=0-6
//                                   REPLY_TARGET_MIN=0.05 REPLY_BREACH_MIN=0.15 AUTO_EMAILS=on AUTO_EMAILS_KINDS=unfinished,review3
//                                   GBP_REVIEW_URL=<test link> REVIEW_ASK_DAYS=0.00002 HEARD_QUESTION=on)
//   QA_BASE_DEFAULT                 a site with NO extra settings, to prove the defaults are off
//   QA_BASE_HELD, QA_DATA_DIR_HELD  a site where the review request is held back (AUTO_EMAILS_KINDS=unfinished)
//   QA_BASE_NONE, QA_DATA_DIR_NONE  a site with the switch on but no kinds named
//   QA_ADMIN_KEY, QA_RZP_SECRET     the test owner key and the test Razorpay secret (the same on every site)
//   QA_CONSULT_PAISE                what a consult costs in paise in the pricing version under test (default 100000)
const crypto = require('crypto'), fs = require('fs');
const E = process.env;
const BASE2 = E.QA_BASE_DEFAULT, BASE3 = E.QA_BASE_HELD, DIR3 = E.QA_DATA_DIR_HELD, BASE4 = E.QA_BASE_NONE, DIR4 = E.QA_DATA_DIR_NONE;
if (!E.QA_BASE || !E.QA_DATA_DIR || !E.QA_ADMIN_KEY || !E.QA_RZP_SECRET) { console.log('FAIL the lead-to-client flow check was started without its test site (QA_BASE, QA_DATA_DIR, QA_ADMIN_KEY, QA_RZP_SECRET)'); process.exit(2); }
let B = E.QA_BASE, D = E.QA_DATA_DIR;
const KEY = E.QA_ADMIN_KEY, SEC = E.QA_RZP_SECRET;
const CONSULT_PAISE = Number(E.QA_CONSULT_PAISE || 100000);
const hmac = (k, m) => crypto.createHmac('sha256', k).update(m).digest('hex');
let cookie = '', pass = 0, fail = 0;
const ok = (c, label, extra) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + label + (extra !== undefined && !c ? ' -> ' + JSON.stringify(extra).slice(0, 400) : '')); };
const post = async (p, body, h = {}) => { const r = await fetch(B + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(body) }); let j = null; try { j = await r.json(); } catch (e) {} return { s: r.status, j, r }; };
const get = async (p, h = {}) => { const r = await fetch(B + p, { headers: h }); let j = null; const t = await r.text(); try { j = JSON.parse(t); } catch (e) {} return { s: r.status, j, t }; };
const own = () => ({ cookie, 'x-owner': '1' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 20000, step = 400) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(step); } };
const rd = (f) => { try { return JSON.parse(fs.readFileSync(D + '/' + f, 'utf8')); } catch (e) { return []; } };
const mails = () => (fs.existsSync(D + '/mail.log') ? fs.readFileSync(D + '/mail.log', 'utf8').trim().split('\n').filter(Boolean).map((x) => JSON.parse(x)) : []);
const P = (i) => '98765' + String(40000 + i);
const OWNER = 'owner@example.test';
const attr = (s, m, c, extra) => ({ attr: { s, m, c, t: '', lp: '/pcos.html', gc: 0, fb: 0, ...extra } });
const intake = (name, i, extra) => post('/api/intake', { name, phone: P(i), ageBand: '25-34', city: 'Pune', concernText: 'PCOS', language: 'English', consent: true, page: '/pcos.html', ...extra });
async function pay(order) {
  const pid = 'pay_L' + Math.random().toString(36).slice(2, 10);
  return post('/api/orders/verify', { razorpay_order_id: order.orderId, razorpay_payment_id: pid, razorpay_signature: hmac(SEC, `${order.orderId}|${pid}`) });
}
const order = (planId, name, i, extra) => post('/api/orders', { planId, name, email: name.split(' ')[0].toLowerCase() + i + '@example.test', phone: P(i), lang: 'en', page: '/programme.html', ...extra });
const istLocal = (ms) => new Date(ms + 5.5 * 36e5).toISOString().slice(0, 16); // "YYYY-MM-DDTHH:mm" in India time
const byName = (rows, n) => rows.find((r) => r.name === n);

(async () => {
  const login = await post('/api/admin/login', { key: KEY });
  cookie = (login.r.headers.getSetCookie()[0] || '').split(';')[0];
  ok(login.s === 200 && cookie.startsWith('fhw_owner='), 'owner signs in');

  // ---------- 1. defaults ----------
  if (BASE2) {
    const h2 = await (await fetch(BASE2 + '/api/health')).json();
    ok(h2.timedEmails === false && h2.heardQuestion === false && h2.reviewLink === false, 'defaults: timed emails, the "how did you hear" question and the review link are all OFF', h2);
    ok(h2.staleAlert === true, 'defaults: the stale-lead alert is ON (it only ever emails the owner)', h2);
    const f2 = await (await fetch(BASE2 + '/api/features')).json();
    const p2 = await (await fetch(BASE2 + '/api/plans')).json();
    ok(f2.heard === false && p2.heard === false, 'defaults: no form shows the extra question', { f2, p2: p2.heard });
    ok(Array.isArray(h2.timedKinds) && h2.timedKinds.length === 0, 'defaults: no timed email kind is active', h2.timedKinds);
  }
  const h = (await get('/api/health')).j;
  ok(h.timedEmails === true && h.heardQuestion === true && h.reviewLink === true && h.staleAlert === true, 'test site: timed emails, the question, the review link and the stale alert are switched on', h);
  ok((h.timedKinds || []).join() === 'unfinished,review3', 'AUTO_EMAILS_KINDS picks which timed emails may go (here: unfinished and review3)', h.timedKinds);
  const feat = (await get('/api/features')).j;
  ok(Object.keys(feat).sort().join() === 'heard,ok' && feat.heard === true, 'the public features endpoint exposes one switch and nothing else', feat);

  // ---------- 2. source capture ----------
  await intake('Wanda One', 1, attr('instagram', 'social', 'reel-pcos-hook1'));
  await post('/api/checkin', { name: 'Yara Two', phone: P(2), consentCare: true, consentResearch: true, ageBand: '25 to 34', page: '/check-in.html', utm: 'youtube / video / ep02-long' }); // an older page sends one string
  await post('/api/checkin', { name: 'Gia Three', phone: P(3), consentCare: true, ageBand: '25 to 34', page: '/check-in.html', ...attr('', '', '', { gc: 1 }) });
  await post('/api/lead', { name: 'Fay Four', email: 'fay4@example.test', phone: P(4), guide: 'pcos-starter-guide', consent: true, heard: 'friend', heardDetail: 'my sister Devi' });
  await intake('Odin Five', 5, attr('newsletterx', 'mail', 'dec'));
  await intake('Frida FiveB', 6, { ...attr('newsletterx', 'mail', 'dec'), heard: 'friend' });
  const o6 = await order('consult', 'Meta Seven', 7, attr('instagram', 'paid', 'boost-reel-3'));
  await intake('Faye Eight', 8, attr('', '', '', { fb: 1 }));
  await intake('Dina Nine', 9, {});
  await intake('Hack Ten', 10, { attr: { s: '<script>alert(1)</script>', m: 'social', c: 'x'.repeat(200), t: 'y'.repeat(200), lp: '/ok', gc: 0, fb: 0 }, heard: 'bogus', heardDetail: 'a'.repeat(200) + '\u0001\u0002b' });
  await sleep(300);
  const src = (rows, n) => { const r = byName(rows, n) || {}; return [r.source, r.sourceHow].join('/'); };
  const ik = rd('intake.json'), ck = rd('checkins.json'), lk = rd('leads.json'), od = rd('orders.json');
  ok(src(ik, 'Wanda One') === 'instagram/link' && byName(ik, 'Wanda One').utm === 'instagram / social / reel-pcos-hook1', 'a tagged Instagram link is saved as source Instagram', byName(ik, 'Wanda One'));
  ok(src(ck, 'Yara Two') === 'youtube/link', 'an older page that sends one "source / medium / campaign" string still works', byName(ck, 'Yara Two'));
  ok(src(ck, 'Gia Three') === 'ads-google/click', 'a Google ad click id with no tag is saved as a Google ad', byName(ck, 'Gia Three'));
  ok(src(lk, 'Fay Four') === 'friend/self' && byName(lk, 'Fay Four').heardDetail === 'my sister Devi', 'her own answer "a friend" is saved as the source when nothing else says', byName(lk, 'Fay Four'));
  ok(src(ik, 'Odin Five') === 'other/link', 'a tag we do not know is saved as Other', byName(ik, 'Odin Five'));
  ok(src(ik, 'Frida FiveB') === 'friend/self', 'what she says beats a tag we do not know', byName(ik, 'Frida FiveB'));
  const mo = od.find((x) => x.name === 'Meta Seven');
  ok(mo && mo.source === 'ads-meta' && mo.sourceHow === 'link', 'an Instagram link tagged "paid" is saved as a Meta ad', mo);
  ok(src(ik, 'Faye Eight') === 'facebook/click', 'a Facebook click id with no tag is saved as Facebook', byName(ik, 'Faye Eight'));
  ok(src(ik, 'Dina Nine') === 'direct/direct', 'no tag, no answer: Direct or unknown', byName(ik, 'Dina Nine'));
  const hk = byName(ik, 'Hack Ten') || {};
  ok(src(ik, 'Hack Ten') === 'other/self' && !/[<>]/.test(JSON.stringify(hk.attr) + hk.utm) && (hk.attr.c || '').length <= 60 && (hk.attr.t || '').length <= 80 && (hk.heardDetail || '').length <= 80 && !/[\u0000-\u001f]/.test(hk.heardDetail), 'hostile or oversized values are cleaned and cut (no markup, no control characters, short)', hk);
  const research = rd('research.json');
  ok(research.length >= 1 && !/"source"|"attr"|"heard"|"utm"|ep02-long|youtube/.test(JSON.stringify(research)), 'the research copy carries no source, tag or answer', research.slice(-1));

  // ---------- 3. one record per woman ----------
  await intake('Dora Eleven', 11, attr('instagram', 'social', 'reel-pcos-hook2'));
  const o11 = await order('consult', 'Dora Eleven', 11, attr('youtube', 'video', 'ep02-long-en')); // same phone, a different tag, later
  const p11 = await pay(o11.j);
  ok(o11.s === 200 && p11.s === 200 && p11.j.ok, 'a woman who asked first and paid later (same number)', [o11.s, p11.s]);
  const o12 = await order('consult', 'Dev Twelve', 12, attr('referral', 'doctor', 'dr-sample'));
  const p12 = await pay(o12.j);
  ok(p12.s === 200, 'a doctor-referred woman pays');
  await post('/api/admin/lead', { name: 'Wati Thirteen', phone: P(13), source: 'whatsapp', detail: 'asked in a DM', note: 'wants to know about the programme', language: 'te' }, own());

  // ---------- 4. who can see what ----------
  const unauth = [await get('/api/admin/funnel'), await post('/api/admin/mark', { orderId: o11.j.orderId, step: 'replied' }), await post('/api/admin/lead', { name: 'No Auth', phone: P(99), source: 'whatsapp' }), await get('/api/admin/export/people')];
  ok(unauth.every((x) => x.s === 404), 'the funnel, marks, the log form and the export are invisible without signing in', unauth.map((x) => x.s));

  // ---------- 5. the owner's marks on a paid order ----------
  const oid = o11.j.orderId;
  const m0 = await post('/api/admin/mark', { orderId: oid, step: 'bogus', on: true }, own());
  const m0b = await post('/api/admin/mark', { orderId: o6.j.orderId, step: 'replied', on: true }, own());
  ok(m0.s === 400 && m0b.s === 400, 'an unknown step, or a mark on an unpaid order, is refused', [m0.s, m0b.s]);
  const m1 = await post('/api/admin/mark', { orderId: oid, step: 'replied', on: true }, own());
  ok(m1.s === 200 && m1.j.desk.repliedAt, 'replied is saved');
  const badT = await post('/api/admin/mark', { orderId: oid, step: 'booked', on: true, consultAt: 'tomorrow' }, own());
  ok(badT.s === 400, 'a consult time that is not a date is refused');
  const when = istLocal(Date.now() + 2 * 864e5).slice(0, 11) + '11:30';
  const m2 = await post('/api/admin/mark', { orderId: oid, step: 'booked', on: true, consultAt: when }, own());
  ok(m2.s === 200 && m2.j.desk.bookedAt && m2.j.desk.consultAt === new Date(Date.parse(when + ':00+05:30')).toISOString(), 'the consult time is read as India time', m2.j);
  let sum = (await get('/api/admin/summary', own())).j;
  let pr = (sum.progress || []).find((x) => x.orderId === oid);
  ok(pr && !pr.served && /a reminder from Dr Raga Deepthi/.test(decodeURIComponent(pr.wa)) && /your consult is [A-Z][a-z]+day, \d{1,2} [A-Z][a-z]+, 11:30 am India time/.test(decodeURIComponent(pr.wa)), 'within three days of the call, "Clients in progress" offers a ready WhatsApp reminder', pr && pr.wa);
  const m3 = await post('/api/admin/mark', { orderId: oid, step: 'noshow', on: true }, own());
  const m4 = await post('/api/admin/mark', { orderId: oid, step: 'served', on: true }, own());
  ok(m3.j.desk.noShowAt && m4.j.desk.servedAt && !m4.j.desk.noShowAt, 'served and no-show cannot both be true');
  const off = await post('/api/admin/mark', { orderId: oid, step: 'booked', on: false }, own());
  ok(off.s === 200 && !off.j.desk.bookedAt && !off.j.desk.consultAt, 'un-ticking "time agreed" clears the time');
  sum = (await get('/api/admin/summary', own())).j;
  pr = (sum.progress || []).find((x) => x.orderId === oid);
  ok(pr && pr.served && pr.reviewDueAt, 'a served client stays in the list for the review step', pr);

  // ---------- 6. the "log a woman" form ----------
  const l0 = await post('/api/admin/lead', { name: 'Bad Source', phone: P(14), source: 'direct' }, own());
  const l1 = await post('/api/admin/lead', { name: 'No Phone', phone: 'abc', source: 'whatsapp' }, own());
  const l2 = await post('/api/admin/lead', { name: 'Future', phone: P(15), source: 'whatsapp', at: istLocal(Date.now() + 864e5) }, own());
  ok(l0.s === 400 && l1.s === 400 && l2.s === 400, '"Direct", a bad number and a time in the future are refused', [l0.s, l1.s, l2.s]);
  const l3 = await post('/api/admin/lead', { name: 'Remove Me', phone: P(16), source: 'event', detail: 'IIT Bombay stall', note: 'mistake' }, own());
  ok(l3.s === 200, 'a woman logged by hand is saved');
  sum = (await get('/api/admin/summary', own())).j;
  const q = sum.questions.find((x) => x.name === 'Remove Me');
  ok(q && q.leadId && q.sourceKey === 'event' && /Workshop/.test(q.source) && q.from === 'Logged by hand', 'she appears in Questions with her source', q);
  const del = await post('/api/admin/lead/delete', { id: q.leadId }, own());
  const delAgain = await post('/api/admin/lead/delete', { id: q.leadId }, own());
  ok(del.s === 200 && delAgain.s === 404 && !rd('manual-leads.json').some((x) => x.name === 'Remove Me'), 'a mistake can be removed, once');
  ok(rd('manual-leads.json').some((x) => x.name === 'Wati Thirteen' && x.phone === '+91' + P(13)), 'her number is saved in the same form the site uses');

  // ---------- 7. the funnel by source ----------
  const F = (await get('/api/admin/funnel?days=all', own())).j;
  const row = (k) => F.rows.find((r) => r.source === k) || {};
  ok(F.ok && F.total.fresh === 13, 'thirteen women, each counted once, however many times she wrote', F.total);
  ok(row('instagram').fresh === 2 && row('instagram').question === 2 && row('instagram').started === 1 && row('instagram').paid === 1 && row('instagram').revenue === CONSULT_PAISE, 'a woman who asked via Instagram and paid after a YouTube link stays under Instagram, her first source', row('instagram'));
  ok(row('youtube').fresh === 1 && row('youtube').paid === 0, 'and is not counted again under YouTube', row('youtube'));
  ok(row('doctor').fresh === 1 && row('doctor').paid === 1, 'a doctor referral is counted under Doctor', row('doctor'));
  ok(row('ads-meta').fresh === 1 && row('ads-meta').started === 1 && row('ads-meta').paid === 0, 'a checkout started and not paid is a started booking, not a payment', row('ads-meta'));
  ok(row('friend').fresh === 2 && row('friend').guide === 1 && row('friend').question === 1, 'friends: one by free guide, one by question', row('friend'));
  ok(row('other').fresh === 2 && row('direct').fresh === 1 && row('facebook').fresh === 1 && row('ads-google').fresh === 1 && row('whatsapp').fresh === 1, 'other, direct, Facebook, Google ad and WhatsApp rows add up', F.rows.map((r) => r.source + ':' + r.fresh));
  ok(row('instagram').served === 1 && F.total.served === 1 && F.total.noshow === 0 && F.total.booked === 0, 'served is counted once, under her first source; a cleared time is not a booking', F.total);
  const wk = (await get('/api/admin/funnel?days=7', own())).j;
  ok(wk.total.fresh === F.total.fresh, 'the seven-day view agrees while everything is new');

  // ---------- 8. exports and erase ----------
  await intake('=HYPERLINK("http://example.test")', 17, attr('linkedin', 'social', 'post-1'));
  const csv = await get('/api/admin/export/people', own());
  ok(csv.s === 200 && /source/.test(csv.t.split('\n')[0]) && /Dora Eleven/.test(csv.t) && !/(^|,)=HYPERLINK/m.test(csv.t), 'one row per woman with her source; spreadsheet formulas are defused', csv.t.slice(0, 200));
  const csvM = await get('/api/admin/export/manual', own());
  ok(csvM.s === 200 && /Wati Thirteen/.test(csvM.t), 'women logged by hand can be exported');
  const er = await post('/api/admin/erase', { phone: P(13) }, own());
  ok(er.s === 200 && er.j.removed.manual === 1 && !rd('manual-leads.json').some((x) => x.name === 'Wati Thirteen'), 'erasing a woman also removes the entry logged by hand', er.j);

  // ---------- 9. the stale-lead alert ----------
  await intake('Stale Test', 20, attr('instagram', 'social', 'reel-stale'));
  const dq = await intake('Done Quick', 21, {});
  sum = (await get('/api/admin/summary', own())).j;
  const dr = sum.questions.find((x) => x.name === 'Done Quick');
  const tick = await post('/api/admin/done', { id: dr.id, done: true }, own());
  ok(tick.s === 200, 'one woman is answered at once and ticked Done (her clock stops)');
  const first = await until(() => mails().find((m) => /^Waiting for a reply/.test(m.subject) && /Stale Test/.test(m.text)), 25000);
  ok(first, 'the owner is emailed when a woman has waited past the reply target');
  ok(first && first.to.length === 1 && first.to[0] === OWNER && /Came from: Instagram/.test(first.text) && /wa\.me\/91/.test(first.text), 'the alert goes to the owner only, with her source and a WhatsApp link', first && first.text.slice(0, 400));
  const second = await until(() => mails().find((m) => /^Waiting for a reply/.test(m.subject) && /Still waiting after one working day/.test(m.text) && /Stale Test/.test(m.text)), 25000);
  ok(second, 'she is mentioned a second time once she has waited past one working day');
  await sleep(4500);
  const alerts = mails().filter((m) => /^Waiting for a reply/.test(m.subject));
  const named = {};
  for (const m of alerts) for (const [lvl, re] of [['target', /Past our target:\n([\s\S]*?)\n\n/], ['day', /Still waiting after one working day[^\n]*\n([\s\S]*?)\n\n/]]) { const mm = re.exec(m.text); if (mm) for (const l of mm[1].split('\n')) { const n = /^- ([^:]+):/.exec(l); if (n) { const k = lvl + ': ' + n[1]; named[k] = (named[k] || 0) + 1; } } }
  ok(Object.values(named).every((n) => n === 1), 'no woman is mentioned twice at the same level', named);
  ok(!alerts.some((m) => /Done Quick/.test(m.text)), 'a woman ticked Done before the target is never alerted');
  ok(alerts.every((m) => m.to.length === 1 && m.to[0] === OWNER), 'every alert goes to the owner; none goes to a woman');
  sum = (await get('/api/admin/summary', own())).j;
  ok(sum.waiting.some((w) => w.name === 'Stale Test') && !sum.waiting.some((w) => w.name === 'Done Quick'), 'the owner page lists who is waiting, and not the ones answered', sum.waiting.map((w) => w.name));

  // ---------- 10. the review request ----------
  const mk = async (name, i, steps) => { const o = await order('consult', name, i, attr('instagram', 'social', 'reel-x')); await pay(o.j); for (const s of steps) await post('/api/admin/mark', { orderId: o.j.orderId, step: s, on: true }, own()); return o; };
  const rA = o11; // already served above
  const rB = await mk('Noask Fourteen', 30, ['served', 'noask']);
  const rC = await mk('Reviewed Fifteen', 31, ['served', 'reviewed']);
  const rD = await mk('Notserved Sixteen', 32, ['replied']);
  const rF = await mk('Twoorders Seventeen', 33, ['served', 'noask']); // her first order: do not ask
  const rG = await mk('Twoorders Seventeen', 33, ['served']);           // her second order, same number and email: still do not ask
  const rE = await order('consult', 'Dora Eleven', 11, attr('youtube', 'video', 'ep02-long-en')); await pay(rE.j); await post('/api/admin/mark', { orderId: rE.j.orderId, step: 'served', on: true }, own()); // her second order, same number
  const rv = await until(() => mails().find((m) => m.to[0] === 'dora11@example.test' && /Would you share how it went, Dora/.test(m.subject)), 25000);
  ok(rv, 'a woman marked served gets ONE review request, with the Google review link');
  ok(rv && rv.text.includes('https://g.page/r/test-review-link/review') && /You do not have to do either/.test(rv.text) && !/(?:₹|Rs\.? ?\d)/.test(rv.text) && !/—/.test(rv.text), 'it is honest and optional, names no price, and has no em dash', rv && rv.text);
  ok(rv && /line of your feedback/.test(rv.text) && /first name only/.test(rv.text) && /Reply "yes"/.test(rv.text) && /exact words before anything is used/.test(rv.text), 'it asks to quote her only with her yes, first name only, exact words shown first', rv && rv.text);
  await sleep(5000);
  const rvAll = mails().filter((m) => /Would you share how it went/.test(m.subject));
  const mT = await post('/api/admin/mark', { orderId: rC.j.orderId, step: 'testimonial', on: true }, own());
  const F2 = (await get('/api/admin/funnel?days=all', own())).j, csvT = (await get('/api/admin/export/people', own())).t.split('\n');
  ok(mT.s === 200 && F2.total.testimonial === 1 && F2.total.reviewed === 1, 'a woman who said yes to a testimonial is counted once, beside her review', F2.total);
  ok(csvT[0].split(',').pop().trim() === 'testimonial_ok' && /\d{4}-\d\d-\d\d \d\d:\d\d$/.test((csvT.find((l) => l.startsWith('Reviewed Fifteen')) || '').trim()), 'the one-row-per-woman file carries the testimonial date', csvT[0]);
  ok(rvAll.length === 1 && rvAll[0].to[0] === 'dora11@example.test', 'only one request was sent: not for "do not ask" (on any of her orders), "already reviewed", "not served yet", or her second order', rvAll.map((m) => m.to[0] + ' | ' + m.subject));
  const stored = rd('orders.json').find((x) => x.id === rA.j.orderId);
  ok(stored && stored.auto && stored.auto.review3, 'the request is recorded on her order');
  const toWomen = mails().filter((m) => m.to[0] !== OWNER && !/^Payment (received|అందింది)/.test(m.subject) && !/^Your .* from For Her Wellbeing$/.test(m.subject) && !/Would you share how it went/.test(m.subject));
  ok(toWomen.length === 0, 'the only unprompted email to a woman is the review request', toWomen.map((m) => m.to[0] + ' | ' + m.subject));
  const pv = await get('/api/admin/email-preview?kind=review3&lang=te&plan=consult', own());
  ok(pv.s === 200 && /g\.page|Google/.test(pv.t) && /[ఀ-౿]/.test(pv.t), 'the Telugu review request can be read in the preview', pv.t.slice(0, 120));

  // ---------- 10b. found by the independent review: tags named like inherited properties must not break the owner page ----------
  const hostile = [];
  for (const [i, key] of ['constructor', '__proto__', 'toString'].entries()) hostile.push(await intake('Hostile ' + key, 50 + i, { attr: { s: key, m: key, c: key, t: '', lp: '//evil.example', gc: 0, fb: 0 }, heard: key }));
  const oH1 = await post('/api/orders', { planId: 'consult', name: 'Priya\r=1+1', email: 'prcr60@example.test', phone: P(60), lang: 'en', page: '/programme.html', attr: { s: '__proto__' }, heard: { toString: 1 } });
  const oH2 = await post('/api/orders', { planId: 'consult', name: 'Object Sixtyone', email: 'objtag61@example.test', phone: P(61), lang: 'en', page: '/programme.html', attr: { s: { toString: 1 }, m: [1, 2], lp: { toString: 1 } } });
  ok(hostile.every((h) => h.s === 200 && h.j && h.j.ok) && oH1.s === 200 && oH2.s === 200, 'hostile tags and values never make a form or a booking fail', [...hostile.map((h) => h.s), oH1.s, oH2.s]);
  const smH = await get('/api/admin/summary', own()), fnH = await get('/api/admin/funnel?days=all', own());
  ok(smH.s === 200 && fnH.s === 200 && fnH.j.rows.every((r) => typeof r.label === 'string'), 'the owner page and the funnel still load, and every source has a text name', [smH.s, fnH.s]);
  const savedH = rd('intake.json').filter((x) => /^Hostile /.test(x.name));
  ok(savedH.length === 3 && savedH.every((x) => x.source === 'other' && x.attr && x.attr.lp === ''), 'those tags are stored as the source "other", and the //host landing page is dropped', savedH.map((x) => [x.name, x.source, x.attr && x.attr.lp]));
  const savedO = rd('orders.json').filter((x) => /^(Priya|Object Sixtyone)/.test(x.name));
  ok(savedO.length === 2 && savedO.every((x) => typeof x.source === 'string' && x.source === 'other' || x.source === 'direct'), 'a hostile booking is stored with a plain text source', savedO.map((x) => [x.name, x.source]));
  const csvH = (await get('/api/admin/export/people', own())).t;
  ok(csvH.includes('"Priya\r=1+1"'), 'a carriage return in a name is quoted in the spreadsheet file, so no second row or formula starts', csvH.slice(0, 160));

  // ---------- 10c. a Done tick on the payment row is "next steps sent", not "time agreed" ----------
  const bk = await order('consult', 'Booktest Seventy', 70, attr('instagram', 'social', 'reel-x')); await pay(bk.j);
  const nt0 = (await get('/api/admin/funnel?days=all', own())).j.noTimeYet;
  sum = (await get('/api/admin/summary', own())).j;
  const prB = (sum.paid || []).find((x) => x.name === 'Booktest Seventy');
  const tk2 = prB ? await post('/api/admin/done', { id: prB.id, done: true }, own()) : { s: 0 };
  const nt1 = (await get('/api/admin/funnel?days=all', own())).j.noTimeYet;
  ok(prB && tk2.s === 200 && nt0 >= 1 && nt1 === nt0, 'ticking Done on the payment row does not count as a time agreed', [nt0, nt1]);
  const tm = await post('/api/admin/mark', { orderId: bk.j.orderId, step: 'booked', on: true, consultAt: istLocal(Date.now() + 2 * 864e5) }, own());
  const nt2 = (await get('/api/admin/funnel?days=all', own())).j.noTimeYet;
  ok(tm.s === 200 && nt2 === nt1 - 1, 'agreeing a time is what clears it', [nt1, nt2]);

  // ---------- 11. a held-back kind stays held back ----------
  if (BASE3 && DIR3) {
    B = BASE3; D = DIR3;
    const lg = await post('/api/admin/login', { key: KEY });
    cookie = (lg.r.headers.getSetCookie()[0] || '').split(';')[0];
    const h3 = (await get('/api/health')).j;
    ok(h3.timedEmails === true && h3.reviewLink === true && (h3.timedKinds || []).join() === 'unfinished', 'held site: timed emails on, review link set, but the review request is not among the kinds', h3.timedKinds);
    const oh = await order('consult', 'Held Forty', 40, attr('instagram', 'social', 'reel-x'));
    await pay(oh.j);
    const mh = await post('/api/admin/mark', { orderId: oh.j.orderId, step: 'served', on: true }, own());
    ok(mh.s === 200, 'a woman is marked served on the held site');
    await sleep(7000);
    ok(!mails().some((m) => /Would you share how it went/.test(m.subject)), 'no review request goes while its kind is held back');
  }

  // ---------- 12. the switch on, but no kinds named: nothing is sent ----------
  if (BASE4 && DIR4) {
    B = BASE4; D = DIR4;
    const lg4 = await post('/api/admin/login', { key: KEY });
    cookie = (lg4.r.headers.getSetCookie()[0] || '').split(';')[0];
    const h4 = (await get('/api/health')).j;
    ok(h4.timedEmails === true && (h4.timedKinds || []).length === 0, 'AUTO_EMAILS on with no kinds named: the site reports no active kind', h4.timedKinds);
    const on4 = await order('consult', 'Nokind Eighty', 80, attr('instagram', 'social', 'reel-x'));
    await pay(on4.j);
    await post('/api/admin/mark', { orderId: on4.j.orderId, step: 'served', on: true }, own());
    await sleep(7000);
    ok(!mails().some((m) => /Would you share how it went/.test(m.subject)), 'with AUTO_EMAILS on and no kinds named, no review request goes');
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('CRASH', e); process.exit(2); });
