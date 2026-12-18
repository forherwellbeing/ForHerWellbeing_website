'use strict';
// Forms, windows and hostile input (17 Dec 2026). LOCAL COPY ONLY: this check submits forms and sends oversized requests, so it never runs against the live site.
// Why it exists: a "devil's advocate" pass pushed every form and window until it broke. What broke is kept from coming back here.
//   Phone rule     the three copies (site.js, checkout.js, server/leads.js) give the same answer, and the right one, on a table of numbers. A mistyped
//                  +91 number, a UK mobile typed with its own leading 0 and a landline are refused, not saved as somebody else's number.
//   Hostile input  an email value of 90,000 dots made the email pattern run for 5 seconds and froze the whole server (one request could take the site
//                  down). Every route that takes an email must now answer fast, and the server must stay quick. The guide email carries the first name
//                  only and only so many go out an hour; the erase tool finds a phone that an older record kept with spaces.
//   Forms          the health check-in never shows a programmer's error and never stays stuck (gateway page, silent server, no connection) while the
//                  server's own messages still show; "Ask us" sends nothing for an under-18 visitor (the privacy policy promises it) and tries once
//                  more when the first send fails; Tab stays inside the Ask-us panel and the booking window; Escape gives the focus back to the button
//                  she pressed; the booking window refuses a mistyped +91 number and accepts the same number with a trunk 0.
// Browser: Playwright's own, or QA_BROWSER_CHANNEL=chrome for Google Chrome (the same as the booking check).
const fs = require('fs');
const path = require('path');
const { start } = require('../lib/localserver');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RZP_STUB = 'window.Razorpay = function (o) { window.__rzp = o; this.on = function () {}; this.open = function () { window.__rzpOpened = true; }; };';

// ---- the phone rule: one table, three copies ----------------------------------------------------------------------------------------------
const PHONES = [
  // India, typed the ways women type it
  ['98765 43210', '+919876543210'], ['9876543210', '+919876543210'], ['98765-43210', '+919876543210'], ['+91 98765 43210', '+919876543210'],
  ['+91-98765-43210', '+919876543210'], ['91 9876543210', '+919876543210'], ['0091 98765 43210', '+919876543210'], ['(+91) 9876543210', '+919876543210'],
  ['+91 91234 56789', '+919123456789'],
  // India with a trunk 0 after the code: the same number
  ['+91 098765 43210', '+919876543210'], ['+91 (0) 98765 43210', '+919876543210'], ['0091 098765 43210', '+919876543210'], ['91 098765 43210', '+919876543210'],
  // India, mistyped: a digit missing or added, an extension, a landline, too long
  ['+91 98765 4321', null], ['+91 9876 543 2100', null], ['+91 9876543210 ext 5', null], ['+91 22 2345 6789', null], ['919876543210123', null],
  // a leading 0 and no country code: a UK mobile, an Indian landline, nonsense (never guessed to be Indian)
  ['098765 43210', null], ['0 98765 43210', null], ['07911 123456', null], ['022 2345 6789', null], ['00000000000', null], ['+02223456789', null],
  // abroad, with the country code
  ['+44 7911 123456', '+447911123456'], ['00447911123456', '+447911123456'], ['447911123456', '+447911123456'], ['+1 415 555 0132', '+14155550132'],
  ['+971 50 123 4567', '+971501234567'],
  // not a number
  ['4155550132', null], ['98765 4321', null], ['12345', null], ['', null], ['abc', null],
];

function grab(file, name, re) {
  let text; try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return null; }
  const m = text.match(re);
  if (!m) return null;
  try { return new Function(m[0] + '; return ' + name + ';')(); } catch (e) { return null; }
}

