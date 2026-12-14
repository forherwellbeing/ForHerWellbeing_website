'use strict';
// Pages: the sitemap, every address in it (English and Telugu), the pages' own files, and what a wrong address does.
// Read-only: GET requests only, so it is safe against the live site.
const H = require('../lib/html');
const { pool } = require('../lib/http');

const short = (arr, n = 6) => arr.slice(0, n).concat(arr.length > n ? ['... +' + (arr.length - n) + ' more'] : []);

// One address from a page, resolved against that page. Returns a path on this site, or null when it points elsewhere or is not a page.
function localPath(href, pagePath, ctx) {
  if (!href || /^(#|mailto:|tel:|javascript:|data:|sms:|whatsapp:)/i.test(href)) return null;
  let u;
  try { u = new URL(href, 'https://www.forherwellbeing.com' + pagePath); } catch (e) { return null; }
  const own = new URL(ctx.expect.canonicalHost).host;
  if (u.host !== own && u.host !== 'forherwellbeing.com') return null;
  return u.pathname + u.search;
}

// A path that answers 200, or answers with one redirect that lands on a 200.
async function lands(ctx, p) {
  let r = await ctx.page(p);
  for (let hop = 0; hop < 2 && r.status >= 300 && r.status < 400 && r.location; hop++) {
    const next = localPath(r.location, p, ctx);
    if (!next) return { ok: false, why: p + ' redirects away to ' + r.location };
    r = await ctx.page(next);
  }
  return { ok: r.status === 200, why: p + ' ' + (r.status || r.error) };
}

module.exports = async function pages(ctx) {
  const { rep, expect } = ctx;
  rep.section('Pages: the sitemap and every page in it');

  const sm = await ctx.loadSitemap();
  const smr = ctx.sitemapResponse;
  rep.ok(smr.status === 200 && /xml/i.test(smr.headers.get('content-type') || ''), 'sitemap.xml answers 200 as XML', `${smr.status} ${smr.headers.get('content-type') || ''} ${smr.error || ''}`);
  if (!sm.length) return rep.fail('sitemap has no addresses, the page checks cannot run');
  rep.ok(sm.length >= expect.minSitemapUrls, `sitemap lists ${sm.length} addresses (at least ${expect.minSitemapUrls} expected)`, sm.length);
  const seen = new Set(); const dupes = [];
  for (const e of sm) { if (seen.has(e.loc)) dupes.push(e.loc); seen.add(e.loc); }
  rep.ok(dupes.length === 0, 'no address is listed twice in the sitemap', short(dupes));
  const offHost = sm.filter((e) => !e.loc.startsWith(expect.canonicalHost + '/'));
  rep.ok(offHost.length === 0, `every sitemap address is on ${expect.canonicalHost}`, short(offHost.map((e) => e.loc)));
  const en = sm.filter((e) => e.lang === 'en'), te = sm.filter((e) => e.lang === 'te');
  rep.ok(en.length >= 20 && te.length >= 20, `the sitemap has ${en.length} English and ${te.length} Telugu pages (at least 20 of each)`);

  // Every address answers 200: no redirect, no error page, no empty page.
  const got = await pool(sm, 6, async (e) => ({ e, r: await ctx.page(e.path) }));
  for (const [label, lang] of [['English', 'en'], ['Telugu', 'te']]) {
    const mine = got.filter((g) => g.e.lang === lang);
    const bad = mine.filter(({ r }) => r.status !== 200);
    rep.ok(bad.length === 0, `all ${mine.length} ${label} sitemap pages answer 200`, short(bad.map(({ e, r }) => `${e.path} ${r.status || r.error}${r.location ? ' -> ' + r.location : ''}`)));
  }
  const notHtml = got.filter(({ r }) => r.status === 200 && (!/text\/html/i.test(r.headers.get('content-type') || '') || r.text.length < 3000 || !/<\/html>\s*$/i.test(r.text.trim())));
  rep.ok(notHtml.length === 0, 'every page is a complete HTML page (not empty, not cut short)', short(notHtml.map(({ e, r }) => `${e.path} ${r.text.length} bytes`)));

  // Pages must have a title and a description, and every data block (the Ask-us panel, the structured data) must be valid JSON.
  const noMeta = [], badJson = [];
  for (const { e, r } of got) {
    if (r.status !== 200) continue;
    const title = /<title>\s*([^<]{3,})/i.exec(r.text);
    const desc = [...r.text.matchAll(/<meta\b[^>]*>/gi)].map((m) => H.attrsOf(m[0])).some((a) => (a.name || '').toLowerCase() === 'description' && (a.content || '').trim().length >= 8);
    if (!title || !desc) noMeta.push(e.path);
    for (const b of H.jsonBlocks(r.text)) if (b.error) badJson.push(`${e.path}: ${b.error}`);
  }
  rep.ok(noMeta.length === 0, 'every page has a title and a meta description', short(noMeta));
  rep.ok(badJson.length === 0, 'every JSON data block on every page is valid (Ask-us panel, structured data)', short(badJson, 4));

  // Unknown addresses must say 404 (not 200) in English and Telugu: a page that answers 200 for anything gets indexed as junk.
  for (const p of ['/__fhw-qa-404-probe', '/te/__fhw-qa-404-probe']) {
    const r = await ctx.page(p);
    rep.ok(r.status === 404, `an unknown address answers 404 (${p})`, r.status || r.error);
  }

  // The files every page loads: styles and scripts must load, or the page is broken for everyone.
  const own = got.filter(({ r }) => r.status === 200);
  const need = new Map(), pics = new Map(), anchors = new Map();
  const add = (map, p, from) => { if (p && !map.has(p)) map.set(p, from); };
  for (const { e, r } of own) {
    for (const s of H.scriptSrcs(r.text)) add(need, localPath(s, e.path, ctx), e.path);
    for (const s of H.stylesheetHrefs(r.text)) add(need, localPath(s, e.path, ctx), e.path);
    for (const s of H.imageSrcs(r.text)) add(pics, localPath(s, e.path, ctx), e.path);
    for (const s of H.anchorHrefs(r.text)) add(anchors, localPath(s.split('#')[0], e.path, ctx), e.path);
  }
  const needBad = (await pool([...need.keys()], 6, async (p) => ({ p, r: await ctx.page(p) }))).filter(({ r }) => r.status !== 200);
  rep.ok(need.size > 0 && needBad.length === 0, `all ${need.size} scripts and style sheets the pages use load`, short(needBad.map(({ p, r }) => `${p} ${r.status || r.error} (used by ${need.get(p)})`)));
  const picBad = (await pool([...pics.keys()], 6, async (p) => ({ p, r: await ctx.page(p) }))).filter(({ r }) => r.status !== 200);
  rep.ok(picBad.length === 0, `all ${pics.size} pictures the pages use load`, short(picBad.map(({ p, r }) => `${p} ${r.status || r.error} (used by ${pics.get(p)})`)));
  const linkRes = await pool([...anchors.keys()], 6, async (p) => ({ p, res: await lands(ctx, p) }));
  const linkBad = linkRes.filter(({ res }) => !res.ok);
  rep.ok(linkBad.length === 0, `all ${anchors.size} links between our own pages work`, short(linkBad.map(({ p, res }) => `${res.why} (linked from ${anchors.get(p)})`)));
};

module.exports.localPath = localPath;
