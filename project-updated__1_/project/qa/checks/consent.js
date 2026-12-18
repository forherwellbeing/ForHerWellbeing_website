'use strict';
// Cookie consent, tested in a real (headless) browser with the site's real js/fhw-track.js and the real built pages.
//
// Every request to an address outside forherwellbeing.com is recorded and then BLOCKED inside the browser, so nothing ever reaches
// Google, Meta or Microsoft, not even when a page tries. The rules (GROWTH-STACK.md section 8, js/fhw-track.js):
//   - No Google, Meta or Clarity request before a choice, and none after "Essential only".
//   - After "OK to analytics": Google Analytics, and the Meta pixel except on pages about a health condition.
//   - Clarity ONLY on the offer pages listed in expectations.json, and ONLY for a visitor who said OK under the new wording
//     (stored as fhw_consent_v). An OK given before that wording, or under an older version, does not switch Clarity on.
//   - Clarity cookies (_clck, _clsk) are deleted whenever Clarity has no consent.
//   - The privacy policy and the banner name every third-party tool the script can load.
// On the live site only the "no choice" and "Essential only" states are tried: with consent the same files run on the identical
// repository copy (the drift check proves it is identical), so the live site is never made to count a consenting visit.
const { pool, sleep } = require('../lib/http');
const H = require('../lib/html');
const { scanText } = require('./telugu');
const { hostTurnedAway } = require('../lib/blockpage');

const short = (arr, n = 5) => arr.slice(0, n).concat(arr.length > n ? ['... +' + (arr.length - n) + ' more'] : []);
const hostOf = (u) => { try { return new URL(u).hostname; } catch (e) { return ''; } };
const pathOf = (u) => { try { const x = new URL(u); return x.pathname + x.search.slice(0, 24); } catch (e) { return String(u).slice(0, 60); } };
const NOT_NEEDED = ['image', 'media', 'font']; // the visits do not load these (saves time and bandwidth)
// Gentle mode only: files a visit has no use for that the browser does not type as images (the favicon, video subtitles).
const SKIP_URL = /\.(png|jpe?g|gif|webp|svg|ico|vtt|woff2?|mp4|webm|mp3)(\?|$)/i;

// The host (Hostinger's CDN in front of the site) can answer a checker that visits quickly, or right after a deploy, with 429 "too many requests" or
// 502/503/504. That is not a consent finding. Such a visit is repeated after a wait that every worker shares, the total waiting in one crawl is capped,
// and a visit that is still refused is reported as exactly that, with who answered, instead of as a confusing consent failure (the first time this
// happened on the live site the report said "no banner button" and "Clarity cookies left", which hid the real cause: the page itself was a 429).
const SLOW_DOWN = new Set([429, 502, 503, 504]);
const TRIES = 3;                                                              // visits per page, each in a fresh browser profile
const BACKOFF_MS = Number(process.env.QA_BACKOFF_MS) || 8000;                 // wait after the first refusal, twice that after the second
const THROTTLE_BUDGET_MS = Number(process.env.QA_THROTTLE_BUDGET_MS) || 90000; // all such waiting in one crawl: a host that keeps refusing cannot stall the run
const describeSlow = (s) => `${s.path} HTTP ${s.status} from ${s.from}${s.retryAfter ? `, retry-after ${s.retryAfter} s` : ''}${s.id ? `, id ${s.id.slice(0, 12)}` : ''}${s.body ? `, "${s.body}"` : ''}`;
const slowText = (v) => `the host refused: ${v.slowDown.slice(0, 2).map(describeSlow).join(' + ')} (after ${v.attempts} ${v.attempts === 1 ? 'try' : 'tries'}), so this page could not be checked`;
// On the real site (gentle mode) the checker says who it is, as the plain checks already do (qa/lib/http.js), and it asks for little: a script or style sheet is
// fetched from the host once per crawl and handed to every later visit from memory (the pages share a handful of them), which cuts the requests to the host by
// about four fifths. A document is always fetched fresh, because documents are what is being checked.
const checkerUserAgent = (browser) => `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/${browser.version()} Safari/537.36 FHW-QA-Watch/1.0 (automatic website check; read-only GET requests)`;
async function shareAsset(route, url, cache) {
  const hit = cache.get(url);
  if (hit) return route.fulfill(hit);
  try {
    const resp = await route.fetch();
    if (resp.status() !== 200) return route.fulfill({ response: resp }); // a refusal or an error is passed on as it is and never kept
    const out = { status: 200, contentType: resp.headers()['content-type'], body: await resp.body() };
    cache.set(url, out);
    return route.fulfill(out);
  } catch (e) { return route.continue(); }
}
const recoveredOf = (rows, name) => rows.filter((r) => !r.v.slowDown.length && r.v.earlier.some((e) => e.slow.length)).map((r) => `${name(r)}: ${r.v.earlier.filter((e) => e.slow.length).map((e) => describeSlow(e.slow[0])).join(' | ')}`);
const hostIn = (host, list) => list.some((d) => host === d || host.endsWith('.' + d));
// The cookies Google Analytics and the Meta Pixel set on our own address after an OK; js/fhw-track.js deletes them again without an OK (added 18 Dec 2026).
const ANALYTICS_COOKIE = /^(_ga(_.+)?|_gid|_gat(_.+)?|_fbp|_fbc)$/;

// The name of a page as the rules see it: "/te/pcos.html" -> "pcos", "/" and "/te/" -> "index".
const nameOf = (p) => {
  const last = p.split('?')[0].replace(/^\/te(\/|$)/, '/').replace(/\/+$/, '').split('/').pop().replace(/\.html$/, '');
  return last || 'index';
};

async function launch() {
  const { chromium } = require('playwright-core');
  return chromium.launch({ headless: true, channel: process.env.QA_BROWSER_CHANNEL || undefined });
}

