'use strict';
// Drift: the site that answers must be, byte for byte, the site in this repository. It catches a deploy that never finished, a push
// that did not go live, and a live site that was changed by hand. After a push, waitForDeploy() gives Hostinger time to catch up
// (it deploys about two minutes after the push) before it calls it a failure. Read-only: GET requests only.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { get, pool, sleep } = require('../lib/http');

const short = (arr, n = 6) => arr.slice(0, n).concat(arr.length > n ? ['... +' + (arr.length - n) + ' more'] : []);
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// request path -> the file in this repository that the server serves for it (or null)
function repoFileFor(ctx, p) {
  const clean = p.split('?')[0];
  const rel = clean.endsWith('/') ? clean + 'index.html' : clean;
  const candidates = /\.html$/.test(rel) || clean.endsWith('/')
    ? [path.join(ctx.htmlDir(), rel), path.join(ctx.projectDir, 'site', rel)]
    : [path.join(ctx.projectDir, 'site', rel)];
  // The free guide lives in guides/ in the project folder, outside site/ (the server serves it from there).
  if (/^\/guides\//.test(clean)) candidates.push(path.join(ctx.projectDir, rel));
  return candidates.find((f) => fs.existsSync(f) && fs.statSync(f).isFile()) || null;
}

function targets(ctx) {
  const pages = ctx.sitemapPaths;
  const files = ['/js/site.js', '/js/checkout.js', '/js/fhw-track.js', '/js/gsap.min.js', '/js/ScrollTrigger.min.js', '/css/site.css', '/llms.txt', '/robots.txt', '/sitemap.xml', '/privacy-policy.html', '/te/privacy-policy.html', '/guides/pcos-starter-guide/', '/guides/pcos-starter-guide/pcos-starter-guide.pdf'];
  return [...new Set(pages.concat(files))];
}

// Compares the given request paths with the repository. Returns [{ p, why }] for every path that differs.
async function compare(ctx, paths) {
  const out = await pool(paths, 6, async (p) => {
    const file = repoFileFor(ctx, p);
    if (!file) return { p, why: 'no such file in this repository' };
    const live = await get(ctx.base + p, { retries: 1 });
    if (live.status !== 200) return { p, why: `the site answers ${live.status || live.error}` };
    const mine = fs.readFileSync(file);
    if (sha(mine) !== live.sha256) return { p, why: `differs (site ${live.buf.length} bytes ${live.sha256.slice(0, 8)}, repository ${mine.length} bytes ${sha(mine).slice(0, 8)})` };
    return null;
  });
  return out.filter(Boolean);
}

async function report(ctx, diffs, total, what) {
  const { rep } = ctx;
  rep.ok(diffs.length === 0, `${what} is identical to this repository (${total} files compared)`, short(diffs.map((d) => `${d.p}: ${d.why}`)));
}

// One comparison, no waiting (the daily watch, and the local copy).
async function once(ctx) {
  const { rep } = ctx;
  rep.section('Drift: what is served equals this repository');
  if (!ctx.sitemap.length) await ctx.loadSitemap();
  const all = targets(ctx);
  await report(ctx, await compare(ctx, all), all.length, ctx.kind === 'live' ? 'the live site' : 'the served copy');
}

// After a push: keep comparing for up to `minutes` while the deploy catches up. The first pass compares everything; later passes
// only the files that still differed. When nothing differs, one last full pass confirms it.
async function waitForDeploy(ctx, minutes) {
  const { rep } = ctx;
  if (!minutes) return once(ctx);
  rep.section('Drift: the live site equals this repository (waiting for the deploy)');
  if (!ctx.sitemap.length) await ctx.loadSitemap();
  const all = targets(ctx);
  const deadline = Date.now() + minutes * 60 * 1000;
  let todo = all, diffs = [], passes = 0;
  for (;;) {
    passes++;
    diffs = await compare(ctx, todo);
    if (!diffs.length) { if (todo !== all) { todo = all; continue; } break; }
    todo = diffs.map((d) => d.p);
    if (Date.now() > deadline) break;
    console.log(`   ${diffs.length} file(s) on the live site still differ from this repository (pass ${passes}); the deploy may still be running, waiting 45 s`);
    await sleep(45000);
  }
  if (diffs.length) { // a last full pass so the report names everything that is different, not only the stragglers
    diffs = await compare(ctx, all);
  }
  await report(ctx, diffs, all.length, `the live site${diffs.length ? ` (still different after ${minutes} minutes: the deploy did not finish, or the site was changed by hand)` : ''}`);
}

module.exports = { once, waitForDeploy, repoFileFor };
