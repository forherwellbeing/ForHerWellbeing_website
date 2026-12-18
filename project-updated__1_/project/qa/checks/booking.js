'use strict';
// Booking and WhatsApp: the buttons a customer really presses to book and to message us (14 Dec 2026).
// Why this exists: on the review page the top-right "Book your review" linked to the review page itself, so pressing it only reloaded
// the page, while the button in the middle opened the booking window. Nothing looked at the buttons a visitor presses, only at links
// and at the payment code. Two parts:
//   Static (live and local, GET only): every booking button opens a plan the site sells and has a fallback address; no button links to the
//     page it is on; on the review pages the top-right and phone-menu Book buttons open the booking window; every WhatsApp chat link goes
//     to our number with a ready message.
//   Browser (local: everything, with stand-in payments; live: one light visit that types and sends nothing): the buttons really open the
//     window; a slow or failing connection gets a plain message, "Try again" and WhatsApp with a ready message; the payment window's
//     script is fetched while the order is being made. A browser: Playwright's own, or QA_BROWSER_CHANNEL=chrome for Google Chrome.
const H = require('../lib/html');
const { start } = require('../lib/localserver');
const { hostTurnedAway } = require('../lib/blockpage');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (arr, n = 5) => arr.slice(0, n).concat(arr.length > n ? ['... +' + (arr.length - n) + ' more'] : []);
const REVIEW_PLAN = 'root-plate-review';
const RZP_STUB = 'window.Razorpay = function (o) { window.__rzp = o; this.on = function () {}; this.open = function () { window.__rzpOpened = true; }; };';

// ---- static -----------------------------------------------------------------------------------------------------------------------------
function samePage(href, pagePath) {
  let u; try { u = new URL(href, 'https://x.test' + pagePath); } catch (e) { return false; }
  if (u.host !== 'x.test' || u.hash) return false;
  const norm = (p) => p.replace(/\/index\.html$/, '/').replace(/\/+$/, '') || '/';
  return norm(u.pathname) === norm(pagePath);
}

