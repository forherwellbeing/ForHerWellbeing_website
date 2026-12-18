'use strict';
// The email allowance guard (18 Dec 2026): keeps the last part of the day's free email allowance for payments.
//
// Why: the site sends its email through Resend. The free plan allows 100 emails a day and 3,000 a month, and Resend's day ends at midnight UTC
// (05:30 India time). Every lead alert, receipt and owner alert shares that one allowance. A rush after a reel, or a stranger posting the forms
// again and again, could use it all up, and then the receipt for a woman who has just paid, and the "payment received" alert, would not go out.
// Nothing else the site sends matters as much as those two.
//
// So every email has a priority:
//   "payment"  receipts, "payment received", a payment that could not be matched to an order, the morning summary, the owner's test email and
//              the notice about this guard. Never held back. They are counted, so the guard knows how much is left.
//   all others lead alerts (Ask us, check-in), "started booking, did not pay", "waiting for a reply", guide and contact emails. They go while
//              the day's count is below (limit minus reserve). After that they are held back: not sent, counted, and the owner is told once.
//              Nothing is lost with them: the woman's details are saved before any email is tried, and they show on the owner page and in
//              the morning summary. An alert the site tries again later (started booking, waiting for a reply, the timed notes) is not
//              dropped at all: it waits for the allowance to come back, and no try is used up.
//
// Settings (hosting environment, both optional):
//   EMAIL_DAILY_LIMIT           100 by default (the free plan). 0, off, none or unlimited switches the guard off: a paid plan has no daily limit.
//   EMAIL_RESERVED_FOR_PAYMENTS 30 by default: the last 30 of the 100 are for payments only (about 15 payments, two emails each).
// If Resend itself answers "daily quota exceeded" (or "monthly"), the guard believes it and holds the other emails until the allowance is back;
// the first email Resend accepts again clears that. The count is kept in a small file so a restart does not forget it. It can only count what
// this site sends: emails sent from the Resend dashboard or by another tool on the same account are not seen, which is part of why a reserve is kept.
//
// Pure logic: the clock and the file are handed in, so the tests (qa/checks/emailguard.js) can move time and damage the file.

const DAY_MS = 24 * 60 * 60 * 1000;
const utcDay = (t) => new Date(t).toISOString().slice(0, 10); // Resend's day: it ends at midnight UTC
const nextMidnight = (t) => Date.parse(utcDay(t)) + DAY_MS;
const count = (v) => (Number.isInteger(v) && v >= 0 && v <= 1e6 ? v : 0);

// EMAIL_DAILY_LIMIT: unset, empty or not a number = 100 (the free plan, so a typo leaves the guard ON). 0, off, none, unlimited = off.
function limitFrom(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  if (/^(off|none|unlimited|no)$/.test(s)) return 0;
  const n = Number(s);
  return s !== '' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : 100;
}
// EMAIL_RESERVED_FOR_PAYMENTS: unset, empty or not a number = 30.
function reserveFrom(v) {
  const s = String(v == null ? '' : v).trim();
  const n = Number(s);
  return s !== '' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : 30;
}
// Which allowance Resend says is used up, from the text of its 429 answer (its error names: daily_quota_exceeded, monthly_quota_exceeded).
// A "rate_limit_exceeded" (too many a second) is not an allowance and must not pause anything.
function quotaKind(body) {
  const s = String(body || '');
  return /daily_quota_exceeded/.test(s) ? 'daily' : /monthly_quota_exceeded/.test(s) ? 'monthly' : null;
}

// What the saved file may hold. Anything odd is ignored (a damaged file must never stop the site or the mail).
function clean(raw, today) {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const b = r.block && typeof r.block === 'object' ? r.block : null;
  const p = r.prev && typeof r.prev === 'object' && typeof r.prev.day === 'string' ? r.prev : null;
  return {
    day: typeof r.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.day) ? r.day : today,
    sent: count(r.sent), held: count(r.held), waiting: r.waiting === true, noticed: r.noticed === true,
    block: b && (b.kind === 'daily' || b.kind === 'monthly') && Number.isFinite(b.until) ? { kind: b.kind, until: b.until } : null,
    prev: p ? { day: p.day, sent: count(p.sent), held: count(p.held) } : null,
  };
}

