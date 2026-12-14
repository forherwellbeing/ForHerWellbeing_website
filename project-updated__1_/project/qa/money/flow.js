// End-to-end check of the paid-order path and the owner desk against the local throwaway server.
const crypto = require('crypto'), fs = require('fs');
// Ported from qa-harness/flow.js (14 Dec 2026). Settings now come from the environment (set by checks/money.js), not from files and arguments.
const B = process.env.QA_BASE, D = process.env.QA_DATA_DIR;
const KEY = process.env.QA_ADMIN_KEY, SEC = process.env.QA_RZP_SECRET, WSEC = process.env.QA_WEBHOOK_SECRET, FOUNDING = process.env.QA_PRICING === 'founding';
const hmac = (k, m) => crypto.createHmac('sha256', k).update(m).digest('hex');
let cookie = '', pass = 0, fail = 0;
const ok = (c, label, extra) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + label + (extra && !c ? ' -> ' + JSON.stringify(extra).slice(0, 300) : '')); };
const post = async (p, body, h = {}) => { const r = await fetch(B + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(body) }); let j = null; try { j = await r.json(); } catch (e) {} return { s: r.status, j, r }; };
const get = async (p, h = {}) => { const r = await fetch(B + p, { headers: h }); let j = null; const t = await r.text(); try { j = JSON.parse(t); } catch (e) {} return { s: r.status, j, t }; };
const own = () => ({ cookie, 'x-owner': '1' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mails = () => (fs.existsSync(D + '/mail.log') ? fs.readFileSync(D + '/mail.log', 'utf8').trim().split('\n').filter(Boolean).map((x) => JSON.parse(x)) : []);
async function pay(order, viaWebhook) {
  const pid = 'pay_T' + Math.random().toString(36).slice(2, 10);
  const v = await post('/api/orders/verify', { razorpay_order_id: order.orderId, razorpay_payment_id: pid, razorpay_signature: hmac(SEC, `${order.orderId}|${pid}`) });
  let w = null;
  if (viaWebhook) { const raw = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: pid, order_id: order.orderId, amount: order.amount } } } });
    const r = await fetch(B + '/api/razorpay/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': hmac(WSEC, raw) }, body: raw }); w = r.status; }
  return { v, w, pid };
}
(async () => {
  const login = await post('/api/admin/login', { key: KEY });
  cookie = (login.r.headers.getSetCookie()[0] || '').split(';')[0];
  ok(login.s === 200 && cookie.startsWith('fhw_owner='), 'owner signs in');

  // leads
  const i1 = await post('/api/intake', { name: 'Lakshmi Test', phone: '9876500001', ageBand: '25-34', city: 'Hyderabad', concernText: 'PCOS', language: 'Telugu', consent: true, page: '/te/pcos.html' });
  ok(i1.s === 200, 'Ask-us question saved', i1.j);
  const g1 = await post('/api/lead', { name: 'Meera Test', email: 'meera@example.test', phone: '9876500002', guide: 'pcos-starter-guide', consent: true });
  ok(g1.s === 200, 'free guide lead saved', g1.j);

  // a real plan, Telugu, with webhook
  const o1 = await post('/api/orders', { planId: 'root-plate-review', name: 'Priya Test', email: 'priya@example.test', phone: '9876500003', lang: 'te', page: '/te/review.html' });
  ok(o1.s === 200 && o1.j.amount === 49900, 'review order created at Rs 499', o1.j);
  const p1 = await pay(o1.j, true);
  ok(p1.v.s === 200 && p1.v.j.ok && Array.isArray(p1.v.j.next.steps) && p1.w === 200, 'review paid, verified, webhook accepted', p1.v.j);
  const bad = await post('/api/orders/verify', { razorpay_order_id: o1.j.orderId, razorpay_payment_id: 'pay_x', razorpay_signature: 'deadbeef' });
  ok(bad.s === 400, 'a forged payment signature is refused');

  // settings
  const fut = (days, hm) => new Date(Date.now() + days * 864e5 + 5.5 * 36e5).toISOString().slice(0, 10) + (hm ? 'T' + hm : '');
  const s1 = await post('/api/admin/settings', { masterclassEn: fut(9, '19:00'), masterclassTe: fut(10, '11:30'), batchStart: fut(20), calendarUrl: 'https://cal.example.test/fhw' }, own());
  ok(s1.s === 200 && s1.j.showing.masterclassEn && s1.j.showing.batchStart, 'dates and calendar link saved', s1.j);
  const pub = await get('/api/schedule');
  ok(pub.j.schedule.masterclass_te && pub.j.schedule.batch_en && !JSON.stringify(pub.j).includes('cal.example'), 'public dates served, calendar link kept private', pub.j);
  const s2 = await post('/api/admin/settings', { masterclassEn: '2026-01-05T19:00' }, own());
  const pub2 = await get('/api/schedule');
  ok(s2.s === 200 && !/English batch/.test(pub2.j.schedule.masterclass_en) && /Telugu batch/.test(pub2.j.schedule.masterclass_en), 'a past date is never shown', pub2.j);
  const s3 = await post('/api/admin/settings', { calendarUrl: 'javascript:alert(1)' }, own());
  ok(s3.s === 400, 'a bad calendar link is refused');
  const s4 = await post('/api/admin/settings', { masterclassEn: fut(9, '19:00') });
  ok(s4.s === 404, 'settings cannot be changed without signing in');
  await post('/api/admin/settings', { masterclassEn: fut(9, '19:00') }, own());

  // masterclass (Telugu) shows the class dates; consult (English) shows the calendar
  const o2 = await post('/api/orders', { planId: 'masterclass', name: 'Sita Test', email: 'sita@example.test', phone: '9876500004', lang: 'te', page: '/te/masterclass.html' });
  const p2 = await pay(o2.j, false);
  console.log('     TE class line:', p2.v.j.next.steps[0]);
  ok(/తర్వాతి class/.test(p2.v.j.next.steps[0]) && /తెలుగు batch/.test(p2.v.j.next.steps[0]), 'masterclass thank-you shows the next class in Telugu');
  const o3 = await post('/api/orders', { planId: 'consult', name: 'Anita Test', email: 'anita@example.test', phone: '+447700900123', lang: 'en', page: '/programme.html' });
  const p3 = await pay(o3.j, true);
  console.log('     EN consult step 1:', p3.v.j.next.steps[0], '|', p3.v.j.next.calendarBtn, p3.v.j.next.calendar);
  ok(p3.v.j.next.calendar === 'https://cal.example.test/fhw' && /Pick my time/.test(p3.v.j.next.steps[0]), 'consult thank-you offers the calendar');
  await sleep(300);
  const rc = mails().find((m) => m.to[0] === 'anita@example.test');
  ok(rc && /Pick your time: https:\/\/cal\.example\.test\/fhw/.test(rc.text) && /Open WhatsApp/.test(rc.text), 'consult receipt email carries the calendar link', rc && rc.text.slice(0, 200));
  const rt = mails().find((m) => m.to[0] === 'sita@example.test');
  ok(rt && /తర్వాతి class/.test(rt.text), 'Telugu masterclass receipt carries the class date');

  // owner Rs 1 test
  const t0 = await post('/api/orders', { planId: 'owner-test', name: 'Site test', email: 'o@example.test', phone: '9876500009' });
  ok(t0.s === 400, 'a stranger cannot use the Rs 1 test plan', t0.j);
  const t1 = await post('/api/orders', { planId: 'owner-test', name: 'Site test', email: 'o@example.test', phone: '9876500009', lang: 'en', page: '/owner' }, own());
  ok(t1.s === 200 && t1.j.amount === 100, 'owner test order is Rs 1', t1.j);
  const pt = await pay(t1.j, true);
  await sleep(300);
  const st = await get('/api/admin/order/' + t1.j.orderId, { cookie });
  ok(pt.v.j.ok && st.j.status === 'paid' && st.j.webhookAt && st.j.mail && st.j.mail.owner && st.j.mail.customer && st.j.test, 'owner test: paid, webhook seen, both emails recorded', st.j);
  await post('/api/orders', { planId: 'owner-test', name: 'Site test', email: 'o@example.test', phone: '9876500010' }, own()); // an unpaid test attempt

  // someone starts and does not finish
  await post('/api/orders', { planId: 'consult', name: 'Kavya Test', email: 'kavya@example.test', phone: '9876500005', lang: 'te', page: '/te/programme.html' });
  await sleep(400);
  let sum = (await get('/api/admin/summary', { cookie })).j;
  ok(sum.unfinished.length === 1 && sum.unfinished[0].name === 'Kavya Test' && sum.unfinished[0].wa.startsWith('https://wa.me/'), 'unfinished booking listed once, test attempts left out', sum.unfinished);
  ok(sum.today.paid === 3 && sum.today.revenue === (FOUNDING ? 309800 : 159800) && sum.today.started === 4, 'today: 3 paid, Rs ' + (FOUNDING ? '3,098' : '1,598') + ', test payment not counted', sum.today);
  ok(sum.questions.length === 1 && sum.guides.length === 1 && sum.paid.length === 3 && sum.paid.every((p) => p.receipt === true), 'lists: question, guide and paid rows with receipt flags', { q: sum.questions.length, g: sum.guides.length, p: sum.paid.map((p) => p.receipt) });
  const tick = await post('/api/admin/done', { id: sum.unfinished[0].id, done: true }, own());
  sum = (await get('/api/admin/summary', { cookie })).j;
  ok(tick.j.ok && sum.unfinished[0].done === true, 'follow-up can be ticked done');

  // a receipt that fails is flagged
  fs.writeFileSync(D + '/mail.log.fail', '1');
  const o5 = await post('/api/orders', { planId: 'masterclass', name: 'Divya Test', email: 'divya@example.test', phone: '9876500006', lang: 'en' });
  await pay(o5.j, false); await sleep(300);
  fs.unlinkSync(D + '/mail.log.fail');
  sum = (await get('/api/admin/summary', { cookie })).j;
  ok(sum.paid.find((p) => p.name === 'Divya Test').receipt === false && sum.health.emailFailures24h >= 2, 'a receipt that did not send is flagged', sum.health.emailFailures24h);
  const em = (await get('/api/admin/summary?as=email', { cookie })).t;
  console.log('---- morning email ----\n' + em + '\n-----------------------');
  ok(/CHECK: the receipt email did not go/.test(em) && /0 to follow up/.test(em), 'morning email flags the lost receipt and skips ticked follow-ups');

  // export and erase
  const csv = await get('/api/admin/export/orders', { cookie });
  ok(csv.s === 200 && /Priya Test/.test(csv.t), 'orders download works from a signed-in browser');
  const er = await post('/api/admin/erase', { phone: '9876500001' }, own());
  ok(er.j.ok && er.j.removed.intake === 1, 'erase removes her question', er.j);
  const out = await post('/api/admin/logout', {}, own());
  ok(/Max-Age=0/.test(out.r.headers.getSetCookie()[0] || ''), 'sign out clears the cookie');
  console.log('mail subjects:', mails().map((m) => m.subject).slice(0, 14));
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('CRASH', e); process.exit(1); });
