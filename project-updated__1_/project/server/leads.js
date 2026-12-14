'use strict';
/* Lead to client (14 Dec 2026): where each woman came from, how long she waited for a reply, how far she went.
   Pure functions only (no files, no network, no clock unless one is passed in), so they can be tested on their own:
   website-build/qa-harness/leads-unit.js. server/index.js feeds them the saved lists and decides what to send.
   Nothing in this file sends anything or stores anything. */

// ---- The closed list of sources. The SOP (website-build/LEAD-TO-CLIENT.md) uses exactly these words. ----
const CHANNELS = {
  instagram: 'Instagram',
  youtube: 'YouTube',
  linkedin: 'LinkedIn',
  facebook: 'Facebook',
  whatsapp: 'WhatsApp',
  search: 'Search (Google, Bing)',
  maps: 'Google Maps or Business Profile',
  ai: 'AI assistant',
  doctor: 'Doctor or clinic',
  friend: 'Friend, family or another client',
  event: 'Workshop, talk or event',
  email: 'Email or newsletter',
  'ads-meta': 'Paid ad (Instagram, Facebook)',
  'ads-google': 'Paid ad (Google, YouTube)',
  direct: 'Direct or unknown',
  other: 'Other',
};
// What a woman can pick herself in "How did you hear about us?" (the values of the select).
const HEARD = ['instagram', 'youtube', 'linkedin', 'facebook', 'whatsapp', 'search', 'maps', 'ai', 'doctor', 'friend', 'event', 'other'];

