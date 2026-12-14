'use strict';
// Small, dependency-free helpers for reading the site's own static HTML (the pages are built by website-build/site-src/build.py,
// so their shape is regular). Anything that needs a real browser lives in checks/consent.js instead.

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', hellip: '…', copy: '©', middot: '·', bull: '•', times: '×', rarr: '→', larr: '←', deg: '°', plusmn: '±' };

function decodeEntities(s) {
  return String(s)
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch (e) { return m; } })
    .replace(/&#(\d+);/g, (m, d) => { try { return String.fromCodePoint(parseInt(d, 10)); } catch (e) { return m; } })
    .replace(/&([a-z]+);/gi, (m, n) => (Object.hasOwn(NAMED, n.toLowerCase()) ? NAMED[n.toLowerCase()] : m));
}

const INLINE = /^(span|b|i|em|strong|small|sup|sub|abbr|mark|code|u|font|s|cite|q|time|bdi|bdo)$/i;

// The text a visitor reads on the page: no scripts, styles, comments or inline pictures. Inline tags (<b>, <span>) are removed
// without leaving a gap, so a word split by markup stays one word; every other tag becomes a space.
function visibleText(html) {
  const stripped = String(html)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style\s*>/gi, ' ')
    .replace(/<noscript\b[\s\S]*?<\/noscript\s*>/gi, ' ')
    .replace(/<svg\b[\s\S]*?<\/svg\s*>/gi, ' ')
    .replace(/<\/?([a-z][a-z0-9-]*)\b[^>]*>/gi, (m, tag) => (INLINE.test(tag) ? '' : ' '));
  return decodeEntities(stripped).replace(/[ \t\r\n\f\v]+/g, ' ').trim();
}

// Words a visitor can also meet outside the body text: image descriptions, tooltips, form hints, the page title and the
// meta description / share-card text.
function attributeText(html) {
  const out = [];
  const h = String(html);
  for (const m of h.matchAll(/\b(?:alt|title|aria-label|placeholder)="([^"]*)"/gi)) out.push(decodeEntities(m[1]));
  for (const m of h.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    const name = (/\b(?:name|property)="([^"]+)"/i.exec(tag) || [])[1] || '';
    const content = (/\bcontent="([^"]*)"/i.exec(tag) || [])[1];
    if (content && /^(description|og:title|og:description|twitter:title|twitter:description)$/i.test(name)) out.push(decodeEntities(content));
  }
  const title = /<title>([\s\S]*?)<\/title>/i.exec(h);
  if (title) out.push(decodeEntities(title[1]));
  return out.filter(Boolean);
}

// Every script block that holds data (JSON or JSON-LD). Returns { parsed, error } per block; the text strings inside are what
// the page's own script later shows to the visitor (the "Ask us" panel, the FAQ).
function jsonBlocks(html) {
  const out = [];
  for (const m of String(html).matchAll(/<script\b[^>]*type="application\/(?:ld\+)?json"[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    try { out.push({ parsed: JSON.parse(m[1]), raw: m[1] }); } catch (e) { out.push({ parsed: null, raw: m[1], error: String(e.message || e) }); }
  }
  return out;
}

function jsonStrings(node, acc = []) {
  if (typeof node === 'string') acc.push(node);
  else if (Array.isArray(node)) for (const x of node) jsonStrings(x, acc);
  else if (node && typeof node === 'object') for (const x of Object.values(node)) jsonStrings(x, acc);
  return acc;
}

// Everything a visitor can read on a static page, as labelled pieces: [{ kind: 'text' | 'attribute' | 'data', text }].
function readable(html) {
  const pieces = [{ kind: 'text', text: visibleText(html) }];
  for (const t of attributeText(html)) pieces.push({ kind: 'attribute', text: t });
  for (const b of jsonBlocks(html)) for (const s of jsonStrings(b.parsed)) pieces.push({ kind: 'data', text: s });
  return pieces;
}

function attrsOf(tag) {
  const out = {};
  for (const m of tag.matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[m[1].toLowerCase()] = decodeEntities(m[2] !== undefined ? m[2] : m[3]);
  return out;
}

function links(html) {
  return [...String(html).matchAll(/<link\b[^>]*>/gi)].map((m) => attrsOf(m[0]));
}

function htmlLang(html) {
  const m = /<html\b[^>]*\blang="([^"]*)"/i.exec(String(html));
  return m ? m[1] : '';
}

function metaRobots(html) {
  const out = [];
  for (const m of String(html).matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrsOf(m[0]);
    if ((a.name || '').toLowerCase() === 'robots' || (a.name || '').toLowerCase() === 'googlebot') out.push(a.content || '');
  }
  return out;
}

function scriptSrcs(html) {
  return [...String(html).matchAll(/<script\b[^>]*\bsrc="([^"]+)"/gi)].map((m) => decodeEntities(m[1]));
}
function stylesheetHrefs(html) {
  return links(html).filter((l) => /\bstylesheet\b/i.test(l.rel || '') && l.href).map((l) => l.href);
}
function imageSrcs(html) {
  const out = [];
  for (const m of String(html).matchAll(/<img\b[^>]*>/gi)) { const a = attrsOf(m[0]); if (a.src) out.push(a.src); }
  return out;
}
function anchorHrefs(html) {
  return [...String(html).matchAll(/<a\b[^>]*\bhref="([^"]*)"/gi)].map((m) => decodeEntities(m[1]));
}

module.exports = { decodeEntities, visibleText, attributeText, jsonBlocks, jsonStrings, readable, links, htmlLang, metaRobots, scriptSrcs, stylesheetHrefs, imageSrcs, anchorHrefs, attrsOf };
