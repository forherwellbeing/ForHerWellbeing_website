// Date feed guard check (13 Dec 2026). node schedule-check.js <port>
// The server must be started with CRM_WEBHOOK_SECRET=crm-test-key (lib/localserver.js does).
// Rule: text pushed from the CRM that carries a price never reaches a page; the slot shows a neutral line.
const fs = require('fs');
// Ported from qa-harness/schedule-check.js (14 Dec 2026). Settings come from the environment (set by checks/money.js).
const B = process.env.QA_BASE, KEY = process.env.QA_CRM_KEY || 'crm-test-key';
const ADMIN = process.env.QA_ADMIN_KEY;
let pass = 0, fail = 0;
const ok = (c, label, extra) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + label + (!c && extra !== undefined ? ' -> ' + JSON.stringify(extra).slice(0, 400) : '')); };
const push = async (body, key = KEY) => { const r = await fetch(B + '/api/crm/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-crm-key': key }, body: JSON.stringify(body) }); let j = null; try { j = await r.json(); } catch (e) {} return { s: r.status, j }; };
const feed = async () => { const r = await fetch(B + '/api/schedule'); return r.json(); };
const EN = 'ask us on WhatsApp', TE = 'WhatsApp లో అడగండి';
const ANYPRICE = /₹|\bRs\b|\bINR\b|4,999|15,000|30,000|rupee/i;

(async () => {
  // 1. only the CRM can push
  const nokey = await push({ batch_en: 'x' }, 'wrong');
  ok(nokey.s === 404, 'a push without the right key is refused');

  // 2. a mix of dates and dates that carry a price
  const mix = await push({
    masterclass_en: 'Sunday 4 January, 11 am IST',
    masterclass_te: 'ఆదివారం 4 జనవరి, 11 am IST',
    batch_en: 'Monday 5 January, Rs 15,000',
    batch_te: '₹30,000 తో 12 జనవరి',
    telugu_group: 'Starts 20 January, 4,999 for 8 weeks',
  });
  ok(mix.s === 200 && mix.j && mix.j.ok, 'the push is accepted');
  ok(mix.j && JSON.stringify(mix.j.hidden.sort()) === JSON.stringify(['batch_en', 'batch_te', 'telugu_group']), 'the reply names the three entries that will not be shown', mix.j && mix.j.hidden);
  const f = (await feed()).schedule;
  ok(f.masterclass_en === 'Sunday 4 January, 11 am IST' && f.masterclass_te === 'ఆదివారం 4 జనవరి, 11 am IST', 'plain dates are shown exactly as pushed', f);
  ok(f.batch_en === EN, 'English date with a price shows the neutral line', f.batch_en);
  ok(f.batch_te === TE, 'Telugu date with a price shows the Telugu neutral line', f.batch_te);
  ok(f.telugu_group === undefined && f.telugu_group_en === EN && f.telugu_group_te === TE, 'the language-free Telugu group entry gets a neutral line in both languages', f);
  ok(!ANYPRICE.test(JSON.stringify(f)), 'nothing in the public feed carries a price', f);

  // 3. price texts and date texts, one at a time
  const bad = ['Sunday 4 January, 11 am IST, Rs 15,000', 'Rs. 4999', 'Rs4999', '₹ 30,000 from 12 Jan', 'INR 4999', '4999/-', '15000 rupees', 'US$30', '$ 40', '£22.50', '€ 25', 'AED 105', 'USD 350', '1,000 off', 'రూ. 4,999 తో', '4,999 రూపాయలు', '999 rs'];
  const good = ['Saturday 10 Jan, 10:30 am IST (Telugu batch)', 'From 5 February, weekly on Thursdays', 'Starts in March', 'ఆదివారం 4 జనవరి, 11 am IST', 'Monday 5 January 2027, 7 pm', '3 hours, Sundays', 'Thursday 8 pm IST, 12 weeks', 'Next batch: 12 January, 2027', 'Batch 2 starts 2 Feb'];
  let wrongBad = [], wrongGood = [];
  for (const t of bad) { await push({ batch_en: t }); const v = (await feed()).schedule.batch_en; if (v !== EN) wrongBad.push([t, v]); }
  for (const t of good) { await push({ batch_en: t }); const v = (await feed()).schedule.batch_en; if (v !== t) wrongGood.push([t, v]); }
  ok(wrongBad.length === 0, `${bad.length} texts with a price are all replaced`, wrongBad);
  ok(wrongGood.length === 0, `${good.length} ordinary date texts are all shown unchanged`, wrongGood);

  // 4. clearing a date still works, and a later plain date replaces a price text
  await push({ batch_en: 'Monday 5 January, ₹15,000' });
  ok((await feed()).schedule.batch_en === EN, 'a price text is hidden');
  await push({ batch_en: 'Monday 5 January' });
  ok((await feed()).schedule.batch_en === 'Monday 5 January', 'a later plain date replaces it');
  await push({ batch_en: null });
  ok((await feed()).schedule.batch_en === undefined, 'a cleared date disappears');

  // 5. dates set on the owner page still win and still show
  const set = await fetch(B + '/api/admin/settings', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-admin-key': ADMIN }, body: JSON.stringify({ batchStart: '2099-01-18' }) });
  await push({ batch_en: 'Monday 5 January, Rs 15,000' });
  const g = (await feed()).schedule;
  ok(set.status === 200 && /18 January/.test(g.batch_en || '') && !ANYPRICE.test(g.batch_en || ''), 'a date set on the owner page wins over CRM text and shows', g.batch_en);
  ok(/18 January/.test(g.batch_te || '') && !ANYPRICE.test(g.batch_te || ''), 'its Telugu twin shows too', g.batch_te);

  // 6. the live server can say it runs this version
  const h = await (await fetch(B + '/api/health')).json();
  ok(h.scheduleGuard === true, 'health says scheduleGuard: true');

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('CRASH', e); process.exit(2); });
