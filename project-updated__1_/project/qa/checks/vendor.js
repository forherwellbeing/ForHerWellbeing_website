'use strict';
// Hosted libraries: other companies' code that we serve from our own server (since 18 Dec 2026 the journey page's animation library, GSAP and
// ScrollTrigger, which used to be fetched from cdnjs.cloudflare.com before a visitor had agreed to anything). Four promises:
//   1. Each served copy is byte for byte the file that was published (sha512 and size pinned in expectations.json "vendorFiles") and is served
//      as JavaScript. The site sends X-Content-Type-Options: nosniff, so a wrong type would stop the file from running.
//   2. The page that uses a library loads it from our own address, GSAP before ScrollTrigger.
//   3. No page loads a script or style sheet from another company's server. The consent check tests what a browser asks for at run time; this
//      one reads the pages themselves, needs no browser, and catches a changed tag at once.
//   4. In a real browser the journey page runs with them: gsap and ScrollTrigger exist, the hero words animate in, the progress bar follows
//      the scroll, nothing is asked of another company and no script error appears.
// Read-only: GET requests only (the browser visit only reads the page), so it is safe against the live site.
const crypto = require('crypto');
const H = require('../lib/html');
const { pool } = require('../lib/http');
const { hostTurnedAway } = require('../lib/blockpage');

const short = (arr, n = 5) => arr.slice(0, n).concat(arr.length > n ? ['... +' + (arr.length - n) + ' more'] : []);
const SLOW_DOWN = new Set([429, 502, 503, 504]);

// The host an address points at, or '' when it stays on our own site (a relative address, or our own host).
function outsideHost(ctx, href, pagePath) {
  if (!href) return '';
  let u;
  try { u = new URL(href, ctx.base + pagePath); } catch (e) { return String(href).slice(0, 60); }
  if (!/^https?:$/.test(u.protocol)) return '';
  return ownHosts(ctx).has(u.host) ? '' : u.host;
}
function ownHosts(ctx) {
  const canon = new URL(ctx.expect.canonicalHost).host;
  return new Set([new URL(ctx.base).host, canon, canon.replace(/^www\./, '')]);
}

// Promises 1 to 3: nothing but GET requests for pages and files, no browser.
async function staticPart(ctx) {
  const { rep, expect } = ctx;
  const files = expect.vendorFiles || [];
  rep.ok(files.length > 0, 'the list of hosted libraries is not empty (expectations.json vendorFiles)');

  for (const f of files) {
    const r = await ctx.page(f.path);
    const type = r.headers.get('content-type') || '';
    rep.ok(r.status === 200 && /javascript/i.test(type), `${f.name}: ${f.path} answers 200 as JavaScript`, `${r.status || r.error} ${type}`);
    if (r.status !== 200) continue;
    const sha = crypto.createHash('sha512').update(r.buf).digest('base64');
    rep.ok(sha === f.sha512 && r.buf.length === f.bytes, `${f.name}: the served file is byte for byte the published one (sha512 and ${f.bytes} bytes)`,
      `served ${r.buf.length} bytes with sha512 ${sha.slice(0, 14)}..., expected ${f.bytes} bytes with ${f.sha512.slice(0, 14)}...`);
  }

  // The pages that use them load them from us, in the listed order.
  const users = [...new Set(files.flatMap((f) => f.usedBy || []))];
  for (const page of users) {
    const r = await ctx.page(page);
    if (r.status !== 200) { rep.fail(`${page} answers ${r.status || r.error}, so the libraries it uses could not be checked`); continue; }
    const srcs = H.scriptSrcs(r.text).map((s) => { try { const u = new URL(s, ctx.base + page); return { host: u.host, path: u.pathname }; } catch (e) { return { host: '?', path: String(s) }; } });
    const mine = files.filter((f) => (f.usedBy || []).includes(page));
    const own = ownHosts(ctx);
    const notOurs = mine.filter((f) => !srcs.some((s) => s.path === f.path && own.has(s.host)));
    rep.ok(notOurs.length === 0, `${page} loads ${mine.map((f) => f.name).join(' and ')} from our own address`, notOurs.map((f) => `${f.path} is not loaded from our own server`));
    const at = mine.map((f) => srcs.findIndex((s) => s.path === f.path));
    rep.ok(at.every((v, i) => v >= 0 && (i === 0 || v > at[i - 1])), `${page} loads them in the listed order (GSAP first, then ScrollTrigger)`, at.join(', '));
  }

  // No page loads a script or a style sheet from another company's server.
  const sm = ctx.sitemap.length ? ctx.sitemap : await ctx.loadSitemap();
  const paths = [...new Set(sm.map((e) => e.path).concat(users))];
  const got = await pool(paths, 6, async (p) => ({ p, r: await ctx.page(p) }));
  const outside = []; let read = 0;
  for (const { p, r } of got) {
    if (r.status !== 200) continue;
    read++;
    for (const s of H.scriptSrcs(r.text)) { const h = outsideHost(ctx, s, p); if (h) outside.push(`${p}: a script from ${h}`); }
    for (const s of H.stylesheetHrefs(r.text)) { const h = outsideHost(ctx, s, p); if (h) outside.push(`${p}: a style sheet from ${h}`); }
  }
  rep.ok(read > 0 && outside.length === 0, `no script or style sheet on any of the ${read} pages read comes from another company's server`, short(outside));
  if (read < paths.length) rep.warn(`${paths.length - read} of ${paths.length} pages could not be read, so the outside-code check did not cover them`);
}