// One visit: a fresh browser profile, a stored choice (or none), optionally a click on the banner. Returns what happened.
// gentle: the real site is asked for as little as possible, and the checker says who it is (checkerUserAgent, shareAsset).
async function visit(browser, ctx, { path, seed = {}, cookies = false, click = null, wantBanner = false, gentle = false, reset = null }) {
  const own = new Set([new URL(ctx.base).hostname]);
  const prod = new URL(ctx.expect.canonicalHost).hostname;
  const context = await browser.newContext({ viewport: { width: 1000, height: 700 }, locale: 'en-IN', serviceWorkers: 'block', ...(gentle ? { userAgent: checkerUserAgent(browser) } : {}) });
  const third = [], writes = [], errors = [], net = [], slowDown = [];
  const unneeded = (req) => NOT_NEEDED.includes(req.resourceType()) || (gentle && SKIP_URL.test(req.url()));
  try {
    await context.route('**/*', (route) => {
      const req = route.request();
      const url = req.url();
      if (/^(data|blob|about):/i.test(url)) return route.continue();
      const host = hostOf(url);
      if (own.has(host)) {
        if (!['GET', 'HEAD'].includes(req.method())) { writes.push(`${req.method()} ${url}`); return route.abort(); } // nothing is ever sent
        if (unneeded(req)) return route.abort();
        if (gentle && ['script', 'stylesheet'].includes(req.resourceType())) return shareAsset(route, url, ctx.assetCache || (ctx.assetCache = new Map()));
        return route.continue();
      }
      if (host === prod || host === 'forherwellbeing.com') return route.abort(); // a local copy never calls the live site
      third.push({ url, host, type: req.resourceType() });
      return route.abort('blockedbyclient');
    });
    // The seeded choice is stored once per tab (the marker lives in sessionStorage, which a reload keeps): the "Privacy choices" link reloads the page, and the visitor's
    // stored choice must not come back from the checker's own start-up script.
    if (Object.keys(seed).length) await context.addInitScript((s) => { try { if (sessionStorage.getItem('__qa_seeded')) return; sessionStorage.setItem('__qa_seeded', '1'); for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); } catch (e) { /* storage blocked */ } }, seed);
    if (cookies) await context.addCookies([{ name: '_clck', value: 'abc', url: ctx.base }, { name: '_clsk', value: 'def', url: ctx.base },
      { name: '_ga', value: 'GA1.1.111111111.1766000000', url: ctx.base }, { name: '_ga_EBB2FHVPTY', value: 'GS1.1.1766000000.1.0.1766000000.0', url: ctx.base }, { name: '_fbp', value: 'fb.1.1766000000000.222222222', url: ctx.base }]);
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(String((e && e.message) || e)));
    // Why a script or style sheet of the site itself did not arrive (kept only to explain a failure, never a failure on its own).
    page.on('requestfailed', (r) => { if (own.has(hostOf(r.url())) && r.method() === 'GET' && !unneeded(r)) net.push(`${pathOf(r.url())} not delivered (${(r.failure() || {}).errorText || 'unknown'})`); });
    page.on('response', (r) => {
      if (!own.has(hostOf(r.url()))) return;
      const st = r.status();
      if (SLOW_DOWN.has(st)) { // the host asking the checker to slow down: who answered, and what it said
        const h = r.headers();
        const e = { path: pathOf(r.url()), status: st, from: h.server || '?', retryAfter: Math.min(60, Number(h['retry-after']) || 0), id: h['x-hcdn-request-id'] || '', body: '' };
        slowDown.push(e);
        r.text().then((t) => { e.body = t.replace(/\s+/g, ' ').trim().slice(0, 40); }).catch(() => { /* the body is a courtesy */ });
      }
      if (!unneeded(r.request()) && st >= (r.request().resourceType() === 'document' ? 400 : 300)) net.push(`${pathOf(r.url())} answered HTTP ${st}`);
    });
    let status = 0;
    try { const resp = await page.goto(ctx.base + path, { waitUntil: 'load', timeout: 30000 }); status = resp ? resp.status() : 0; } catch (e) { errors.push('page did not load: ' + e.message); }
    // A page that should show the banner gets up to 4 seconds to do so (a far-away or busy machine is slower than a fixed 300 ms).
    if (wantBanner) {
      const carriesTracker = await page.evaluate(() => [...document.scripts].some((s) => /fhw-track\.js/.test(s.getAttribute('src') || ''))).catch(() => false);
      if (carriesTracker) await page.waitForSelector('#fhw-cookie', { timeout: 4000 }).catch(() => {});
    }
    await page.waitForTimeout(300);
    if (click) {
      const b = page.locator('#fhw-cookie .' + click);
      if (await b.count()) { await b.first().click(); await page.waitForTimeout(300); } else errors.push('no banner button .' + click);
    }
    // The "Privacy choices" link in the footer brings the choice box back (the page reloads). reset 'only' stops there; 'essential' then presses "Essential only".
    // afterReset: every outside address asked for after the link was pressed (before it, a visit that already said OK asks for Google and Meta, and those are blocked).
    let afterReset = null;
    if (reset) {
      const mark = third.length;
      const link = page.locator('a[data-fhw-choices]');
      if (await link.count()) {
        await Promise.all([page.waitForNavigation({ waitUntil: 'load', timeout: 10000 }).catch(() => {}), link.first().click()]);
        await page.waitForSelector('#fhw-cookie', { timeout: 4000 }).catch(() => {});
        await page.waitForTimeout(300);
        if (reset === 'essential') {
          const b = page.locator('#fhw-cookie .n');
          if (await b.count()) { await b.first().click(); await page.waitForTimeout(300); } else errors.push('no banner button .n after the "Privacy choices" link');
        }
        afterReset = third.slice(mark);
      } else errors.push('no "Privacy choices" link on the page');
    }
    const snap = await page.evaluate(() => ({
      tracker: [...document.scripts].some((s) => /fhw-track\.js/.test(s.getAttribute('src') || '')),
      banner: !!document.getElementById('fhw-cookie'),
      choicesLink: (function () { var a = document.querySelector('a[data-fhw-choices]'); return a ? a.textContent.trim() : null; })(),
      bannerText: document.getElementById('fhw-cookie') ? document.getElementById('fhw-cookie').innerText : '',
      stored: localStorage.getItem('fhw_cookie'), ver: localStorage.getItem('fhw_consent_v'),
      defined: { gtag: typeof window.gtag, fbq: typeof window.fbq, clarity: typeof window.clarity, dataLayer: typeof window.dataLayer },
      clarityCalls: window.clarity && window.clarity.q ? JSON.stringify(Array.from(window.clarity.q, (a) => Array.from(a))) : null,
      // Which Google Analytics property and which Meta pixel this visit would have counted in (what the script asked gtag and fbq to use; the requests are blocked).
      ids: {
        gtagConfig: Array.isArray(window.dataLayer) ? Array.from(window.dataLayer, (a) => Array.from(a)).filter((a) => a[0] === 'config').map((a) => String(a[1])) : [],
        fbqInit: window.fbq && window.fbq.queue ? Array.from(window.fbq.queue, (a) => Array.from(a)).filter((a) => a[0] === 'init').map((a) => String(a[1])) : [],
      },
      text: document.body ? document.body.innerText : '',
      title: document.title || '',
      readyState: document.readyState,
      trackerEntry: performance.getEntriesByType('resource').filter((e) => /fhw-track/.test(e.name)).map((e) => `HTTP ${e.responseStatus || '?'} in ${Math.round(e.duration)} ms`).join(', ') || 'no request recorded',
    })).catch((e) => { errors.push('could not read the page: ' + e.message); return { tracker: false, banner: false, bannerText: '', stored: null, ver: null, defined: {}, clarityCalls: null, ids: { gtagConfig: [], fbqInit: [] }, text: '', title: '', readyState: '', trackerEntry: '' }; });
    const jar = (await context.cookies()).map((c) => c.name);
    return { path, status, ...snap, third, writes, errors, net, slowDown, attempts: 1, earlier: [], clarityCookies: jar.filter((n) => n === '_clck' || n === '_clsk'), analyticsCookies: jar.filter((n) => ANALYTICS_COOKIE.test(n)), afterReset };
  } finally {
    await context.close();
  }
}