function create(opts) {
  const o = opts || {};
  const now = o.now || Date.now;
  const limit = Number.isFinite(o.limit) ? Math.max(0, Math.floor(o.limit)) : 100;
  const on = limit > 0;
  // The reserve can never swallow the whole allowance: at least one alert email a day may always go.
  const reserve = on ? Math.max(0, Math.min(Number.isFinite(o.reserve) ? Math.floor(o.reserve) : 30, limit - 1)) : 0;
  const alertLimit = on ? limit - reserve : Infinity;
  let raw = null;
  try { raw = o.load ? o.load() : null; } catch (e) { /* a file that cannot be read starts the day clean */ }
  let st = clean(raw, utcDay(now()));
  let inflight = 0; // emails being sent right now: they count against the allowance before they finish, so a burst cannot overshoot
  const persist = () => { try { if (o.save) o.save(st); } catch (e) { /* the count is a safeguard: a full disk must not stop an email */ } };

  // A new UTC day starts from zero. A "daily" pause ends with the day; the day just finished is kept for the morning summary.
  function roll() {
    const t = now(), today = utcDay(t);
    if (st.day === today) return;
    st = { day: today, sent: 0, held: 0, waiting: false, noticed: false, block: st.block && st.block.until > t ? st.block : null, prev: { day: st.day, sent: st.sent, held: st.held } };
    persist();
  }
  const blocked = () => Boolean(st.block && st.block.until > now());
  const alertsOpen = () => !on || (st.sent + inflight < alertLimit && !blocked());

  // Before sending. Returns a slot (give it back to done()), or null: this email is held back. payment: never held. retry: the caller will
  // try again later, so a held email is not counted as dropped (the notice flag "waiting" is set instead).
  function take(payment, retry) {
    if (!on) return { counted: false };
    roll();
    if (!payment && !alertsOpen()) {
      if (retry) st.waiting = true; else st.held += 1;
      persist();
      return null;
    }
    inflight += 1;
    return { counted: true };
  }
  // After sending. result: { ok: true } when Resend accepted it; { ok: false, quota: 'daily' | 'monthly' } when Resend said the allowance is used up;
  // { ok: false } for any other failure (a failed send does not use any allowance).
  function done(slot, result) {
    if (!slot || !slot.counted) return;
    inflight = Math.max(0, inflight - 1);
    roll();
    const r = result || {};
    if (r.ok) { st.sent += 1; st.block = null; }
    else if (r.quota === 'daily') st.block = { kind: 'daily', until: nextMidnight(now()) };
    else if (r.quota === 'monthly') st.block = { kind: 'monthly', until: now() + DAY_MS }; // asked again after a day: Resend's month need not start on the 1st
    persist();
  }
  // For a caller that has something to send LATER (an alert it will try again): true means do not send now.
  function wait() {
    if (!on) return false;
    roll();
    if (alertsOpen()) return false;
    if (!st.waiting) { st.waiting = true; persist(); }
    return true;
  }
  // True once a day, the first time an email was held back or is waiting: the moment to tell the owner.
  function noticeDue() {
    if (!on) return false;
    roll();
    if ((st.held > 0 || st.waiting) && !st.noticed) { st.noticed = true; persist(); return true; }
    return false;
  }
  function state() {
    roll();
    return {
      on, limit: on ? limit : 0, reserve, alertLimit: on ? alertLimit : 0,
      day: st.day, sent: st.sent, held: st.held, waiting: st.waiting, inflight,
      alertsPaused: on && !alertsOpen(), blockedBy: on && blocked() ? st.block.kind : null,
      prev: on && st.prev && st.prev.day === utcDay(now() - DAY_MS) ? { ...st.prev } : null, // yesterday only, for the morning summary
      resetsAt: new Date(nextMidnight(now())).toISOString(),
    };
  }
  return { take, done, wait, noticeDue, state };
}

module.exports = { create, limitFrom, reserveFrom, quotaKind, clean, utcDay };
