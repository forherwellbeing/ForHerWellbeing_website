// Unit checks for server/leads.js (lead to client logic): sources, India working time, one record per woman, funnel, reply stats.
// No server, no network. Run: node leads-unit.js
// Ported into the repository on 14 Dec 2026 from website-build/qa-harness/leads-unit.js. THIS copy is the maintained one: it runs in
// GitHub on every push (qa/checks/leads.js). The only change is where leads.js is found (QA_LEADS_JS, else ../../server/leads.js).
const path = require('path');
const L = require(process.env.QA_LEADS_JS || path.resolve(__dirname, '..', '..', 'server', 'leads.js'));
let pass = 0, fail = 0;
const ok = (c, label, extra) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + label + (!c && extra !== undefined ? ' -> ' + JSON.stringify(extra).slice(0, 300) : '')); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const ist = (s) => Date.parse(s + '+05:30'); // "2026-12-14T10:00" India time -> ms

// ---- 1. what the browser sends is cleaned ----
let c = L.cleanAttr({ attr: { s: 'Instagram', m: 'BIO', c: 'Link In Bio', t: 'v2', lp: '/te/review.html', gc: 0, fb: 1 }, heard: 'friend', heardDetail: '  Dr Rao \n ' });
ok(c.attr.s === 'instagram' && c.attr.m === 'bio' && c.attr.c === 'link-in-bio' && c.attr.lp === '/te/review.html' && c.attr.fb === 1 && c.attr.gc === 0, 'new pages: tags are lower-cased and tidied', c);
ok(c.utm === 'instagram / bio / link-in-bio' && c.heard === 'friend' && c.heardDetail === 'Dr Rao', 'utm string, heard answer and detail are kept', c);
c = L.cleanAttr({ utm: 'youtube / video / ep03-en' });
ok(c.attr.s === 'youtube' && c.attr.m === 'video' && c.attr.c === 'ep03-en', 'older pages: "source / medium / campaign" string is read', c);
c = L.cleanAttr({ utm: { source: 'li', medium: 'post', campaign: 'x' } });
ok(c.attr.s === 'li' && c.attr.m === 'post', 'older assistant: utm object is read', c);
c = L.cleanAttr({ attr: { s: '<script>alert(1)</script>', lp: 'javascript:alert(1)' }, heard: 'tiktok', heardDetail: 'x' });
ok(!/[<>()]/.test(c.attr.s) && c.attr.lp === '' && c.heard === 'other', 'junk is stripped: no markup, no odd landing path, unknown answer becomes other', c);
c = L.cleanAttr({ heardDetail: 'orphan detail' });
ok(c.heard === '' && c.heardDetail === '', 'a detail without an answer is dropped', c);
ok(L.cleanAttr(null).utm === '' && L.cleanAttr(undefined).heard === '', 'nothing sent is fine');

// ---- 2. source rules ----
const R = (x) => L.resolveSource(L.cleanAttr(x));
ok(R({ attr: { s: 'instagram', m: 'bio' } }).source === 'instagram' && R({ attr: { s: 'ig', m: 'reel' } }).source === 'instagram', 'a tagged Instagram link is Instagram (ig is an alias)');
ok(R({ attr: { s: 'youtube', m: 'video', c: 'ep03' } }).detail === 'video / ep03', 'the detail names the medium and campaign');
ok(R({ attr: { s: 'instagram', m: 'paid', c: 'a1' } }).source === 'ads-meta' && R({ attr: { s: 'facebook', m: 'cpc' } }).source === 'ads-meta', 'Instagram or Facebook with paid medium is a Meta ad');
ok(R({ attr: { s: 'google', m: 'cpc' } }).source === 'ads-google' && R({ attr: { s: 'youtube', m: 'paid' } }).source === 'ads-google', 'Google or YouTube with paid medium is a Google ad');
ok(R({ attr: { s: 'google', m: 'organic' } }).source === 'search' && R({ attr: { s: 'gbp', m: 'profile' } }).source === 'maps', 'google organic is search, gbp is Maps');
ok(R({ attr: { s: 'referral', m: 'doctor', c: 'dr-rao' } }).source === 'doctor' && R({ attr: { s: 'referral', m: 'client' } }).source === 'friend', 'referral splits into doctor and friend by medium');
ok(R({ attr: { gc: 1 } }).source === 'ads-google' && R({ attr: { fb: 1 } }).source === 'facebook', 'a Google click id is a Google ad; a Facebook click id alone is Facebook');
ok(R({}).source === 'direct' && R({}).how === 'direct', 'nothing at all is direct');
ok(R({ heard: 'doctor', heardDetail: 'Dr Rao' }).source === 'doctor' && R({ heard: 'doctor' }).how === 'self', 'what she says counts when there is no tagged link');
ok(R({ attr: { s: 'instagram', m: 'bio' }, heard: 'friend' }).source === 'instagram', 'a tagged link outranks what she says (both are kept on the record)');
ok(R({ attr: { s: 'newsletterx', m: 'x' }, heard: 'youtube' }).source === 'youtube', 'an unknown tag does not hide a clear answer from her');
ok(R({ attr: { s: 'mystery', m: 'x' } }).source === 'other', 'an unknown tag with no answer is other, not direct');
ok(L.sourceOf({ source: 'event', sourceHow: 'link' }).source === 'event' && L.sourceOf({ utm: 'yt / video / e' }).source === 'youtube' && L.sourceOf({ source: 'bogus', utm: '' }).source === 'direct', 'a saved source is kept; an old record is worked out again; a bogus value is ignored');