// A visit is repeated (up to 3 tries, each in a fresh browser profile) in two cases, so that one hiccup from a far-away runner does not raise an alarm:
//   - the page carries the tracker script but no banner appeared (a script request that failed or was slow); only when a banner is expected;
//   - the host answered 429 or 502/503/504 (see SLOW_DOWN): wait first, 8 s then 16 s or what the host asked for, and make every worker wait with it.
// A visit that fails on every try still fails, and one that needed a retry is reported as a warning so that it stays visible.
async function visitWithRetry(browser, ctx, opts, { expectBanner = true } = {}) { // opts: what visit() takes
  const bannerMissing = (v) => expectBanner && v.tracker && (opts.click || opts.reset === 'essential' ? v.errors.some((e) => e.startsWith('no banner button')) : !v.banner);
  // The host has refused for longer than the budget allows: it is left alone for the rest of the crawl instead of being asked again and again.
  if (ctx.hostRefusing) return { path: opts.path, skipped: true, status: 0, slowDown: [], third: [], writes: [], errors: [], net: [], attempts: 0, earlier: [], tracker: false, banner: false, bannerText: '', clarityCookies: [] };
  const tries = [];
  let v;
  for (;;) {
    const waitMs = (ctx.coolUntil || 0) - Date.now();
    if (waitMs > 0) await sleep(waitMs); // the host asked for quiet: nobody visits until it is over
    v = await visit(browser, ctx, { ...opts, wantBanner: expectBanner });
    tries.push(v);
    if (tries.length >= TRIES) break;
    if (v.slowDown.length) {
      ctx.pauseMs = Math.min(2000, (ctx.pauseMs || 200) * 2); // and for the rest of the crawl every worker pauses longer between visits (gentle mode)
      if ((ctx.throttleWaitedMs || 0) >= THROTTLE_BUDGET_MS) { ctx.hostRefusing = true; break; } // waited long enough in this crawl: report it as it is
      const until = Date.now() + Math.max(BACKOFF_MS * tries.length, ...v.slowDown.map((s) => s.retryAfter * 1000));
      if (until > (ctx.coolUntil || 0)) { ctx.throttleWaitedMs = (ctx.throttleWaitedMs || 0) + (until - Math.max(ctx.coolUntil || 0, Date.now())); ctx.coolUntil = until; }
      continue;
    }
    if (!bannerMissing(v)) break;
    await sleep(1500 * tries.length);
  }
  v.attempts = tries.length;
  v.earlier = tries.slice(0, -1).map((t) => ({ net: t.net, tracker: t.trackerEntry, slow: t.slowDown }));
  return v;
}
// What the browser saw of the tracker script, for the failure message.
const why = (v) => ` (tracker script: ${v.trackerEntry || '?'}; page ${v.readyState || '?'}${v.net.length ? '; own requests: ' + short(v.net, 3).join(', ') : ''}${v.attempts > 1 ? `; tried ${v.attempts} times` : ''})`;
const earlierText = (v) => v.earlier.map((e) => [`tracker ${e.tracker || '?'}`].concat(e.net).join(', ')).join(' | ');

const STATES = (ver) => ({
  none: { seed: {} },
  essential: { seed: { fhw_cookie: 'essential' } },
  'accepted-old': { seed: { fhw_cookie: 'accepted' } },                                  // OK given before Clarity was named
  'accepted-stale': { seed: { fhw_cookie: 'accepted', fhw_consent_v: 'clarity-2000-01-01' } }, // OK under some older wording
  accepted: { seed: { fhw_cookie: 'accepted', fhw_consent_v: ver } },
});