// Promise 4: one visit with a real browser. Pictures, videos and fonts are not loaded (the visit has no use for them, and the videos on this
// page start playing when they scroll into view). Every address outside our own site is recorded and refused, so nothing leaves the machine.
async function browserPart(ctx) {
  const { rep } = ctx;
  if (ctx.hostRefusing) { rep.warn('the host is refusing visits, so the journey page was not opened in a browser today'); return; }
  let browser;
  try {
    const { chromium } = require('playwright-core');
    browser = await chromium.launch({ headless: true, channel: process.env.QA_BROWSER_CHANNEL || undefined });
  } catch (e) {
    const msg = 'the journey page could not be tried in a browser here (no test browser: set QA_BROWSER_CHANNEL=chrome to use Google Chrome)';
    if (process.env.CI) rep.fail(msg, String(e.message).split('\n')[0]); else rep.warn(msg);
    return;
  }
  try {
    const ua = ctx.real ? `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/${browser.version()} Safari/537.36 FHW-QA-Watch/1.0 (automatic website check; read-only GET requests)` : undefined;
    const context = await browser.newContext({ userAgent: ua, viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const own = ownHosts(ctx), asked = [], errors = [];
    await context.route('**/*', (route) => {
      const req = route.request();
      let host = '';
      try { host = new URL(req.url()).host; } catch (e) { /* data: and blob: addresses have no host */ }
      if (host && !own.has(host)) { asked.push(host); return route.abort(); }
      if (['image', 'media', 'font'].includes(req.resourceType())) return route.abort();
      return route.continue();
    });
    page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 140)));
    const resp = await page.goto(ctx.base + '/journey.html', { waitUntil: 'load', timeout: 40000 });
    const title = await page.title().catch(() => '');
    // Hostinger's CDN can ask a browser to slow down (429, 5xx) or show it a "Checking your browser" page (HTTP 403) that our own server never
    // sends. That says nothing about our page. This check does not try to get past it: on the real site it stands down for the day (the file
    // checks above have already run), and a local copy has no such host, so there it counts as a failure.
    if (resp && (SLOW_DOWN.has(resp.status()) || hostTurnedAway(ctx, resp.status(), title))) {
      rep.warn(`the host did not show the journey page to the test browser (HTTP ${resp.status()}${title ? `, "${title.slice(0, 60)}"` : ''}), so it was not tried in a browser today`);
      return;
    }
    rep.ok(!!resp && resp.status() === 200, '/journey.html opens in a real browser', resp ? resp.status() : 'no answer');
    if (!resp || resp.status() !== 200) return;

    // How far the thin progress bar at the top of the page is drawn (0 at the top, 1 at the end), NaN when the page has no such bar.
    const RAIL = `(() => { const el = document.getElementById('rail'); if (!el) return NaN; const t = getComputedStyle(el).transform; const m = /^matrix\\(([-\\d.e]+),/.exec(t); return t === 'none' ? 1 : m ? Number(m[1]) : NaN; })()`;
    await page.waitForFunction(() => document.querySelectorAll('#heroTitle .word').length > 0, null, { timeout: 8000 }).catch(() => {});
    const scaleX = () => page.evaluate(RAIL);
    const st = await page.evaluate(() => ({ gsap: window.gsap ? window.gsap.version : null, trigger: window.ScrollTrigger ? window.ScrollTrigger.version : null, words: document.querySelectorAll('#heroTitle .word').length }));
    const atTop = await scaleX();
    rep.ok(!!st.gsap && !!st.trigger && st.gsap === st.trigger, 'in the browser GSAP and ScrollTrigger are both loaded (same version)', `gsap ${st.gsap}, ScrollTrigger ${st.trigger}`);
    rep.ok(st.words >= 3, 'the hero headline animates in (the page script found GSAP and ran its animations)', `${st.words} words wrapped`);
    // The entrance animation must finish where the layout put things. Until 18 Dec 2026 it left the "Begin her journey" button 24 px too low for good, on top of its
    // footnote (the button has a CSS transition on transform, which fought the animation). These two rows need neither fonts nor a screen size, so they also run on the
    // real site; the sizes (laptop, phone) are tried by checks/layout.js on the local copy.
    await page.waitForFunction(() => { const n = document.querySelector('.hero .note'); return !!n && getComputedStyle(n).opacity === '1'; }, null, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(600); // the button's own 0.2 s transition has finished
    const hero = await page.evaluate(() => {
      const b = document.querySelector('.hero .btn.reveal'), n = document.querySelector('.hero .note');
      if (!b || !n) return null;
      return { transform: getComputedStyle(b).transform, gap: n.getBoundingClientRect().top - b.getBoundingClientRect().bottom };
    });
    rep.ok(!!hero && (hero.transform === 'none' || hero.transform === 'matrix(1, 0, 0, 1, 0, 0)'), 'the hero button ends its entrance animation where the layout puts it (no shift left behind)', hero ? hero.transform : 'no hero button or footnote found');
    rep.ok(!!hero && hero.gap >= 0, 'the hero button does not sit on top of its footnote', hero ? `${Math.round(hero.gap)} px apart` : 'no hero button or footnote found');
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const reached = await page.waitForFunction(`${RAIL} > 0.9`, null, { timeout: 6000 }).then(() => true, () => false);
    const atEnd = await scaleX();
    rep.ok(atTop < 0.2 && reached, 'the progress bar at the top of the page follows the scroll (ScrollTrigger works)', `at the top ${atTop}, at the end ${atEnd}`);
    rep.ok(asked.length === 0, 'the page asks no other company for anything', short([...new Set(asked)]));
    rep.ok(errors.length === 0, 'no script error on the page', short(errors));
    await context.close();
  } finally {
    await browser.close();
  }
}

module.exports = async function vendor(ctx) {
  const { rep } = ctx;
  rep.section('Hosted libraries: our own copies of other companies\' code are unchanged, and no page loads code from outside');
  await staticPart(ctx);
  await browserPart(ctx);
};
module.exports.outsideHost = outsideHost;