async function staticPart(ctx) {
  const { rep, expect } = ctx;
  rep.section('Booking and WhatsApp buttons: what each one does');
  if (!ctx.sitemap.length) await ctx.loadSitemap();
  const plansRes = await ctx.page('/api/plans');
  const sold = new Set((((plansRes.json || {}).plans) || []).map((p) => p.id));
  const known = Object.keys(expect.planAmounts[ctx.pricing] || {});
  rep.ok(sold.size > 0 && known.every((id) => sold.has(id)), `the site sells the plans the checks expect (${known.join(', ')})`, `the server lists: ${[...sold].join(', ') || 'nothing'}`);

  const unknownPlan = [], noFallback = [], selfLinks = [], headerNotBooking = [], waWrongNumber = [], waNoMessage = [], waBadText = [], unreadable = [];
  let buttons = 0, waChat = 0;
  const headerSeen = {};
  for (const p of ctx.sitemapPaths) {
    const res = await ctx.page(p);
    if (res.status !== 200) { unreadable.push(`${p} (${res.status || 'no answer'})`); continue; }
    const html = res.text || '';
    for (const m of html.matchAll(/<(a|button)\b[^>]*>/gi)) {
      const a = H.attrsOf(m[0]), tag = m[1].toLowerCase();
      if (a['data-buy'] !== undefined) {
        buttons++;
        if (!sold.has(a['data-buy'])) unknownPlan.push(`${p}: "${a['data-buy']}"`);
        if (tag === 'a' && !a.href) noFallback.push(p);
      }
      // a booking button's address is only the fallback for when scripts are off; this rule is about buttons that really navigate
      if (tag === 'a' && a['data-buy'] === undefined && a.href && /\b(btn|navbook)\b/.test(a.class || '') && samePage(a.href, p)) selfLinks.push(`${p}: ${a.href} (class "${a.class}")`);
    }
    for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
      const a = H.attrsOf('<a ' + m[1] + '>'), inner = m[2].replace(/<[^>]*>/g, '').trim();
      if (!/^https:\/\/wa\.me\/\d/.test(a.href || '')) continue;
      waChat++;
      const u = new URL(a.href);
      const text = u.searchParams.get('text');
      if (u.pathname.slice(1) !== expect.whatsappNumber) waWrongNumber.push(`${p}: ${a.href.slice(0, 60)}`);
      // only the footer icon and the printed phone number may open an empty chat
      else if (!text && !/^whatsapp/i.test(a['aria-label'] || '') && !/^\+?[\d ]{8,}$/.test(inner)) waNoMessage.push(`${p}: ${a.href.slice(0, 60)} (text "${inner.slice(0, 30)}")`);
      if (text !== null && (text.includes('�') || (!text.trim() && u.search))) waBadText.push(`${p}: ${a.href.slice(0, 70)}`);
    }
    // the top-right and the phone-menu Book buttons live in the page header
    const header = (html.match(/<header\b[\s\S]*?<\/header>/i) || [''])[0];
    const hb = [...header.matchAll(/<a\b[^>]*>/gi)].map((m) => H.attrsOf(m[0])).filter((a) => /\b(navbook|btn)\b/.test(a.class || ''));
    if (/\/review\.html$/.test(p)) {
      headerSeen[p] = hb.length;
      for (const a of hb) if (a['data-buy'] !== REVIEW_PLAN) headerNotBooking.push(`${p}: <a class="${a.class}" href="${a.href}">`);
    }
  }
  if (unreadable.length) {
    rep.warn(`${unreadable.length} page(s) could not be read, so their buttons were not checked (the pages check says why)`, short(unreadable));
    if (unreadable.length * 2 > ctx.sitemapPaths.length) return; // most of the site did not answer (the host is refusing visits?): nothing sensible to say about buttons
  }
  rep.ok(unknownPlan.length === 0, `all ${buttons} booking buttons open a plan the site sells`, short(unknownPlan));
  rep.ok(noFallback.length === 0, 'every booking button has an address to fall back on when scripts are off', short(noFallback));
  rep.ok(selfLinks.length === 0, 'no button links to the page it is already on (that only reloads the page)', short(selfLinks));
  const reviewPages = Object.keys(headerSeen);
  rep.ok(reviewPages.length >= 1 && reviewPages.every((p) => headerSeen[p] >= 2) && headerNotBooking.length === 0, `on the review pages (${reviewPages.join(', ')}) the top-right and the phone-menu Book buttons open the booking window`, short(headerNotBooking.length ? headerNotBooking : reviewPages.map((p) => `${p}: found ${headerSeen[p]} header buttons`)));
  rep.ok(waChat > 0 && waWrongNumber.length === 0, `all ${waChat} WhatsApp chat links go to our number (${expect.whatsappNumber})`, short(waWrongNumber));
  rep.ok(waNoMessage.length === 0, 'every WhatsApp chat link carries a ready message (only the footer icon and the printed phone number may open an empty chat)', short(waNoMessage));
  rep.ok(waBadText.length === 0, 'the ready messages in WhatsApp links are readable text', short(waBadText));
}

// ---- browser ----------------------------------------------------------------------------------------------------------------------------
async function launch() {
  const { chromium } = require('playwright-core');
  return chromium.launch({ headless: true, channel: process.env.QA_BROWSER_CHANNEL || undefined });
}