// ---- 3. working time (India time, Monday to Saturday, 9 to 19) ----
const cfg = L.workConfig({});
ok(same(cfg, { start: 9, end: 19, days: [1, 2, 3, 4, 5, 6] }), 'default hours are 9 to 19, Monday to Saturday', cfg);
ok(same(L.workConfig({ WORK_HOURS: '8.5-18', WORK_DAYS: '0-6' }), { start: 8.5, end: 18, days: [0, 1, 2, 3, 4, 5, 6] }), 'hours and days can be set');
ok(same(L.workConfig({ WORK_HOURS: '19-9', WORK_DAYS: 'x' }), cfg), 'bad settings fall back to the defaults');
const H = 3600e3;
const MON10 = ist('2026-12-14T10:00'); // 14 Dec 2026 is a Monday
ok(L.addWorkMs(MON10, 2 * H, cfg) === ist('2026-12-14T12:00'), 'Monday 10:00 + 2 working hours = 12:00');
ok(L.addWorkMs(ist('2026-12-14T18:00'), 2 * H, cfg) === ist('2026-12-15T10:00'), 'Monday 18:00 + 2h = Tuesday 10:00 (one hour today, one tomorrow)');
ok(L.addWorkMs(ist('2026-12-14T21:00'), 2 * H, cfg) === ist('2026-12-15T11:00'), 'Monday 21:00 + 2h = Tuesday 11:00 (the night does not count)');
ok(L.addWorkMs(ist('2026-12-19T18:00'), 2 * H, cfg) === ist('2026-12-21T10:00'), 'Saturday 18:00 + 2h = Monday 10:00 (Sunday is skipped)');
ok(L.addWorkMs(ist('2026-12-20T12:00'), 0, cfg) === ist('2026-12-21T09:00'), 'Sunday noon, no wait = Monday opening');
ok(L.addWorkMs(ist('2026-12-14T07:00'), 2 * H, cfg) === ist('2026-12-14T11:00'), 'Monday 07:00 + 2h = 11:00 (the clock starts at 9)');
ok(L.workMsBetween(ist('2026-12-14T21:00'), ist('2026-12-15T10:30'), cfg) === 1.5 * H, 'a night between two moments counts as nothing: 21:00 to next 10:30 = 1.5 working hours');
ok(L.workMsBetween(ist('2026-12-19T17:00'), ist('2026-12-21T10:00'), cfg) === 3 * H, 'Saturday 17:00 to Monday 10:00 = 3 working hours (2 + 1)');
ok(L.workMsBetween(MON10, MON10 - 5) === 0 && L.workMsBetween(MON10, MON10, cfg) === 0, 'no time passed counts as zero');
const all = L.workConfig({ WORK_HOURS: '0-24', WORK_DAYS: '0-6' });
ok(L.addWorkMs(MON10, 90e3, all) === MON10 + 90e3, 'with 24/7 hours (used in tests) working time is plain time');

