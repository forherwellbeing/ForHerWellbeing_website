'use strict';
// Reads sitemap.xml: each <url> with its <loc> and its hreflang alternates (<xhtml:link rel="alternate" hreflang href>).
const { decodeEntities } = require('./html');

function parseSitemap(xml) {
  const entries = [];
  for (const m of String(xml).matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const block = m[1];
    const loc = decodeEntities(((/<loc>\s*([^<]*?)\s*<\/loc>/.exec(block)) || [])[1] || '');
    const alts = {};
    for (const a of block.matchAll(/<xhtml:link\b([^>]*?)\/?>/g)) {
      const hl = /hreflang="([^"]+)"/.exec(a[1]);
      const href = /href="([^"]+)"/.exec(a[1]);
      if (hl && href) alts[hl[1]] = decodeEntities(href[1]);
    }
    let pathname = '';
    try { const u = new URL(loc); pathname = u.pathname + u.search; } catch (e) { pathname = ''; }
    entries.push({ loc, path: pathname, alts, lang: /^\/te(\/|$)/.test(pathname) ? 'te' : 'en' });
  }
  return entries;
}

module.exports = { parseSitemap };