// What each state is expected to do on a page that carries the tracker.
function expectation(ctx, state, p) {
  const name = nameOf(p);
  const consented = state.startsWith('accepted');
  return {
    google: consented,
    meta: consented && !ctx.expect.conditionPages.includes(name),
    clarity: state === 'accepted' && ctx.expect.clarityPages.includes(name),
    cookiesKept: state === 'accepted',
    banner: state === 'none',
  };
}

function classify(ctx, third, p) {
  const fam = ctx.expect.trackerFamilies;
  const seen = { google: false, meta: false, clarity: false, other: [] };
  for (const t of third) {
    if (hostIn(t.host, fam.Clarity)) seen.clarity = true;
    else if (hostIn(t.host, fam.Meta)) seen.meta = true;
    else if (hostIn(t.host, fam.Google)) seen.google = true;
    else if (!ctx.expect.thirdPartyAllowedBeforeConsent.some((a) => a.host === t.host && a.pages.includes(p.split('?')[0]))) seen.other.push(t.host);
  }
  return seen;
}

// ---- the matrix -----------------------------------------------------------------------------------------------------------------
// gentle: for the real site. Two visits at a time and a short pause after each, so a checker running on a fast machine does not look like a flood.
async function matrix(ctx, { states, pages, label, gentle = false }) {
  const { rep, expect } = ctx;
  const trackerSrc = (await ctx.page('/js/fhw-track.js')).text;
  const ver = (/CLARITY_CONSENT\s*=\s*'([^']+)'/.exec(trackerSrc) || [])[1];
  // Until 18 Dec 2026 this first row had no heading of its own and showed up under the previous check's last section (the section below is only named once the
  // crawl has counted its visits).
  rep.section(`Consent (${label}): the tracker script stores an OK under a version of the wording`);
  rep.ok(!!ver && /fhw_consent_v/.test(trackerSrc), 'js/fhw-track.js stores an OK under a version of the wording (fhw_consent_v)', ver || 'no CLARITY_CONSENT found');
  if (!ver) return;
  const all = STATES(ver);
  const browser = await launch();
  try {
    const cases = [];
    for (const state of states) for (const p of pages) cases.push({ state, p });
    const rows = await pool(cases, gentle ? 2 : 4, async ({ state, p }) => {
      const v = await visitWithRetry(browser, ctx, { path: p, seed: all[state].seed, cookies: true, gentle }, { expectBanner: state === 'none' });
      if (gentle) await sleep(ctx.pauseMs || 200);
      return { state, p, v };
    });

    const bad = {};
    const add = (title, msg) => { (bad[title] = bad[title] || []).push(msg); };
    const sawClarity = new Set();
    const bannerTexts = { en: '', te: '' };
    const renderedTe = [];
    let notMade = 0;
    for (const { state, p, v } of rows) {
      if (v.skipped) { notMade++; continue; }
      const x = expectation(ctx, state, p);
      const seen = classify(ctx, v.third, p);
      const where = `${p} [${state}]`;
      const consented = state.startsWith('accepted');
      const isCondition = expect.conditionPages.includes(nameOf(p));
      if (v.slowDown.length) { add('page errors', `${where}: ${slowText(v)}`); continue; } // a refused visit says nothing about consent: do not judge it as if it did
      if (v.status >= 500) add('page errors', `${where} answered ${v.status}`);
      for (const e of v.errors) add('script errors', `${where}: ${e}`);
      for (const w of v.writes) add('writes', `${where}: ${w}`);
      if (seen.other.length) add('unknown third party', `${where} asked for ${[...new Set(seen.other)].join(', ')}`);
      if (!v.tracker) {
        // A page without the tracker must stay silent in every state.
        if (seen.google || seen.meta || seen.clarity) add('no-tracker page loaded a tracker', where);
        if (v.choicesLink) add('Privacy choices link on a page without the tracker', `${where}: it would do nothing`);
        continue;
      }
      // The footer link that brings the choice box back, on every page that carries the tracker (English and Telugu alike).
      if (v.choicesLink !== expect.privacyChoicesLabel) add('Privacy choices link missing', `${where}: ${JSON.stringify(v.choicesLink)}`);
      // Google Analytics and Meta cookies: gone without an OK (no choice, "Essential only"), kept for a visitor whose OK still stands.
      if (consented ? v.analyticsCookies.length !== 3 : v.analyticsCookies.length !== 0) add(consented ? 'Analytics cookies wrongly cleared while consented' : 'Analytics cookies not cleared', `${where}: ${v.analyticsCookies.join(',') || 'none left'}`);
      if (state === 'none' && /^\/te(\/|$)/.test(p) && !/404/.test(p)) renderedTe.push({ p, text: v.text });
      if (state === 'none') { const k = /^\/te(\/|$)/.test(p) ? 'te' : 'en'; if (!bannerTexts[k] && v.bannerText) bannerTexts[k] = v.bannerText; }
      if (seen.google !== x.google) add(x.google ? 'Google Analytics missing after OK' : 'Google request without consent', where);
      if (seen.meta !== x.meta) add(x.meta ? 'Meta pixel missing after OK' : (consented && isCondition ? 'Meta on a condition page' : 'Meta request without consent'), where);
      // After an OK the visit must be counted in the company's own accounts: the pinned IDs (expectations.json trackerIds) and nowhere else.
      if (consented) {
        const ids = v.ids || { gtagConfig: [], fbqInit: [] };
        const gaAsked = v.third.filter((t) => /googletagmanager\.com\/gtag\/js/.test(t.url)).map((t) => (/[?&]id=([^&]+)/.exec(t.url) || [])[1] || '?');
        const gaOther = [...new Set(gaAsked.concat(ids.gtagConfig))].filter((id) => id !== expect.trackerIds.ga4);
        if (gaOther.length || !ids.gtagConfig.length) add('Google Analytics ID wrong', `${where}: config ${ids.gtagConfig.join(',') || 'missing'}${gaOther.length ? ', used ' + gaOther.join(',') : ''}`);
        if (x.meta && (ids.fbqInit.length !== 1 || ids.fbqInit[0] !== expect.trackerIds.metaPixel)) add('Meta pixel ID wrong', `${where}: init ${ids.fbqInit.join(',') || 'missing'}`);
      }
      if (seen.clarity !== x.clarity) add(x.clarity ? 'Clarity missing on an allowed page' : (state === 'accepted' ? 'Clarity on a page that is not allowed' : 'Clarity without Clarity consent'), where);
      if (seen.clarity) sawClarity.add(p);
      // The script must not even define the tracker functions without consent.
      if (!consented && state !== 'accepted' && (v.defined.gtag !== 'undefined' || v.defined.fbq !== 'undefined' || v.defined.clarity !== 'undefined')) add('tracker defined without consent', `${where}: ${JSON.stringify(v.defined)}`);
      // Clarity must be told "analytics yes, ads no", and only when it runs.
      const want = '[["consentv2",{"ad_Storage":"denied","analytics_Storage":"granted"}]]';
      if (x.clarity && v.clarityCalls !== want) add('Clarity consent call wrong', `${where}: ${v.clarityCalls}`);
      if (!x.clarity && v.clarityCalls) add('tracker defined without consent', `${where}: Clarity was called without Clarity consent`);
      // Clarity's own cookies are cleared unless the visitor consented under the new wording; kept (not wrongly cleared) when they did.
      if (!x.cookiesKept && v.clarityCookies.length) add('Clarity cookies not cleared', `${where}: ${v.clarityCookies.join(',')}${why(v)}`);
      if (x.cookiesKept && v.clarityCookies.length !== 2) add('cookies wrongly cleared while consented', where);
      if (v.banner !== x.banner) add(x.banner ? 'banner missing' : 'banner shown though a choice exists', x.banner ? where + why(v) : where);
    }

    // One line first (only the first few entries of a failure are shown): how much of the crawl the host's refusals cost.
    const refusedVisits = rows.filter((r) => !r.v.skipped && r.v.slowDown.length).length;
    if (notMade || refusedVisits) (bad['page errors'] = bad['page errors'] || []).unshift(`${refusedVisits + notMade} of ${rows.length} page visits could not be checked because the host refused the checker (${refusedVisits} refused on every try${notMade ? `, ${notMade} not made: the host was left alone once it kept refusing` : ''})`);
    const rule = (title, okLabel) => rep.ok(!bad[title] || bad[title].length === 0, okLabel, short(bad[title] || [], 4));
    const n = (s) => rows.filter((r) => r.state === s).length;
    const has = (s) => states.includes(s);
    rep.section(`Consent (${label}): ${rows.length} page visits with the real js/fhw-track.js`);
    const flaky = rows.filter((r) => r.v.attempts > 1 && r.v.banner && r.v.earlier.some((e) => !e.slow.length)).map((r) => `${r.p} [${r.state}]: ${earlierText(r.v)}`);
    if (flaky.length) rep.warn(`${flaky.length} page visit(s) showed no banner on the first try and showed it on a retry (a script request failed or was slow)`, short(flaky, 4));
    const recovered = recoveredOf(rows, (r) => `${r.p} [${r.state}]`);
    if (recovered.length) rep.warn(`${recovered.length} page visit(s) were first refused by the host (HTTP 429 or 5xx, "slow down") and were fine after a wait`, short(recovered, 3));
    if (has('none')) rule('Google request without consent', `no Google request before a choice (${n('none')} page visits)`);
    if (has('none')) rule('Meta request without consent', `no Meta request before a choice (${n('none')} page visits)`);
    if (has('none') || has('essential')) rule('Clarity without Clarity consent', `no Clarity request without Clarity consent (${rows.filter((r) => r.state !== 'accepted').length} visits: no choice, "Essential only", and an OK given under older wording)`);
    if (has('essential')) {
      rep.ok(!rows.filter((r) => r.state === 'essential').some((r) => classify(ctx, r.v.third, r.p).google || classify(ctx, r.v.third, r.p).meta || classify(ctx, r.v.third, r.p).clarity), `after "Essential only" no Google, Meta or Clarity request (${n('essential')} page visits)`);
    }
    rule('unknown third party', 'no other outside address is requested by any page, except the ones listed in expectations.json');
    rule('tracker defined without consent', 'without consent the tracker functions (gtag, fbq, clarity) are not even defined');
    rule('Clarity cookies not cleared', 'Clarity cookies (_clck, _clsk) are deleted whenever Clarity has no consent');
    rule('no-tracker page loaded a tracker', 'a page that does not carry the tracker script never loads one');
    rule('page errors', 'every page loads without a server error');
    rule('writes', 'the pages never send a request that changes anything (POST, PUT) while only reading');
    rule('script errors', 'no script error on any page');
    rule('banner missing', 'the privacy banner shows on every page until a choice is made');
    rule('banner shown though a choice exists', 'the banner stays away once a choice is stored');
    rule('Privacy choices link missing', `every page that carries the tracker has the "${expect.privacyChoicesLabel}" link in its footer (English and Telugu)`);
    rule('Privacy choices link on a page without the tracker', 'a page without the tracker has no "Privacy choices" link (it would do nothing)');
    rule('Analytics cookies not cleared', 'Google Analytics and Meta cookies (_ga, _ga_*, _fbp) are deleted whenever there is no OK');
    if (has('accepted-old')) {
      rule('Google Analytics missing after OK', 'after an OK, Google Analytics loads');
      rule('Meta pixel missing after OK', 'after an OK, the Meta pixel loads (except on condition pages)');
      rule('Meta on a condition page', 'the Meta pixel never loads on a page about a health condition');
      rule('Analytics cookies wrongly cleared while consented', 'Google Analytics and Meta cookies are kept for a visitor whose OK still stands');
    }
    if (has('accepted-old') || has('accepted')) { // every mode that includes a visit that said OK (the second price mode only tries "no choice" and "OK")
      rule('Google Analytics ID wrong', `after an OK, every visit is counted in the company's own Google Analytics property (${expect.trackerIds.ga4}) and in no other`);
      rule('Meta pixel ID wrong', `after an OK, every visit is counted in the company's own Meta pixel (${expect.trackerIds.metaPixel}) and in no other`);
    }
    if (has('accepted')) {
      rule('Clarity missing on an allowed page', 'after an OK under the new wording, Clarity loads on the allowed offer pages');
      rule('Clarity on a page that is not allowed', 'Clarity never loads outside the allowed offer pages');
      rule('Clarity consent call wrong', 'Clarity is told "analytics yes, ads no" (consentv2)');
      rule('cookies wrongly cleared while consented', 'Clarity cookies are kept for a visitor who consented under the new wording');
      const wantPaths = pages.filter((p) => expect.clarityPages.includes(nameOf(p)) && !/404/.test(p) && p !== '/owner');
      const missing = wantPaths.filter((p) => !sawClarity.has(p));
      const extra = [...sawClarity].filter((p) => !wantPaths.includes(p));
      rep.ok(missing.length === 0 && extra.length === 0, `Clarity was requested on exactly the ${wantPaths.length} allowed paths (${expect.clarityPages.join(', ')}; English and Telugu)`, `missing ${short(missing, 3).join(' ')} | extra ${short(extra, 3).join(' ')}`);
    }
    // The Telugu text a visitor really sees (after the page's scripts ran, with the banner on screen) is clean as well.
    if (renderedTe.length) {
      const hits = [];
      for (const { p, text } of renderedTe) for (const f of scanText(text, 'rendered')) hits.push(`${p}: ${f.rule} (${f.where})`);
      rep.ok(hits.length === 0, `the Telugu text as the browser shows it (${renderedTe.length} pages, banner included) has no "^", "[[" or stray joiner`, short(hits, 3));
    }
    return { bannerTexts };
  } finally {
    await browser.close();
  }
}