// ---- 4. targets and due times ----
const tg = L.targets({});
ok(tg.reply === 120 && tg.unfinished === 60 && tg.paid === 120 && tg.book === 600 && tg.breach === 600, 'default targets: 2 working hours, 1 hour for an unfinished booking, one working day promise', tg);
const t1 = L.dueFor('question', ist('2026-12-14T18:00'), cfg, tg);
ok(t1.due === ist('2026-12-15T10:00') && t1.breach === ist('2026-12-15T18:00'), 'question at Monday 18:00: due Tuesday 10:00, promise broken after Tuesday 18:00', { due: new Date(t1.due).toISOString(), breach: new Date(t1.breach).toISOString() });
const t0 = L.dueFor('question', ist('2026-12-14T17:00'), cfg, tg);
ok(t0.due === ist('2026-12-14T19:00') && t0.breach === ist('2026-12-15T17:00'), 'question at Monday 17:00: due at closing time 19:00, promise broken Tuesday 17:00');
ok(L.dueFor('unfinished', MON10, cfg, tg).breach === null && L.dueFor('unfinished', MON10, cfg, tg).due === ist('2026-12-14T11:00'), 'an unfinished booking has no promise to break, only a one hour target');
ok(L.targets({ REPLY_TARGET_MIN: '30' }).reply === 30 && L.targets({ REPLY_TARGET_MIN: '-5' }).reply === 120, 'targets can be set; nonsense falls back');

// ---- 5. one record per woman, and the funnel ----
const D = (s) => new Date(ist(s)).toISOString();
const data = {
  intake: [
    { name: 'Asha', phone: '+919876500001', submittedAt: D('2026-12-14T10:00'), attr: { s: 'instagram', m: 'bio', c: 'x' }, utm: 'instagram / bio / x' },
    { name: 'Asha R', phone: '9876500001', submittedAt: D('2026-12-14T10:30') }, // same woman, asked twice
    { name: 'Bina', phone: '+919876500002', submittedAt: D('2026-12-14T11:00'), heard: 'doctor', heardDetail: 'Dr Rao' },
    { name: 'Chitra', phone: '+919876500003', submittedAt: D('2026-12-01T11:00') },
  ],
  inquiries: [], guides: [{ name: 'Devi', email: 'devi@example.test', phone: '', submittedAt: D('2026-12-14T12:00') }],
  manual: [{ name: 'Esha', phone: '+919876500005', email: '', at: D('2026-12-14T12:30'), source: 'linkedin', sourceHow: 'manual' }],
  checkins: [{ name: 'Asha', phone: '+919876500001', submittedAt: D('2026-12-14T13:00') }],
  orders: [
    { id: 'o1', name: 'Asha', phone: '+919876500001', email: 'asha@example.test', planId: 'consult', amount: 100000, status: 'paid', createdAt: D('2026-12-14T14:00'), paidAt: D('2026-12-14T14:05'), utm: 'instagram / bio / x', desk: { bookedAt: D('2026-12-14T15:00'), servedAt: D('2026-12-15T10:00') } },
    { id: 'o2', name: 'Devi', phone: '+919876500004', email: 'devi@example.test', planId: 'root-plate-review', amount: 49900, status: 'paid', createdAt: D('2026-12-14T15:00'), paidAt: D('2026-12-14T15:02'), auto: { review3: D('2026-12-18T10:00') } },
    { id: 'o3', name: 'Bina', phone: '+919876500002', email: 'bina@example.test', planId: 'consult', amount: 100000, status: 'created', createdAt: D('2026-12-14T16:00') },
    { id: 'o4', name: 'Test', phone: '+919876500009', email: 't@example.test', planId: 'owner-test', amount: 100, status: 'paid', createdAt: D('2026-12-14T16:00'), paidAt: D('2026-12-14T16:01'), test: true },
  ],
};
const people = L.buildPeople(data);
ok(people.length === 5, 'six names become five women: Asha twice (phone variants), Devi joined by email to her order, test left out', people.map((p) => p.name));
const by = Object.fromEntries(people.map((p) => [p.name, p]));
ok(by.Asha && by.Asha.email === 'asha@example.test' && by.Asha.source === 'instagram', 'Asha: one woman, email learnt from her order, source Instagram');
ok(by.Bina.source === 'doctor' && by.Bina.how === 'self' && by.Bina.heard === 'doctor', 'Bina: source is what she said (doctor)');
ok(by.Devi.phone === '+919876500004' && by.Devi.stage.guide && by.Devi.stage.paid, 'Devi: the guide download and the paid review are one woman (matched on email)');
ok(by.Esha.source === 'linkedin', 'Esha: a lead logged by hand keeps its source');
const win = L.funnel(people, ist('2026-12-14T00:00'), ist('2026-12-15T00:00'));
const fr = Object.fromEntries(win.rows.map((r) => [r.source, r]));
ok(win.total.question === 3 && fr.instagram.question === 1 && fr.doctor.question === 1 && fr.linkedin.question === 1, 'today: 3 women asked (Asha once, not twice; Chitra was earlier; Devi only took the guide)', win.total);
ok(fr.instagram.checkin === 1 && fr.instagram.started === 1 && fr.instagram.booked === 1 && fr.instagram.paid === 1 && fr.instagram.revenue === 100000, 'Instagram today: asked, checked in, started, booked, paid 1,000', fr.instagram);
ok(fr.direct.paid === 1 && fr.direct.revenue === 49900 && fr.direct.guide === 1, 'Devi (no source) is direct: guide and a paid review');
ok(fr.doctor.started === 1 && fr.doctor.paid === 0, 'Bina started a booking and has not paid');
ok(win.total.paid === 2 && win.total.revenue === 149900, 'total paid 2 women, 1,499 (the test payment is not counted)', win.total);
ok(win.heard.length === 1 && win.heard[0].key === 'doctor' && win.heard[0].n === 1, 'what women said: one doctor');
const nextDay = L.funnel(people, ist('2026-12-15T00:00'), ist('2026-12-16T00:00'));
ok(nextDay.total.served === 1 && nextDay.total.question === 0 && nextDay.total.fresh === 0, 'the next day: one consult held, nobody new');
const later = L.funnel(people, ist('2026-12-18T00:00'), ist('2026-12-19T00:00'));
ok(later.total.asked === 1 && later.total.revenue === 0, 'a review request sent later counts on its own day');
const none = L.funnel(people, ist('2026-11-01T00:00'), ist('2026-11-02T00:00'));
ok(none.rows.length === 0 && none.total.question === 0, 'an empty window gives empty rows, not a crash');
ok(L.buildPeople({}).length === 0 && L.funnel([], 0, 1).total.paid === 0, 'no data at all is fine');