function phoneRule(ctx) {
  const { rep, projectDir } = ctx;
  rep.section('Phone rule: the page, the booking window and the server agree, and refuse a wrong number');
  const copies = {
    'site.js (forms on the pages)': grab(path.join(projectDir, 'site', 'js', 'site.js'), 'fhwPhone', /function fhwPhone\(raw\) \{[\s\S]*?\n\}\n/),
    'checkout.js (booking window)': grab(path.join(projectDir, 'js', 'checkout.js'), 'cleanPhone', /function cleanPhone\(raw\) \{[\s\S]*?\n  \}\n/),
    'leads.js (server)': grab(path.join(projectDir, 'server', 'leads.js'), 'normalisePhone', /function normalisePhone\(raw\) \{[\s\S]*?\n\}\n/),
  };
  const missing = Object.keys(copies).filter((k) => typeof copies[k] !== 'function');
  rep.ok(missing.length === 0, 'the phone rule was found in all three places', missing.length ? 'not found in: ' + missing.join(', ') : '');
  if (missing.length) return;
  const wrong = [];
  for (const [input, want] of PHONES) {
    for (const [name, fn] of Object.entries(copies)) {
      const got = fn(input);
      if (got !== want) wrong.push(`${JSON.stringify(input)} in ${name.split(' ')[0]}: ${got} (wanted ${want})`);
    }
  }
  rep.ok(wrong.length === 0, `all ${PHONES.length} test numbers are read the same, and rightly, in all three places`, wrong.slice(0, 4).concat(wrong.length > 4 ? ['... +' + (wrong.length - 4) + ' more'] : []));
  // The booking script on the pages is the same file as the source (the build copies it): a forgotten copy would leave the old rule live.
  const a = ctx.readRepo('js/checkout.js'), b = ctx.readRepo('site/js/checkout.js');
  rep.ok(a && b && a.equals(b), 'the booking script on the pages (site/js/checkout.js) is the source (js/checkout.js)', 'they differ: run the site build and copy it over');
}

// ---- hostile input on the server -------------------------------------------------------------------------------------------------------------
async function post(base, p, body, headers) {
  const t0 = Date.now();
  const res = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(headers || {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(25000) });
  let j = null; try { j = await res.json(); } catch (e) { /* not JSON */ }
  return { s: res.status, j, ms: Date.now() - t0 };
}