// ---- what clicking the banner does ---------------------------------------------------------------------------------------------
async function clicks(ctx, flows, { gentle = false } = {}) {
  const { rep, expect } = ctx;
  const trackerSrc = (await ctx.page('/js/fhw-track.js')).text;
  const ver = (/CLARITY_CONSENT\s*=\s*'([^']+)'/.exec(trackerSrc) || [])[1];
  const browser = await launch();
  try {
    // 'y' and 'n' press a banner button on a first visit. 'reset' starts from a visitor whose OK stands (with the Google, Meta and Clarity cookies) and presses the footer link
    // "Privacy choices"; 'reset-n' then presses "Essential only". Local runs only: the live site is never made to count a consenting visit.
    const rows = await pool(flows, gentle ? 1 : 3, async ([p, btn]) => {
      const reset = btn === 'reset' ? 'only' : btn === 'reset-n' ? 'essential' : null;
      const opts = reset ? { path: p, seed: { fhw_cookie: 'accepted', fhw_consent_v: ver }, cookies: true, reset, gentle } : { path: p, cookies: true, click: btn, gentle };
      return { p, btn, v: await visitWithRetry(browser, ctx, opts, { expectBanner: !reset }) };
    });
    const bad = [];
    for (const { p, btn, v } of rows) {
      const seen = classify(ctx, v.third, p), name = nameOf(p);
      const where = btn === 'reset' ? `${p} after OK, link "Privacy choices"` : btn === 'reset-n' ? `${p} after OK, link "Privacy choices" then "Essential only"` : `${p} click ${btn === 'y' ? '"OK to analytics"' : '"Essential only"'}`;
      if (v.skipped) { bad.push(`${where}: not made, the host kept refusing the checker`); continue; }
      if (v.slowDown.length) { bad.push(`${where}: ${slowText(v)}`); continue; } // a refused visit says nothing about the banner
      if (btn === 'reset' || btn === 'reset-n') {
        const b0 = bad.length, after = v.afterReset || [];
        if (btn === 'reset') {
          if (!v.banner) bad.push(`${where}: the choice box did not come back`);
          if (v.stored !== null || v.ver !== null) bad.push(`${where}: a choice was still stored (${v.stored}/${v.ver})`);
        } else {
          if (v.banner) bad.push(`${where}: banner still showing`);
          if (v.stored !== 'essential' || v.ver !== null) bad.push(`${where}: stored ${v.stored}/${v.ver}`);
        }
        if (after.length) bad.push(`${where}: asked for ${[...new Set(after.map((t) => t.host))].join(',')} after the link was pressed`);
        if (v.analyticsCookies.length) bad.push(`${where}: Google or Meta cookies left (${v.analyticsCookies.join(',')})`);
        if (v.clarityCookies.length) bad.push(`${where}: Clarity cookies left`);
        if (v.defined.gtag !== 'undefined' || v.defined.fbq !== 'undefined' || v.defined.clarity !== 'undefined') bad.push(`${where}: the tracker was still defined ${JSON.stringify(v.defined)}`);
        for (const e of v.errors) bad.push(`${where}: ${e}`);
        if (bad.length > b0) bad.push(`${where}:${why(v)}`);
        continue;
      }
      const before = bad.length;
      if (v.banner) bad.push(`${where}: banner still showing`);
      if (btn === 'n') {
        if (v.stored !== 'essential' || v.ver !== null) bad.push(`${where}: stored ${v.stored}/${v.ver}`);
        if (seen.google || seen.meta || seen.clarity || v.third.length) bad.push(`${where}: requested ${v.third.map((t) => t.host).join(',')}`);
        if (v.clarityCookies.length) bad.push(`${where}: Clarity cookies left`);
      } else {
        if (v.stored !== 'accepted' || v.ver !== ver) bad.push(`${where}: stored ${v.stored}/${v.ver}, expected accepted/${ver}`);
        if (!seen.google) bad.push(`${where}: no Google Analytics`);
        if (seen.meta === expect.conditionPages.includes(name)) bad.push(`${where}: Meta ${seen.meta ? 'loaded on a condition page' : 'missing'}`);
        if (seen.clarity !== expect.clarityPages.includes(name)) bad.push(`${where}: Clarity ${seen.clarity ? 'loaded on a page that is not allowed' : 'missing on an allowed page'}`);
      }
      for (const e of v.errors) bad.push(`${where}: ${e}`);
      if (bad.length > before) bad.push(`${where}:${why(v)}`);
    }
    const flaky = rows.filter((r) => r.v.attempts > 1 && r.v.earlier.some((e) => !e.slow.length) && !r.v.errors.some((e) => e.startsWith('no banner button'))).map((r) => `${r.p}: ${earlierText(r.v)}`);
    if (flaky.length) rep.warn(`${flaky.length} banner click flow(s) needed a retry (the banner was not there on the first try)`, short(flaky, 4));
    const recovered = recoveredOf(rows, (r) => `${r.p} click ${r.btn}`);
    if (recovered.length) rep.warn(`${recovered.length} banner click flow(s) were first refused by the host (HTTP 429 or 5xx, "slow down") and were fine after a wait`, short(recovered, 3));
    const nReset = rows.filter((r) => r.btn === 'reset' || r.btn === 'reset-n').length;
    rep.ok(bad.length === 0, `clicking the banner${nReset ? ' and the "Privacy choices" link' : ''} does what it says (${rows.length} flows: "Essential only" and "OK to analytics"${nReset ? `, and from a visitor whose OK stands the footer link, which brings the box back and deletes the Google, Meta and Clarity cookies (${nReset})` : ''}, English and Telugu, offer, condition and form pages)`, short(bad, 8));
  } finally {
    await browser.close();
  }
}