// A page whose outside requests are stopped (only our own address and the stubbed payment script get through).
async function newPage(browser, ctx, { viewport, mobile, timing, userAgent, stub = true }) {
  const own = new URL(ctx.base).host;
  const context = await browser.newContext({ viewport: viewport || { width: 1280, height: 800 }, locale: 'en-IN', serviceWorkers: 'block', ...(mobile ? { isMobile: true, hasTouch: true } : {}), ...(userAgent ? { userAgent } : {}) });
  context.setDefaultTimeout(8000); // a broken page fails in seconds, not in half a minute per step
  context.setDefaultNavigationTimeout(30000);
  if (timing) await context.addInitScript((t) => { window.fhwCheckoutTiming = t; }, timing);
  const state = { rzpRequestedAt: 0, ordersRespondedAt: 0, plansRequests: 0, failPlans: false, plansDelay: 0, ordersDelay: 0, hangOrders: false, failRzp: false, rzpDelay: 0, bumpPlan: 0, verifyMode: 'ok', verifyCalls: 0, verifyBody: '{}' };
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.host === own) {
      if (url.pathname === '/api/plans') {
        state.plansRequests++;
        if (state.failPlans) return route.abort('failed');
        if (state.plansDelay) await sleep(state.plansDelay);
        if (state.bumpPlan) { // the plans show a price that is not the one the server will set
          const res = await route.fetch(), j = await res.json();
          (j.plans || []).forEach((pl) => { if (pl.id === REVIEW_PLAN) pl.amount += state.bumpPlan; });
          return route.fulfill({ response: res, json: j });
        }
        return route.continue();
      }
      if (url.pathname === '/api/orders/verify' && route.request().method() === 'POST') { // the confirmation of a payment (the server side of this is tested in the money path)
        state.verifyCalls++;
        if (state.verifyMode === 'failAlways' || (state.verifyMode === 'failOnce' && state.verifyCalls === 1)) return route.abort('failed');
        if (state.verifyMode === 'hangOnce' && state.verifyCalls === 1) return; // never answered
        return route.fulfill({ status: 200, contentType: 'application/json', body: state.verifyBody });
      }
      if (url.pathname === '/api/orders' && route.request().method() === 'POST') {
        if (state.hangOrders) return; // never answered
        if (state.ordersDelay) await sleep(state.ordersDelay);
        return route.continue();
      }
      return route.continue();
    }
    if (url.host === 'checkout.razorpay.com' && stub) {
      state.rzpRequestedAt = Date.now();
      if (state.failRzp) return route.abort('failed');
      if (state.rzpDelay) await sleep(state.rzpDelay);
      return route.fulfill({ status: 200, contentType: 'application/javascript', body: RZP_STUB });
    }
    return route.abort('blockedbyclient');
  });
  const page = await context.newPage();
  page.on('response', (res) => { if (new URL(res.url()).pathname === '/api/orders' && res.request().method() === 'POST') state.ordersRespondedAt = Date.now(); });
  return { page, context, state };
}

async function visit(page, ctx, path) {
  const resp = await page.goto(ctx.base + path, { waitUntil: 'load' });
  const essential = page.locator('button:has-text("Essential only"), button:has-text("అవసరమైనవి మాత్రమే")').first();
  if (await essential.count()) await essential.click({ timeout: 2000 }).catch(() => {});
  return resp;
}
const overlayOpen = (page, ms = 4000) => page.waitForSelector('.co-overlay:not([hidden]) #coTitle:not(:empty)', { timeout: ms }).then(() => true, () => false);
const text = async (page, sel) => ((await page.locator(sel).first().textContent().catch(() => '')) || '').trim();
const visible = (page, sel) => page.locator(sel).first().isVisible().catch(() => false);
// Whole element inside the booking window's own visible area (the window is a scrolling box pinned to the bottom of the screen).
const inWindow = (page, sel) => page.evaluate((s) => {
  const el = document.querySelector(s), box = document.querySelector('.co-modal');
  if (!el || !box || el.hidden || !el.offsetParent) return false;
  const r = el.getBoundingClientRect(), m = box.getBoundingClientRect();
  return r.top >= Math.max(m.top, 0) - 1 && r.bottom <= Math.min(m.bottom, window.innerHeight) + 1;
}, sel).catch(() => false);
const waHref = (page, sel) => page.locator(sel + ' a[href^="https://wa.me/"]').first().getAttribute('href').catch(() => null);

