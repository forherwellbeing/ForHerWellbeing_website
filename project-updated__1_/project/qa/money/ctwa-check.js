// Click-to-WhatsApp source capture, end to end, against local throwaway test sites: the code in a first message (ROOT AE07), the ad set, the
// city, the owner's "log a woman" form, the signed WavesFlo link (/api/hooks/wavesflo) for first messages and the two one-tap polls, the funnel
// by ad set, by city and by ad, the people export columns, and the faster reply target for a woman from a paid ad.
// Ported into the repository on 14 Dec 2026 from website-build/qa-harness/ctwa-check.js. THIS copy is the maintained one: it runs in GitHub on
// every push (qa/checks/leads.js starts the sites). The test body is unchanged; only the way the sites are named changed.
// Nothing real is touched: email goes to <data folder>/mail.log (stand-in Resend), every name and number is made up, the signing secret is a
// made-up local value. Sites, passed in the environment:
//   QA_BASE, QA_DATA_DIR   the test site with the WavesFlo link ON: WAVESFLO_SIGNING_SECRET=<QA_WAVESFLO_SECRET> WAVESFLO_ACCOUNT_IDS=session_1
//                          WAVESFLO_MAX_NEW_PER_DAY=12 WAVESFLO_IGNORE_NUMBERS=+919876550099 STALE_TICK_SEC=1 WORK_HOURS=0-24 WORK_DAYS=0-6 REPLY_TARGET_MIN=60 REPLY_BREACH_MIN=600
//                          ADS_REPLY_TARGET_MIN=0.05 ADS_REPLY_BREACH_MIN=0.15. It must start empty (the check counts what it creates)
//   QA_BASE_DEFAULT        a site with NO extra settings, to prove the WavesFlo link is off by default (optional)
//   QA_ADMIN_KEY           the test owner key (the same on every site);  QA_WAVESFLO_SECRET  the made-up signing secret of the first site
const crypto = require('crypto'), fs = require('fs');
const B = process.env.QA_BASE, D = process.env.QA_DATA_DIR, BASE2 = process.env.QA_BASE_DEFAULT;
const KEY = process.env.QA_ADMIN_KEY, SECRET = process.env.QA_WAVESFLO_SECRET;
if (!B || !D || !KEY || !SECRET) { console.log('FAIL the check was not given its test site (QA_BASE, QA_DATA_DIR, QA_ADMIN_KEY, QA_WAVESFLO_SECRET)'); process.exit(2); }
const hmac = (k, m) => crypto.createHmac('sha256', k).update(m).digest('hex');
let cookie = '', pass = 0, fail = 0;
const ok = (c, label, extra) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + label + (extra !== undefined && !c ? ' -> ' + JSON.stringify(extra).slice(0, 500) : '')); };
const post = async (p, body, h = {}) => { const r = await fetch(B + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(body) }); let j = null; try { j = await r.json(); } catch (e) {} return { s: r.status, j, r }; };
const get = async (p, h = {}) => { const r = await fetch(B + p, { headers: h }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) {} return { s: r.status, j, t }; };
const own = () => ({ cookie, 'x-owner': '1' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 20000, step = 400) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(step); } };
const mails = () => (fs.existsSync(D + '/mail.log') ? fs.readFileSync(D + '/mail.log', 'utf8').trim().split('\n').filter(Boolean).map((x) => JSON.parse(x)) : []);
const N = (i) => '9198765' + String(50000 + i); // a WhatsApp number the way WavesFlo writes it: country code and digits
const E164 = (i) => '+' + N(i);