// ---- the privacy policy and the banner name every tool ----------------------------------------------------------------------------
async function disclosure(ctx, bannerTexts) {
  const { rep, expect } = ctx;
  const src = (await ctx.page('/js/fhw-track.js')).text;
  const hosts = [...new Set([...src.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].map((m) => m[1].toLowerCase()))];
  const known = (h) => expect.trackerTools.find((t) => h === t.host || h.endsWith('.' + t.host));
  const unknown = hosts.filter((h) => !known(h));
  rep.ok(unknown.length === 0, `js/fhw-track.js can load only tools that are listed in qa/expectations.json (${hosts.join(', ')})`, `not listed: ${unknown.join(', ')}. Name the new tool in the privacy policy and the banner (English and Telugu) first, then list it`);
  const tools = [...new Map(hosts.map(known).filter(Boolean).map((t) => [t.tool, t])).values()];
  for (const [label, p] of [['English', '/privacy-policy.html'], ['Telugu', '/te/privacy-policy.html']]) {
    const r = await ctx.page(p);
    const text = H.readable(r.text).map((x) => x.text).join(' ').toLowerCase();
    const missing = tools.filter((t) => !t.names.every((n) => text.includes(n.toLowerCase()))).map((t) => t.tool);
    rep.ok(r.status === 200 && missing.length === 0, `the ${label} privacy policy names every tool the script can load (${tools.map((t) => t.tool).join(', ')})`, `missing: ${missing.join(', ')}`);
  }
  for (const [label, text] of [['English', bannerTexts.en], ['Telugu', bannerTexts.te]]) {
    if (!text && ctx.hostRefusing) { rep.warn(`the ${label} cookie banner could not be read: the host refused the visits that would have shown it`); continue; }
    const missing = tools.filter((t) => !t.names.every((n) => (text || '').toLowerCase().includes(n.toLowerCase()))).map((t) => t.tool);
    rep.ok(!!text && missing.length === 0, `the ${label} cookie banner names every tool the script can load`, text ? `missing: ${missing.join(', ')}` : 'the banner did not show');
  }
  // The pay pop-up script loads Razorpay when someone presses Pay: the policy must name it too.
  const co = (await ctx.page('/js/checkout.js')).text;
  const payHosts = [...new Set([...co.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].map((m) => m[1].toLowerCase()))];
  const payUnknown = payHosts.filter((h) => !expect.payTools.some((t) => h === t.host || h.endsWith('.' + t.host)) && !expect.linkOnlyHosts.includes(h));
  rep.ok(payUnknown.length === 0, 'js/checkout.js loads only the payment tool that is listed (Razorpay)', `not listed: ${payUnknown.join(', ')}`);
  const policy = H.readable((await ctx.page('/privacy-policy.html')).text).map((x) => x.text).join(' ').toLowerCase();
  rep.ok(expect.payTools.every((t) => t.names.every((n) => policy.includes(n.toLowerCase()))), 'the privacy policy names the payment tool (Razorpay)');
  // 18 Dec 2026: a visitor can change or withdraw the choice with the footer link, and both policies say so (the Telugu one is a short summary written in Telugu with English words).
  const label = String(expect.privacyChoicesLabel).toLowerCase();
  const policyTe = H.readable((await ctx.page('/te/privacy-policy.html')).text).map((x) => x.text).join(' ').toLowerCase();
  rep.ok(policy.includes(label) && policyTe.includes(label), `the English and Telugu privacy policy tell people where to change or withdraw their choice (the "${expect.privacyChoicesLabel}" link at the bottom of every page)`, `${policy.includes(label) ? '' : 'the English policy does not name it. '}${policyTe.includes(label) ? '' : 'the Telugu policy does not name it.'}`);
}

