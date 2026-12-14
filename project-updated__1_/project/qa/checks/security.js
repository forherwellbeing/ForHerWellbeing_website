'use strict';
// Security basics that a bad change could break without anyone noticing: private files stay private, owner-only data stays closed,
// the usual protective headers stay on. Read-only: GET requests only.
const short = (arr, n = 5) => arr.slice(0, n).concat(arr.length > n ? ['... +' + (arr.length - n) + ' more'] : []);

module.exports = async function security(ctx) {
  const { rep, expect } = ctx;
  rep.section('Security: private files and owner-only data stay closed');

  const open = [];
  for (const p of expect.privatePaths) {
    const r = await ctx.page(p);
    if (r.status === 200 || (r.status >= 300 && r.status < 400)) open.push(`${p} answered ${r.status}`);
  }
  rep.ok(open.length === 0, `${expect.privatePaths.length} private files (server code, saved data, settings, these checks) cannot be downloaded`, short(open));

  const leaks = [];
  for (const p of expect.adminClosedPaths) {
    const r = await ctx.page(p);
    if (![401, 403, 404].includes(r.status)) leaks.push(`${p} answered ${r.status}`);
    else if (r.json && (Array.isArray(r.json) || r.json.orders || r.json.paid || r.json.inquiries)) leaks.push(`${p} returned data`);
  }
  rep.ok(leaks.length === 0, `${expect.adminClosedPaths.length} owner-only addresses answer "not found" to a stranger`, short(leaks));

  const home = await ctx.page('/');
  const h = (k) => (home.headers.get(k) || '').toLowerCase();
  const missing = [];
  if (!/nosniff/.test(h('x-content-type-options'))) missing.push('X-Content-Type-Options: nosniff');
  if (!/sameorigin|deny/.test(h('x-frame-options'))) missing.push('X-Frame-Options');
  if (!h('referrer-policy')) missing.push('Referrer-Policy');
  if (ctx.real && !/max-age=\d{6,}/.test(h('strict-transport-security'))) missing.push('Strict-Transport-Security');
  rep.ok(missing.length === 0, 'the home page carries the protective headers', missing);

  if (ctx.real) {
    // The plain-http address must send visitors to the secure one (and never serve the page itself).
    const { get } = require('../lib/http');
    const plain = await get(expect.liveBase.replace(/^https:/, 'http:') + '/', { retries: 1 });
    rep.ok(plain.status >= 300 && plain.status < 400 && /^https:\/\//.test(plain.location), 'http:// sends visitors to https://', `${plain.status || plain.error} ${plain.location}`);
  }
};
