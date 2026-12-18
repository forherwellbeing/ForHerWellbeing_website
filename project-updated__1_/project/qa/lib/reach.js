'use strict';
// Reach: does the live site answer the check machine AT ALL? (added 18 Dec 2026)
//
// Why it exists. On 18 Dec 2026 the website host (Hostinger's CDN) turned GitHub's machine away for about 35 minutes: every request hung until it
// timed out, while the site was fine for everyone else. Each live check waited out its own timeouts and tries, the job reached its 30-minute limit,
// GitHub called that "cancelled", and the alert step reads "cancelled" as "a newer run replaced this one", so nobody was told.
//
// What it does. Before the live checks start it asks for the home page a few times, a short while apart. Any HTTP answer, even an error page, counts
// as "answered": the other checks judge what the site says. Only silence is a problem. When nothing answers, the run says so in ONE clear failure and
// the other live checks are skipped, because every one of them could only time out. Read-only: GET requests only.
//
// The settings can be changed with QA_REACH_TRIES (default 4), QA_REACH_GAP_SECONDS (45) and QA_REACH_TIMEOUT_SECONDS (20). The monitor test uses small ones.
const { get, sleep } = require('./http');

function setting(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const v = Number(raw);
  return Number.isFinite(v) && v >= 0 ? v : fallback;
}

// How a network error reads to a person.
function plain(error) {
  const e = String(error || '');
  if (/timeout|timed out|ETIMEDOUT|aborted/i.test(e)) return 'timed out';
  if (/ECONNREFUSED/i.test(e)) return 'connection refused';
  if (/ENOTFOUND|EAI_AGAIN/i.test(e)) return 'address not found';
  if (/ECONNRESET|socket hang up|UND_ERR_SOCKET|terminated/i.test(e)) return 'connection cut';
  return e.slice(0, 80) || 'no answer';
}

// Returns { answered, status, tries, maxTries, seconds, reasons }. Never throws.
async function probe(base, opts = {}) {
  const maxTries = Math.max(1, Math.round(opts.tries ?? setting('QA_REACH_TRIES', 4)));
  const gap = (opts.gapSeconds ?? setting('QA_REACH_GAP_SECONDS', 45)) * 1000;
  const timeout = (opts.timeoutSeconds ?? setting('QA_REACH_TIMEOUT_SECONDS', 20)) * 1000;
  const t0 = Date.now();
  const reasons = [];
  for (let n = 1; n <= maxTries; n++) {
    const r = await get(base + '/', { retries: 0, timeout });
    if (r.status > 0) return { answered: true, status: r.status, tries: n, maxTries, seconds: (Date.now() - t0) / 1000, reasons };
    reasons.push(plain(r.error));
    console.log(`   try ${n} of ${maxTries}: no answer (${plain(r.error)}, after ${Math.round(r.ms / 1000)} s)`);
    if (n < maxTries) await sleep(gap);
  }
  return { answered: false, status: 0, tries: maxTries, maxTries, seconds: (Date.now() - t0) / 1000, reasons };
}

module.exports = { probe, plain };
