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

// ---- 9. click-to-WhatsApp ads: the code in her first message, the ad set, the city, the poll answers (14 Dec, evening) ----
{
  const T1 = '2026-12-14T05:00:00.000Z';
  // the code in a first message: ROOT first, then a platform token or an ad token (A + ad-set letter + two digits)
  ok(L.codeFromMessage('ROOT IG') === 'IG' && L.codeFromMessage('root ae07') === 'AE07' && L.codeFromMessage('Hi, ROOT-AT03 please') === 'AT03' && L.codeFromMessage('ROOT AE 07') === 'AE07', 'the code is read from a first message in any case, with a space or hyphen', [L.codeFromMessage('ROOT IG'), L.codeFromMessage('root ae07')]);
  ok(['ROOT', 'root cause', 'ROOT IGNORE', 'call me at 07 pm', 'AE07', 'ROOT A07', 'ROOT XX', ''].every((t) => L.codeFromMessage(t) === ''), 'no code from ROOT alone, ordinary words, a bare token, or a sentence with "at 07"');
  ok(L.codeFromMessage({ toString: 1 }) === '' && L.codeFromMessage(null) === '' && L.cleanCode({ a: 1 }) === '' && L.codeInfo({ toString: 1 }) === null && L.codeInfo('constructor') === null && L.codeInfo('__proto__') === null, 'hostile or empty input gives no code and no error');
  ok(L.cleanCode('ae07') === 'AE07' && L.cleanCode(' ROOT AE07 ') === 'AE07' && L.cleanCode('site') === 'SITE' && L.cleanCode('hello') === '' && L.cleanCode('ROOT') === '', 'a code typed on the owner page is tidied (bare token, with ROOT, or junk)');
  const a7 = L.codeInfo('AE07'), t3 = L.codeInfo('at03'), z5 = L.codeInfo('AZ05');
  ok(a7.source === 'ads-meta' && a7.adset === 'en-metro' && a7.ad === 'AE07' && t3.adset === 'te-hyd-blr' && t3.ad === 'AT03', 'AE is the English-metros ad set, AT the Telugu one, and the token is the ad', [a7, t3]);
  ok(z5.source === 'ads-meta' && z5.adset === '' && z5.ad === 'AZ05', 'an ad token with a letter we do not know is still a Meta ad, with no ad set yet');
  ok(L.codeInfo('IG').source === 'instagram' && L.codeInfo('YT').source === 'youtube' && L.codeInfo('FB').source === 'facebook' && L.codeInfo('LI').source === 'linkedin' && L.codeInfo('WC').source === 'whatsapp' && L.codeInfo('SITE').source === 'direct' && L.codeInfo('IG').ad === '', 'platform tokens map to the sources (SITE says only "from our site")');
  // a code counts like a tagged link; a tagged link still wins; SITE tells nothing so her own answer is used
  ok(L.resolveSource({ code: 'AE07' }).source === 'ads-meta' && L.resolveSource({ code: 'AE07' }).how === 'code' && L.resolveSource({ code: 'IG' }).source === 'instagram', 'a record with a first-message code gets its source from the code');
  ok(L.resolveSource({ code: 'AE07', attr: { s: 'youtube', m: 'video' } }).source === 'youtube' && L.resolveSource({ code: 'SITE', heard: 'friend' }).source === 'friend', 'a tagged link beats a code, and ROOT SITE falls back to what she said');
  // a paid campaign string carries the ad set and the video
  const c1 = L.adFromCampaign('ad_2701_en-metro_ep04-en-s07'), c2 = L.adFromCampaign('ad_2701_te-hyd-blr_car-t01');
  ok(c1 && c1.adset === 'en-metro' && c1.video === 'ep04-en-s07' && c1.yymm === '2701' && c2.adset === 'te-hyd-blr' && c2.video === 'car-t01', 'ad_<yymm>_<adset>_<video_id> is read', [c1, c2]);
  ok(L.adFromCampaign('ep04-en-long') === null && L.adFromCampaign('ad_27_en_x') === null && L.adFromCampaign('rootplate_dec26') === null && L.adFromCampaign({ a: 1 }) === null, 'other campaign names are not paid-campaign names');
  const web = L.sourceOf({ ...L.cleanAttr({ attr: { s: 'meta', m: 'paid', c: 'ad_2701_te-hyd-blr_ep04-te-s07' } }) });
  ok(web.source === 'ads-meta', 'utm_source=meta with utm_medium=paid is a Meta ad', web);
  const ai = (rec) => L.adInfo(rec, L.sourceOf(rec));
  ok(ai({ ...L.cleanAttr({ attr: { s: 'meta', m: 'paid', c: 'ad_2701_te-hyd-blr_ep04-te-s07' } }) }).adset === 'te-hyd-blr' && ai({ ...L.cleanAttr({ attr: { s: 'meta', m: 'paid', c: 'ad_2701_te-hyd-blr_ep04-te-s07' } }) }).ad === 'ad_2701_te-hyd-blr_ep04-te-s07', 'a paid link gives the ad set and the whole campaign as the ad');
  ok(ai({ code: 'AT03' }).adset === 'te-hyd-blr' && ai({ code: 'AT03' }).ad === 'AT03' && ai({ source: 'ads-meta', adset: 'en-metro' }).adset === 'en-metro' && ai({ source: 'ads-meta', adset: 'Not A Set!' }).adset === 'not-a-set' && ai({ source: 'ads-meta', adset: '__proto__' }).adset === '', 'an ad token gives the ad set; an ad set typed by hand is tidied; junk is dropped');
  ok(ai({ code: 'IG' }).adset === '' && ai({ ...L.cleanAttr({ attr: { s: 'instagram', m: 'organic', c: 'ep04-en-s07' } }) }).ad === '', 'a woman from an organic source has no ad set and no ad');
  // the city
  ok(L.cleanCity('Bangalore') === 'bengaluru' && L.cleanCity('Hyderabad, Telangana') === 'hyderabad' && L.cleanCity('secunderabad') === 'hyderabad' && L.cleanCity('Navi Mumbai') === 'mumbai' && L.cleanCity('Gurgaon') === 'delhi-ncr' && L.cleanCity('Madras') === 'chennai' && L.cleanCity('pune') === 'pune' && L.cleanCity('హైదరాబాద్') === 'hyderabad' && L.cleanCity('ఢిల్లీ NCR') === 'delhi-ncr', 'cities are read from the words a woman or a form uses, in English and Telugu');
  ok(L.cleanCity('Kurnool') === 'other' && L.cleanCity('London') === 'abroad' && L.cleanCity('Outside India') === 'abroad' && L.cleanCity('Another city in India') === 'other' && L.cleanCity('') === '' && L.cleanCity(null) === '' && L.cleanCity({ a: 1 }) === '' && L.cleanCity('hyderabad') === 'hyderabad', 'an unknown city is "other", a city abroad is "abroad", nothing stays empty');
  // the two polls
  ok(L.pollAnswer('How did you find us?', ['My doctor']).heard === 'doctor' && L.pollAnswer('How did you find us?', ['Google']).heard === 'search' && L.pollAnswer('How did you find us?', ['A friend or family']).heard === 'friend' && L.pollAnswer('How did you find us?', ['Somewhere else']).heard === 'other' && L.pollAnswer('How did you find us?', ['Instagram']).heard === 'instagram', 'the "how did you find us" poll answers map to the heard list');
  ok(L.pollAnswer('Which city are you in?', ['Delhi NCR']).city === 'delhi-ncr' && L.pollAnswer('Which city are you in?', ['Another city in India']).city === 'other' && L.pollAnswer('Which city are you in?', ['Outside India']).city === 'abroad' && L.pollAnswer('మీరు ఏ city లో ఉంటారు?', ['హైదరాబాద్']).city === 'hyderabad' && L.pollAnswer('మా గురించి మీకు ఎలా తెలిసింది?', ['నా doctor చెప్పారు']).heard === 'doctor' && L.pollAnswer('మా గురించి మీకు ఎలా తెలిసింది?', ['Friend లేదా family']).heard === 'friend', 'the city poll and the Telugu polls are read too');
  ok(L.pollAnswer('Do you like tea?', ['Yes']) === null && L.pollAnswer('Which city are you in?', []) === null && L.pollAnswer({}, {}) === null && L.pollAnswer(null, null) === null, 'any other poll, an empty vote or hostile input is ignored');

  // one record per woman, with the ad set, the ad and the city; answers only add to a woman we already have
  const manual = [
    { name: 'Ad Eng', phone: '9876510001', source: 'ads-meta', sourceHow: 'code', code: 'AE07', at: T1, city: 'hyderabad' },
    { name: 'Ad Tel', phone: '9876510002', source: 'ads-meta', sourceHow: 'code', code: 'AT03', at: T1 },
    { name: 'Insta', phone: '9876510003', source: 'instagram', sourceHow: 'code', code: 'IG', at: T1 },
    { name: 'NoCode', phone: '9876510004', source: 'direct', sourceHow: 'chat', at: T1 },
  ];
  const intake = [
    { name: 'Web Paid', phone: '9876510005', submittedAt: T1, ...L.cleanAttr({ attr: { s: 'meta', m: 'paid', c: 'ad_2701_te-hyd-blr_ep04-te-s07' } }) },
    { name: 'Org', phone: '9876510006', submittedAt: T1, ...L.cleanAttr({ attr: { s: 'instagram', m: 'organic', c: 'ep04-en-s07' } }) },
  ];
  const orders = [{ id: 'o1', name: 'Ad Eng', phone: '9876510001', status: 'paid', createdAt: T1, paidAt: T1, amount: 100000, desk: { bookedAt: T1 } }];
  const answers = { '+919876510002': { city: 'mumbai' }, '+919876510004': { heard: 'friend', heardAt: T1 }, '+919999999999': { city: 'pune', heard: 'instagram', heardAt: T1 }, __proto__: { city: 'pune' }, '+919876510003': { city: 'not a city', heard: 'nonsense' } };
  const pp = L.buildPeople({ manual, intake, orders, answers });
  const by = (n) => pp.find((p) => p.name === n);
  ok(pp.length === 6, 'an answer from a number we have no record of makes no woman', pp.map((p) => p.name));
  const ae = by('Ad Eng');
  ok(ae.source === 'ads-meta' && ae.how === 'code' && ae.adset === 'en-metro' && ae.ad === 'AE07' && ae.city === 'hyderabad' && ae.code === 'AE07' && ae.stage.paid && ae.stage.booked, 'her ad token, ad set and city stay on her one record with her payment', ae);
  ok(by('Ad Tel').adset === 'te-hyd-blr' && by('Ad Tel').city === 'mumbai', 'her city comes from the poll she tapped');
  ok(by('Insta').source === 'instagram' && by('Insta').adset === '' && by('Insta').city === '' && by('Insta').heard === '', 'an answer that is not one of ours changes nothing');
  ok(by('NoCode').source === 'friend' && by('NoCode').how === 'self' && by('NoCode').heard === 'friend', 'a woman with no code takes her source from the "how did you find us" poll');
  ok(by('Web Paid').source === 'ads-meta' && by('Web Paid').adset === 'te-hyd-blr' && by('Web Paid').ad === 'ad_2701_te-hyd-blr_ep04-te-s07' && by('Web Paid').utm.c === 'ad_2701_te-hyd-blr_ep04-te-s07' && by('Org').utm.c === 'ep04-en-s07' && by('Org').ad === '', 'the tags of a link are kept apart for the export');
  const f = L.funnel(pp, 0, Date.now() + 1e9);
  const row = (rows, k) => rows.find((r) => r.key === k);
  ok(f.adsets.length === 2 && row(f.adsets, 'en-metro').fresh === 1 && row(f.adsets, 'en-metro').paid === 1 && row(f.adsets, 'en-metro').booked === 1 && row(f.adsets, 'en-metro').revenue === 100000 && row(f.adsets, 'te-hyd-blr').fresh === 2 && row(f.adsets, 'te-hyd-blr').paid === 0, 'the funnel by ad set counts only paid-ad women (a link and a WhatsApp ad both count)', f.adsets);
  ok(row(f.cities, 'hyderabad').fresh === 1 && row(f.cities, 'mumbai').fresh === 1 && row(f.cities, 'unknown').fresh === 4 && row(f.cities, 'unknown').label === 'City not asked yet', 'the funnel by city covers every woman, with the ones not asked yet counted apart', f.cities);
  ok(f.matrix.length === 3 && row(f.matrix, 'en-metro|hyderabad').paid === 1 && row(f.matrix, 'te-hyd-blr|mumbai').fresh === 1 && row(f.matrix, 'te-hyd-blr|unknown').fresh === 1, 'ad set by city: one row for each pair', f.matrix);
  const cmp = (k) => row(f.campaigns, k);
  ok(cmp('ads-meta|AE07').kind === 'code' && cmp('ads-meta|AE07').paid === 1 && cmp('ads-meta|AT03').kind === 'code' && cmp('ads-meta|ad_2701_te-hyd-blr_ep04-te-s07').kind === 'campaign' && cmp('instagram|ep04-en-s07').kind === 'campaign' && cmp('instagram|IG').kind === 'code' && f.campaigns.length === 5, 'the funnel by ad or campaign: one row per ad token, paid campaign, organic campaign or platform code', f.campaigns.map((r) => r.key));
  ok(!f.campaigns.some((r) => /friend|direct/.test(r.source)), 'a woman with no code and no campaign is in the source table only');
  // a hostile key in the answers file or the records does not break the funnel
  let err; try { L.funnel(L.buildPeople({ manual: [{ name: 'X', phone: '9876510009', source: 'ads-meta', code: '__proto__', adset: 'constructor', city: '__proto__', at: T1 }], answers: { '+919876510009': { city: 'constructor', heard: 'constructor' } } }), 0, Date.now() + 1e9); } catch (e) { err = e; }
  ok(!err, 'hostile ad, ad set, city or answer values never crash the funnel', String(err));
}