async function browserLocal(ctx, browser) {
  const { rep, expect } = ctx;
  rep.section('Booking window in a real browser: the buttons, and a slow or failing connection');
  // One test that breaks off (a step that never answers) is reported, and the others still run.
  const guard = async (fn) => { try { await fn(); } catch (e) { rep.fail('a booking test stopped before it could finish', String(e.message).split('\n')[0]); } };
  const price = expect.planAmounts[ctx.pricing][REVIEW_PLAN];
  const rupees = Number(price).toLocaleString('en-IN'); // the window writes 1,499 not 1499
  const payLabel = new RegExp(`Pay ₹${rupees} securely`);
  const waMsg = `https://wa.me/${expect.whatsappNumber}?text=${encodeURIComponent('Hi, I want to book the Root Plate Review')}`;
  const fast = { slowNote: 250, plansTry: 1500, plansRetry: 1500, retryPause: 50, orderSlow: 350, orderGiveUp: 1800, scriptGiveUp: 1500 };

  // 1. The buttons, on a desktop screen and a phone
  await guard(async () => {
    const { page, context } = await newPage(browser, ctx, {});
    await visit(page, ctx, '/review.html');
    await page.evaluate(() => { window.__noReload = 1; });
    await page.click('header .btn.small');
    const open = await overlayOpen(page);
    rep.ok(open && /Root Plate Review/i.test(await text(page, '#coTitle')) && payLabel.test(await text(page, '.co-pay')), 'the top-right "Book your review" opens the booking window with the plan and the price', `${await text(page, '#coTitle')} | ${await text(page, '.co-pay')}`);
    rep.ok(await page.evaluate(() => window.__noReload === 1), 'pressing it does not reload the page');
    await page.keyboard.press('Escape');
    const heroButtons = await page.locator('main a[data-buy]').count();
    let heroOk = 0;
    for (let i = 0; i < heroButtons; i++) {
      await page.locator('main a[data-buy]').nth(i).scrollIntoViewIfNeeded();
      await page.locator('main a[data-buy]').nth(i).click();
      if (await overlayOpen(page, 3000)) heroOk++;
      await page.keyboard.press('Escape');
      await page.waitForSelector('.co-overlay[hidden]', { state: 'attached', timeout: 2000 }).catch(() => {});
    }
    rep.ok(heroButtons >= 2 && heroOk === heroButtons, `the ${heroButtons} Book buttons in the page all open the booking window`, `${heroOk} of ${heroButtons} opened`);
    await context.close();
  });
  await guard(async () => {
    const { page, context } = await newPage(browser, ctx, { viewport: { width: 390, height: 844 }, mobile: true });
    await visit(page, ctx, '/review.html');
    await page.click('.menu');
    await page.click('.nav.open .navbook');
    const open = await overlayOpen(page);
    rep.ok(open && payLabel.test(await text(page, '.co-pay')), 'on a phone, the Book button in the menu opens the booking window', await text(page, '.co-pay'));
    rep.ok((await page.locator('.nav.open').count()) === 0, 'and the menu closes behind it');
    await context.close();
  });
  await guard(async () => {
    const { page, context } = await newPage(browser, ctx, {});
    await visit(page, ctx, '/te/review.html');
    await page.click('header .btn.small');
    const open = await overlayOpen(page);
    rep.ok(open && /Safe గా pay చేయండి/.test(await text(page, '.co-pay')), 'on the Telugu review page the top-right button opens the booking window too', await text(page, '.co-pay'));
    await context.close();
  });

  // 2. The plans are fetched before anyone taps, so the window opens full
  await guard(async () => {
    const { page, context, state } = await newPage(browser, ctx, {});
    const plansAnswer = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/plans', { timeout: 10000 }).catch(() => null);
    await page.goto(ctx.base + '/review.html', { waitUntil: 'load' });
    await plansAnswer;
    rep.ok(state.plansRequests >= 1, 'the plans are fetched before anyone taps a button', `${state.plansRequests} request(s)`);
    await sleep(150);
    const filled = await page.evaluate(() => { document.querySelector('header .btn.small').click(); const el = document.querySelector('#coTitle'); return el ? el.textContent : ''; });
    rep.ok(/Root Plate Review/i.test(filled), 'so the window opens already full: the plan name is there in the same instant as the tap', filled);
    await context.close();
  });

  // 3. A slow connection: a plain note and a way out, then the window fills when the plans arrive
  for (const [label, path, wait, waitText] of [['English', '/review.html', /Taking longer than usual/, 'Message us on WhatsApp'], ['Telugu', '/te/review.html', /wait చేయండి/, 'WhatsApp లో message చేయండి']]) await guard(async () => {
    const { page, context, state } = await newPage(browser, ctx, { timing: { ...fast, plansTry: 4000, plansRetry: 4000 } });
    state.plansDelay = 1400;
    await page.goto(ctx.base + path, { waitUntil: 'load' });
    await page.evaluate(() => document.querySelector('header .btn.small').click());
    await sleep(700);
    const note = await text(page, '#coSlow');
    rep.ok(await visible(page, '#coSlow') && wait.test(note), `${label}: while the plans are slow the window says so, in plain words`, note);
    rep.ok(((await waHref(page, '#coSlow')) || '').startsWith(waMsg), `${label}: and offers WhatsApp with a ready message about this plan`, await waHref(page, '#coSlow'));
    const filled = await overlayOpen(page, 4000);
    rep.ok(filled && !(await visible(page, '#coSlow')), `${label}: when the plans arrive the window fills and the note goes`);
    await context.close();
  });

  // 4. The plans cannot be reached: "Try again" and WhatsApp; Try again works once the connection is back
  await guard(async () => {
    const { page, context, state } = await newPage(browser, ctx, { timing: fast });
    state.failPlans = true;
    await page.goto(ctx.base + '/review.html', { waitUntil: 'load' });
    await page.evaluate(() => document.querySelector('header .btn.small').click());
    const shown = await page.waitForSelector('#coError.show', { timeout: 6000 }).then(() => true, () => false);
    const err = await text(page, '#coError');
    rep.ok(shown && /Could not load plan details/.test(err), 'when the plans cannot be reached the window says so instead of waiting for ever', err);
    rep.ok((await page.locator('#coError button.co-linkbtn').count()) === 1 && ((await waHref(page, '#coError')) || '').startsWith(waMsg), 'and offers "Try again" and WhatsApp with a ready message', err);
    rep.ok((await page.locator('.co-pay').isDisabled()) && /^Pay$/.test(await text(page, '.co-pay')), 'the pay button is not left saying "Loading..."', await text(page, '.co-pay'));
    state.failPlans = false;
    await page.locator('#coError button.co-linkbtn').click();
    rep.ok(await overlayOpen(page, 4000) && payLabel.test(await text(page, '.co-pay')) && !(await visible(page, '#coError')), '"Try again" works once the connection is back');
    await context.close();
  });

  // 5. Pay: the payment window's script is fetched while the order is made, and a slow or hung order gets a plain message
  const fillAndPay = async (page) => {
    await page.fill('#coName', 'Booking Test');
    await page.fill('#coPhone', '9876500011');
    await page.fill('#coEmail', 'booking.test@example.test');
    await page.check('input[name="consent"]');
    await page.click('.co-pay');
  };
  await guard(async () => {
    const { page, context, state } = await newPage(browser, ctx, { timing: { ...fast, orderSlow: 5000, orderGiveUp: 8000, scriptGiveUp: 5000 } });
    state.ordersDelay = 700; state.rzpDelay = 300;
    await visit(page, ctx, '/review.html');
    await page.evaluate(() => document.querySelector('header .btn.small').click());
    await overlayOpen(page);
    await fillAndPay(page);
    const opened = await page.waitForFunction(() => window.__rzpOpened === true, null, { timeout: 6000 }).then(() => true, () => false);
    rep.ok(opened, 'pressing Pay starts the order and opens the payment window');
    const o = opened ? await page.evaluate(() => window.__rzp) : {};
    rep.ok(o && o.key === 'rzp_test_local' && /^order_/.test(o.order_id || '') && o.amount === price * 100, 'with the order the server made, at the amount the server decided', JSON.stringify(o).slice(0, 160));
    rep.ok(state.rzpRequestedAt > 0 && state.rzpRequestedAt < state.ordersRespondedAt, 'the payment window\'s script was asked for while the order was still being made, not after it', `script asked ${state.ordersRespondedAt - state.rzpRequestedAt} ms before the order answered`);
    await context.close();
  });
  await guard(async () => {
    const { page, context, state } = await newPage(browser, ctx, { timing: { ...fast, orderSlow: 400, orderGiveUp: 9000 } });
    state.ordersDelay = 3000;
    await visit(page, ctx, '/review.html');
    await page.evaluate(() => document.querySelector('header .btn.small').click());
    await overlayOpen(page);
    await fillAndPay(page);
    await sleep(1000);
    rep.ok(/Still working/.test(await text(page, '.co-pay')) && /Still working/.test(await text(page, '#coSlow')), 'a slow order says "Still working", and asks her not to press again', `${await text(page, '.co-pay')} | ${await text(page, '#coSlow')}`);
    const opened = await page.waitForFunction(() => window.__rzpOpened === true, null, { timeout: 6000 }).then(() => true, () => false);
    rep.ok(opened && !(await visible(page, '#coSlow')), 'and goes on to open the payment window when the order arrives');
    await context.close();
  });
  await guard(async () => {
    const { page, context, state } = await newPage(browser, ctx, { timing: { ...fast, orderSlow: 400, orderGiveUp: 1500 } });
    state.hangOrders = true;
    await visit(page, ctx, '/review.html');
    await page.evaluate(() => document.querySelector('header .btn.small').click());
    await overlayOpen(page);
    await fillAndPay(page);
    const shown = await page.waitForSelector('#coError.show', { timeout: 6000 }).then(() => true, () => false);
    const err = await text(page, '#coError');
    rep.ok(shown && /took too long/.test(err) && /not been charged/.test(err), 'an order that never answers ends with a plain message that says she has not been charged', err);
    rep.ok(((await waHref(page, '#coError')) || '').startsWith(waMsg) && payLabel.test(await text(page, '.co-pay')) && !(await page.locator('.co-pay').isDisabled()), 'with WhatsApp and the pay button ready to press again', await text(page, '.co-pay'));
    await context.close();
  });
  await guard(async () => {
    // On a phone the message sits under the pay button: it must be scrolled into view, or she sees a button that did nothing.
    const { page, context, state } = await newPage(browser, ctx, { viewport: { width: 390, height: 780 }, mobile: true, timing: { ...fast, orderSlow: 400, orderGiveUp: 2500 } });
    state.hangOrders = true;
    await visit(page, ctx, '/review.html');
    await page.evaluate(() => document.querySelector('header .btn.small').click());
    await overlayOpen(page);
    await fillAndPay(page);
    await page.waitForFunction(() => /Still working/.test((document.querySelector('#coSlow') || {}).textContent || ''), null, { timeout: 4000 }).catch(() => {});
    rep.ok(await inWindow(page, '#coSlow'), 'on a phone the "Still working" note is scrolled into view, not left below the screen');
    const shown = await page.waitForSelector('#coError.show', { timeout: 6000 }).then(() => true, () => false);
    rep.ok(shown && await inWindow(page, '#coError'), 'on a phone the "you have not been charged" message is scrolled into view, not left below the screen', await text(page, '#coError'));
    await context.close();
  });
  await guard(async () => {
    const { page, context, state } = await newPage(browser, ctx, { timing: { ...fast, orderSlow: 5000, orderGiveUp: 8000 } });
    state.failRzp = true;
    await visit(page, ctx, '/review.html');
    await page.evaluate(() => document.querySelector('header .btn.small').click());
    await overlayOpen(page);
    await fillAndPay(page);
    const shown = await page.waitForSelector('#coError.show', { timeout: 6000 }).then(() => true, () => false);
    rep.ok(shown && /Could not load the payment window/.test(await text(page, '#coError')), 'if the payment window\'s script cannot be loaded she is told, in plain words', await text(page, '#coError'));
    await context.close();
  });

  // 6. The price on screen must be the price the server set
  await guard(async () => {
    const { page, context, state } = await newPage(browser, ctx, { timing: { ...fast, orderSlow: 5000, orderGiveUp: 8000 } });
    state.bumpPlan = 100; // the plans on screen say Rs 100 more than the server will set
    await visit(page, ctx, '/review.html');
    await page.evaluate(() => document.querySelector('header .btn.small').click());
    await overlayOpen(page);
    const wrongPrice = await text(page, '.co-price');
    await fillAndPay(page);
    const shown = await page.waitForSelector('#coError.show', { timeout: 6000 }).then(() => true, () => false);
    await sleep(300);
    const opened = await page.evaluate(() => window.__rzpOpened === true);
    rep.ok(wrongPrice === `₹${Number(price + 100).toLocaleString('en-IN')}` && shown && !opened && /price has changed/i.test(await text(page, '#coError')), 'if the price on screen is not the price the server set, the payment window is not opened and she is told the price changed', `on screen ${wrongPrice}; ${await text(page, '#coError')}`);
    rep.ok((await text(page, '.co-price')) === `₹${rupees}` && payLabel.test(await text(page, '.co-pay')) && !(await page.locator('.co-pay').isDisabled()), 'and the window now shows the real price, with the pay button ready', `${await text(page, '.co-price')} | ${await text(page, '.co-pay')}`);
    state.bumpPlan = 0;
    await page.click('.co-pay');
    const again = await page.waitForFunction(() => window.__rzpOpened === true, null, { timeout: 6000 }).then(() => true, () => false);
    rep.ok(again && (await page.evaluate(() => window.__rzp.amount)) === price * 100, 'pressing Pay again opens the payment window at the real price');
    await context.close();
  });

  // 7. After she has paid: a confirmation that gets no answer is asked for once more; if that fails too she is told, with the payment ID
  const confirmedBody = () => JSON.stringify({ ok: true, planName: 'Root Plate Review', amount: price * 100, paymentId: 'pay_test123', next: { steps: ['We will message you on WhatsApp within a day.'], wa: `https://wa.me/${expect.whatsappNumber}`, btn: 'Message us on WhatsApp' } });
  const payAndConfirm = async (page) => {
    await fillAndPay(page);
    const opened = await page.waitForFunction(() => window.__rzpOpened === true, null, { timeout: 6000 }).then(() => true, () => false);
    if (opened) await page.evaluate(() => { const o = window.__rzp; o.handler({ razorpay_order_id: o.order_id, razorpay_payment_id: 'pay_test123', razorpay_signature: 'sig_test' }); });
    return opened;
  };
  for (const [mode, what] of [['failOnce', 'the connection drops'], ['hangOnce', 'the host does not answer']]) await guard(async () => {
    const { page, context, state } = await newPage(browser, ctx, { timing: { ...fast, orderSlow: 5000, orderGiveUp: 8000, verifyGiveUp: 900 } });
    state.verifyMode = mode; state.verifyBody = confirmedBody();
    await visit(page, ctx, '/review.html');
    await page.evaluate(() => document.querySelector('header .btn.small').click());
    await overlayOpen(page);
    const opened = await payAndConfirm(page);
    const done = await page.waitForSelector('#coDone:not([hidden])', { timeout: 8000 }).then(() => true, () => false);
    rep.ok(opened && done && /pay_test123/.test(await text(page, '#coPid')) && state.verifyCalls === 2, `if ${what} while her payment is being confirmed, it is asked for once more and the thank-you screen appears`, `asked ${state.verifyCalls} time(s)`);
    await context.close();
  });
  await guard(async () => {
    const { page, context, state } = await newPage(browser, ctx, { timing: { ...fast, orderSlow: 5000, orderGiveUp: 8000, verifyGiveUp: 900 } });
    state.verifyMode = 'failAlways'; state.verifyBody = confirmedBody();
    await visit(page, ctx, '/review.html');
    await page.evaluate(() => document.querySelector('header .btn.small').click());
    await overlayOpen(page);
    await payAndConfirm(page);
    const shown = await page.waitForSelector('#coError.show', { timeout: 8000 }).then(() => true, () => false);
    const err = await text(page, '#coError'), wa = decodeURIComponent((await waHref(page, '#coError')) || '');
    rep.ok(shown && /payment went through/.test(err) && /do not pay again/i.test(err) && err.includes('pay_test123') && state.verifyCalls === 2, 'if the confirmation never comes she is told her payment went through, not to pay again, and is shown the payment ID', err);
    rep.ok(wa.startsWith(`https://wa.me/${expect.whatsappNumber}?text=`) && /I paid for Root Plate Review/.test(wa) && wa.includes('pay_test123'), 'and the WhatsApp link carries a ready message that says she paid, with the payment ID (not "I want to book")', wa);
    rep.ok((await page.locator('.co-pay').isDisabled()) && !(await visible(page, '#coDone')), 'and the pay button stays off, so she cannot pay twice');
    await context.close();
  });

  // 8. The answer starts to arrive and then stalls: the limit covers the whole answer
  await guard(async () => {
    const { page, context } = await newPage(browser, ctx, { timing: { ...fast, plansTry: 800, plansRetry: 800 } });
    await context.addInitScript(() => {
      const real = window.fetch;
      window.fetch = function (url) {
        if (String(url).indexOf('/api/plans') !== -1) { // headers arrive, the body never completes
          const body = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"plans":[')); } });
          return Promise.resolve(new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } }));
        }
        return real.apply(this, arguments);
      };
    });
    await page.goto(ctx.base + '/review.html', { waitUntil: 'load' });
    await page.evaluate(() => document.querySelector('header .btn.small').click());
    const shown = await page.waitForSelector('#coError.show', { timeout: 8000 }).then(() => true, () => false);
    rep.ok(shown && /Could not load plan details/.test(await text(page, '#coError')) && (await page.locator('#coError button.co-linkbtn').count()) === 1, 'if the plans start to arrive and then stall, the window still gives up and offers "Try again"', await text(page, '#coError'));
    await context.close();
  });

  // 9. The page has been open a long while and the connection is slow: the older copy of the plans is shown, not a blank window
  await guard(async () => {
    const { page, context, state } = await newPage(browser, ctx, { timing: { ...fast, plansFresh: 100, staleWait: 400, plansTry: 6000, plansRetry: 6000 } });
    await visit(page, ctx, '/review.html');
    await page.evaluate(() => document.querySelector('header .btn.small').click());
    await overlayOpen(page, 6000); // the copy is now held
    await page.keyboard.press('Escape');
    await sleep(300); // and is now "older"
    state.plansDelay = 3000;
    const t0 = Date.now();
    await page.evaluate(() => document.querySelector('header .btn.small').click());
    const filled = await overlayOpen(page, 2500), took = Date.now() - t0;
    rep.ok(filled && took < 2000 && payLabel.test(await text(page, '.co-pay')), 'an older copy of the plans is shown at once when the refresh is slow, not a blank window', `${took} ms`);
    await context.close();
  });
}