// ---- the tracking IDs are the company's own -------------------------------------------------------------------------------------------
// 18 Dec 2026: the Google Analytics and Meta pixel IDs the site had carried since before the 11 Dec audit were in none of the owner's accounts (searched in all five
// logged-in Chrome windows), so every visit that said OK was counted in an account nobody could open. js/fhw-track.js now holds the company's own IDs, pinned in
// expectations.json: a changed or reverted ID turns the gate red, and the retired ones must not be served by any script or page. (After an OK, the matrix above checks
// that a visit in a real browser really uses them.) Plain requests only; on the real site this adds just the two older script files, the rest is already fetched.
async function trackerIds(ctx, { everyPage }) {
  const { rep, expect } = ctx;
  const want = expect.trackerIds, retired = expect.retiredTrackerIds;
  const tr = await ctx.page('/js/fhw-track.js');
  if (tr.status !== 200) { rep.warn(`js/fhw-track.js could not be read (HTTP ${tr.status}), so its tracking IDs were not checked`); return; }
  const grab = (name) => (new RegExp(`${name}:\\s*'([^']*)'`).exec(tr.text) || [])[1];
  const got = { ga4: grab('GA4_ID'), metaPixel: grab('META_PIXEL_ID'), clarity: grab('CLARITY_ID') };
  for (const [k, label] of [['ga4', 'Google Analytics'], ['metaPixel', 'Meta pixel'], ['clarity', 'Microsoft Clarity']]) {
    rep.ok(got[k] === want[k], `js/fhw-track.js carries the company's own ${label} ID (${want[k]})`, `it holds ${JSON.stringify(got[k])}. If the change is on purpose, change qa/expectations.json (trackerIds) in the same commit; the new ID must belong to an account the owner can open`);
  }
  const files = ['/js/fhw-track.js', '/js/site.js', '/assets/site.js', '/', '/te/'];
  if (everyPage) { if (!ctx.sitemap.length) await ctx.loadSitemap(); for (const p of ctx.sitemapPaths) if (!files.includes(p)) files.push(p); }
  const hits = [];
  await pool(files, 6, async (f) => {
    const r = await ctx.page(f);
    if (r.status !== 200) return; // a file that is not there holds no ID
    for (const id of retired) if (r.text.includes(id)) hits.push(`${f} holds ${id}`);
  });
  rep.ok(hits.length === 0, `no served script or page holds a retired tracking ID (${files.length} files read; the earlier Google Analytics and Meta pixel IDs were in no account of ours)`, short(hits, 4));
}

