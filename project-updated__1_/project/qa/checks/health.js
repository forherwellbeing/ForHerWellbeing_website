'use strict';
// Health: /api/health?strict=1 must answer 200 (it answers 503 when the site, payments or the receipt sender are not set up),
// and the switches that are on today must stay on. Read-only: GET requests only.
const { clip } = require('../lib/report');

const HALF_HOUR = 30 * 60 * 1000;

module.exports = async function health(ctx) {
  const { rep, expect } = ctx;
  rep.section('Health: /api/health?strict=1');
  const r = await ctx.page('/api/health?strict=1');
  rep.ok(r.status === 200, '/api/health?strict=1 answers 200', `${r.status || r.error} ${clip(r.text, 160)}`);
  const h = r.json || {};
  rep.ok(r.json !== null && /json/i.test(r.headers.get('content-type') || ''), 'the health answer is JSON');
  rep.ok(/no-store/i.test(r.headers.get('cache-control') || ''), 'the health answer is never cached (Cache-Control: no-store)', r.headers.get('cache-control'));

  const off = expect.healthMustBeTrue.filter((k) => h[k] !== true);
  rep.ok(off.length === 0, `these switches are on: ${expect.healthMustBeTrue.join(', ')}`, `off or missing: ${off.join(', ')}`);
  const on = expect.healthMustBeFalse.filter((k) => h[k] !== false);
  rep.ok(on.length === 0, `these stay off: ${expect.healthMustBeFalse.join(', ')}`, `on or missing: ${on.join(', ')}`);

  // The server switches itself to the founding prices at the stated moment. Close to that moment either answer is fine.
  const rise = Date.parse(expect.priceRiseAt);
  if (ctx.kind === 'live' && Math.abs(Date.now() - rise) < HALF_HOUR) rep.warn('within 30 minutes of the price rise: the pricing mode is not compared now');
  else rep.ok(h.pricing === ctx.pricing, `pricing mode is "${ctx.pricing}" now`, `the server says "${h.pricing}"`);

  // The email allowance guard (18 Dec 2026): alert emails are paused for the rest of the day to keep the free plan's last emails for payments. Not a fault, but the owner should know.
  if (h.emailAlertsPaused === true) rep.warn('alert emails are paused right now to keep the rest of the day\'s email allowance for payments (receipts and payment alerts still go out; the owner page has the numbers)');
  if (h.emailFailures24h > 0) rep.warn(`${h.emailFailures24h} email(s) failed to send in the last 24 hours (see the owner page: a customer may be missing a receipt)`);

  // Do Razorpay and Resend ACCEPT the keys? (14 Dec 2026: both keys were set and both were refused for days; "set" was all the old check saw.)
  // false = refused: red. null = the provider did not answer or the check is off: a warning, an outage is not a bad key. Missing = the live site is still
  // on code from before this check (a deploy takes about two minutes, and a code-only push is not seen by the drift check): a warning too. The local run
  // (money.js) requires the fields strictly, so a refactor that drops them cannot reach the live site unnoticed.
  for (const [field, label] of [['razorpayAccepted', "Razorpay accepts the site's keys"], ['emailKeyAccepted', "the email service accepts the site's key"]]) {
    const v = h[field];
    if (v === true || v === false) rep.ok(v === true, label, `the health page says ${field} = false`);
    else rep.warn(`${label}: not confirmed (${field} is ${v === undefined ? 'missing: the live site may still be on older code' : 'null: a provider did not answer, or the check is switched off'})`);
  }
  // The real site takes real money: it must hold Razorpay LIVE keys. The local copy and the self-test run on stand-ins with a test Key ID, so only the real site is held to it.
  if (ctx.real) {
    if (h.razorpayMode === undefined) rep.warn('the live site does not report its Razorpay mode yet (it may still be on older code)');
    else rep.ok(h.razorpayMode === expect.razorpayMode, `the live site uses Razorpay ${String(expect.razorpayMode).toUpperCase()} keys (the Key ID starts rzp_${expect.razorpayMode}_)`, `the health page says razorpayMode = ${h.razorpayMode}`);
  }

  // Which Node runs the live site (22 since 14 Dec). Only the version string is read.
  if (ctx.real) {
    const d = await ctx.page('/api/health?diag=1');
    const node = d.json && d.json.diag && d.json.diag.node;
    if (node && !/^v22\./.test(node)) rep.warn(`the live site runs Node ${node}, not 22`);
    else if (!node) rep.warn('the live site did not report its Node version');
  }
  if (r.ms > 5000) rep.warn(`the health answer took ${r.ms} ms`);
};