// A visitor controls what is looked up, so a lookup must never reach inherited keys ("constructor", "__proto__", "toString").
const own = (obj, key) => (typeof key === 'string' && Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined);
// Only text and finite numbers are read from a request. Anything else (an object, an array, a value with its own toString) counts as empty.
const str = (v) => (typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');

const UTM_SOURCE = {
  instagram: 'instagram', ig: 'instagram', insta: 'instagram',
  youtube: 'youtube', yt: 'youtube', youtu: 'youtube', 'youtube-en': 'youtube', 'youtube-te': 'youtube',
  linkedin: 'linkedin', li: 'linkedin', lnkd: 'linkedin',
  facebook: 'facebook', fb: 'facebook', meta: 'facebook',
  whatsapp: 'whatsapp', wa: 'whatsapp', wavesflo: 'whatsapp',
  google: 'search', bing: 'search', duckduckgo: 'search', ecosia: 'search', search: 'search', organic: 'search',
  gbp: 'maps', gmb: 'maps', maps: 'maps', 'google-maps': 'maps', googlemaps: 'maps', 'business-profile': 'maps', 'google-business': 'maps',
  chatgpt: 'ai', openai: 'ai', perplexity: 'ai', claude: 'ai', gemini: 'ai', copilot: 'ai', ai: 'ai',
  doctor: 'doctor', dr: 'doctor', gynae: 'doctor', gynaecologist: 'doctor', clinic: 'doctor', 'referral-doctor': 'doctor',
  friend: 'friend', family: 'friend', client: 'friend', 'referral-client': 'friend', 'word-of-mouth': 'friend',
  event: 'event', workshop: 'event', talk: 'event', stall: 'event', iitb: 'event',
  email: 'email', newsletter: 'email', zoho: 'email', campaigns: 'email', mail: 'email',
};
const PAID_MEDIUM = /^(paid|cpc|ppc|ads?|paid-social|paidsocial|display|sponsored|boost|boosted)$/;

// ---- Cleaning what the browser sends (never trust it: short, lower case, plain characters) ----
const tag = (v, n = 60) => str(v).toLowerCase().replace(/[^a-z0-9._ -]/g, '').trim().replace(/\s+/g, '-').slice(0, n);
const plain = (v, n) => str(v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);

// Older pages send one string, "source / medium / campaign" (empty parts left out, so with two parts the second is the medium), or an object {source, medium, campaign}.
function parseUtm(utm) {
  if (utm && typeof utm === 'object' && !Array.isArray(utm)) return { s: tag(utm.source), m: tag(utm.medium), c: tag(utm.campaign) };
  const parts = str(utm).split(' / ').map((x) => tag(x)).filter(Boolean);
  return { s: parts[0] || '', m: parts[1] || '', c: parts[2] || '' };
}

// body: a request body that may carry attr {s,m,c,t,lp,gc,fb} (new pages), utm (older pages), heard, heardDetail.
function cleanAttr(body) {
  const b = body || {};
  const a = b.attr && typeof b.attr === 'object' && !Array.isArray(b.attr) ? b.attr : {};
  let s = tag(a.s), m = tag(a.m), c = tag(a.c);
  if (!s && !m && !c) ({ s, m, c } = parseUtm(b.utm));
  const lp = /^\/(?!\/)[A-Za-z0-9._~\/%-]{0,118}$/.test(str(a.lp)) ? str(a.lp) : '';
  const attr = { s, m, c, t: tag(a.t, 80), lp, gc: a.gc ? 1 : 0, fb: a.fb ? 1 : 0 };
  const rawHeard = tag(b.heard);
  const heard = rawHeard ? (HEARD.includes(rawHeard) ? rawHeard : 'other') : '';
  return { attr, utm: [s, m, c].filter(Boolean).join(' / '), heard, heardDetail: heard ? plain(b.heardDetail, 80) : '' };
}

function channelFromUtm(s, m) {
  if (!s && !m) return '';
  const base = s === 'referral' ? (/doctor|^dr$|gynae|clinic/.test(m) ? 'doctor' : 'friend') : own(UTM_SOURCE, s);
  if (PAID_MEDIUM.test(m)) {
    if (base === 'search' || base === 'youtube' || s === 'googleads') return 'ads-google';
    if (base === 'instagram' || base === 'facebook') return 'ads-meta';
    return 'other';
  }
  return base || 'other';
}

// One source per record. A tagged link is the strongest sign; then what she told us; then a Google or Facebook click id; else direct.
// x: { attr, heard, heardDetail, utm } (the cleaned values, or a saved record, which has the same fields).
// Returns { source, how: 'link' | 'self' | 'click' | 'direct', detail }.
function resolveSource(x) {
  const r = x || {};
  const a = r.attr && typeof r.attr === 'object' && !Array.isArray(r.attr) ? r.attr : { ...parseUtm(r.utm), gc: 0, fb: 0, t: '' };
  const fromLink = channelFromUtm(str(a.s), str(a.m));
  const heard = HEARD.includes(r.heard) ? r.heard : '';
  if (fromLink && fromLink !== 'other') return { source: fromLink, how: 'link', detail: [a.m, a.c, a.t].filter(Boolean).join(' / ') };
  if (a.gc) return { source: 'ads-google', how: 'click', detail: 'Google click id' };
  if (heard) return { source: heard, how: 'self', detail: plain(r.heardDetail, 80) };
  if (fromLink) return { source: 'other', how: 'link', detail: [a.s, a.m, a.c].filter(Boolean).join(' / ') };
  if (a.fb) return { source: 'facebook', how: 'click', detail: 'Facebook click id (Instagram or Facebook)' };
  return { source: 'direct', how: 'direct', detail: '' };
}
// A saved record keeps the source it was given; an older record is worked out again from what it holds.
function sourceOf(rec) {
  const r = rec || {};
  if (own(CHANNELS, r.source) !== undefined) return { source: r.source, how: str(r.sourceHow), detail: str(r.sourceDetail) };
  return resolveSource(r);
}

// ---- The same phone rule as the website forms: Indian mobiles may be typed bare; numbers from abroad need a country code ----
function normalisePhone(raw) {
  const s = String(raw || '').trim();
  let d = s.replace(/\D/g, '');
  if (/^[6-9]\d{9}$/.test(d)) return '+91' + d;
  if (/^(91|0)[6-9]\d{9}$/.test(d)) return '+91' + d.slice(-10);
  if (s.startsWith('00')) d = d.slice(2);
  if ((s.startsWith('+') || s.startsWith('00') || d.length >= 11) && d.length >= 8 && d.length <= 15) return '+' + d;
  return null;
}

// ---- Working time, India time (no daylight saving). The reply targets count only working hours. ----
const IST_MS = 5.5 * 3600e3, DAY = 864e5, MIN = 60e3;
const istMidnight = (ms) => { const d = new Date(ms + IST_MS); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - IST_MS; };

// env: WORK_HOURS="9-19" (India time, may be "8.5-18.5"), WORK_DAYS="1-6" (0 is Sunday; "1-6" is Monday to Saturday, "0-6" every day).
function workConfig(env) {
  const e = env || {};
  let start = 9, end = 19, days = [1, 2, 3, 4, 5, 6];
  const h = /^\s*(\d{1,2}(?:\.\d+)?)\s*-\s*(\d{1,2}(?:\.\d+)?)\s*$/.exec(e.WORK_HOURS || '');
  if (h && Number(h[1]) < Number(h[2]) && Number(h[2]) <= 24) { start = Number(h[1]); end = Number(h[2]); }
  const d = /^\s*([0-6])\s*-\s*([0-6])\s*$/.exec(e.WORK_DAYS || '');
  if (d) { const a = Number(d[1]), b = Number(d[2]); days = []; for (let i = a; ; i = (i + 1) % 7) { days.push(i); if (i === b) break; } }
  return { start, end, days };
}
function workWindow(dayMidnight, cfg) {
  if (!cfg.days.includes(new Date(dayMidnight + IST_MS).getUTCDay())) return null;
  return [dayMidnight + cfg.start * 3600e3, dayMidnight + cfg.end * 3600e3];
}
// The moment `work` milliseconds of working time after `from` (a message that arrives out of hours starts at the next opening).
function addWorkMs(from, work, cfg) {
  let day = istMidnight(from), left = work;
  for (let i = 0; i < 400; i++, day += DAY) {
    const w = workWindow(day, cfg);
    if (!w) continue;
    const s = Math.max(w[0], from);
    if (w[1] <= s) continue;
    if (left <= w[1] - s) return s + left;
    left -= w[1] - s;
  }
  return from + work;
}
// Working time between two moments.
function workMsBetween(a, b, cfg) {
  if (!(b > a)) return 0;
  let total = 0, day = istMidnight(a);
  for (let i = 0; i < 400 && day < b; i++, day += DAY) {
    const w = workWindow(day, cfg);
    if (!w) continue;
    const s = Math.max(w[0], a), e = Math.min(w[1], b);
    if (e > s) total += e - s;
  }
  return total;
}

// env: REPLY_TARGET_MIN (2 working hours), UNFINISHED_TARGET_MIN, PAID_TARGET_MIN, BOOK_TARGET_MIN (a paid consult needs a time), REPLY_BREACH_MIN (the promise on the site: one working day).
function targets(env) {
  const e = env || {};
  const n = (v, d) => (Number(v) > 0 ? Number(v) : d);
  return { reply: n(e.REPLY_TARGET_MIN, 120), unfinished: n(e.UNFINISHED_TARGET_MIN, 60), paid: n(e.PAID_TARGET_MIN, 120), book: n(e.BOOK_TARGET_MIN, 600), breach: n(e.REPLY_BREACH_MIN, 600) };
}
// When a first human reply is due, and when the one-working-day promise is broken. startMs: when her clock starts.
function dueFor(kind, startMs, cfg, tg) {
  const due = addWorkMs(startMs, (kind === 'unfinished' ? tg.unfinished : kind === 'paid' ? tg.paid : tg.reply) * MIN, cfg);
  const breach = kind === 'unfinished' ? null : addWorkMs(startMs, tg.breach * MIN, cfg);
  return { due, breach };
}

// ---- One record per woman: saved records are joined on her phone number, then her email ----
// data: { intake, inquiries, checkins, guides, manual, orders } (arrays of saved records). Test orders are left out.
function buildPeople(data) {
  const d = data || {};
  const ev = [];
  const add = (kind, at, x, extra) => {
    const t = Date.parse(at);
    if (!Number.isFinite(t)) return;
    const phone = normalisePhone(x.phone), email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(x.email || '').trim()) ? String(x.email).trim().toLowerCase() : '';
    ev.push({ kind, t, name: String(x.name || '').trim(), phone: phone || '', email, src: sourceOf(x), heard: HEARD.includes(x.heard) ? x.heard : '', ...(extra || {}) });
  };
  for (const x of d.intake || []) add('question', x.submittedAt, x);
  for (const x of d.inquiries || []) add('question', x.submittedAt, x);
  for (const x of d.manual || []) add('question', x.at || x.submittedAt, x);
  for (const x of d.checkins || []) add('checkin', x.submittedAt, x);
  for (const x of d.guides || []) add('guide', x.submittedAt, x);
  for (const o of d.orders || []) {
    if (o.test) continue;
    add('started', o.createdAt, o);
    if (o.status === 'paid' && o.paidAt) add('paid', o.paidAt, o, { amount: Number(o.amount) || 0 });
    const k = o.desk || {};
    for (const [kind, key] of [['booked', 'bookedAt'], ['served', 'servedAt'], ['noshow', 'noShowAt'], ['reviewed', 'reviewedAt'], ['testimonial', 'testimonialAt']]) if (k[key]) add(kind, k[key], o);
    if (o.auto && o.auto.review3) add('asked', o.auto.review3, o);
  }
  // Who is who. The same WhatsApp number is the same woman. A record with only an email (a guide download, a contact message) joins the
  // woman who used that email, but only if exactly one woman did: two women who share a family address are never merged into one row.
  const parent = ev.map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const join = (a, b) => { const x = find(a), y = find(b); if (x !== y) parent[x] = y; };
  const byPhone = new Map();
  ev.forEach((e, i) => { if (!e.phone) return; if (byPhone.has(e.phone)) join(i, byPhone.get(e.phone)); else byPhone.set(e.phone, i); });
  const usedBy = new Map(); // email -> the women (phone groups) who used it
  ev.forEach((e, i) => { if (e.phone && e.email) { if (!usedBy.has(e.email)) usedBy.set(e.email, new Set()); usedBy.get(e.email).add(find(i)); } });
  const loose = new Map(); // email-only records no single woman owns: the same address is one person among themselves
  ev.forEach((e, i) => {
    if (e.phone || !e.email) return;
    const women = usedBy.get(e.email);
    if (women && women.size === 1) join(i, [...women][0]);
    else if (loose.has(e.email)) join(i, loose.get(e.email));
    else loose.set(e.email, i);
  });
  const groups = new Map();
  ev.forEach((e, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(e); });
  const people = [];
  for (const list of groups.values()) {
    list.sort((a, b) => a.t - b.t);
    const known = list.find((e) => e.src.source !== 'direct' && ['question', 'checkin', 'guide', 'started', 'paid'].includes(e.kind));
    const first = known || list[0];
    const named = [...list].reverse().find((e) => e.name);
    const heardEv = list.find((e) => e.heard);
    const stage = {}, revenue = [];
    for (const e of list) {
      (stage[e.kind] = stage[e.kind] || []).push(e.t);
      if (e.kind === 'paid') revenue.push({ t: e.t, amount: e.amount });
    }
    people.push({
      name: named ? named.name : '', phone: (list.find((e) => e.phone) || {}).phone || '', email: (list.find((e) => e.email) || {}).email || '',
      firstAt: list[0].t, source: first.src.source, how: first.src.how, detail: first.src.detail, heard: heardEv ? heardEv.heard : '', heardAt: heardEv ? heardEv.t : 0, stage, revenue,
    });
  }
  return people.sort((a, b) => a.firstAt - b.firstAt);
}