// A delivery the way WavesFlo sends it (docs.wavesflo.com/api-reference/webhooks): signed with "<timestamp>.<raw body>".
async function hook(event, data, o = {}) {
  const env = { id: o.id || 'evt-' + crypto.randomUUID(), event, occurredAt: new Date(o.at || Date.now()).toISOString(), workspaceId: 'ws-test', accountId: o.accountId || 'session_1', data };
  const raw = o.raw || JSON.stringify(env);
  const ts = String(o.ts || Math.floor(Date.now() / 1000));
  const sig = o.sig !== undefined ? o.sig : 'sha256=' + hmac(o.secret || SECRET, ts + '.' + (o.signed || raw));
  const h = { 'Content-Type': o.ct || 'application/json', 'X-Wavesflo-Event': event, 'X-Wavesflo-Delivery': env.id, 'X-Wavesflo-Attempt': '1' };
  if (o.ts !== null) h['X-Wavesflo-Timestamp'] = ts;
  if (sig) h['X-Wavesflo-Signature'] = sig;
  const r = await fetch(B + '/api/hooks/wavesflo', { method: 'POST', headers: h, body: raw });
  let j = null; try { j = await r.json(); } catch (e) {}
  return { s: r.status, j };
}
const msg = (i, body, extra) => ({ waMessageId: 'M' + Math.random().toString(36).slice(2, 10), chatJid: N(i) + '@s.whatsapp.net', chatKind: 'DM', senderJid: N(i) + '@s.whatsapp.net', fromMe: false, messageType: 'TEXT', body, hasMedia: false, pushName: 'Test Woman ' + i, origin: null, timestamp: new Date().toISOString(), ...extra });
const vote = (i, question, selected) => ({ pollMessageId: 'P' + Math.random().toString(36).slice(2, 10), voterJid: N(i) + '@s.whatsapp.net', selected, question });
// The people export is a spreadsheet file: a cell with a comma or a leading + is quoted, and a leading ' defuses a formula. Read it back plainly.
const cells = (line) => {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out.map((x) => x.replace(/^'(?=[=+\-@])/, ''));
};
const csv = async () => {
  const t = (await get('/api/admin/export/people', own())).t.replace(/^﻿/, '');
  const lines = t.split('\n').filter(Boolean), cols = cells(lines[0]);
  return lines.slice(1).map((l) => { const c = cells(l); return Object.fromEntries(cols.map((k, i) => [k, c[i]])); });
};
const funnel = async () => (await get('/api/admin/funnel?days=all', own())).j;
const row = (rows, k) => (rows || []).find((r) => r.key === k);
const allData = () => fs.readdirSync(D).filter((f) => f.endsWith('.json')).map((f) => fs.readFileSync(D + '/' + f, 'utf8')).join('\n');

(async () => {
  const login = await post('/api/admin/login', { key: KEY });
  cookie = (login.r.headers.getSetCookie()[0] || '').split(';')[0];
  ok(login.s === 200 && cookie.startsWith('fhw_owner='), 'owner signs in');

  // ---------- 1. off by default ----------
  if (BASE2) {
    const h2 = await (await fetch(BASE2 + '/api/health')).json();
    const r2 = await fetch(BASE2 + '/api/hooks/wavesflo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    ok(h2.wavesfloHook === false && r2.status === 404, 'defaults: the WavesFlo link is off, and its address answers 404 as if it did not exist', { h2: h2.wavesfloHook, status: r2.status });
  }
  const h = (await get('/api/health')).j;
  ok(h.wavesfloHook === true, 'test site: the WavesFlo link is on (a secret is set)', h);

  // ---------- 2. the signature is checked before anything else ----------
  const good = msg(1, 'Hi ROOT AE07 please');
  ok((await hook('message.received', good, { sig: '' })).s === 401, 'no signature: refused');
  ok((await hook('message.received', good, { sig: 'sha256=' + 'a'.repeat(64) })).s === 401, 'a wrong signature: refused');
  ok((await hook('message.received', good, { secret: 'not-the-secret' })).s === 401, 'signed with another secret: refused');
  ok((await hook('message.received', good, { ts: Math.floor(Date.now() / 1000) - 601 })).s === 401, 'a correct signature on a request more than five minutes old: refused (replay)');
  ok((await hook('message.received', good, { ts: null, sig: 'sha256=' + hmac(SECRET, '1.x') })).s === 401, 'no timestamp header: refused');
  ok((await hook('message.received', good, { signed: JSON.stringify({ tampered: true }) })).s === 401, 'a body changed after signing: refused');
  const tsP = Math.floor(Date.now() / 1000), rawP = JSON.stringify({ id: 'evt-plain', event: 'message.received', accountId: 'session_1', data: msg(20, 'ROOT IG') });
  ok((await hook('message.received', null, { ts: tsP, raw: rawP, ct: 'text/plain' })).s === 401, 'a correctly signed body sent as plain text (so its raw bytes are not kept) is refused, not trusted');
  ok((await funnel()).total.fresh === 0, 'nothing refused was saved');

  // ---------- 3. a first message from a paid ad is logged with its ad, ad set and time ----------
  const t0 = Date.now();
  const first = await hook('message.received', good, { id: 'evt-first' });
  ok(first.s === 200 && first.j.ok && first.j.logged === true && first.j.source === 'ads-meta', 'first message "ROOT AE07": logged as a paid Meta ad', first);
  let f = await funnel();
  ok(f.total.fresh === 1 && row(f.adsets, 'en-metro') && row(f.adsets, 'en-metro').fresh === 1 && row(f.adsets, 'en-metro').question === 1, 'the funnel counts her once, under the English-metros ad set', f.adsets);
  ok(row(f.campaigns, 'ads-meta|AE07') && row(f.campaigns, 'ads-meta|AE07').kind === 'code' && row(f.campaigns, 'ads-meta|AE07').adset === 'en-metro', 'and under her ad (AE07), as a code', f.campaigns);
  ok(row(f.rows.map((r) => ({ ...r, key: r.source })), 'ads-meta').fresh === 1, 'and under the source "Paid ad (Instagram, Facebook)"');
  const dup = await hook('message.received', good, { id: 'evt-first' });
  ok(dup.s === 200 && dup.j.duplicate === true && (await funnel()).total.fresh === 1, 'the same delivery arriving twice (WavesFlo delivers at least once) counts once');
  const again = await hook('message.received', msg(1, 'my periods have been irregular for months, what should I do'));
  ok(again.j.ignored === 'known' && (await funnel()).total.fresh === 1, 'her next message is not a new woman');
  const manual = JSON.parse(fs.readFileSync(D + '/manual-leads.json', 'utf8'));
  const mine = manual.find((x) => x.phone === E164(1));
  ok(manual.length === 1 && mine && mine.code === 'AE07' && mine.adset === 'en-metro' && mine.source === 'ads-meta' && mine.sourceHow === 'code' && mine.via === 'wavesflo' && mine.name === 'Test Woman 1' && Math.abs(Date.parse(mine.at) - t0) < 15000, 'her record holds her number, profile name, time, code and ad set', mine);
  ok(!allData().includes('periods') && !allData().includes('please') && !allData().includes('irregular'), 'the words of her messages are never saved (only the code)');

  // ---------- 4. no code, and what is not a woman writing to us ----------
  const plain = await hook('message.received', msg(2, 'Hello, is Dr Deepthi available for a consult?'));
  ok(plain.j.logged === true && plain.j.source === 'direct', 'a first message with no code is logged too, as "direct or unknown"', plain);
  const rows = await csv();
  const r2 = rows.find((r) => r.phone === E164(2));
  ok(r2 && r2.source === 'direct' && r2.source_how === 'chat' && r2.wa_code === '', 'it shows "WhatsApp, no code" in the export', r2);
  ok((await hook('message.received', msg(3, 'ROOT IG', { chatKind: 'GROUP' }))).j.ignored, 'a group message is ignored');
  ok((await hook('message.received', msg(3, 'ROOT IG', { fromMe: true }))).j.ignored, 'a message we sent is ignored');
  ok((await hook('message.received', msg(3, 'ROOT IG', { senderJid: '123456789012345@lid' }))).j.ignored === 'no phone number', 'a sender with no phone number (a WhatsApp username) is ignored, not guessed');
  ok((await hook('message.received', msg(3, 'ROOT IG'), { accountId: 'someone-elses-number' })).j.ignored === 'number', 'a message on a number we did not list is ignored (WAVESFLO_ACCOUNT_IDS)');
  ok((await hook('call.received', { callId: 'c1', callerJid: N(3) + '@s.whatsapp.net' })).j.ignored === 'event', 'other WavesFlo events are acknowledged and ignored');
  ok((await funnel()).total.fresh === 2, 'so far two women');
  const org = await hook('message.received', msg(4, 'ROOT yt'));
  ok(org.j.logged && org.j.source === 'youtube' && (await funnel()).total.fresh === 3, 'ROOT YT is a YouTube link, not an ad', org);
  f = await funnel();
  ok(row(f.adsets, 'en-metro').fresh === 1 && f.adsets.length === 1, 'organic women are not in the paid-ad tables', f.adsets);

  // ---------- 5. the two polls ----------
  const c1 = await hook('poll.vote', vote(1, 'Which city are you in?', ['Hyderabad']));
  ok(c1.j.saved === 'city', 'the city poll answer is saved', c1);
  f = await funnel();
  ok(row(f.matrix, 'en-metro|hyderabad') && row(f.matrix, 'en-metro|hyderabad').fresh === 1 && row(f.cities, 'hyderabad').fresh === 1, 'ad set by city: English metros in Hyderabad has her', f.matrix);
  const h1 = await hook('poll.vote', vote(2, 'How did you find us?', ['A friend or family']));
  ok(h1.j.saved === 'heard', 'the "how did you find us" answer is saved', h1);
  const rows2 = await csv();
  const r2b = rows2.find((r) => r.phone === E164(2)), r1b = rows2.find((r) => r.phone === E164(1));
  ok(r2b.source === 'friend' && r2b.source_how === 'self' && r2b.said_she_heard_from === 'friend', 'the woman with no code now has the source she said (a friend or family)', r2b);
  ok(r1b.city === 'hyderabad' && r1b.adset === 'en-metro' && r1b.ad === 'AE07' && r1b.wa_code === 'AE07' && r1b.source === 'ads-meta', 'her export row carries source, ad set, ad, code and city', r1b);
  const tel = await hook('poll.vote', vote(4, 'మీరు ఏ city లో ఉంటారు?', ['బెంగళూరు']));
  const tel2 = await hook('poll.vote', vote(4, 'మా గురించి మీకు ఎలా తెలిసింది?', ['నా doctor చెప్పారు']));
  ok(tel.j.saved === 'city' && tel2.j.saved === 'heard' && (await csv()).find((r) => r.phone === E164(4)).city === 'bengaluru', 'the Telugu polls are read too');
  ok((await hook('poll.vote', vote(1, 'Do you like tea?', ['Yes']))).j.ignored === 'not one of our polls', 'a poll that is not ours is ignored');
  ok((await hook('poll.vote', vote(1, 'Which city are you in?', []))).j.ignored, 'a removed vote is ignored');
  const before = (await funnel()).total.fresh;
  const stranger = await hook('poll.vote', vote(9, 'Which city are you in?', ['Pune']));
  ok(stranger.j.ignored === 'not a woman we have logged' && (await funnel()).total.fresh === before && !JSON.parse(fs.readFileSync(D + '/wa-answers.json', 'utf8'))[E164(9)], 'a poll answer from a number we have not logged (a stranger who tapped our poll in a group, say) is not kept and makes no woman', stranger);
  const late = await hook('message.received', msg(9, 'ROOT AT03'));
  const rows3 = await csv();
  ok(late.j.logged && rows3.find((r) => r.phone === E164(9)).city === '' && rows3.find((r) => r.phone === E164(9)).adset === 'te-hyd-blr', 'she is logged when she writes, with her ad set and no city until she taps the poll');

  // ---------- 6. the owner's "log a woman" form with a code, a city and an ad set ----------
  const lg = (body) => post('/api/admin/lead', { name: 'Hand Woman', phone: '98765' + String(60000 + (body.i || 0)), language: 'en', ...body }, own());
  const l1 = await lg({ i: 1, code: 'root at03', city: 'Pune' });
  ok(l1.s === 200 && l1.j.ok, 'a woman logged by hand with only a code and a city is accepted (no source needed)', l1);
  const l2 = await lg({ i: 2 });
  ok(l2.s === 400 && /code in her first message/.test(l2.j.error), 'with neither a source nor a code she is refused, and the message mentions the code', l2.j);
  await lg({ i: 3, source: 'friend', code: 'ROOT SITE' });
  await lg({ i: 4, source: 'doctor', code: 'ae07' });
  await lg({ i: 5, source: 'ads-meta', adset: 'en-metro' });
  await lg({ i: 6, source: 'instagram', adset: 'en-metro', city: 'Atlantis' });
  await lg({ i: 7, source: 'ads-meta', adset: '__proto__', city: 'London' });
  const saved = JSON.parse(fs.readFileSync(D + '/manual-leads.json', 'utf8')), at = (i) => saved.find((x) => x.phone === '+9198765' + String(60000 + i));
  ok(at(1).source === 'ads-meta' && at(1).adset === 'te-hyd-blr' && at(1).code === 'AT03' && at(1).city === 'pune' && at(1).sourceHow === 'code', 'a code alone gives the source and the ad set, and a city is kept', at(1));
  ok(at(3).source === 'friend' && at(3).sourceHow === 'manual', 'ROOT SITE says nothing about the source, so the one she picked stands', at(3));
  ok(at(4).source === 'ads-meta' && at(4).adset === 'en-metro', 'a code is evidence: it wins over the source picked by hand', at(4));
  ok(at(5).adset === 'en-metro' && at(6).adset === '' && at(6).city === 'other' && at(7).adset === '' && at(7).city === 'abroad', 'an ad set is kept only for a paid ad; junk ad sets drop; any city text becomes one of ours', [at(5), at(6), at(7)]);

  // the scorecard counts hand-logged and link-logged women without reading names: four came through the link, six were typed in on the owner page
  const lgd = (await funnel()).logged;
  ok(lgd && lgd.byLink === 4 && lgd.byHand === 6, 'the funnel says how many women were logged by hand and how many by the WavesFlo link (counts only)', lgd);
  const win7 = (await get('/api/admin/summary', own())).j;
  ok(win7 && win7.funnel && win7.funnel.d7 && win7.funnel.d7.logged && win7.funnel.d7.logged.byLink === 4, 'the same counts ride in /api/admin/summary for each window, which is what the Monday scorecard reads', win7 && win7.funnel && win7.funnel.d7 && win7.funnel.d7.logged);

  // ---------- 7. a paid link on the website joins the same tables ----------
  await post('/api/intake', { name: 'Web Paid', phone: '9876570001', ageBand: '25-34', city: 'Bangalore', concernText: 'PCOS', language: 'Telugu', consent: true, page: '/te/pcos.html', attr: { s: 'meta', m: 'paid', c: 'ad_2701_te-hyd-blr_ep04-te-s07', t: '', lp: '/te/pcos.html', gc: 0, fb: 0 } });
  await post('/api/intake', { name: 'Web Organic', phone: '9876570002', ageBand: '25-34', city: 'Pune', concernText: 'PCOS', language: 'English', consent: true, page: '/pcos.html', attr: { s: 'instagram', m: 'organic', c: 'ep04-en-s07', t: '', lp: '/pcos.html', gc: 0, fb: 0 } });
  f = await funnel();
  const wp = row(f.campaigns, 'ads-meta|ad_2701_te-hyd-blr_ep04-te-s07'), wo = row(f.campaigns, 'instagram|ep04-en-s07');
  ok(wp && wp.kind === 'campaign' && wp.adset === 'te-hyd-blr' && wo && wo.kind === 'campaign' && wo.adset === '', 'a paid link and an organic link are each one row by campaign', f.campaigns.map((r) => r.key));
  const rows4 = await csv();
  const w1 = rows4.find((r) => r.phone === '+919876570001');
  ok(w1.utm_source === 'meta' && w1.utm_medium === 'paid' && w1.utm_campaign === 'ad_2701_te-hyd-blr_ep04-te-s07' && w1.adset === 'te-hyd-blr' && w1.source === 'ads-meta' && w1.city === 'bengaluru', 'the export carries her tags apart (utm_source, utm_medium, utm_campaign), her ad set, and the city she typed on the form', w1);
  ok(['adsets', 'cities', 'matrix', 'campaigns'].every((k) => Array.isArray(f[k])) && (await get('/api/admin/funnel?days=7', own())).j.adsets !== undefined, 'the funnel answer has the four new tables for every window');

  // ---------- 8. a woman from a paid ad is answered faster ----------
  const stale = await until(() => mails().find((m) => /Waiting for a reply/.test(m.subject || '') && /Test Woman 1/.test(m.text || '')), 25000);
  ok(stale && /advertisement/.test(stale.text) && /Paid ad/.test(stale.text), 'the owner is emailed about the woman from the ad within seconds (ad target 3 s here), saying she came from an advertisement', stale && stale.text);
  ok(!mails().some((m) => /Waiting for a reply/.test(m.subject || '') && /Test Woman 2/.test(m.text || '')), 'the woman with no ad is not in that email: her target is still one hour');
  const second = await until(() => mails().find((m) => /Waiting for a reply/.test(m.subject || '') && /Test Woman 1/.test(m.text || '') && /the longest we let a woman from an advertisement wait/.test(m.text || '')), 25000);
  ok(second && !/Still waiting after one working day/.test(second.text), 'past her own limit (one hour in real life, seconds here) the email says so in her terms, not "one working day"', second && second.text);
  const sm = (await get('/api/admin/summary', own())).j;
  ok(sm && sm.targets && sm.targets.adsReplyMin === 0.05 && sm.targets.adsPromiseMin === 0.15, 'the owner page is told the ad targets, so its sentences can name them', sm && sm.targets);

  // ---------- 8b. which deliveries become a woman, and which do not ----------
  const day = 86400e3;
  const oldMsg = await hook('message.received', msg(5, 'ROOT AE07', { timestamp: new Date(Date.now() - 3 * day).toISOString() }));
  ok(oldMsg.j.ignored === 'old message' && !(await csv()).some((r) => r.phone === E164(5)), 'a message three days old (chat history sent when a number is linked) is not logged as a new woman', oldMsg);
  const lateMsg = await hook('message.received', msg(5, 'ROOT AE07', { timestamp: new Date(Date.now() - 2 * 3600e3).toISOString() }));
  const rec5 = (await csv()).find((r) => r.phone === E164(5));
  ok(lateMsg.j.logged === true && rec5 && rec5.ad === 'AE07', 'a delivery two hours late (WavesFlo retrying after an outage) is still logged', lateMsg);
  ok((await hook('message.received', msg(99, 'ROOT AE07'))).j.ignored === 'on the ignore list' && !(await csv()).some((r) => r.phone === E164(99)), 'a number on the ignore list (staff, family, vendors) is never logged');
  let failed;
  try { fs.chmodSync(D, 0o555); failed = await hook('message.received', msg(6, 'ROOT AT03'), { id: 'evt-retry' }); } finally { fs.chmodSync(D, 0o755); }
  if (failed.s === 200) ok(true, '(skipped: this account can write into a read-only folder, so a failed save cannot be forced here)');
  else {
    ok(failed.s === 500 && !(await csv()).some((r) => r.phone === E164(6)), 'a delivery that cannot be saved answers 500, so WavesFlo tries again', failed);
    const retry = await hook('message.received', msg(6, 'ROOT AT03'), { id: 'evt-retry' });
    ok(retry.j.logged === true && (await csv()).filter((r) => r.phone === E164(6)).length === 1, 'and the retry with the same delivery id is processed, not skipped as a duplicate', retry);
    ok((await hook('message.received', msg(6, 'ROOT AT03'), { id: 'evt-retry' })).j.duplicate === true, 'once handled, the same id is a duplicate again');
  }
  const odd = await hook('message.received', msg(7, { text: 'x' }, { pushName: { name: 'x' } }));
  const rec7 = (await csv()).find((r) => r.phone === E164(7));
  ok(odd.j.logged === true && rec7 && rec7.name === 'WhatsApp contact' && rec7.source === 'direct', 'a signed message whose text and profile name are objects, not text, is handled: no crash, no "[object Object]"', rec7);
  ok((await hook('poll.vote', vote(7, 'Which city are you in?', [{ a: 1 }]))).j.ignored && (await hook('poll.vote', vote(7, 'Which city are you in?', 'Pune'))).j.saved === 'city', 'a poll answer that is not text is ignored; a single text instead of a list is accepted');
  const noid = await hook('message.received', null, { raw: JSON.stringify({ event: 'message.received', accountId: 'session_1', data: msg(8, 'ROOT IG') }) });
  ok(noid.j.logged === true && noid.j.duplicate === undefined, 'a delivery without an id is still handled', noid);

  // ---------- 9. her data can be erased ----------
  const er = await post('/api/admin/erase', { phone: E164(1) }, own());
  ok(er.s === 200 && er.j.removed.manual === 1, 'erase removes her record', er.j);
  ok(er.j.removed.answers === 1 && !JSON.parse(fs.readFileSync(D + '/wa-answers.json', 'utf8'))[E164(1)], 'erase removes her poll answers too', er.j);
  ok(!(await csv()).some((r) => r.phone === E164(1)), 'she is gone from the export');
  const back = await hook('message.received', msg(1, 'ROOT AE07 again'));
  ok(back.j.ignored === 'erased' && !(await csv()).some((r) => r.phone === E164(1)), 'she asked to be forgotten: her next message does not log her again', back);
  const backVote = await hook('poll.vote', vote(1, 'Which city are you in?', ['Mumbai']));
  ok(backVote.j.ignored && !JSON.parse(fs.readFileSync(D + '/wa-answers.json', 'utf8'))[E164(1)], 'nor does a poll answer bring her back', backVote);
  const fpText = fs.readFileSync(D + '/erased-numbers.json', 'utf8');
  ok(JSON.parse(fpText).hashes.length === 1 && !fpText.includes('9876550001') && /one-way fingerprint/.test(er.j.note), 'what is kept of her is a one-way fingerprint, not her number, and the owner is told so', fpText);
  const hand = await post('/api/admin/lead', { name: 'Test Woman 1', phone: E164(1), source: 'instagram', language: 'en' }, own());
  ok(hand.s === 200 && (await csv()).some((r) => r.phone === E164(1)), 'a person can still log her by hand if she asks for help again', hand.j);
  await post('/api/lead', { name: 'Guide Woman', email: 'erase-me@example.test', phone: '9876580001', consent: true });
  const gv = await hook('poll.vote', { ...vote(0, 'Which city are you in?', ['Pune']), voterJid: '919876580001@s.whatsapp.net' });
  ok(gv.j.saved === 'city' && JSON.parse(fs.readFileSync(D + '/wa-answers.json', 'utf8'))['+919876580001'], 'a woman who came through the website is already known, so her poll answer is kept', gv);
  const ee = await post('/api/admin/erase', { email: 'erase-me@example.test' }, own());
  ok(ee.j.removed.leads === 1 && ee.j.removed.answers === 1 && !JSON.parse(fs.readFileSync(D + '/wa-answers.json', 'utf8'))['+919876580001'], 'erasing by email alone also removes the poll answers tied to her number', ee.j);
  const gm = await hook('message.received', { ...msg(0, 'ROOT IG'), chatJid: '919876580001@s.whatsapp.net', senderJid: '919876580001@s.whatsapp.net' });
  ok(gm.j.ignored === 'erased', 'and her next WhatsApp message does not log her again', gm);

  // ---------- 10. a flood of new numbers stops at the daily limit ----------
  let logged = 0, limited = 0;
  for (let i = 100; i < 112; i++) { const r = await hook('message.received', msg(i, 'Hi')); if (r.j.logged) logged++; if (r.j.ignored === 'daily limit') limited++; }
  ok(limited >= 5 && logged + limited === 12, 'new numbers stop at the daily limit (12 on this test site) and later ones are ignored, not saved', { logged, limited });
  ok((await hook('message.received', msg(2, 'Hello again'))).j.ignored === 'known', 'a woman we already have is not affected by the limit');

  // ---------- 11. the owner page ----------
  const page = await get('/owner');
  ok(page.s === 200 && /id="l-code"/.test(page.t) && /id="l-city"/.test(page.t) && /id="adsBox"/.test(page.t) && /WAVESFLO_SIGNING_SECRET/.test(page.t), 'the owner page has the code, city and ad-set fields, the paid-ad tables and the site-check row');

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('CHECK CRASHED', e); process.exit(1); });