// One light visit to the real site: nothing typed, nothing sent, only the page and /api/plans are asked for.
async function browserLive(ctx, browser) {
  const { rep, expect } = ctx;
  rep.section('Booking window on the live site: one light visit, nothing typed or sent');
  if (ctx.hostRefusing) { rep.warn('the host is refusing visits, so the booking window was not opened in a browser today'); return; }
  const price = expect.planAmounts[ctx.pricing][REVIEW_PLAN];
  const ua = `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/${browser.version()} Safari/537.36 FHW-QA-Watch/1.0 (automatic website check; read-only GET requests)`;
  const { page, context } = await newPage(browser, ctx, { userAgent: ua, stub: false });
  try {
    const resp = await visit(page, ctx, '/review.html');
    // The host's own bot wall (lib/blockpage.js) says nothing about our page. This check does not try to get past it: it stands down for the day, as the consent
    // check does for the whole run (that check sets ctx.hostRefusing first; this covers a run of the booking check on its own).
    const title = await page.title().catch(() => '');
    if (hostTurnedAway(ctx, resp && resp.status(), title)) {
      rep.warn(`the host did not show the review page to the test browser (HTTP ${resp ? resp.status() : '?'}${title ? `, "${title.slice(0, 60)}"` : ''}), so the booking window was not opened in a browser today`);
      return;
    }
    await page.click('header .btn.small');
    const open = await overlayOpen(page, 8000);
    rep.ok(open && /Root Plate Review/i.test(await text(page, '#coTitle')) && new RegExp(`Pay ₹${Number(price).toLocaleString('en-IN')} securely`).test(await text(page, '.co-pay')), 'on the live site the top-right "Book your review" opens the booking window with the plan and the price', `${await text(page, '#coTitle')} | ${await text(page, '.co-pay')}`);
  } finally {
    await context.close();
  }
}

module.exports = async function booking(ctx) {
  await staticPart(ctx);
  let browser;
  try {
    browser = await launch();
  } catch (e) {
    const msg = 'the booking window could not be tried in a browser here (no test browser: set QA_BROWSER_CHANNEL=chrome to use Google Chrome)';
    if (process.env.CI) ctx.rep.fail(msg, String(e.message).split('\n')[0]); else ctx.rep.warn(msg);
    return;
  }
  try {
    if (ctx.kind === 'local') {
      // Its own throwaway server: the Pay tests really create orders, and the money-path checks that run after this one count orders.
      const own = await start({ projectDir: ctx.projectDir, pricing: ctx.pricing, resultsDir: null });
      try { await browserLocal(Object.assign(Object.create(ctx), { base: own.base }), browser); } finally { await own.stop(); }
    } else {
      await browserLive(ctx, browser);
    }
  } finally {
    await browser.close();
  }
};

module.exports.browserLive = browserLive; // for the monitor test (checks/monitor.js)