// ---- 6. reply statistics ----
const base = ist('2026-12-14T10:00');
const rows = [
  { kind: 'question', source: 'instagram', atMs: base, startMs: base, repliedMs: base + 30 * 60e3, due: base + 2 * H, breach: base + 10 * H },
  { kind: 'question', source: 'instagram', atMs: base, startMs: base, repliedMs: base + 5 * H, due: base + 2 * H, breach: base + 10 * H },
  { kind: 'question', source: 'direct', atMs: base, startMs: base, repliedMs: 0, due: base + 2 * H, breach: base + 10 * H },
  { kind: 'checkin', source: 'direct', atMs: base - 90 * 864e5, startMs: base - 90 * 864e5, repliedMs: 0, due: base - 90 * 864e5 + 2 * H, breach: null },
];
const st = L.replyStats(rows, base - 864e5, base + 864e5, ist('2026-12-14T19:00'), L.workConfig({}));
ok(st.n === 3 && st.replied === 2 && st.onTime === 1 && st.waiting === 1 && st.overdue === 1, 'three rows in the window: 2 replied, 1 on time, 1 still waiting and overdue', st);
ok(st.medianWorkMin === 30 && st.p90WorkMin === 300, 'median 30 working minutes, 90th percentile 300', st);
ok(st.brokenPromise === 0, 'the promise (one working day) is not yet broken at 19:00 the same day', st);
const st2 = L.replyStats(rows, base - 864e5, base + 864e5, ist('2026-12-16T12:00'), L.workConfig({}));
ok(st2.brokenPromise === 1, 'two days on, the unanswered row has broken the promise', st2);
ok(st.bySource.instagram.n === 2 && st.bySource.instagram.onTime === 1 && st.bySource.direct.replied === 0, 'by source: Instagram 2 asked, 1 on time', st.bySource);
ok(L.replyStats([], 0, 1, 5, cfg).n === 0 && L.replyStats([], 0, 1, 5, cfg).medianWorkMin === null, 'no rows gives no median');

