'use strict';
// Test only (loaded with node -r): stand-ins for Razorpay and Resend, so the payment path can run with no real keys and no money.
// Taken from qa-harness/mock-net.js (14 Dec 2026). New: anything else that tries to leave this machine is refused and written to
// MOCK_BLOCKED_LOG, so a test run can never reach a real service by accident.
const fs = require('fs');
const real = globalThis.fetch;
const LOCAL = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i;

globalThis.fetch = async (url, opt = {}) => {
  const u = String(url && url.url ? url.url : url);
  if (u.startsWith('https://api.razorpay.com/')) {
    const body = JSON.parse(opt.body || '{}');
    return new Response(JSON.stringify({ id: process.env.MOCK_ORDER_ID || ('order_T' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)), amount: body.amount, currency: 'INR' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (u.startsWith('https://api.resend.com/')) {
    const body = JSON.parse(opt.body || '{}');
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