async function hostile(ctx) {
  const { rep } = ctx;
  rep.section('Hostile input: a huge email value, strangers\' names in the guide email, the guide limit, erase by phone');
  // GUIDE_MAILS_PER_HOUR=4: four guide emails go out in this run, the fifth is refused.
  const own = await start({ projectDir: ctx.projectDir, pricing: ctx.pricing, resultsDir: null, env: { GUIDE_MAILS_PER_HOUR: '4' } });
  try {
    const base = own.base;
    const records = (file) => { try { const x = JSON.parse(fs.readFileSync(path.join(own.dataDir, file), 'utf8')); return Array.isArray(x) ? x : []; } catch (e) { return []; } };
    const mailTo = (addr) => own.mails().filter((m) => [].concat(m.to || []).includes(addr));

    // 1. 90,000 dots: the email pattern is slow on such a value. Before the length was checked first, each of these held the whole server for about 5 seconds.
    const BIG = 'a@' + '.'.repeat(90000) + '@';
    const routes = [
      ['/api/lead', { name: 'Big Email', email: BIG, consent: true }],
      ['/api/contact', { name: 'Big Email', email: BIG, phone: '9876543210', consent: 'on', verificationToken: 'x' }],
      ['/api/checkin', { name: 'Big Email', phone: '9876543210', email: BIG, consentCare: true, ageBand: '25 to 34' }],
      ['/api/orders', { planId: 'consult', name: 'Big Email', email: BIG, phone: '9876543210' }],
      ['/api/verify-email/send', { email: BIG }],
    ];
    const slow = [], broken = [];
    for (const [p, body] of routes) {
      const r = await post(base, p, body);
      if (r.ms > 1500) slow.push(`${p} took ${r.ms} ms`);
      if (r.s >= 500 || r.s === 0) broken.push(`${p} answered ${r.s}`);
    }
    rep.ok(slow.length === 0, 'a 90,000-character email value is answered fast on every route that takes an email (it used to hold the whole site for 5 seconds)', slow);
    rep.ok(broken.length === 0, 'and none of them fails with a server error', broken);
    const h0 = Date.now(); const health = await fetch(base + '/api/health', { signal: AbortSignal.timeout(10000) }).then((r) => r.status, () => 0);
    rep.ok(health === 200 && Date.now() - h0 < 500, 'the server is still quick afterwards (health answers at once)', `${health} in ${Date.now() - h0} ms`);

    // 2. the guide email: a stranger's name goes at the top of an email to a stranger
    await post(base, '/api/lead', { name: 'Meera Test', email: 'meera.guide@example.test', phone: '98765 43211', consent: true });
    await post(base, '/api/lead', { name: 'Your account is locked, verify at http://evil.example/0', email: 'victim@example.test', phone: '98765 43299', consent: true });
    await post(base, '/api/lead', { name: 'Bob\nEmail: ceo@bank.com\nPayment received: Rs 99999', email: 'bob.guide@example.test', phone: '98765 43212', consent: true });
    await post(base, '/api/lead', { name: 'Erase Me', email: 'erase.me@example.test', phone: '98765 43210', consent: true });
    await sleep(900); // the emails go out just after the answer
    const hi = (addr) => ((mailTo(addr)[0] || {}).text || '').split('\n')[0];
    rep.ok(hi('meera.guide@example.test') === 'Hi Meera,', 'the guide email greets her by first name', hi('meera.guide@example.test'));
    const evilText = (mailTo('victim@example.test')[0] || {}).text || '';
    rep.ok(evilText.startsWith('Hi Your,') && !/evil\.example/.test(evilText), 'a name that is really a message or a link is cut down to its first word, so the email cannot carry it', evilText.split('\n')[0]);
    const bob = records('leads.json').find((x) => /^Bob/.test(x.name || ''));
    const ownerAlert = own.mails().filter((m) => [].concat(m.to || []).includes('owner@example.test') && /Bob/.test(m.subject || '')).map((m) => m.text || '')[0] || '';
    rep.ok(bob && !/[\n\r]/.test(bob.name) && /^Name: Bob Email: ceo@bank\.com/m.test(ownerAlert) && !/^Email: ceo@bank\.com/m.test(ownerAlert), 'a name with line breaks cannot forge lines in the alert the owner reads', ownerAlert.split('\n').slice(0, 3).join(' | '));

    // 3. at most four guide emails an hour in this run: the fifth is refused and sends nothing
    const fifth = await post(base, '/api/lead', { name: 'Fifth Person', email: 'fifth@example.test', phone: '98765 43213', consent: true });
    await sleep(400);
    rep.ok(fifth.s === 429 && mailTo('fifth@example.test').length === 0, 'the hourly limit on guide emails holds: the fifth request is refused and nothing is sent', `${fifth.s}, ${mailTo('fifth@example.test').length} email(s)`);
    const goodAfter = await post(base, '/api/lead', { name: 'No Email', email: 'not an email', consent: true });
    rep.ok(goodAfter.s === 400, 'and a request with a bad email is still answered with a plain "check your email" (400), not counted against the limit', String(goodAfter.s));

    // 4. erase by phone finds a record that kept the number as it was typed
    const before = records('leads.json').filter((x) => x.name === 'Erase Me').length;
    const er = await post(base, '/api/admin/erase', { phone: '+919876543210' }, { 'x-admin-key': own.secrets.adminKey });
    const after = records('leads.json').filter((x) => x.name === 'Erase Me').length;
    rep.ok(before === 1 && er.s === 200 && after === 0, 'erasing a woman by phone also finds the guide record that kept her number with spaces ("98765 43210")', `before ${before}, answer ${er.s}, after ${after}`);
  } finally {
    await own.stop();
  }
}

// ---- forms and windows in a browser -------------------------------------------------------------------------------------------------------------
async function launch() {
  const { chromium } = require('playwright-core');
  return chromium.launch({ headless: true, channel: process.env.QA_BROWSER_CHANNEL || undefined });
}

