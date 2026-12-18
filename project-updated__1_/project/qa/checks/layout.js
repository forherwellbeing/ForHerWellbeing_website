'use strict';
// Layout: the first screen of the journey page at the screen sizes people really use (18 Dec 2026). LOCAL COPY ONLY: it needs the site's own web fonts to get true sizes,
// and the real site is asked for as little as possible (the hosted-libraries check already makes one light visit there and reads the parts that do not depend on a size).
//
// Why it exists. On laptop screens (1366x768, 1280x720) the journey page's headline ran to four lines taller than the screen, and the "Begin her journey" button and its
// footnote sat on top of the "Scroll" cue. On every desktop size the button also covered the top of its own footnote, because its entrance animation left it 24 px too
// low for good (the button has a CSS transition on transform, which fought the animation library). Nothing looked at the page at those sizes.
//
// For each size: the headline, the lead paragraph, the button and the footnote do not run into the "Scroll" cue, the button does not cover its footnote or the lead
// paragraph, the entrance animation leaves no shift behind, and the button is on the first screen (nobody has to scroll to find it).
const { pool } = require('../lib/http');

// Laptop and desktop first (the sizes that broke), then tablet and phones.
const SIZES = [[1280, 720], [1366, 768], [1440, 900], [1536, 864], [1920, 1080], [1024, 768], [768, 1024], [412, 915], [390, 844], [360, 740]];
const hit = (a, b) => !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
const IDENTITY = new Set(['none', 'matrix(1, 0, 0, 1, 0, 0)']);

async function measure(page) {
  return page.evaluate(() => {
    const rect = (s) => { const el = document.querySelector(s); if (!el) return null; const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top + scrollY, bottom: b.bottom + scrollY }; };
    const btn = document.querySelector('.hero .btn.reveal');
    return { vh: innerHeight, cue: rect('.scrollcue'), h1: rect('.hero h1'), lead: rect('.hero p.lead'), btn: rect('.hero .btn.reveal'), note: rect('.hero .note'), btnTransform: btn ? getComputedStyle(btn).transform : null };
  });
}

function problemsOf(m) {
  if (!m.cue || !m.h1 || !m.lead || !m.btn || !m.note) return ['a part of the hero is missing (headline, lead paragraph, button, footnote or the "Scroll" cue)'];
  const out = [];
  for (const [name, box] of [['headline', m.h1], ['lead paragraph', m.lead], ['button', m.btn], ['footnote', m.note]]) if (hit(box, m.cue)) out.push(`the ${name} runs into the "Scroll" cue`);
  if (hit(m.btn, m.note)) out.push('the button covers its footnote');
  if (hit(m.btn, m.lead)) out.push('the button covers the lead paragraph');
  if (m.btn.bottom > m.vh) out.push(`the button is below the first screen (it ends ${Math.round(m.btn.bottom)} px down, the screen is ${m.vh} px high)`);
  if (!IDENTITY.has(m.btnTransform)) out.push(`the entrance animation left the button shifted (${m.btnTransform})`);
  return out;
}

module.exports = async function layout(ctx) {
  const { rep } = ctx;
  rep.section('Layout: the journey page first screen at laptop, tablet and phone sizes');
  let browser;
  try {
    const { chromium } = require('playwright-core');
    browser = await chromium.launch({ headless: true, channel: process.env.QA_BROWSER_CHANNEL || undefined });
  } catch (e) {
    const msg = 'the journey page first screen could not be tried in a browser here (no test browser: set QA_BROWSER_CHANNEL=chrome to use Google Chrome)';
    if (process.env.CI) rep.fail(msg, String(e.message).split('\n')[0]); else rep.warn(msg);
    return;
  }
  try {
    const own = new URL(ctx.base).host;
    const results = await pool(SIZES, 3, async ([w, h]) => {
      const context = await browser.newContext({ viewport: { width: w, height: h } });
      try {
        // Nothing leaves this machine, and the videos are not loaded (they have no part in the first screen).
        await context.route('**/*', (route) => {
          const req = route.request();
          let host = '';
          try { host = new URL(req.url()).host; } catch (e) { /* data: and blob: addresses have no host */ }
          if (host && host !== own) return route.abort();
          return req.resourceType() === 'media' ? route.abort() : route.continue();
        });
        const page = await context.newPage();
        await page.goto(ctx.base + '/journey.html', { waitUntil: 'load', timeout: 40000 });
        // The entrance animation (last line in at about 1.8 s), the web fonts, and the button's own 0.2 s transition must all be over before anything is measured.
        await page.waitForFunction(() => { const n = document.querySelector('.hero .note'); return !!n && getComputedStyle(n).opacity === '1'; }, null, { timeout: 8000 }).catch(() => {});
        await page.evaluate(() => document.fonts.ready).catch(() => {});
        await page.waitForTimeout(700);
        return { w, h, problems: problemsOf(await measure(page)) };
      } catch (e) {
        return { w, h, problems: ['the page could not be measured: ' + String(e.message).split('\n')[0]] };
      } finally {
        await context.close();
      }
    });
    for (const { w, h, problems } of results) {
      rep.ok(problems.length === 0, `${w}x${h}: nothing in the hero overlaps and the button is on the first screen`, problems.join('; '));
    }
  } finally {
    await browser.close();
  }
};

module.exports.problemsOf = problemsOf; // for the monitor test (checks/monitor.js)