// ---- 10. a woman from a paid ad is answered faster ----
{
  const cfg = L.workConfig({ WORK_HOURS: '0-24', WORK_DAYS: '0-6' }), tg = L.targets({}), start = ist('2026-12-14T10:00');
  const m = (ms) => ms * 60000;
  const q = L.dueFor('question', start, cfg, tg, 'ads-meta'), qo = L.dueFor('question', start, cfg, tg, 'instagram'), qn = L.dueFor('question', start, cfg, tg);
  ok(tg.adsReply === 15 && tg.adsBreach === 60 && q.due === start + m(15) && q.breach === start + m(60), 'a question from a paid ad is due in 15 working minutes and breaks the promise at 60', [tg, q]);
  ok(qo.due === start + m(120) && qo.breach === start + m(600) && qn.due === start + m(120), 'everyone else keeps 2 working hours and one working day');
  ok(L.dueFor('checkin', start, cfg, tg, 'ads-google').due === start + m(15) && L.dueFor('unfinished', start, cfg, tg, 'ads-meta').due === start + m(60) && L.dueFor('paid', start, cfg, tg, 'ads-meta').due === start + m(120), 'check-ins from paid ads are quick too; unfinished bookings and payments keep their own targets');
  const tg2 = L.targets({ ADS_REPLY_TARGET_MIN: '5', ADS_REPLY_BREACH_MIN: '30', REPLY_TARGET_MIN: 'abc' });
  ok(tg2.adsReply === 5 && tg2.adsBreach === 30 && tg2.reply === 120, 'the ad targets can be changed with ADS_REPLY_TARGET_MIN and ADS_REPLY_BREACH_MIN; a bad value falls back');
  ok(L.targetMin('question', 'ads-meta', tg) === 15 && L.targetMin('question', 'friend', tg) === 120 && L.targetMin('book', 'ads-meta', tg) === 600 && L.targetMin('unfinished', 'ads-meta', tg) === 60, 'the target in minutes for a row follows the same rule');
}