// ---- 7. phone rule matches the website forms ----
ok(L.normalisePhone('98765 00001') === '+919876500001' && L.normalisePhone('+44 7700 900123') === '+447700900123' && L.normalisePhone('12345') === null && L.normalisePhone('0091 98765 00001') === '+919876500001', 'phone numbers are normalised like the forms do');

// ---- 8. found by the independent review (14 Dec): hostile values and shared addresses ----
const real = (s) => typeof s === 'string' && Object.prototype.hasOwnProperty.call(L.CHANNELS, s);
for (const key of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf', 'prototype']) {
  const x = L.cleanAttr({ attr: { s: key, m: key }, heard: key, heardDetail: key });
  ok(real(L.resolveSource(x).source), `a tag named "${key}" becomes a real source, never an inherited object`, L.resolveSource(x));
  ok(real(L.sourceOf({ source: key, attr: x.attr, heard: x.heard }).source), `a saved record whose source says "${key}" is worked out again`);
}
{
  const T0 = '2026-12-14T05:00:00.000Z';
  const hostile = ['instagram', 'constructor', '__proto__', 'toString'].map((s, i) => ({ name: 'W' + i, phone: '98765009' + (10 + i), submittedAt: T0, ...L.cleanAttr({ attr: { s } }) }));
  let fn; try { fn = L.funnel(L.buildPeople({ intake: hostile }), 0, Date.now() + 1e9); } catch (e) { fn = e; }
  ok(!(fn instanceof Error) && fn.rows.every((r) => typeof r.label === 'string' && real(r.source)), 'the funnel survives hostile tags: every row has a real source and a text name', String(fn));
  let h; try { h = L.cleanAttr({ attr: { s: { toString: 1 }, m: [1], c: { a: 1 }, lp: { toString: 1 } }, heard: { toString: 1 }, heardDetail: { toString: 1 }, utm: { source: { toString: 1 } } }); } catch (e) { h = e; }
  ok(!(h instanceof Error) && h.attr.s === '' && h.attr.lp === '' && h.heard === '' && h.heardDetail === '', 'objects and arrays where text is expected are read as empty and never throw', String(h));
  let h2; try { h2 = L.cleanAttr({ attr: [1, 2], utm: 5 }); } catch (e) { h2 = e; }
  ok(!(h2 instanceof Error), 'an array for attr and a number for utm are tolerated');
  ok(L.sourceOf({ utm: 'instagram / cpc' }).source === 'ads-meta' && L.sourceOf({ utm: 'referral / doctor' }).source === 'doctor' && L.sourceOf({ utm: 'youtube / ep02-long' }).source === 'youtube', 'older two-part tags read as source / medium, so a paid medium or a doctor referral is not lost');
  ok(L.cleanAttr({ attr: { lp: '//evil.example' } }).attr.lp === '' && L.cleanAttr({ attr: { lp: '/pcos.html' } }).attr.lp === '/pcos.html', 'a landing page is one slash and a path, never //host');
  // two women who share one family address stay two women, and a guide from that address belongs to neither
  const fam = L.buildPeople({
    checkins: [{ name: 'Anita', phone: '9876500001', email: 'family@example.test', submittedAt: T0 }],
    orders: [{ id: 'f1', name: 'Bhavna', phone: '9876500002', email: 'Family@example.test', status: 'paid', createdAt: T0, paidAt: T0, amount: 100 }],
    guides: [{ email: 'family@example.test', submittedAt: T0 }],
  });
  const fa = fam.find((p) => p.name === 'Anita'), fb = fam.find((p) => p.name === 'Bhavna');
  ok(fam.length === 3 && fa && fb && fa.phone === '+919876500001' && fb.phone === '+919876500002' && !fa.stage.paid && fb.stage.paid && !fb.stage.checkin, 'women who share a family email stay separate, each with her own phone and steps', fam.map((p) => p.name + '|' + p.phone));
  const solo = L.buildPeople({ checkins: [{ name: 'Chitra', phone: '9876500003', email: 'c@example.test', submittedAt: T0 }], guides: [{ email: 'c@example.test', submittedAt: T0 }, { email: 'C@example.test', submittedAt: T0 }] });
  ok(solo.length === 1 && solo[0].stage.guide.length === 2, 'guide downloads from the one address she used are hers', solo);
  ok(L.buildPeople({ guides: [{ email: 'x@example.test', submittedAt: T0 }, { email: 'X@example.test', submittedAt: T0 }] }).length === 1, 'the same address with no phone anywhere is one person');
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
