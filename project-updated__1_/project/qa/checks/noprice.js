'use strict';
// No price on any public page or public API (owner's rule of 13 Dec 2026, "Yes take price off"). Ported from qa-harness/noprice-check.js
// and widened: every page of both pricing versions (the 1 January pages too), prices written in words, data strings, public APIs,
// llms.txt and the site's scripts. READ-ONLY: GET requests only, so it is safe against the live site.
//
// The two places that DO carry an amount, by design, are the booking step: /api/plans (read by the pay pop-up) and js/checkout.js.
// Both are checked for what they must say instead.
const H = require('../lib/html');
const { PRICEY, priceInText, around } = require('../lib/prices');
const { pool } = require('../lib/http');

const short = (arr, n = 5) => arr.slice(0, n).concat(arr.length > n ? ['... +' + (arr.length - n) + ' more'] : []);

function findings(html) {
  const out = [];
  const raw = PRICEY.exec(html);
  if (raw) out.push(`"${raw[0]}" in the page source: ...${around(html, raw.index)}`);
  for (const piece of H.readable(html)) {
    const f = priceInText(piece.text);
    if (f) out.push(`${f.rule} in ${piece.kind}: ...${around(piece.text, f.at)}`);
  }
  return out;
}

const OLD_LABELS = /Book a consult(?!ation)|Talk to Dr Raga Deepthi,|Consult book చేయండి|Book a 45-minute consult/;
const GOOD_LABELS = ['Book a one-to-one consultation', 'One-to-one consultation book చేయండి'];