const STAGES = ['question', 'checkin', 'guide', 'started', 'booked', 'paid', 'served', 'noshow', 'asked', 'reviewed', 'testimonial'];
// Women who first reached us in [from, to), and how many of them did each step in that time, by source. A woman counts once per step.
function funnel(people, from, to) {
  const rows = new Map();
  const row = (key) => { if (!rows.has(key)) rows.set(key, { source: key, label: own(CHANNELS, key) || str(key), fresh: 0, revenue: 0, ...Object.fromEntries(STAGES.map((s) => [s, 0])) }); return rows.get(key); };
  const inWin = (t) => t >= from && t < to;
  const heard = {};
  for (const p of people) {
    const touched = Object.values(p.stage).some((ts) => ts.some(inWin));
    if (!touched) continue;
    const r = row(p.source);
    if (inWin(p.firstAt)) r.fresh++;
    for (const s of STAGES) if ((p.stage[s] || []).some(inWin)) r[s]++;
    for (const x of p.revenue) if (inWin(x.t)) r.revenue += x.amount;
    if (p.heard && inWin(p.heardAt)) heard[p.heard] = (heard[p.heard] || 0) + 1;
  }
  const list = [...rows.values()].sort((a, b) => b.paid - a.paid || b.question - a.question || b.fresh - a.fresh || a.label.localeCompare(b.label));
  const total = { source: 'total', label: 'All women', fresh: 0, revenue: 0, ...Object.fromEntries(STAGES.map((s) => [s, 0])) };
  for (const r of list) for (const k of Object.keys(total)) if (typeof total[k] === 'number') total[k] += r[k];
  return { from, to, rows: list, total, heard: Object.entries(heard).sort((a, b) => b[1] - a[1]).map(([key, n]) => ({ key, label: own(CHANNELS, key) || str(key), n })) };
}

