'use strict';
// SEO: each page's canonical address and hreflang pairs must say what the sitemap says, and nothing may tell search engines
// to stay away. Read-only: GET requests only.
const H = require('../lib/html');

const short = (arr, n = 5) => arr.slice(0, n).concat(arr.length > n ? ['... +' + (arr.length - n) + ' more'] : []);
const same = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

module.exports = async function seo(ctx) {
  const { rep, expect } = ctx;
  rep.section('SEO: canonical and hreflang pairs match the sitemap');
  if (!ctx.sitemap.length) await ctx.loadSitemap();
  const sm = ctx.sitemap;
  const byLoc = new Map(sm.map((e) => [e.loc, e]));

  // The sitemap itself must be consistent: each page lists itself, its twin and x-default; the twin lists the same set back.
  const selfBad = [], twinBad = [], dangling = [], xdefBad = [], langBad = [], missingTwin = [];
  for (const e of sm) {
    // A page with no hreflang at all (an English-only page) is fine; a page that has hreflang must list itself.
    if (Object.keys(e.alts).length && e.alts[e.lang] !== e.loc) selfBad.push(`${e.path} does not list itself as hreflang=${e.lang}`);
    for (const [hl, href] of Object.entries(e.alts)) {
      const other = byLoc.get(href);
      if (!other) { dangling.push(`${e.path} lists ${href}, which is not in the sitemap`); continue; }
      if (!same(other.alts, e.alts)) twinBad.push(`${e.path} and ${other.path} list different pairs`);
    }
    if (Object.keys(e.alts).length && e.alts['x-default'] !== e.alts.en) xdefBad.push(`${e.path}: x-default is not the English address`);
    if (e.lang === 'en' && !e.alts.te && !expect.englishOnlyPages.includes(e.path)) missingTwin.push(e.path);
    if (e.lang === 'te' && !e.alts.en) twinBad.push(`${e.path} has no English twin`);
  }
  rep.ok(selfBad.length === 0, 'each sitemap entry lists itself in its own hreflang set', short(selfBad));
  rep.ok(dangling.length === 0 && twinBad.length === 0, 'English and Telugu twins list the same pairs back at each other', short(dangling.concat(twinBad)));
  rep.ok(xdefBad.length === 0, 'x-default is the English address everywhere', short(xdefBad));
  if (missingTwin.length) rep.warn('English pages without a Telugu twin (add the Telugu page, or list the page under englishOnlyPages in qa/expectations.json)', short(missingTwin));

  // Each real page must say the same as the sitemap.
  const canonBad = [], hreflangBad = [], htmlLangBad = [], noindexBad = [];
  for (const e of sm) {
    const r = await ctx.page(e.path);
    if (r.status !== 200) continue; // the pages check already reports this
    const ls = H.links(r.text);
    const canon = ls.filter((l) => /\bcanonical\b/i.test(l.rel || '')).map((l) => l.href);
    if (canon.length !== 1 || canon[0] !== e.loc) canonBad.push(`${e.path}: canonical is ${canon.length ? canon.join(' and ') : 'missing'}, sitemap says ${e.loc}`);
    const alts = {};
    for (const l of ls) if (/\balternate\b/i.test(l.rel || '') && l.hreflang) alts[l.hreflang] = l.href;
    if (!same(alts, e.alts)) hreflangBad.push(`${e.path}: page says ${JSON.stringify(alts)}, sitemap says ${JSON.stringify(e.alts)}`);
    const lang = H.htmlLang(r.text);
    if (!(lang === e.lang || lang.startsWith(e.lang + '-'))) htmlLangBad.push(`${e.path}: <html lang="${lang}">`);
    const robots = H.metaRobots(r.text).join(' ') + ' ' + (r.headers.get('x-robots-tag') || '');
    if (/noindex|none/i.test(robots)) noindexBad.push(`${e.path}: ${robots.trim()}`);
  }
  rep.ok(canonBad.length === 0, `each of ${sm.length} pages has one canonical address, equal to its sitemap address`, short(canonBad));
  rep.ok(hreflangBad.length === 0, `each of ${sm.length} pages lists the same hreflang pairs as the sitemap`, short(hreflangBad, 3));
  rep.ok(htmlLangBad.length === 0, 'each page declares its own language (en or te) in <html lang>', short(htmlLangBad));
  rep.ok(noindexBad.length === 0, 'no sitemap page tells search engines to stay away (noindex)', short(noindexBad));

  // robots.txt must stay open, and must point at the sitemap.
  const rb = await ctx.page('/robots.txt');
  const lines = rb.text.split(/\r?\n/).map((l) => l.trim());
  rep.ok(rb.status === 200, 'robots.txt answers 200', rb.status);
  rep.ok(!lines.some((l) => /^disallow:\s*\/\s*$/i.test(l) || /^disallow:\s*\/te\/?\s*$/i.test(l)), 'robots.txt does not shut out the whole site or the Telugu pages', lines.filter((l) => /^disallow/i.test(l)).join(' | '));
  rep.ok(lines.some((l) => l.toLowerCase() === `sitemap: ${expect.canonicalHost}/sitemap.xml`), 'robots.txt names the sitemap', lines.filter((l) => /^sitemap/i.test(l)).join(' | '));
};