module.exports = async function noprice(ctx) {
  const { rep, expect } = ctx;
  rep.section('No price on any public page or public API');
  if (!ctx.sitemap.length) await ctx.loadSitemap();

  // 1. Every page, English and Telugu, both pricing versions.
  const normal = [...new Set(ctx.sitemapPaths.concat(['/404.html', '/te/404.html']))];
  const preview = ctx.sitemapPaths.map((p) => '/preview-2027' + p);
  const fetched = await pool(normal.concat(preview), 6, async (p) => ({ p, r: await ctx.page(p) }));
  const pageBad = [], notThere = [];
  for (const { p, r } of fetched) {
    if (r.status !== 200 && !/404/.test(p)) { notThere.push(`${p} ${r.status || r.error}`); continue; }
    for (const f of findings(r.text)) pageBad.push(`${p}: ${f}`);
  }
  rep.ok(notThere.length === 0, `all ${normal.length} pages and ${preview.length} previews of the 1 January pages can be read`, short(notThere));
  rep.ok(pageBad.length === 0, `no rupee sign, price data or price wording on any of ${normal.length} pages (English and Telugu)`, short(pageBad.filter((x) => !x.startsWith('/preview-2027')), 3));
  rep.ok(pageBad.filter((x) => x.startsWith('/preview-2027')).length === 0, `the ${preview.length} pages for 1 January carry no price either`, short(pageBad.filter((x) => x.startsWith('/preview-2027')), 3));

  // 1b. The free guide page is noindex, so it is not in the sitemap and the loop above never read it (it kept an old consult price until
  // 17 Dec). Read it on its own, same rule. Its PDF is built from the same text; the guide's build script refuses to build with a price in it.
  const guide = await ctx.page('/guides/pcos-starter-guide/');
  const guideBad = guide.status === 200 ? findings(guide.text) : [];
  rep.ok(guide.status === 200 && guideBad.length === 0, 'the free PCOS Starter Guide page carries no price', guide.status === 200 ? short(guideBad, 3) : `the page answered ${guide.status || guide.error}`);

  // 2. Public APIs and plain files: no price, no price-like key.
  const apis = ['/api/health', '/api/health?strict=1', '/api/schedule', '/llms.txt', '/robots.txt', '/sitemap.xml'];
  const apiBad = [];
  for (const p of apis) {
    const r = await ctx.page(p);
    if (r.status !== 200) { apiBad.push(`${p} answered ${r.status || r.error}`); continue; }
    const m = PRICEY.exec(r.text);
    if (m) apiBad.push(`${p}: "${m[0]}" ...${around(r.text, m.index)}`);
    const w = priceInText(r.text);
    if (w && !m) apiBad.push(`${p}: ${w.rule} ...${around(r.text, w.at)}`);
    if (r.json) {
      const keys = [];
      (function walk(n) { if (Array.isArray(n)) n.forEach(walk); else if (n && typeof n === 'object') for (const [k, v] of Object.entries(n)) { keys.push(k); walk(v); } })(r.json);
      const bad = keys.filter((k) => /^(amount|price|prices|fee|fees|cost|revenue|total|currency|inr)$/i.test(k));
      if (bad.length) apiBad.push(`${p}: has price-like keys ${bad.join(', ')}`);
    }
  }
  rep.ok(apiBad.length === 0, `no price in ${apis.length} public APIs and plain files (health, schedule, llms.txt, robots.txt, sitemap.xml)`, short(apiBad));

  // 3. The site's own scripts (except the pay pop-up) must not know a price.
  const scripts = ['/js/site.js', '/js/fhw-track.js'];
  const scriptBad = [];
  for (const p of scripts) {
    const r = await ctx.page(p);
    if (r.status !== 200) { scriptBad.push(`${p} answered ${r.status || r.error}`); continue; }
    const m = PRICEY.exec(r.text);
    if (m) scriptBad.push(`${p}: "${m[0]}" ...${around(r.text, m.index)}`);
  }
  rep.ok(scriptBad.length === 0, `no price in the site scripts (${scripts.join(', ')})`, short(scriptBad));

  // 4. The consult button says the same thing everywhere; the old wordings are gone.
  const pagesText = new Map();
  for (const { p, r } of fetched) if (r.status === 200) pagesText.set(p, r.text);
  const progEn = H.visibleText(pagesText.get('/programme.html') || ''), progTe = H.visibleText(pagesText.get('/te/programme.html') || '');
  rep.ok(progEn.includes(GOOD_LABELS[0]), 'programme page says "Book a one-to-one consultation"');
  rep.ok(progTe.includes(GOOD_LABELS[1]), 'Telugu programme page says "One-to-one consultation book చేయండి"');
  const buttons = [];
  for (const [p, html] of pagesText) {
    if (p.startsWith('/preview-2027')) continue;
    for (const m of html.matchAll(/<a [^>]*data-buy="consult"[^>]*>([\s\S]*?)<\/a>/g)) buttons.push([p, H.visibleText(m[1])]);
  }
  const labels = [...new Set(buttons.map((b) => b[1]))];
  rep.ok(buttons.length >= 8 && labels.every((l) => GOOD_LABELS.includes(l)), `all ${buttons.length} consult buttons use the one-to-one wording`, labels);
  const oldHits = [...pagesText].filter(([, html]) => OLD_LABELS.test(H.visibleText(html))).map(([p]) => p);
  rep.ok(oldHits.length === 0, 'no old consult button wording is left on any page', short(oldHits));

  // 5. WhatsApp messages that open from a page carry no price.
  const wa = [];
  for (const html of pagesText.values()) for (const m of html.matchAll(/https:\/\/wa\.me\/\d+\?text=([^"'<\s]*)/g)) { try { wa.push(decodeURIComponent(m[1])); } catch (e) { wa.push(m[1]); } }
  const waBad = wa.filter((x) => /₹|\d{3}/.test(x.replace(/\+?\d{10,}/g, '')));
  rep.ok(wa.length > 20 && waBad.length === 0, `${wa.length} WhatsApp links, none with a price`, short(waBad, 3));

  // 6. The price shows only at the booking step: /api/plans says exactly what the ladder says, nothing extra is public.
  const pl = await ctx.page('/api/plans');
  const plans = (pl.json && pl.json.plans) || [];
  const ladder = expect.planAmounts[ctx.pricing];
  const wrong = Object.entries(ladder).filter(([id, amt]) => { const p = plans.find((x) => x.id === id); return !p || p.amount !== amt; }).map(([id, amt]) => `${id}: expected ${amt}, got ${(plans.find((x) => x.id === id) || {}).amount}`);
  rep.ok(pl.status === 200 && wrong.length === 0, `/api/plans (the pay pop-up) shows the ${ctx.pricing} amounts: ${Object.entries(ladder).map(([k, v]) => k + ' ' + v).join(', ')}`, wrong.length ? wrong : pl.status);
  rep.ok(!plans.some((x) => /test/i.test(x.id || '')), 'no test plan is offered to the public', plans.map((x) => x.id));

  // 7. The pay pop-up script shows the amount and "Pay ..." on its button, and no longer tells her about other prices.
  const co = await ctx.page('/js/checkout.js');
  rep.ok(co.status === 200 && !/Year-end|From 1 Jan|co-rise|plan\.regular/.test(co.text), 'checkout.js has no year-end tag or "from 1 Jan" line');
  rep.ok(/inr\(plan\.amount\)/.test(co.text) && /Pay '\s*\+\s*inr\(current\.amount\)/.test(co.text), 'checkout.js still shows the amount and "Pay ..." on the button');
};