// ---- How fast women got a first human reply ----
// rows: [{ kind, source, atMs, startMs, repliedMs (or 0), due, breach }]. A row counts in [from, to) by the moment she wrote.
function replyStats(rows, from, to, now, cfg) {
  const list = rows.filter((r) => r.atMs >= from && r.atMs < to);
  const replied = list.filter((r) => r.repliedMs);
  const mins = replied.map((r) => workMsBetween(r.startMs, r.repliedMs, cfg) / MIN).sort((a, b) => a - b);
  const pick = (q) => (mins.length ? Math.round(mins[Math.min(mins.length - 1, Math.ceil(q * mins.length) - 1)]) : null);
  const bySource = {};
  for (const r of list) {
    const b = (bySource[r.source] = bySource[r.source] || { n: 0, replied: 0, onTime: 0 });
    b.n++;
    if (r.repliedMs) { b.replied++; if (r.repliedMs <= r.due) b.onTime++; }
  }
  return {
    n: list.length, replied: replied.length, onTime: replied.filter((r) => r.repliedMs <= r.due).length,
    waiting: list.length - replied.length, overdue: list.filter((r) => !r.repliedMs && now > r.due).length,
    brokenPromise: list.filter((r) => r.breach && (r.repliedMs ? r.repliedMs > r.breach : now > r.breach)).length,
    medianWorkMin: pick(0.5), p90WorkMin: pick(0.9), bySource,
  };
}

module.exports = {
  CHANNELS, HEARD, cleanAttr, resolveSource, sourceOf, channelFromUtm, normalisePhone,
  workConfig, addWorkMs, workMsBetween, targets, dueFor, buildPeople, funnel, replyStats, STAGES,
};