// ---- 11. after the independent review (14 Dec, evening): a code that follows the word "root" in a sentence, more ways to say where she heard of us ----
{
  ok(L.codeFromMessage('Hi, the root of my problem is PCOS. ROOT AE07') === 'AE07', 'a code is found after another "root" in the sentence ("the root of my problem ... ROOT AE07")');
  ok(L.codeFromMessage('roots ROOT IG') === 'IG' && L.codeFromMessage('root cause, root of it, ROOT yt') === 'YT' && L.codeFromMessage('ROOT of ROOT AT03') === 'AT03', 'several roots in one message: the first real code wins');
  ok(L.codeFromMessage('root cause. the root of it. rooted in stress') === '' && L.codeFromMessage('ROOT IGNORE') === '', 'ordinary words after "root" still give no code');
  const t0 = Date.now(), junk = L.codeFromMessage('root '.repeat(5000) + 'ROOT AE07');
  ok(junk === '' && Date.now() - t0 < 200, 'a hostile message of repeated "root" is read in a moment (only the first 400 characters count)', Date.now() - t0);
  const heard = (x) => (L.pollAnswer('How did you find us?', [x]) || {}).heard;
  ok(heard('WhatsApp group') === 'whatsapp' && heard('Google Maps') === 'maps' && heard('Google') === 'search' && heard('ChatGPT') === 'ai' && heard('A workshop') === 'event' && heard('Somewhere else') === 'other', 'more wordings of "how did you find us" map to our sources (Google Maps is not Google search)', ['WhatsApp group', 'Google Maps', 'Google', 'ChatGPT', 'A workshop', 'Somewhere else'].map(heard));
  ok(heard('A friend or family') === 'friend' && heard('My doctor') === 'doctor' && heard('Instagram') === 'instagram' && heard('Friend లేదా family') === 'friend' && heard('నా doctor చెప్పారు') === 'doctor', 'the poll options themselves still map as before, in English and Telugu');
  ok(L.isAdRow('question', 'ads-meta') && L.isAdRow('checkin', 'ads-google') && !L.isAdRow('paid', 'ads-meta') && !L.isAdRow('question', 'instagram') && !L.isAdRow('question', undefined) && !L.isAdRow('question', { a: 1 }), 'only a question or check-in from a paid ad is an ad row');
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