// ---- entry points ---------------------------------------------------------------------------------------------------------------------
function pagePaths(ctx, extra) {
  return [...new Set(ctx.sitemapPaths.concat(extra))];
}

async function local(ctx, { full }) {
  const { rep } = ctx;
  if (!ctx.sitemap.length) await ctx.loadSitemap();
  const pages = pagePaths(ctx, ['/index.html', '/te/index.html', '/404.html', '/te/404.html', '/owner']);
  const states = full ? ['none', 'essential', 'accepted-old', 'accepted-stale', 'accepted'] : ['none', 'accepted'];
  const res = await matrix(ctx, { states, pages, label: full ? 'all five states, every page' : 'no choice and OK, every page' });
  if (full) {
    rep.section("Tracking IDs: the site counts visits only in the company's own accounts");
    await trackerIds(ctx, { everyPage: true });
    rep.section('Consent: clicking the banner');
    await clicks(ctx, [['/programme.html', 'y'], ['/programme.html', 'n'], ['/pcos.html', 'y'], ['/check-in.html', 'y'], ['/te/review.html', 'y'], ['/te/pcos.html', 'y'], ['/te/programme.html', 'n'], ['/', 'y'],
      ['/programme.html', 'reset'], ['/te/programme.html', 'reset'], ['/pcos.html', 'reset'], ['/review.html', 'reset-n'], ['/te/review.html', 'reset-n']]);
    rep.section('Consent: the privacy policy and the banner name every tool');
    if (res) await disclosure(ctx, res.bannerTexts);
  }
}

// Does the host turn the test browser away with its own bot wall (lib/blockpage.js)? One light visit to the home page, made first on the real site. If it does, nothing
// a browser could say about the pages is worth judging today: say so once, stop asking (ctx.hostRefusing, which the booking and hosted-library checks also honour, so
// they stand down too) and do not try to get past it. On a local copy there is no such host, so this does nothing there. Any other outcome (a refusal to slow down, an
// error, a slow answer) is NOT judged here: the page visits below retry and report those as they always did.
async function standDownIfBlocked(ctx) {
  if (!ctx.real) return false;
  const { rep } = ctx;
  const browser = await launch();
  let v;
  try { v = await visit(browser, ctx, { path: '/', gentle: true }); } finally { await browser.close(); }
  if (hostTurnedAway(ctx, v.status, v.title)) {
    ctx.hostRefusing = true;
    rep.warn(`the host showed the test browser its own "${(v.title || 'Checking your browser').slice(0, 40)}" page (HTTP ${v.status}), so the cookie banner, the booking window and the page animations were not tried in a browser today`,
      'The checks do not try to get past it. The pages themselves were still read and checked with plain requests (pages, seo, telugu, noprice, security and the file comparison).');
    return true;
  }
  if (v.status === 200) rep.ok(true, 'the host shows the home page to the test browser (it is not turned away)');
  return false;
}

async function live(ctx) {
  const { rep } = ctx;
  rep.section('Consent (live): the host lets the test browser in');
  if (await standDownIfBlocked(ctx)) return; // the host's own browser-check page: one warning and nothing else (qa/checks/monitor.js holds that contract), so the ID check below waits for this answer
  rep.section("Tracking IDs (live): the site counts visits only in the company's own accounts");
  await trackerIds(ctx, { everyPage: false });
  if (!ctx.sitemap.length) await ctx.loadSitemap();
  const pages = pagePaths(ctx, ['/404.html', '/te/404.html', '/owner']);
  const res = await matrix(ctx, { states: ['none', 'essential'], pages, label: 'live site: no choice and "Essential only", every page', gentle: true });
  rep.section('Consent (live): the banner on the live site');
  await clicks(ctx, [['/programme.html', 'n'], ['/te/review.html', 'n']], { gentle: true });
  rep.section('Consent (live): the privacy policy and the banner name every tool');
  if (res) await disclosure(ctx, res.bannerTexts);
}

module.exports = { local, live, nameOf, standDownIfBlocked };
