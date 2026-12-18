'use strict';
// Test only (loaded with node -r): stand-ins for Razorpay and Resend, so the payment path can run with no real keys and no money.
// Taken from qa-harness/mock-net.js (14 Dec 2026). New: anything else that tries to leave this machine is refused and written to
// MOCK_BLOCKED_LOG, so a test run can never reach a real service by accident.
// Key check (14 Dec 2026): the site now asks each provider whether it accepts the key (a read of one Razorpay order, an empty Resend send
// request). Flag files next to MOCK_MAIL_LOG switch the answers: .rzp401 and .resend401 = key refused, .rzp503 and .resend503 = provider
// down (.rzp403 and .resend403 = a firewall answer, not a verdict; .resend403s = Resend says the key is suspended). Each such question is counted in MOCK_MAIL_LOG.probes, and an empty send request is never written to the mail log as a mail.
const fs = require('fs');
const real = globalThis.fetch;
const LOCAL = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i;
const JSON_HEADERS = { 'Content-Type': 'application/json' };
const flag = (name) => Boolean(process.env.MOCK_MAIL_LOG) && fs.existsSync(process.env.MOCK_MAIL_LOG + '.' + name);
const counted = (who) => { try { fs.appendFileSync(process.env.MOCK_MAIL_LOG + '.probes', who + '\n'); } catch (e) { /* counting only */ } };
// A request that is never answered (server safety, 18 Dec 2026): the flag file .rzp-hang does it to creating a Razorpay order, .resend-hang to sending an email.
// Like a real service that has stopped answering, it ends only when the caller gives up (its AbortSignal). If nobody gives up it answers after 30 s, so a test never hangs for good.
const hang = (opt) => new Promise((resolve, reject) => {
  const late = setTimeout(() => resolve(new Response('{"id":"order_late","amount":0,"currency":"INR"}', { status: 200, headers: JSON_HEADERS })), 30000);
  late.unref();
  const sig = opt && opt.signal;
  if (!sig) return;
  const stop = () => { clearTimeout(late); reject(sig.reason || new Error('aborted')); };
  if (sig.aborted) stop(); else sig.addEventListener('abort', stop, { once: true });
});

globalThis.fetch = async (url, opt = {}) => {
  const u = String(url && url.url ? url.url : url);
  if (u.startsWith('https://api.razorpay.com/')) {
    if (String(opt.method || 'GET').toUpperCase() === 'GET' && /\/orders\?count=1/.test(u)) {
      counted('razorpay');
      if (flag('rzp401')) return new Response('{"error":{"description":"Authentication failed","code":"BAD_REQUEST_ERROR"}}', { status: 401, headers: JSON_HEADERS });
      if (flag('rzp503')) return new Response('{"error":{"description":"Service unavailable"}}', { status: 503, headers: JSON_HEADERS });
      if (flag('rzp403')) return new Response('{"error":{"description":"Access denied"}}', { status: 403, headers: JSON_HEADERS });
      return new Response('{"entity":"collection","count":0,"items":[]}', { status: 200, headers: JSON_HEADERS });
    }
    if (flag('rzp-hang')) return hang(opt);
    if (flag('rzp-empty')) return new Response('{}', { status: 200, headers: JSON_HEADERS }); // an answer with no order in it (what a cut-off answer reads as)
    const body = JSON.parse(opt.body || '{}');
    return new Response(JSON.stringify({ id: process.env.MOCK_ORDER_ID || ('order_T' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)), amount: body.amount, currency: 'INR' }), { status: 200, headers: JSON_HEADERS });
  }
  if (u.startsWith('https://api.resend.com/')) {
    const body = JSON.parse(opt.body || '{}');
    if (!body.to && !body.subject && !body.from) { // the key check: an empty send request, never a mail
      counted('resend');
      if (flag('resend401')) return new Response('{"message":"API key is invalid","name":"validation_error","statusCode":401}', { status: 401, headers: JSON_HEADERS });
      if (flag('resend503')) return new Response('{"message":"Service unavailable"}', { status: 503, headers: JSON_HEADERS });
      if (flag('resend403s')) return new Response('{"statusCode":403,"name":"suspended_api_key","message":"This API key is suspended"}', { status: 403, headers: JSON_HEADERS });
      if (flag('resend403')) return new Response('error code: 1010', { status: 403, headers: { 'Content-Type': 'text/plain' } });
      return new Response('{"statusCode":422,"name":"missing_required_field","message":"Missing `from` field."}', { status: 422, headers: JSON_HEADERS });
    }
    if (flag('resend-hang')) return hang(opt);
    // The email allowance (18 Dec 2026): flag files make Resend answer a real send with a 429 and its own error names. .quota-daily = daily_quota_exceeded,
    // .quota-monthly = monthly_quota_exceeded, .rate-limit = rate_limit_exceeded (too many a second: NOT an allowance). Every refused try is written to
    // MOCK_MAIL_LOG.refused and never to the mail log, so a test can tell "sent" from "tried and refused".
    for (const [f, name, text] of [['quota-daily', 'daily_quota_exceeded', 'You have exceeded your daily email sending quota.'], ['quota-monthly', 'monthly_quota_exceeded', 'You have exceeded your monthly email sending quota.'], ['rate-limit', 'rate_limit_exceeded', 'Too many requests. Please limit the number of requests per second.']]) {
      if (!flag(f)) continue;
      try { fs.appendFileSync(process.env.MOCK_MAIL_LOG + '.refused', JSON.stringify({ to: body.to, subject: body.subject, why: name }) + '\n'); } catch (e) { /* counting only */ }
      return new Response(JSON.stringify({ statusCode: 429, name, message: text }), { status: 429, headers: JSON_HEADERS });
    }
    fs.appendFileSync(process.env.MOCK_MAIL_LOG, JSON.stringify({ to: body.to, from: body.from, subject: body.subject, reply_to: body.reply_to, text: body.text }) + '\n');
    if (fs.existsSync(process.env.MOCK_MAIL_LOG + '.fail')) return new Response('{"message":"You can only send testing emails to your own email address"}', { status: 403 });
    return new Response('{"id":"mail_1"}', { status: 200 });
  }
  if (!LOCAL.test(u)) {
    if (process.env.MOCK_BLOCKED_LOG) { try { fs.appendFileSync(process.env.MOCK_BLOCKED_LOG, u.split('?')[0] + '\n'); } catch (e) { /* log only */ } }
    throw new TypeError('blocked by the QA stand-in (no real service is ever called): ' + u.split('?')[0]);
  }
  return real(url, opt);
};
