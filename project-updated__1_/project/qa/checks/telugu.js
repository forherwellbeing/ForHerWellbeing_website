'use strict';
// Telugu: the text a visitor reads must not carry the generator's leftovers.
//   "^" is the joiner MARKER in website-build/site-src/content_te.py; build.py turns it into a real zero-width non-joiner.
//   If a string misses that step, the visitor sees a literal "^". "[[...]]" is the price-variant marker, resolved at build time.
//   A real joiner (U+200C) is correct Telugu spelling when it follows a virama and precedes a Telugu letter (వాట్సాప్‌లో), so only a
//   joiner anywhere else counts as a stray joiner mark.
const H = require('../lib/html');

const short = (arr, n = 5) => arr.slice(0, n).concat(arr.length > n ? ['... +' + (arr.length - n) + ' more'] : []);
const TELUGU = /[ఀ-౿]/;
const VIRAMA = '్';
const ctxOf = (text, i) => JSON.stringify(text.slice(Math.max(0, i - 25), i + 25));

// Finds what must not be in readable text. Returns [{ rule, where }].
function scanText(text, kind = 'text') {
  const found = [];
  const add = (rule, i) => found.push({ rule, where: `${kind}: ${ctxOf(text, i)}` });
  let i;
  if ((i = text.indexOf('^')) >= 0) add('joiner marker "^" left in the text', i);
  if ((i = text.indexOf('[[')) >= 0) add('unresolved "[[" marker', i);
  if ((i = text.indexOf(']]')) >= 0) add('unresolved "]]" marker', i);
  if ((i = text.indexOf('{{')) >= 0) add('unresolved "{{" marker', i);
  if ((i = text.indexOf('}}')) >= 0) add('unresolved "}}" marker', i);
  if ((i = text.indexOf('�')) >= 0) add('replacement character (a broken letter)', i);
  const m = /\bundefined\b|\bNaN\b|\[object /.exec(text);
  if (m) add(`leaked code value "${m[0]}"`, m.index);
  // joiners: none of these are ever right; U+200C only after a virama and before a Telugu letter
  for (let k = 0; k < text.length; k++) {
    const c = text[k];
    if (c === '‌') {
      const ok = text[k - 1] === VIRAMA && TELUGU.test(text[k + 1] || '');
      if (!ok) add('stray joiner mark (U+200C not between a virama and a Telugu letter)', k);
    } else if (c === '‍' || c === '​' || c === '⁠' || c === '﻿' || c === '­') {
      add(`stray joiner or invisible mark (U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')})`, k);
    }
  }
  return found;
}

module.exports = async function telugu(ctx) {
  const { rep, expect } = ctx;
  rep.section('Telugu: no joiner marks or placeholders in the readable text');
  if (!ctx.sitemap.length) await ctx.loadSitemap();
  const tePaths = ctx.sitemap.filter((e) => e.lang === 'te').map((e) => e.path).concat(['/te/404.html']);
  const enPaths = ctx.sitemap.filter((e) => e.lang === 'en').map((e) => e.path).concat(['/404.html']);

  const scan = async (paths) => {
    const hits = [], info = [];
    for (const p of paths) {
      const r = await ctx.page(p);
      // The two 404 pages may answer 404 or 200 depending on the server, the text is the same. Any other page that does not
      // answer 200 is reported by the pages check, so it is skipped here.
      if (r.status !== 200 && !/\/404\.html$/.test(p)) continue;
      const pieces = H.readable(r.text);
      for (const piece of pieces) for (const f of scanText(piece.text, piece.kind)) hits.push({ p, ...f });
      const letters = (pieces.map((x) => x.text).join(' ').match(/[ఀ-౿]/g) || []).length;
      info.push({ p, letters, lang: H.htmlLang(r.text) });
    }
    return { hits, info };
  };

  const te = await scan(tePaths);
  const placeholders = te.hits.filter((h) => !/joiner|invisible/.test(h.rule));
  const joiners = te.hits.filter((h) => /joiner|invisible/.test(h.rule));
  rep.ok(placeholders.length === 0, `no "^", "[[", "]]" or other leftover marker in the readable text of ${tePaths.length} Telugu pages`, short(placeholders.map((h) => `${h.p}: ${h.rule} (${h.where})`), 3));
  rep.ok(joiners.length === 0, `no stray joiner marks in the readable text of ${tePaths.length} Telugu pages`, short(joiners.map((h) => `${h.p}: ${h.rule} (${h.where})`), 3));

  const real = te.info.filter((x) => !/404/.test(x.p));
  const thin = real.filter((x) => x.letters < expect.teluguMinChars);
  rep.ok(thin.length === 0, `every Telugu page really is in Telugu (at least ${expect.teluguMinChars} Telugu letters)`, short(thin.map((x) => `${x.p}: ${x.letters}`)));
  const wrongLang = real.filter((x) => !(x.lang === 'te' || x.lang.startsWith('te-')));
  rep.ok(wrongLang.length === 0, 'every Telugu page declares lang="te"', short(wrongLang.map((x) => `${x.p}: "${x.lang}"`)));

  const banned = [];
  for (const p of tePaths) {
    const r = await ctx.page(p);
    for (const b of expect.teluguBanned) if (r.text.includes(b)) banned.push(`${p} contains ${b}`);
  }
  rep.ok(banned.length === 0, 'no banned Telugu spelling on any Telugu page (the surname is ఈడిగ, never ఎడిగ)', short(banned));

  // The English pages must not leak the same markers either (the price-variant markers live there too).
  const en = await scan(enPaths);
  rep.ok(en.hits.length === 0, `no leftover marker or stray joiner in the readable text of ${enPaths.length} English pages`, short(en.hits.map((h) => `${h.p}: ${h.rule} (${h.where})`), 3));
};

module.exports.scanText = scanText;
