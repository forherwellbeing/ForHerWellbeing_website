'use strict';
// GET-only HTTP helper. There is deliberately no way to send anything else from here, so the checks that use it
// (everything that may run against the live site) cannot create an order, send a message or change anything.
const crypto = require('crypto');

const UA = 'FHW-QA-Watch/1.0 (automatic website check run from GitHub Actions; read-only GET requests)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Returns { url, status, headers, buf, text, json, ms, location, sha256, error }. Never throws.
// Redirects are NOT followed (the caller decides whether a redirect is acceptable). Network errors and 5xx/429 are retried.
async function get(url, { retries = 2, timeout = 25000, headers = {}, redirect = 'manual' } = {}) {
  let last;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const t0 = Date.now();
    try {
      const res = await fetch(url, { method: 'GET', redirect, headers: { 'user-agent': UA, accept: '*/*', ...headers }, signal: AbortSignal.timeout(timeout) });
      const buf = Buffer.from(await res.arrayBuffer());
      const text = buf.toString('utf8');
      let json = null;
      if (/json/i.test(res.headers.get('content-type') || '')) { try { json = JSON.parse(text); } catch (e) { json = null; } }
      const out = {
        url, status: res.status, headers: res.headers, buf, text, json, ms: Date.now() - t0,
        location: res.headers.get('location') || '', sha256: crypto.createHash('sha256').update(buf).digest('hex'),
      };
      if ((res.status >= 500 || res.status === 429) && attempt < retries) { last = out; await sleep(1500 * (attempt + 1)); continue; }
      return out;
    } catch (e) {
      const why = e && e.cause ? (e.cause.code || e.cause.message) : (e && e.message) || String(e);
      last = { url, status: 0, headers: new Headers(), buf: Buffer.alloc(0), text: '', json: null, ms: Date.now() - t0, location: '', sha256: '', error: String(why) };
      if (attempt < retries) await sleep(1500 * (attempt + 1));
    }
  }
  return last;
}

// Runs fn over items with at most n at a time; results keep the order of items.
async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const k = next++; out[k] = await fn(items[k], k); }
  }));
  return out;
}

module.exports = { get, pool, sleep, UA };