async function browserPart(ctx, browser) {
  const { rep } = ctx;
  rep.section('Forms and windows in a browser: check-in, "Ask us", the booking window');
  const own = await start({ projectDir: ctx.projectDir, pricing: ctx.pricing, resultsDir: null });
  const host = new URL(own.base).host;
  try {
    const records = (file) => { try { const x = JSON.parse(fs.readFileSync(path.join(own.dataDir, file), 'utf8')); return Array.isArray(x) ? x : []; } catch (e) { return []; } };
    const named = (file, name) => records(file).filter((x) => x.name === name).length;
    const guard = (label, fn) => fn().catch((e) => rep.fail(`${label}: the test could not run`, String((e && e.message) || e).split('\n')[0]));

    // a page that cannot reach anything but our own copy (and the stubbed payment script); a short wait so a broken page fails in seconds
    async function newContext(timing) {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'en-IN', serviceWorkers: 'block' });
      context.setDefaultTimeout(8000);
      await context.addInitScript((t) => { window.fhwFormTiming = t; }, timing || { giveUp: 1500, retry: 300 });
      await context.route('**/*', (route) => {
        const u = new URL(route.request().url());
        if (u.host === host) return route.continue();
        if (u.host === 'checkout.razorpay.com') return route.fulfill({ status: 200, contentType: 'application/javascript', body: RZP_STUB });
        return route.abort('blockedbyclient');
      });
      return context;
    }
    async function visit(page, p) {
      await page.goto(own.base + p, { waitUntil: 'load' });
      await page.waitForSelector('#fhw-cookie', { timeout: 3000 }).catch(() => {});
      const essential = page.locator('#fhw-cookie button', { hasText: /essential/i }).first();
      if (await essential.count()) { await essential.click(); await sleep(300); }
    }
    const counter = (page, suffix) => { const c = { n: 0, bodies: [] }; page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith(suffix)) { c.n++; try { c.bodies.push(r.postDataJSON()); } catch (e) { /* not JSON */ } } }); return c; };
    const insideNow = (page, sel) => page.evaluate((s) => !!document.activeElement && !!document.activeElement.closest(s), sel);

    // ---- the health check-in ----
    async function fillCheckin(page, name) {
      await page.locator('.cstep:not([hidden]) label.chip').first().click();
      for (let i = 0; i < 3; i++) { await page.locator('.cnext:visible').click(); await sleep(120); }
      await page.fill('input[name=name]', name); await page.fill('input[name=phone]', '9876543210');
      await page.locator('input[name=consentCare]').check({ force: true });
    }
    const errText = async (page) => ((await page.locator('.cform .err').isVisible().catch(() => false)) ? (await page.locator('.cform .err').innerText()).trim() : '');
    const errShown = (page) => page.waitForFunction(() => { const e = document.querySelector('.cform .err'); return e && !e.hidden && e.textContent.trim(); }, null, { timeout: 6000 }).then(() => true, () => false);

    await guard('check-in, normal', async () => {
      const context = await newContext(); const page = await context.newPage();
      await visit(page, '/check-in.html'); await fillCheckin(page, 'Form Check One'); await page.locator('.csend').click();
      const done = await page.waitForSelector('.cdone:not([hidden])', { timeout: 8000 }).then(() => true, () => false);
      rep.ok(done && named('checkins.json', 'Form Check One') === 1, 'a health check-in is sent and saved once, and she sees the thank-you', `thank-you shown ${done}, saved ${named('checkins.json', 'Form Check One')}`);
      await context.close();
    });
    await guard('check-in, gateway error', async () => {
      const context = await newContext(); const page = await context.newPage();
      await visit(page, '/check-in.html');
      await page.route('**/api/checkin', (r) => r.fulfill({ status: 502, contentType: 'text/html', body: '<html><body><h1>502 Bad Gateway</h1></body></html>' }));
      await fillCheckin(page, 'Form Check Gateway'); await page.locator('.csend').click();
      const shown = await errShown(page), msg = await errText(page), plain = await page.locator('.cform').getAttribute('data-e-send');
      rep.ok(shown && msg === plain && !/json|unexpected|token|<html/i.test(msg) && (await page.locator('.csend').isEnabled()), 'when the host answers with an error page she gets the plain "could not send" message (not a programmer\'s error), and Send works again', msg);
      await context.close();
    });
    await guard('check-in, silent server', async () => {
      const context = await newContext({ giveUp: 1200, retry: 300 }); const page = await context.newPage();
      await visit(page, '/check-in.html');
      await page.route('**/api/checkin', () => { /* never answers */ });
      await fillCheckin(page, 'Form Check Silent'); await page.locator('.csend').click();
      const shown = await errShown(page), msg = await errText(page), plain = await page.locator('.cform').getAttribute('data-e-send');
      rep.ok(shown && msg === plain && (await page.locator('.csend').isEnabled()), 'when the server never answers, Send is not left stuck: after the wait she gets the plain message and can press Send again', `${msg} | Send enabled: ${await page.locator('.csend').isEnabled()}`);
      await page.unroute('**/api/checkin');
      await page.locator('.csend').click();
      const done = await page.waitForSelector('.cdone:not([hidden])', { timeout: 8000 }).then(() => true, () => false);
      rep.ok(done && named('checkins.json', 'Form Check Silent') === 1, 'and the second press goes through', `thank-you shown ${done}, saved ${named('checkins.json', 'Form Check Silent')}`);
      await context.close();
    });
    await guard('check-in, no connection', async () => {
      const context = await newContext(); const page = await context.newPage();
      await visit(page, '/check-in.html'); await fillCheckin(page, 'Form Check Offline');
      await context.setOffline(true); await page.locator('.csend').click();
      const shown = await errShown(page), msg = await errText(page), plain = await page.locator('.cform').getAttribute('data-e-send');
      rep.ok(shown && msg === plain && (await page.locator('.csend').isEnabled()), 'with no connection she gets the plain message and Send works again', msg);
      await context.close();
    });
    await guard('check-in, server message', async () => {
      const context = await newContext(); const page = await context.newPage();
      await visit(page, '/check-in.html');
      await page.route('**/api/checkin', (r) => r.fulfill({ status: 429, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Too many requests. Please try again in a minute.' }) }));
      await fillCheckin(page, 'Form Check Busy'); await page.locator('.csend').click();
      const shown = await errShown(page), msg = await errText(page);
      rep.ok(shown && msg === 'Too many requests. Please try again in a minute.', 'the server\'s own plain message (too many requests) is still shown as it is', msg);
      await context.close();
    });

    // ---- "Ask us" ----
    async function openAsk(page) {
      await visit(page, '/');
      await page.locator('.ask').click();
      await page.waitForSelector('.botp:not([hidden]) .botf');
    }
    async function askSend(page, name, phone, ageIndex) {
      await page.fill('.botf input[name=name]', name); await page.fill('.botf input[name=phone]', phone); await page.selectOption('.botf select[name=age]', String(ageIndex));
      await page.locator('.botf input[name=consent]').focus(); await page.keyboard.press('Space'); // by keyboard: also proves the box can be ticked without a mouse
      await page.locator('.botf button[type=submit]').click();
    }
    await guard('Ask us, adult', async () => {
      const context = await newContext(); const page = await context.newPage(); await openAsk(page); const posts = counter(page, '/api/intake');
      await askSend(page, 'Ask Adult', '98765 43214', 2);
      await page.waitForFunction(() => /Ask/.test((document.querySelector('#botT') || {}).textContent || ''), null, { timeout: 6000 }).catch(() => {});
      await sleep(600);
      const href = (await page.locator('.botbody a.btn.wa').first().getAttribute('href').catch(() => '')) || '';
      rep.ok(posts.n === 1 && named('intake.json', 'Ask Adult') === 1 && href.includes('919987462349') && decodeURIComponent(href).includes('Ask Adult'), '"Ask us" saves what she typed once, and its WhatsApp button goes to our number carrying her details', `sent ${posts.n}, saved ${named('intake.json', 'Ask Adult')}`);
      await context.close();
    });
    await guard('Ask us, under 18', async () => {
      const context = await newContext(); const page = await context.newPage(); await openAsk(page); const posts = counter(page, '/api/intake');
      await askSend(page, 'Ask Minor', '98765 43215', 0);
      await page.waitForSelector('.botbody .note', { timeout: 6000 }).catch(() => {}); await sleep(900);
      const note = ((await page.locator('.botbody .note').first().textContent().catch(() => '')) || '').trim();
      rep.ok(posts.n === 0 && named('intake.json', 'Ask Minor') === 0 && /under 18/i.test(note), 'a visitor who picks "Under 18" sends us nothing (the privacy policy says we do not take details from anyone under 18 without a parent) and is asked to have a parent message us', `sent ${posts.n}, saved ${named('intake.json', 'Ask Minor')}, note "${note.slice(0, 60)}"`);
      await context.close();
    });
    await guard('Ask us, first send fails', async () => {
      const context = await newContext(); const page = await context.newPage(); await openAsk(page);
      let n = 0; await page.route('**/api/intake', (r) => (++n === 1 ? r.abort('failed') : r.continue()));
      await askSend(page, 'Ask Retry', '98765 43216', 2);
      await sleep(2500);
      rep.ok(n === 2 && named('intake.json', 'Ask Retry') === 1, 'if the first send fails, "Ask us" tries once more and her details are saved', `sends ${n}, saved ${named('intake.json', 'Ask Retry')}`);
      await context.close();
    });
    await guard('Ask us, keyboard', async () => {
      const context = await newContext(); const page = await context.newPage(); await openAsk(page);
      const out = [];
      for (let i = 0; i < 26; i++) { await page.keyboard.press(i % 7 === 6 ? 'Shift+Tab' : 'Tab'); if (!(await insideNow(page, '.botp'))) out.push(i); }
      rep.ok(out.length === 0, 'Tab and Shift+Tab stay inside the open "Ask us" panel', out.length ? `${out.length} of 26 key presses left the panel` : '');
      await context.close();
    });

    // ---- the booking window ----
    const openBooking = async (page) => {
      await visit(page, '/review.html');
      const opener = page.locator('header .btn.small:visible').first();
      await opener.evaluate((e) => e.setAttribute('data-qa-opener', '1'));
      await opener.click();
      await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'coName', null, { timeout: 8000 });
    };
    await guard('booking window, keyboard', async () => {
      const context = await newContext(); const page = await context.newPage(); await openBooking(page);
      const out = [];
      for (let i = 0; i < 28; i++) { await page.keyboard.press(i % 7 === 6 ? 'Shift+Tab' : 'Tab'); if (!(await insideNow(page, '.co-overlay'))) out.push(i); }
      rep.ok(out.length === 0, 'Tab and Shift+Tab stay inside the open booking window (they used to walk off into the page behind it)', out.length ? `${out.length} of 28 key presses left the window` : '');
      await page.keyboard.press('Escape');
      const closed = await page.waitForFunction(() => document.querySelector('.co-overlay').hidden, null, { timeout: 3000 }).then(() => true, () => false);
      const back = await page.evaluate(() => !!document.activeElement && document.activeElement.getAttribute('data-qa-opener') === '1');
      rep.ok(closed && back, 'Escape closes the window and the focus goes back to the button she pressed', `closed ${closed}, focus back on the button ${back}`);
      await context.close();
    });
    await guard('booking window, phone', async () => {
      const context = await newContext(); const page = await context.newPage(); await openBooking(page); const orders = counter(page, '/api/orders');
      await page.fill('#coName', 'Phone Check'); await page.fill('#coEmail', 'phone.check@example.test'); await page.locator('.co-modal input[name=consent]').check({ force: true });
      await page.fill('#coPhone', '+91 98765 4321'); await page.locator('.co-pay').click();
      const shown = await page.waitForSelector('#coError.show', { timeout: 4000 }).then(() => true, () => false);
      const msg = ((await page.locator('#coError').textContent().catch(() => '')) || '').trim();
      rep.ok(shown && /check your WhatsApp number/i.test(msg) && orders.n === 0, 'the booking window refuses a +91 number with a digit missing, and asks her to check it (no order is started)', `${msg.slice(0, 70)} | orders started ${orders.n}`);
      await page.fill('#coPhone', '+91 098765 43210'); await page.locator('.co-pay').click();
      await page.waitForFunction(() => window.__rzpOpened === true, null, { timeout: 8000 }).catch(() => {});
      rep.ok(orders.n === 1 && orders.bodies[0] && orders.bodies[0].phone === '+919876543210', 'and takes the same number typed with a trunk 0 (+91 098765 43210) as +919876543210', `orders ${orders.n}, phone sent ${orders.bodies[0] && orders.bodies[0].phone}`);
      await context.close();
    });
  } finally {
    await own.stop();
  }
}

module.exports = async function forms(ctx) {
  if (ctx.kind !== 'local') { ctx.rep.warn('the forms check only runs on a local copy (it submits forms and sends oversized requests)'); return; }
  phoneRule(ctx);
  await hostile(ctx);
  let browser;
  try {
    browser = await launch();
  } catch (e) {
    const msg = 'the forms could not be tried in a browser here (no test browser: set QA_BROWSER_CHANNEL=chrome to use Google Chrome)';
    if (process.env.CI) ctx.rep.fail(msg, String(e.message).split('\n')[0]); else ctx.rep.warn(msg);
    return;
  }
  try { await browserPart(ctx, browser); } finally { await browser.close(); }
};
