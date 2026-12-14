require('dotenv').config();
const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const zoho = require('./zoho');

const app = express();

// Render (and most hosts) put a proxy in front of the app. Without this, req.ip is the proxy's
// address for every visitor, so the per-IP rate limits below would apply to the whole site at once.
if (process.env.NODE_ENV === 'production' || process.env.RENDER) app.set('trust proxy', 1);
const PORT = process.env.PORT || 3000;

const ROOT_DIR = path.join(__dirname, '..');
// Set DATA_DIR to a persistent-disk path on Render (e.g. /var/data) so saved data survives redeploys.
let DATA_DIR = process.env.DATA_DIR || path.join(ROOT_DIR, 'data');
// A wrong or unwritable DATA_DIR must never take the site down: fall back to the app's own folder and say so.
try {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.accessSync(DATA_DIR, fs.constants.W_OK);
} catch (e) {
  console.warn(`[data] Cannot use DATA_DIR "${DATA_DIR}" (${e.message}). Using the app's data folder instead.`);
  DATA_DIR = path.join(ROOT_DIR, 'data');
}
const INQUIRIES_FILE = path.join(DATA_DIR, 'inquiries.json');
const ORDERS_FILE = path.join(DATA_DIR, 'orders.json');

// Make sure the data folder/file exist
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(INQUIRIES_FILE)) fs.writeFileSync(INQUIRIES_FILE, '[]', 'utf-8');
if (!fs.existsSync(ORDERS_FILE)) fs.writeFileSync(ORDERS_FILE, '[]', 'utf-8');

// A Git deploy can replace the app folder. Saved enquiries and orders must live outside it.
const DATA_INSIDE_APP = !path.relative(ROOT_DIR, path.resolve(DATA_DIR)).startsWith('..');
if (DATA_INSIDE_APP && process.env.NODE_ENV === 'production') {
  console.warn('[data] DATA_DIR is inside the app folder. Set DATA_DIR to a folder outside it, or a redeploy can wipe saved enquiries and orders.');
}

// Reading: a damaged file must never take the checkout down. Keep a copy of it and start clean.
function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch (e) {
    if (e.code !== 'ENOENT') {
      try { fs.copyFileSync(file, `${file}.damaged-${Date.now()}`); } catch (_) {}
      console.error('[data] Could not read', path.basename(file), '-', e.message);
    }
    return fallback;
  }
}
// Writing: write to a temp file, then swap, so a crash mid-write cannot leave half a file.
function writeJson(file, data) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmp, file);
}

// Year-end prices run until 31 Dec 2026 (IST). From 1 Jan 2027 the consult and the programme move to the founding price
// (decided 12 Dec 2026: consult 2,500, programme 30,000; first 50 clients, counted by hand), and the pages built for those
// prices (site-2027/) are served automatically. The Root Plate Review (499) and the masterclass (99) keep their prices.
// Later steps (4,000 / 45,000, then 60,000) are NOT scheduled: they happen only on the owner's word.
const PRICE_RISE_AT = Date.parse(process.env.PRICE_RISE_AT || '2027-01-01T00:00:00+05:30');
const afterRise = () => Date.now() >= PRICE_RISE_AT;

app.disable('x-powered-by');

// rawBody is kept so Razorpay webhook signatures can be verified
app.use(express.json({ verify: (req, res, buf) => { req.rawBody = buf; } }));
app.use(express.urlencoded({ extended: true }));

// The site is served straight from the project folder, so explicitly keep
// server code, saved customer data and config files from being downloadable.
const PRIVATE_PATHS = /^\/(data|server|node_modules|site|site-2027|tools)(\/|$)|^\/(package(-lock)?\.json|readme\.md|\.env.*|\.gitignore)$/i;
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (/\.onrender\.com$/i.test(req.hostname || '')) res.setHeader('X-Robots-Tag', 'noindex, nofollow'); // preview address
  if (process.env.NODE_ENV === 'production') res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  let p;
  try {
    p = decodeURIComponent(req.path);
  } catch (e) {
    return res.status(400).send('Bad request');
  }
  // Only plain paths get through: "/./x", "/a/../x", backslashes and null bytes were a way around the
  // private-path check below (the file server tidies such paths AFTER this check has looked at them).
  if (/[\\\0]/.test(p) || p.split('/').some((seg) => seg === '.' || seg === '..')) return res.status(404).send('Not found');
  if (/\/\//.test(p)) return res.redirect(301, p.replace(/\/+/g, '/') + req.url.slice(req.path.length));
  if (PRIVATE_PATHS.test(p)) return res.status(404).send('Not found');
  // Optional: send every visitor to one host name (set CANONICAL_HOST only once the domain and SSL are live).
  const canon = process.env.CANONICAL_HOST;
  if (canon && req.hostname && req.hostname !== canon && /(^|\.)forherwellbeing\.com$/i.test(req.hostname)) {
    return res.redirect(301, `https://${canon}${req.originalUrl}`);
  }
  next();
});

// Old addresses (the earlier site, old programme pages, links in old posts) go to the page that replaced them.
const MOVED = {
  programs: 'programme.html', workshops: 'programme.html', courses: 'programme.html',
  'womens-health': 'pcos.html', 'symptom-quiz': 'pcos.html',
  ask: 'contact.html', corporate: 'contact.html', platform: 'about.html', results: 'about.html',
  'women-abroad': 'abroad.html', 'free-guide': 'root-plate.html', shop: 'science.html#kitchen',
};
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const m = /^\/(te\/)?([a-z0-9-]+?)(?:\.html)?\/?$/i.exec(req.path);
  const to = m && Object.hasOwn(MOVED, m[2].toLowerCase()) ? MOVED[m[2].toLowerCase()] : null;
  if (!to) return next();
  res.redirect(301, `/${m[1] && !to.startsWith('science') ? 'te/' : ''}${to}` + req.url.slice(req.path.length).replace(/^(?!\?)/, ''));
});

// Serve the static site. The bilingual site (built by website-build/site-src/build.py) lives in /site
// and wins; older pages in the project root (free guide, guides/, results...) still resolve after it.
const SITE_DIR = path.join(ROOT_DIR, 'site');
const DAY = 24 * 60 * 60;
function cacheHeaders(res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.html' || ext === '.xml' || ext === '.txt') res.setHeader('Cache-Control', 'no-cache');
  else if (['.woff2', '.mp4', '.jpg', '.jpeg', '.png', '.webp', '.svg'].includes(ext)) res.setHeader('Cache-Control', `public, max-age=${30 * DAY}`);
  else res.setHeader('Cache-Control', `public, max-age=${DAY}`); // css, js: short, as file names are not hashed
}
const SITE_2027_DIR = path.join(ROOT_DIR, 'site-2027'); // same pages with the regular prices (HTML only)
const staticOpts = { extensions: ['html'], setHeaders: cacheHeaders };
if (fs.existsSync(SITE_2027_DIR)) {
  const pages2027 = express.static(SITE_2027_DIR, staticOpts);
  app.use((req, res, next) => (afterRise() ? pages2027(req, res, next) : next()));
  // Owner preview of the 1 Jan pages before the date: /preview-2027/
  app.use('/preview-2027', (req, res, next) => { res.setHeader('X-Robots-Tag', 'noindex'); next(); }, pages2027, express.static(SITE_DIR, staticOpts));
}
if (fs.existsSync(SITE_DIR)) app.use(express.static(SITE_DIR, staticOpts));
// From the old project root only these still resolve (links already sent out in emails and posts).
// Everything else in the project folder is never served.
const legacyFiles = express.static(ROOT_DIR, staticOpts);
app.use((req, res, next) => (/^\/(guides\/|og-default\.jpg$|deepthi-portrait\.jpg$)/.test(req.path) ? legacyFiles(req, res, next) : next()));

// --- Mail sending via Resend (HTTPS API — avoids SMTP ports being blocked) ---
const RESEND_API_KEY = process.env.RESEND_API_KEY;
const RESEND_FROM = process.env.RESEND_FROM || 'onboarding@resend.dev';
// A customer's reply must reach a real inbox: the sender address on the domain has no mailbox of its own.
// Mail to a customer that names no reply address gets this one (the contact address shown on the site).
const REPLY_TO = process.env.REPLY_TO || 'forherwellbeing.official@gmail.com';
const mailFails = []; // times of failed sends (kept for a day)
const mailFailed = () => { mailFails.push(Date.now()); while (mailFails.length && Date.now() - mailFails[0] > 24 * 60 * 60 * 1000) mailFails.shift(); };

if (!RESEND_API_KEY) {
  console.warn(
    '[mailer] RESEND_API_KEY is missing from .env — inquiries will be saved but no email will be sent.'
  );
}

async function sendEmail({ to, subject, text, replyTo }) {
  if (!RESEND_API_KEY) return { sent: false, reason: 'RESEND_API_KEY not configured' };
  // The owner's own alerts need no reply address; everything that goes to a customer does.
  if (!replyTo && to && to !== process.env.NOTIFY_EMAIL) replyTo = REPLY_TO;

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: RESEND_FROM,
        to: [to],
        subject,
        text,
        ...(replyTo ? { reply_to: replyTo } : {}),
      }),
    });

    if (!res.ok) {
      const errBody = await res.text();
      mailFailed();
      return { sent: false, reason: `${res.status} ${errBody}` };
    }
    return { sent: true };
  } catch (err) {
    mailFailed();
    return { sent: false, reason: err.message };
  }
}

async function sendNotificationEmail(inquiry) {
  const to = process.env.NOTIFY_EMAIL;
  if (!to) return { sent: false, reason: 'NOTIFY_EMAIL not configured' };

  const subject = `New inquiry from ${inquiry.name} (${inquiry.interest})`;
  const text = [
    `Name: ${inquiry.name}`,
    `Email: ${inquiry.email}`,
    `Phone: ${inquiry.phone}`,
    `Interested in: ${inquiry.interest}`,
    '',
    'Message:',
    inquiry.message || '(no message provided)',
    '',
    `Submitted: ${inquiry.submittedAt}`,
  ].join('\n');

  return sendEmail({ to, subject, text, replyTo: inquiry.email });
}

async function sendConfirmationEmail(inquiry) {
  const subject = `We received your message | For Her Wellbeing`;
  const text = [
    `Hi ${inquiry.name},`,
    '',
    `Thank you for reaching out to For Her Wellbeing about "${inquiry.interest}". We've received your inquiry and typically respond within 24 hours.`,
    '',
    'Here is a copy of what you submitted:',
    `Phone: ${inquiry.phone}`,
    `Message: ${inquiry.message || '(no message provided)'}`,
    '',
    "If it's urgent, you can also reach us directly on WhatsApp: https://wa.me/918008383699",
    '',
    'Warm regards,',
    'For Her Wellbeing',
  ].join('\n');

  return sendEmail({ to: inquiry.email, subject, text });
}

// --- Automation hooks ----------------------------------------------------
// Each event below is also POSTed (JSON) to every https URL in AUTOMATION_WEBHOOKS (comma separated), with the
// header x-fhw-secret = AUTOMATION_SECRET, so a WhatsApp, Instagram or email tool can start its own flow.
// Events: lead.ask, lead.checkin, lead.guide, lead.contact, checkout.started, checkout.unfinished, order.paid.
// Health answers are never included; "topic" carries only the one concern she picked herself.
const HOOKS = (process.env.AUTOMATION_WEBHOOKS || '').split(',').map((x) => x.trim()).filter((x) => /^https:\/\//.test(x));
function emit(event, d) {
  if (!HOOKS.length) return;
  const body = JSON.stringify({
    event, at: new Date().toISOString(), name: d.name || '', firstName: String(d.name || '').trim().split(/\s+/)[0] || '',
    phone: d.phone || '', email: d.email || '', language: d.lang === 'te' || /telugu/i.test(d.language || '') ? 'te' : 'en',
    plan: d.planId || '', planName: d.planName || '', amount: d.amount ? d.amount / 100 : null, page: d.page || '', utm: d.utm || '', topic: d.topic || '',
  });
  for (const url of HOOKS) {
    fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-fhw-secret': process.env.AUTOMATION_SECRET || '' }, body })
      .then((r) => { if (!r.ok) console.warn('[hook]', event, r.status); })
      .catch((e) => console.warn('[hook]', event, e.message));
  }
}

// --- API ---------------------------------------------------------------

// Simple in-memory rate limiting per IP (basic abuse protection)
const submissionLog = new Map();
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX = 30; // per IP per minute. Many women can share one IP (a clinic or office Wi-Fi, a mobile carrier).

function isRateLimited(ip) {
  const now = Date.now();
  const timestamps = (submissionLog.get(ip) || []).filter(
    (t) => now - t < RATE_LIMIT_WINDOW_MS
  );
  timestamps.push(now);
  submissionLog.set(ip, timestamps);
  return timestamps.length > RATE_LIMIT_MAX;
}

// --- Email verification (one-time code) ----------------------------------
// Flow: /api/verify-email/send emails a 6-digit code -> /api/verify-email/check
// swaps the correct code for a single-use token -> /api/contact requires that token.
// Everything is kept in memory: a server restart just means people ask for a new code.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE_TTL_MS = 10 * 60 * 1000; // a code is valid for 10 minutes
const CODE_RESEND_MS = 60 * 1000; // wait 60s before asking for another code
const CODE_MAX_ATTEMPTS = 5; // wrong guesses allowed per code
const CODE_MAX_SENDS_PER_HOUR = 5; // codes per email address per hour
const TOKEN_TTL_MS = 30 * 60 * 1000; // verified status lasts 30 minutes
const isProd = process.env.NODE_ENV === 'production';

const pendingCodes = new Map(); // email -> { hash, expiresAt, attempts, lastSentAt }
const sendHistory = new Map(); // email -> [timestamps of codes sent]
const verifiedTokens = new Map(); // token -> { email, expiresAt }
const verifyIpLog = new Map(); // ip -> [timestamps]

const normalizeEmail = (e) => String(e || '').trim().toLowerCase();
const hashCode = (code, email) =>
  crypto.createHash('sha256').update(`${code}:${email}`).digest('hex');

function windowLimited(log, key, windowMs, max) {
  const now = Date.now();
  const recent = (log.get(key) || []).filter((t) => now - t < windowMs);
  recent.push(now);
  log.set(key, recent);
  return recent.length > max;
}

// Tidy up expired entries so memory doesn't grow forever
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of pendingCodes) if (v.expiresAt < now) pendingCodes.delete(k);
  for (const [k, v] of verifiedTokens) if (v.expiresAt < now) verifiedTokens.delete(k);
  for (const [k, v] of sendHistory) {
    const recent = v.filter((t) => now - t < 60 * 60 * 1000);
    if (recent.length) sendHistory.set(k, recent);
    else sendHistory.delete(k);
  }
  for (const [k, v] of verifyIpLog) {
    const recent = v.filter((t) => now - t < 10 * 60 * 1000);
    if (recent.length) verifyIpLog.set(k, recent);
    else verifyIpLog.delete(k);
  }
}, 5 * 60 * 1000).unref();

// A token works once, and only for the email address it was issued for
function consumeVerificationToken(email, token) {
  if (typeof token !== 'string' || !token) return false;
  const entry = verifiedTokens.get(token);
  if (!entry) return false;
  verifiedTokens.delete(token);
  return entry.expiresAt > Date.now() && entry.email === normalizeEmail(email);
}

// Checkout uses this one: it checks the token WITHOUT using it up, so a customer whose payment
// fails or who closes the Razorpay window can try again without re-verifying (still expires in 30 min).
function checkVerificationToken(email, token) {
  if (typeof token !== 'string' || !token) return false;
  const entry = verifiedTokens.get(token);
  return Boolean(entry) && entry.expiresAt > Date.now() && entry.email === normalizeEmail(email);
}

// Step 1: email a code to the address the visitor typed in
app.post('/api/verify-email/send', async (req, res) => {
  try {
    if (windowLimited(verifyIpLog, req.ip, 10 * 60 * 1000, 60)) {
      return res.status(429).json({ ok: false, error: 'Too many attempts. Please try again in a few minutes.' });
    }

    const email = normalizeEmail(req.body && req.body.email);
    if (!EMAIL_PATTERN.test(email) || email.length > 200) {
      return res.status(400).json({ ok: false, error: 'Please provide a valid email address.' });
    }

    const now = Date.now();
    const existing = pendingCodes.get(email);
    if (existing && now - existing.lastSentAt < CODE_RESEND_MS) {
      const wait = Math.ceil((CODE_RESEND_MS - (now - existing.lastSentAt)) / 1000);
      return res.status(429).json({ ok: false, error: `Please wait ${wait}s before requesting another code.` });
    }
    const sends = (sendHistory.get(email) || []).filter((t) => now - t < 60 * 60 * 1000);
    if (sends.length >= CODE_MAX_SENDS_PER_HOUR) {
      return res.status(429).json({ ok: false, error: 'Too many codes requested for this email. Please try again later.' });
    }

    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    const mail = await sendEmail({
      to: email,
      subject: `Your For Her Wellbeing verification code: ${code}`,
      text: [
        'Hi,',
        '',
        `Your verification code is: ${code}`,
        '',
        'It expires in 10 minutes. Enter it on the contact form to confirm this is your email address.',
        "If you didn't request this, you can safely ignore this email.",
        '',
        'For Her Wellbeing',
      ].join('\n'),
    });

    if (!mail.sent) {
      if (isProd) {
        console.error('[verify] Could not send verification code:', mail.reason);
        return res.status(502).json({
          ok: false,
          error: "We couldn't send the code right now. Please try again, or contact us on WhatsApp.",
        });
      }
      // Local development without working email: print the code in the terminal instead
      console.warn(`[verify] Email not sent (${mail.reason}). DEV ONLY - code for ${email}: ${code}`);
    }

    pendingCodes.set(email, { hash: hashCode(code, email), expiresAt: now + CODE_TTL_MS, attempts: 0, lastSentAt: now });
    sends.push(now);
    sendHistory.set(email, sends);
    return res.json({ ok: true, resendAfterSeconds: CODE_RESEND_MS / 1000, expiresInMinutes: CODE_TTL_MS / 60000 });
  } catch (err) {
    console.error('[verify] Send error:', err);
    return res.status(500).json({ ok: false, error: 'Something went wrong. Please try again later.' });
  }
});

// Step 2: visitor types the code; a correct one is swapped for a single-use token
app.post('/api/verify-email/check', (req, res) => {
  try {
    if (windowLimited(verifyIpLog, req.ip, 10 * 60 * 1000, 180)) {
      return res.status(429).json({ ok: false, error: 'Too many attempts. Please try again in a few minutes.' });
    }

    const email = normalizeEmail(req.body && req.body.email);
    const code = String((req.body && req.body.code) || '').trim();
    const entry = pendingCodes.get(email);

    if (!entry || entry.expiresAt < Date.now()) {
      pendingCodes.delete(email);
      return res.status(400).json({ ok: false, error: 'That code has expired. Please request a new one.' });
    }

    entry.attempts += 1;
    if (entry.attempts > CODE_MAX_ATTEMPTS) {
      pendingCodes.delete(email);
      return res.status(429).json({ ok: false, error: 'Too many wrong attempts. Please request a new code.' });
    }

    if (!/^\d{6}$/.test(code) || !safeEqual(hashCode(code, email), entry.hash)) {
      return res.status(400).json({ ok: false, error: "That code isn't right. Please check it and try again." });
    }

    pendingCodes.delete(email);
    const token = crypto.randomBytes(24).toString('hex');
    verifiedTokens.set(token, { email, expiresAt: Date.now() + TOKEN_TTL_MS });
    return res.json({ ok: true, token });
  } catch (err) {
    console.error('[verify] Check error:', err);
    return res.status(500).json({ ok: false, error: 'Something went wrong. Please try again later.' });
  }
});

app.post('/api/contact', async (req, res) => {
  try {
    const ip = req.ip;
    if (isRateLimited(ip)) {
      return res.status(429).json({ ok: false, error: 'Too many submissions. Please try again in a minute.' });
    }

    const { name, email, phone, interest, message, website, verificationToken, consent } = req.body;

    // Honeypot field: real users never fill this in; bots often do.
    if (website) {
      return res.json({ ok: true }); // pretend success, silently drop
    }

    if (!name || !email || !phone) {
      return res.status(400).json({ ok: false, error: 'Name, email and phone are required.' });
    }

    // Consent to be contacted (DPDP notice + consent). The form's checkbox sends "on".
    if (!consent) {
      return res.status(400).json({ ok: false, error: 'Please tick the consent box so we can reply to you.' });
    }

    if (!EMAIL_PATTERN.test(String(email))) {
      return res.status(400).json({ ok: false, error: 'Please provide a valid email address.' });
    }

    // The email must have been confirmed with a one-time code (see /api/verify-email/*)
    if (!consumeVerificationToken(email, verificationToken)) {
      return res.status(400).json({
        ok: false,
        error: 'Please verify your email address first (the verification may have expired).',
      });
    }

    const inquiry = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      name: String(name).trim(),
      email: String(email).trim(),
      phone: String(phone).trim(),
      interest: interest ? String(interest).trim() : 'Not sure yet',
      message: message ? String(message).trim() : '',
      emailVerified: true,
      consentAt: new Date().toISOString(),
      submittedAt: new Date().toISOString(),
    };

    // Persist to local JSON file
    const existing = readJson(INQUIRIES_FILE, []);
    existing.push(inquiry);
    writeJson(INQUIRIES_FILE, existing);

    // Fire off email notifications (does not block success response on failure)
    const [ownerMail, userMail] = await Promise.all([
      sendNotificationEmail(inquiry),
      sendConfirmationEmail(inquiry),
    ]);
    if (!ownerMail.sent) {
      console.warn('[contact] Saved inquiry, but owner notification email was not sent:', ownerMail.reason);
    }
    if (!userMail.sent) {
      console.warn('[contact] Saved inquiry, but confirmation email to user was not sent:', userMail.reason);
    }

    // Push to Zoho CRM in the background (a Zoho outage never blocks the visitor)
    emit('lead.contact', inquiry);
    zoho.syncInquiry(inquiry).catch((e) => console.warn('[zoho] Inquiry sync failed:', e.message));

    return res.json({ ok: true });
  } catch (err) {
    console.error('[contact] Unexpected error:', err);
    return res.status(500).json({ ok: false, error: 'Something went wrong. Please try again later.' });
  }
});

// View saved inquiries (simple JSON list)
// Locked: needs the ADMIN_KEY env var, sent as an "x-admin-key" header. If ADMIN_KEY isn't set, it's disabled.
// --- Free guide download (lead magnet) -------------------------------------
// Lighter than /api/contact: no email code, but honeypot + rate limit + consent.
const LEADS_FILE = path.join(DATA_DIR, 'leads.json');
if (!fs.existsSync(LEADS_FILE)) fs.writeFileSync(LEADS_FILE, '[]', 'utf-8');
const GUIDES = { 'pcos-starter-guide': { name: 'PCOS Starter Guide', path: '/guides/pcos-starter-guide/' } };

app.post('/api/lead', async (req, res) => {
  try {
    if (isRateLimited(req.ip)) return res.status(429).json({ ok: false, error: 'Too many requests. Please try again in a minute.' });
    const { name, email, phone, guide, consent, website } = req.body || {};
    if (website) return res.json({ ok: true, url: GUIDES['pcos-starter-guide'].path }); // honeypot
    const g = GUIDES[guide] || GUIDES['pcos-starter-guide'];
    if (!name || !email) return res.status(400).json({ ok: false, error: 'Please add your name and email.' });
    if (!EMAIL_PATTERN.test(String(email))) return res.status(400).json({ ok: false, error: 'Please check your email address.' });
    if (!consent) return res.status(400).json({ ok: false, error: 'Please tick the consent box to get the guide.' });
    const lead = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      name: String(name).trim().slice(0, 120),
      email: String(email).trim().slice(0, 200),
      phone: phone ? String(phone).trim().slice(0, 40) : '',
      guide: g.name,
      consentAt: new Date().toISOString(),
      submittedAt: new Date().toISOString(),
    };
    const all = readJson(LEADS_FILE, []);
    all.push(lead);
    writeJson(LEADS_FILE, all);
    const site = (req.headers['x-forwarded-proto'] || 'https') + '://' + req.get('host');
    const link = site + g.path;
    Promise.all([
      process.env.NOTIFY_EMAIL ? sendEmail({ to: process.env.NOTIFY_EMAIL, subject: `Guide download: ${lead.name}`, replyTo: lead.email,
        text: `Name: ${lead.name}\nEmail: ${lead.email}\nWhatsApp: ${lead.phone || '-'}\nGuide: ${lead.guide}\nTime: ${lead.submittedAt}` }) : null,
      sendEmail({ to: lead.email, subject: `Your ${g.name} from For Her Wellbeing`,
        text: `Hi ${lead.name},\n\nThank you for your interest. Here is your guide:\n${link}\n(PDF: ${link}pcos-starter-guide.pdf)\n\nIf you would like help applying it, message us on WhatsApp at +91 8008383699 or book a 45-minute call: ${site}/contact.html\n\nFor Her Wellbeing\nNutrition and lifestyle coaching. Not a substitute for medical diagnosis or treatment.` }),
    ]).catch((e) => console.warn('[lead] email failed:', e.message));
    emit('lead.guide', lead);
    zoho.syncInquiry({ name: lead.name, email: lead.email, phone: lead.phone, interest: 'Free guide: ' + lead.guide, message: '', submittedAt: lead.submittedAt })
      .catch((e) => console.warn('[zoho] Lead sync failed:', e.message));
    return res.json({ ok: true, url: g.path });
  } catch (err) {
    console.error('[lead] Unexpected error:', err);
    return res.status(500).json({ ok: false, error: 'Something went wrong. Please try again.' });
  }
});

// --- "Ask us" assistant intake --------------------------------------------
// Details first (the site asks before giving any guidance). Health concern is stored here and in
// Zoho only, never sent to ad platforms. Kept 12 months (see privacy policy).
// Indian mobiles may be typed bare (98xxxxxxxx). Numbers from abroad need their country code (+44..., 0044..., 1415...).
function normalisePhone(raw) {
  const s = String(raw || '').trim();
  let d = s.replace(/\D/g, '');
  if (/^[6-9]\d{9}$/.test(d)) return '+91' + d;
  if (/^(91|0)[6-9]\d{9}$/.test(d)) return '+91' + d.slice(-10);
  if (s.startsWith('00')) d = d.slice(2);
  if ((s.startsWith('+') || s.startsWith('00') || d.length >= 11) && d.length >= 8 && d.length <= 15) return '+' + d;
  return null;
}
const INTAKE_FILE = path.join(DATA_DIR, 'intake.json');
if (!fs.existsSync(INTAKE_FILE)) fs.writeFileSync(INTAKE_FILE, '[]', 'utf-8');
const clip = (v, n) => (v == null ? '' : String(v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n));

function pruneIntake() {
  const all = readJson(INTAKE_FILE, []);
  const cut = Date.now() - 365 * 24 * 60 * 60 * 1000;
  const keep = all.filter((x) => !x.submittedAt || Date.parse(x.submittedAt) > cut);
  if (keep.length !== all.length) writeJson(INTAKE_FILE, keep);
}
pruneIntake();
setInterval(pruneIntake, 24 * 60 * 60 * 1000).unref();

app.post('/api/intake', (req, res) => {
  try {
    if (isRateLimited(req.ip)) return res.status(429).json({ ok: false, error: 'Too many requests. Please try again in a minute.' });
    const b = req.body || {};
    if (b.website) return res.json({ ok: true }); // honeypot
    const phone = normalisePhone(b.phone);
    const name = clip(b.name, 80);
    if (!name || !phone) return res.status(400).json({ ok: false, error: 'Please add your name and WhatsApp number. Outside India, include your country code.' });
    if (b.consent !== true) return res.status(400).json({ ok: false, error: 'Please tick the consent box.' });
    const u = b.utm && typeof b.utm === 'object' ? b.utm : {};
    const it = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      name, phone,
      ageBand: clip(b.ageBand, 40), city: clip(b.city, 60), concern: clip(b.concernText, 80), language: clip(b.language, 20),
      page: clip(b.page, 120), utm: [u.source, u.medium, u.campaign].filter(Boolean).map((x) => clip(x, 60)).join(' / '),
      consentAt: new Date().toISOString(), submittedAt: new Date().toISOString(),
    };
    const all = readJson(INTAKE_FILE, []);
    all.push(it);
    writeJson(INTAKE_FILE, all);
    if (process.env.NOTIFY_EMAIL) {
      sendEmail({ to: process.env.NOTIFY_EMAIL, subject: `Website assistant: ${it.name} (${it.concern})`,
        text: `Name: ${it.name}\nWhatsApp: ${it.phone}\nAge: ${it.ageBand}\nCity: ${it.city || '-'}\nConcern: ${it.concern}\nLanguage: ${it.language}\nPage: ${it.page}\nUTM: ${it.utm || '-'}\nTime: ${it.submittedAt}\n\nReply on WhatsApp: https://wa.me/${phone.slice(1)}` })
        .catch((e) => console.warn('[intake] email failed:', e.message));
    }
    emit('lead.ask', { ...it, topic: it.concern });
    zoho.syncIntake(it).catch((e) => console.warn('[zoho] Intake sync failed:', e.message));
    return res.json({ ok: true });
  } catch (err) {
    console.error('[intake] Unexpected error:', err);
    return res.status(500).json({ ok: false, error: 'Something went wrong. Please try again.' });
  }
});

// --- Health check-in: the data engine ---------------------------------------
// One short structured form (site page /check-in.html). What happens to an entry:
//   1. Care copy: identity + answers -> checkins.json (kept 12 months) and the CRM lead, for the care team only.
//   2. Research copy: ONLY if she ticks the separate research box. No name, phone, email, city or free text;
//      a random study ID; month not date. -> research.json. Policy: /data-research.html
// Nothing here is ever sent to an advertising platform.
const CHECKIN_FILE = path.join(DATA_DIR, 'checkins.json');
const RESEARCH_FILE = path.join(DATA_DIR, 'research.json');
const DATA_POLICY_VERSION = '2026-12-11';
const CHECKIN_ONE = ['ageBand', 'country', 'cycle', 'foodPattern', 'firstMeal', 'dinnerTime', 'sleepHours', 'activeDays', 'energy4pm', 'cravings', 'stress', 'language'];
const CHECKIN_MANY = ['concerns', 'diagnoses', 'medicines', 'tried'];
const CHECKIN_NUM = { waistCm: [40, 200], heightCm: [120, 210], weightKg: [30, 250] };

function cleanAnswers(b) {
  const a = {};
  for (const k of CHECKIN_ONE) if (b[k] != null && b[k] !== '') a[k] = clip(b[k], 60);
  for (const k of CHECKIN_MANY) if (Array.isArray(b[k])) a[k] = b[k].slice(0, 12).map((x) => clip(x, 60)).filter(Boolean);
  for (const [k, [lo, hi]] of Object.entries(CHECKIN_NUM)) {
    const n = Number(b[k]);
    if (b[k] !== '' && b[k] != null && Number.isFinite(n) && n >= lo && n <= hi) a[k] = Math.round(n * 10) / 10;
  }
  return a;
}

app.post('/api/checkin', (req, res) => {
  try {
    if (isRateLimited(req.ip)) return res.status(429).json({ ok: false, error: 'Too many requests. Please try again in a minute.' });
    const b = req.body || {};
    if (b.website) return res.json({ ok: true }); // honeypot
    const name = clip(b.name, 80);
    const phone = normalisePhone(b.phone);
    if (!name || !phone) return res.status(400).json({ ok: false, error: 'Please add your name and WhatsApp number. Outside India, include your country code.' });
    if (b.consentCare !== true) return res.status(400).json({ ok: false, error: 'Please tick the first consent box so we can use your answers to guide you.' });
    const answers = cleanAnswers(b);
    if (!answers.ageBand) return res.status(400).json({ ok: false, error: 'Please choose your age group.' });
    const research = b.consentResearch === true;
    const now = new Date().toISOString();
    const rec = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      studyId: research ? 'S' + crypto.randomBytes(6).toString('hex') : null,
      name, phone, email: EMAIL_PATTERN.test(String(b.email || '')) ? clip(b.email, 200) : '',
      city: clip(b.city, 60), goal: clip(b.goal, 300), ...answers,
      consentCare: true, consentResearch: research, consentAt: now, policy: DATA_POLICY_VERSION,
      page: clip(b.page, 120), utm: clip(b.utm, 160), submittedAt: now,
    };
    const all = readJson(CHECKIN_FILE, []);
    all.push(rec);
    writeJson(CHECKIN_FILE, all);
    if (research) {
      const rows = readJson(RESEARCH_FILE, []);
      rows.push({ studyId: rec.studyId, month: now.slice(0, 7), ...answers, policy: DATA_POLICY_VERSION });
      writeJson(RESEARCH_FILE, rows);
    }
    if (process.env.NOTIFY_EMAIL) {
      sendEmail({ to: process.env.NOTIFY_EMAIL, subject: `Health check-in: ${rec.name}`,
        text: `Name: ${rec.name}\nWhatsApp: ${rec.phone}\nAge: ${rec.ageBand}\nConcerns: ${(rec.concerns || []).join(', ') || '-'}\nLanguage: ${rec.language || '-'}\nResearch consent: ${research ? 'yes' : 'no'}\n\nFull answers are in the CRM lead (or the owner export). Reply on WhatsApp: https://wa.me/${rec.phone.slice(1)}` })
        .catch((e) => console.warn('[checkin] email failed:', e.message));
    }
    emit('lead.checkin', { ...rec, topic: (rec.concerns || [])[0] || '' });
    if (zoho.syncCheckin) zoho.syncCheckin(rec).catch((e) => console.warn('[zoho] Check-in sync failed:', e.message));
    const onSugarMedicine = (rec.medicines || []).some((m) => /insulin|diabetes/i.test(m));
    return res.json({ ok: true, onSugarMedicine });
  } catch (err) {
    console.error('[checkin] Unexpected error:', err);
    return res.status(500).json({ ok: false, error: 'Something went wrong. Please try again.' });
  }
});

// Check-ins are kept 12 months like other enquiries (the research copy carries no identity and stays).
function pruneCheckins() {
  const all = readJson(CHECKIN_FILE, []);
  const cut = Date.now() - 365 * 24 * 60 * 60 * 1000;
  const keep = all.filter((x) => !x.submittedAt || Date.parse(x.submittedAt) > cut);
  if (keep.length !== all.length) writeJson(CHECKIN_FILE, keep);
}
pruneCheckins();
setInterval(pruneCheckins, 24 * 60 * 60 * 1000).unref();

// --- Owner tools (need the ADMIN_KEY env var, sent as an "x-admin-key" header) ---
// --- Owner access -------------------------------------------------------------------------------
// Two ways in: the x-admin-key header (scripts, Terminal), or the /owner page, which trades the key once for a
// signed cookie that page scripts cannot read (HttpOnly) and other sites cannot send (SameSite=Strict).
const adminFails = new Map(); // ip -> times of wrong keys
function adminKeyOk(ip, supplied) {
  const adminKey = process.env.ADMIN_KEY;
  if (!adminKey || typeof supplied !== 'string' || !supplied) return false;
  const now = Date.now();
  const fails = (adminFails.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  if (fails.length >= 20) return false; // 20 wrong keys in 10 minutes: locked out for the rest of the window
  if (safeEqual(supplied, adminKey)) return true;
  fails.push(now);
  if (adminFails.size > 5000) adminFails.clear();
  adminFails.set(ip, fails);
  return false;
}
const OWNER_SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const ownerSig = (exp) => hmacHex(process.env.ADMIN_KEY, `fhw-owner-session.${exp}`);
function ownerCookieOk(req) {
  if (!process.env.ADMIN_KEY) return false;
  const m = /(?:^|;\s*)fhw_owner=(\d{10,16})\.([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '');
  return Boolean(m) && Number(m[1]) > Date.now() && safeEqual(m[2], ownerSig(m[1]));
}
const ownerCookie = (value, maxAgeSec) => `fhw_owner=${value}; Path=/api; Max-Age=${maxAgeSec}; HttpOnly; SameSite=Strict${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`;
function isAdmin(req) {
  // A signed-in browser may read. Anything that changes data must also carry the header only our own page adds.
  if (ownerCookieOk(req)) return req.method === 'GET' || req.get('x-owner') === '1';
  return adminKeyOk(req.ip, req.get('x-admin-key'));
}
app.post('/api/admin/login', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!adminKeyOk(req.ip, req.body && req.body.key)) return res.status(401).json({ ok: false, keySet: Boolean(process.env.ADMIN_KEY) });
  const exp = Date.now() + OWNER_SESSION_MS;
  res.setHeader('Set-Cookie', ownerCookie(`${exp}.${ownerSig(exp)}`, OWNER_SESSION_MS / 1000));
  return res.json({ ok: true });
});
app.post('/api/admin/logout', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Set-Cookie', ownerCookie('', 0));
  res.json({ ok: true });
});
const EXPORTS = { checkins: () => CHECKIN_FILE, research: () => RESEARCH_FILE, intake: () => INTAKE_FILE, inquiries: () => INQUIRIES_FILE, leads: () => LEADS_FILE, orders: () => ORDERS_FILE };
const csvCell = (v) => {
  const t = Array.isArray(v) ? v.join('; ') : v == null ? '' : String(v);
  return /[",\n]/.test(t) || /^[=+\-@]/.test(t) ? '"' + (/^[=+\-@]/.test(t) ? "'" : '') + t.replace(/"/g, '""') + '"' : t;
};
// CSV download of any saved list, ready to import into a CRM or open in a spreadsheet.
app.get('/api/admin/export/:name', (req, res) => {
  if (!isAdmin(req) || !Object.hasOwn(EXPORTS, req.params.name)) return res.status(404).send('Not found');
  const rows = readJson(EXPORTS[req.params.name](), []);
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="fhw-${req.params.name}-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send('﻿' + csv);
});
// "Delete my data": removes a person from every saved list and her research copy.
// Paid orders stay (payment records must be kept by law). Remove her from the CRM by hand as well.
app.post('/api/admin/erase', (req, res) => {
  if (!isAdmin(req)) return res.status(404).send('Not found');
  const phone = normalisePhone(req.body && req.body.phone);
  const email = normalizeEmail(req.body && req.body.email);
  if (!phone && !email) return res.status(400).json({ ok: false, error: 'Send a phone or an email.' });
  const hit = (r) => (phone && r.phone === phone) || (email && normalizeEmail(r.email) === email);
  const removed = {};
  const studyIds = readJson(CHECKIN_FILE, []).filter(hit).map((r) => r.studyId).filter(Boolean);
  for (const [name, file] of [['checkins', CHECKIN_FILE], ['intake', INTAKE_FILE], ['inquiries', INQUIRIES_FILE], ['leads', LEADS_FILE]]) {
    const rows = readJson(file, []);
    const keep = rows.filter((r) => !hit(r));
    removed[name] = rows.length - keep.length;
    if (removed[name]) writeJson(file, keep);
  }
  const research = readJson(RESEARCH_FILE, []);
  const keepR = research.filter((r) => !studyIds.includes(r.studyId));
  removed.research = research.length - keepR.length;
  if (removed.research) writeJson(RESEARCH_FILE, keepR);
  return res.json({ ok: true, removed, note: 'Paid orders are kept as payment records. Remove the lead from the CRM by hand.' });
});

// --- CRM -> website: schedule pushed from Zoho ------------------------------
// Zoho CRM workflow (or Deepthi's team by hand) POSTs the next masterclass / batch dates here;
// the site shows them on the masterclass and programme pages. Protected by CRM_WEBHOOK_SECRET.
const SCHEDULE_FILE = path.join(DATA_DIR, 'schedule.json');
const SCHEDULE_KEYS = ['masterclass_en', 'masterclass_te', 'batch_en', 'batch_te', 'telugu_group'];
const readSchedule = () => readJson(SCHEDULE_FILE, {});
// 13 Dec 2026 (decided by the strategy session to carry out the owner's rule: no price on any public page): the dates are free text
// from the CRM, so text that carries a price never reaches a page. The slot shows a neutral line instead ("Next date: ask us on WhatsApp").
// Prices appear only in the pay pop-up. To undo: make schedulePublic() return its input.
const PRICE_IN_TEXT = /₹|\b(?:rs|inr|usd|aed|gbp|eur)\.?\s*\d|[$£€]\s*\d|\d\s*(?:\/-|rs\b|inr\b|usd\b|aed\b|gbp\b|eur\b)|\brupees?\b|\b\d{1,3}(?:,\d{3})+\b|రూ\.?\s*\d|రూపాయ/i;
const SCHEDULE_NO_PRICE = { en: 'ask us on WhatsApp', te: 'WhatsApp లో అడగండి' };
function schedulePublic(raw) {
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v !== 'string' || !v) continue;
    if (!PRICE_IN_TEXT.test(v)) { out[k] = v; continue; }
    const lang = /_(en|te)$/.exec(k);
    if (lang) out[k] = SCHEDULE_NO_PRICE[lang[1]];
    else for (const l of ['en', 'te']) out[`${k}_${l}`] = SCHEDULE_NO_PRICE[l]; // a key with no language: each page picks its own
  }
  return out;
}

app.post('/api/crm/webhook', (req, res) => {
  const secret = process.env.CRM_WEBHOOK_SECRET;
  const supplied = req.get('x-crm-key');
  if (!secret || !supplied || !safeEqual(String(supplied), secret)) return res.status(404).send('Not found');
  const b = req.body || {};
  const sched = readSchedule();
  for (const k of SCHEDULE_KEYS) {
    if (b[k] === null || b[k] === '') delete sched[k]; // clear a date
    else if (b[k] != null) sched[k] = clip(b[k], 120); // free text, e.g. "Sunday 4 January, 11 am IST"
  }
  sched.updatedAt = new Date().toISOString();
  writeJson(SCHEDULE_FILE, sched);
  const hidden = SCHEDULE_KEYS.filter((k) => sched[k] && PRICE_IN_TEXT.test(sched[k]));
  if (hidden.length) console.warn(`CRM schedule text with a price is not shown on the pages: ${hidden.join(', ')}. Send dates only.`);
  return res.json({ ok: true, schedule: sched, hidden });
});

app.get('/api/schedule', (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=300');
  const s = readSchedule(), out = {};
  for (const k of SCHEDULE_KEYS) if (s[k]) out[k] = s[k];
  Object.assign(out, scheduleFromOwner()); // dates set on the /owner page win over text pushed from the CRM
  res.json({ ok: true, schedule: schedulePublic(out) });
});

app.get('/api/inquiries', (req, res) => {
  const adminKey = process.env.ADMIN_KEY;
  const supplied = req.get('x-admin-key');
  if (!adminKey || !supplied || !safeEqual(supplied, adminKey)) {
    return res.status(404).send('Not found');
  }
  res.json(readJson(INQUIRIES_FILE, []));
});

// --- Payments (Razorpay) -------------------------------------------------
const RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID;
const RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET;
const RAZORPAY_WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET;
const RAZORPAY_API = process.env.RAZORPAY_API_BASE || 'https://api.razorpay.com/v1';
const paymentsEnabled = Boolean(RAZORPAY_KEY_ID && RAZORPAY_KEY_SECRET);

if (!paymentsEnabled) {
  console.warn(
    '[payments] RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET missing from .env — online payments are disabled.'
  );
}

// Prices live ONLY here (in rupees). The browser sends a plan id, never an amount,
// so nobody can change what they are charged by editing the page.
const PLANS = {
  masterclass: {
    name: 'Live PCOS masterclass',
    amount: 99,
    summary: '60-minute live online masterclass with Dr Raga Deepthi (English or Telugu batch)',
    note: 'We send the Zoom link and reminders on WhatsApp. Tell us your language after paying.',
    assure: 'Full refund if you ask before the class starts.',
  },
  'root-plate-review': {
    name: 'Root Plate Review',
    amount: 499,
    summary: 'Written review of one day of your meals and your reports, on WhatsApp within 72 hours',
    note: 'Credited to a consult or The Root Cause 90 if you book within 30 days.',
    assure: 'Full refund if you ask before you send your photos and reports.',
  },
  consult: {
    name: '45-minute consult',
    amount: 1000,
    summary: 'One-to-one video call with Dr Raga Deepthi, in English or Telugu',
    note: 'Credited if you join The Root Cause 90.',
    assure: 'Full refund or a new time if you cancel at least 24 hours before.',
  },
  'root-cause-90': {
    name: 'The Root Cause 90',
    amount: 15000,
    summary: '90-day online PCOS programme: assessment, Root Plate plan, 12 weekly check-ins, tracker',
    note: 'We confirm your batch start date on WhatsApp after payment.',
    assure: 'Full refund if you cancel before your assessment call.',
  },
};
// The founding prices are charged from PRICE_RISE_AT (set near the top of this file). Plans not listed keep their price.
const RISE_AMOUNTS = { consult: 2500, 'root-cause-90': 30000 };
for (const [id, plan] of Object.entries(PLANS)) {
  const yearEnd = plan.amount;
  if (!RISE_AMOUNTS[id]) continue;
  Object.defineProperty(plan, 'amount', { enumerable: true, get: () => (Date.now() >= PRICE_RISE_AT ? RISE_AMOUNTS[id] : yearEnd) });
}
// Telugu text for the checkout on /te/ pages (DRAFT until Deepthi reviews).
const OWNER_TEST_PLAN = { name: 'Owner test payment', amount: 1 }; // never listed; kept out of every count, alert, CRM sync and hook
const PLANS_TE = {
  "masterclass": {
    "name": "Live PCOS masterclass",
    "summary": "డాక్టర్ రాగ దీప్తితో 60 నిమిషాల live online masterclass (English లేదా తెలుగు batch)",
    "note": "Zoom link, reminders WhatsApp లో పంపిస్తాం. Pay చేసిన తర్వాత మీ భాష చెప్పండి."
  },
  "root-plate-review": {
    "name": "Root Plate Review",
    "summary": "మీ ఒక రోజు meals, reports చూసి రాసి ఇచ్చే review, 72 గంటల్లో WhatsApp లో",
    "note": "30 రోజుల్లో consult లేదా The Root Cause 90 తీసుకుంటే adjust అవుతుంది."
  },
  "consult": {
    "name": "నలభై ఐదు నిమిషాల consult",
    "summary": "డాక్టర్ రాగ దీప్తితో one-to-one video call, తెలుగులో లేదా English లో",
    "note": "30 రోజుల్లో The Root Cause 90లో join అయితే adjust అవుతుంది."
  },
  "root-cause-90": {
    "name": "The Root Cause 90",
    "summary": "90 రోజుల online PCOS programme: assessment, Root Plate plan, 12 weekly check-ins, tracker",
    "note": "Payment తర్వాత మీ batch start date WhatsApp లో confirm చేస్తాం."
  }
};
Object.assign(PLANS_TE.masterclass, { assure: 'Class start అయ్యే ముందు అడిగితే full refund.' });
Object.assign(PLANS_TE['root-plate-review'], { assure: 'మీ photos, reports పంపే ముందు అడిగితే full refund.' });
Object.assign(PLANS_TE.consult, { assure: 'కనీసం 24 గంటల ముందు cancel చేస్తే full refund లేదా కొత్త time.' });
Object.assign(PLANS_TE['root-cause-90'], { assure: 'Assessment call ముందు cancel చేస్తే full refund.' });

// An emailed code before paying loses buyers on phones, so it is off unless CHECKOUT_EMAIL_OTP=on.
const REQUIRE_EMAIL_OTP = /‌(on|1|true|yes)$/i.test(process.env.CHECKOUT_EMAIL_OTP || '');

// What the customer does right after paying, by plan: shown on the thank-you screen and in the receipt.
// {pid} becomes the payment ID. Telugu is DRAFT until Deepthi reviews it.
const WA_NUMBER = '918008383699';
const NEXT = {
  'root-plate-review': {
    en: { steps: ['Send photos of one ordinary day of meals and your latest reports on WhatsApp. The button below opens the chat with your message ready.', 'Your written review arrives on WhatsApp within 72 hours of your photos and reports.', 'If you book a consult or join The Root Cause 90 within 30 days, this payment is credited.'],
      wa: 'Hi, I have paid for the Root Plate Review. Payment ID: {pid}. Here are my meal photos and reports.', btn: 'Send my photos on WhatsApp' },
    te: { steps: ['మీ ఒక రోజు meals photos, latest reports WhatsApp లో పంపండి. కింద button నొక్కితే message ready గా ఉన్న chat open అవుతుంది.', 'మీ photos, reports అందిన 72 గంటల్లో మీ review WhatsApp లో వస్తుంది.', '30 రోజుల్లో consult లేదా The Root Cause 90 తీసుకుంటే ఈ payment adjust అవుతుంది.'],
      wa: 'Hi, నేను Root Plate Review కి pay చేశాను. Payment ID: {pid}. నా meals photos, reports ఇవిగో.', btn: 'WhatsApp లో photos పంపండి' },
  },
  consult: {
    en: { steps: ['Message us on WhatsApp to choose a time that suits you. The button below opens the chat.', 'Keep your recent reports ready for the call. If you have none, the call still works.', 'If you join The Root Cause 90 afterwards, this fee is credited.'],
      wa: 'Hi, I have paid for a 45-minute consult. Payment ID: {pid}. These times suit me:', btn: 'Choose my time on WhatsApp' },
    te: { steps: ['మీకు suit అయ్యే time fix చేసుకోవడానికి WhatsApp లో message చేయండి. కింద button chat open చేస్తుంది.', 'Call కి మీ recent reports ready గా ఉంచుకోండి. Reports లేకపోయినా call జరుగుతుంది.', '30 రోజుల్లో The Root Cause 90లో join అయితే ఈ ఫీజు adjust అవుతుంది.'],
      wa: 'Hi, నేను 45 నిమిషాల consult కి pay చేశాను. Payment ID: {pid}. నాకు suit అయ్యే times:', btn: 'WhatsApp లో time fix చేయండి' },
  },
  masterclass: {
    en: { steps: ['Tell us on WhatsApp whether you want the English or the Telugu batch.', 'We send the date, the Zoom link and reminders on WhatsApp.', 'If the date does not suit you, ask for a full refund before the class starts.'],
      wa: 'Hi, I have paid for the PCOS masterclass. Payment ID: {pid}. My language:', btn: 'Tell us my language on WhatsApp' },
    te: { steps: ['English batch కావాలా, తెలుగు batch కావాలా WhatsApp లో చెప్పండి.', 'Date, Zoom link, reminders WhatsApp లో పంపిస్తాం.', 'Date మీకు suit కాకపోతే, class start అయ్యే ముందు అడిగితే full refund ఇస్తాం.'],
      wa: 'Hi, నేను PCOS masterclass కి pay చేశాను. Payment ID: {pid}. నా భాష:', btn: 'WhatsApp లో భాష చెప్పండి' },
  },
  'root-cause-90': {
    en: { steps: ['Message us on WhatsApp to confirm your start date and book your 45-minute assessment.', 'Keep your recent reports ready. We ask for them before the assessment.', 'You can cancel for a full refund any time before the assessment call.'],
      wa: 'Hi, I have paid for The Root Cause 90. Payment ID: {pid}. Please confirm my start date.', btn: 'Confirm my start on WhatsApp' },
    te: { steps: ['మీ start date confirm చేసుకోవడానికి, 45 నిమిషాల assessment book చేయడానికి WhatsApp లో message చేయండి.', 'మీ recent reports ready గా ఉంచుకోండి. Assessment ముందు అడుగుతాం.', 'Assessment call ముందు ఎప్పుడైనా cancel చేస్తే full refund.'],
      wa: 'Hi, నేను The Root Cause 90కి pay చేశాను. Payment ID: {pid}. నా start date confirm చేయండి.', btn: 'WhatsApp లో date confirm చేయండి' },
  },
};
function nextFor(order, paymentId) {
  const plan = NEXT[order.planId];
  if (!plan) return null;
  const te = Boolean(order.lang === 'te' && plan.te);
  const L = te ? plan.te : plan.en;
  const steps = [...L.steps];
  const classes = order.planId === 'masterclass' ? classLine(te) : '';
  if (classes) steps.unshift((te ? 'తర్వాతి class. ' : 'Next class. ') + classes);
  const cal = ['consult', 'root-cause-90'].includes(order.planId) ? calendarUrl() : '';
  if (cal) {
    steps[0] = order.planId === 'consult'
      ? (te ? '"Time ఎంచుకోండి" button నొక్కి, మీకు suit అయ్యే time ఎంచుకోండి. ఏ time కుదరకపోతే, WhatsApp లో message చేయండి.' : 'Pick a time that suits you with the "Pick my time" button. If none of the times work, message us on WhatsApp.')
      : (te ? '"Time ఎంచుకోండి" button తో మీ 45 నిమిషాల assessment book చేయండి. తర్వాత start date confirm చేయడానికి WhatsApp లో message చేయండి.' : 'Book your 45-minute assessment with the "Pick my time" button, then message us on WhatsApp to confirm your start date.');
  }
  return {
    steps, btn: L.btn, wa: `https://wa.me/${WA_NUMBER}?text=` + encodeURIComponent(L.wa.replace('{pid}', paymentId)),
    ...(cal ? { calendar: cal, calendarBtn: te ? 'Time ఎంచుకోండి' : 'Pick my time' } : {}),
  };
}
function receiptEmail(order, paymentId, amountText) {
  const next = nextFor(order, paymentId);
  const te = order.lang === 'te';
  const planName = (te && PLANS_TE[order.planId] && PLANS_TE[order.planId].name) || order.planName;
  const steps = next ? next.steps.map((x, i) => `${i + 1}. ${x}`) : [];
  const text = te
    ? [`Hi ${order.name},`, '', `Thank you. "${planName}" కోసం మీ payment ${amountText} అందింది.`, `Payment ID: ${paymentId}`, '',
        ...(next ? ['తర్వాత ఏం చేయాలి:', ...steps, '', ...(next.calendar ? [`Time ఎంచుకోండి: ${next.calendar}`, ''] : []), `WhatsApp open చేయండి: ${next.wa}`, ''] : []),
        'ఇది nutrition, lifestyle education. మీ doctor తో కలిసి పని చేస్తాం. ఇది medical diagnosis లేదా treatment కాదు.', '', 'డాక్టర్ రాగ దీప్తి team', 'For Her Wellbeing']
    : [`Hi ${order.name},`, '', `Thank you. We have received your payment of ${amountText} for "${order.planName}".`, `Payment ID: ${paymentId}`, '',
        ...(next ? ['What happens next:', ...steps, '', ...(next.calendar ? [`Pick your time: ${next.calendar}`, ''] : []), `Open WhatsApp with your message ready: ${next.wa}`, ''] : []),
        'Refund rules are on our website under Refunds. For Her Wellbeing offers nutrition and lifestyle education alongside your doctor. It is not medical diagnosis or treatment.', '',
        "Warm regards,", "Dr Raga Deepthi's team", 'For Her Wellbeing'];
  return { to: order.email, subject: te ? `Payment అందింది: ${planName} | For Her Wellbeing` : `Payment received: ${order.planName} | For Her Wellbeing`, text: text.join('\n') };
}

// Older plans stay readable for past orders but are no longer sold.
const RETIRED_PLANS = {
  'discovery-call': { name: 'Discovery Call', amount: 1000 },
  yoga: { name: 'Yoga (1 month)', amount: 2500 },
  'diet-coaching': { name: 'Diet Coaching', amount: 30000 },
  'gut-metabolism-reset': { name: 'Gut Metabolism Reset', amount: 75000 },
};

const formatINR = (paise) => '\u20B9' + (paise / 100).toLocaleString('en-IN');

const readOrders = () => readJson(ORDERS_FILE, []);
const writeOrders = (orders) => writeJson(ORDERS_FILE, orders);

const hmacHex = (secret, payload) =>
  crypto.createHmac('sha256', secret).update(payload).digest('hex');

function safeEqual(a, b) {
  const A = Buffer.from(String(a));
  const B = Buffer.from(String(b));
  return A.length === B.length && crypto.timingSafeEqual(A, B);
}

async function razorpayPost(endpoint, body) {
  const auth = Buffer.from(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`).toString('base64');
  const res = await fetch(`${RAZORPAY_API}${endpoint}`, {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Razorpay ${res.status}: ${(data.error && data.error.description) || 'request failed'}`);
  }
  return data;
}

// Marks an order paid exactly once (verify endpoint and webhook can both call this).
// The read-check-write below is synchronous, so two callers can't both "win".
async function markOrderPaid(orderId, paymentId, paidAmount) {
  const orders = readOrders();
  const order = orders.find((o) => o.id === orderId);
  if (!order) return null;
  if (paidAmount !== undefined && paidAmount !== order.amount) {
    console.warn(`[payments] Amount mismatch on ${orderId}: expected ${order.amount}, got ${paidAmount}`);
    return null;
  }
  if (order.status === 'paid') return { order, newlyPaid: false };

  order.status = 'paid';
  order.paymentId = paymentId;
  order.paidAt = new Date().toISOString();
  writeOrders(orders);

  const amountText = formatINR(order.amount);
  const [ownerMail, customerMail] = await Promise.all([
    process.env.NOTIFY_EMAIL
      ? sendEmail({
          to: process.env.NOTIFY_EMAIL,
          subject: `Payment received: ${order.planName} (${amountText}) from ${order.name}`,
          replyTo: order.email,
          text: [
            `Plan: ${order.planName}`,
            `Amount: ${amountText}`,
            `Razorpay payment ID: ${paymentId}`,
            '',
            `Name: ${order.name}`,
            `Email: ${order.email}`,
            `Phone: ${order.phone}`,
            `WhatsApp: https://wa.me/${String(order.phone).replace(/\D/g, '')}`,
            `Language: ${order.lang === 'te' ? 'Telugu' : 'English'}`,
            `Page: ${order.page || '-'}   UTM: ${order.utm || '-'}`,
            `Paid at: ${order.paidAt}`,
          ].join('\n'),
        })
      : { sent: false, reason: 'NOTIFY_EMAIL not configured' },
    sendEmail(receiptEmail(order, paymentId, amountText)),
  ]);
  if (!ownerMail.sent) console.warn('[payments] Owner payment email not sent:', ownerMail.reason);
  if (!customerMail.sent) console.warn('[payments] Customer receipt not sent:', customerMail.reason);

  // Keep whether each email went, so the owner page can flag a receipt that never left.
  const all = readOrders();
  const saved = all.find((o) => o.id === orderId);
  if (saved) { saved.mail = { owner: Boolean(ownerMail.sent), customer: Boolean(customerMail.sent) }; writeOrders(all); }

  if (!order.test) {
    emit('order.paid', order);
    zoho.syncPaidOrder(order, paymentId).catch((e) => console.warn('[zoho] Order sync failed:', e.message));
  }

  return { order, newlyPaid: true };
}

// Simple per-IP limiter for order creation
const orderLog = new Map();
function orderRateLimited(ip) {
  const now = Date.now();
  const recent = (orderLog.get(ip) || []).filter((t) => now - t < 60 * 1000);
  recent.push(now);
  orderLog.set(ip, recent);
  return recent.length > 40;
}

// --- Started booking, did not pay: tell the owner once, so someone can follow up on WhatsApp ---------
// She has already ticked the consent box and given her number by the time an order exists.
// Off switch: ABANDON_ALERT=off. Wait time: ABANDON_ALERT_MIN (default 30 minutes).
const ABANDON_ON = !/^(off|0|false|no)$/i.test(process.env.ABANDON_ALERT || '');
const ABANDON_AFTER_MS = (Number(process.env.ABANDON_ALERT_MIN) > 0 ? Number(process.env.ABANDON_ALERT_MIN) : 30) * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
// One row per person and plan: her latest unpaid attempt, if it is older than the wait time and she has not paid since.
function abandonedCheckouts(sinceMs) {
  const orders = readOrders();
  const now = Date.now();
  const latest = new Map();
  for (const o of orders) {
    const t = Date.parse(o.createdAt);
    if (o.test || o.status !== 'created' || !o.phone || !(now - t <= sinceMs)) continue;
    const k = `${o.phone}|${o.planId}`;
    const cur = latest.get(k);
    if (!cur) latest.set(k, { ...o, tries: 1 });
    else latest.set(k, Date.parse(cur.createdAt) < t ? { ...o, tries: cur.tries + 1 } : { ...cur, tries: cur.tries + 1 });
  }
  const paidSince = (o) => orders.some((p) => p.status === 'paid' && p.phone === o.phone && p.planId === o.planId && Date.parse(p.paidAt || p.createdAt) >= Date.parse(o.createdAt) - DAY_MS);
  return [...latest.values()].filter((o) => now - Date.parse(o.createdAt) >= ABANDON_AFTER_MS && !paidSince(o));
}
function followUpLink(o) {
  const te = o.lang === 'te';
  const first = String(o.name || '').trim().split(/\s+/)[0] || '';
  const planName = (te && PLANS_TE[o.planId] && PLANS_TE[o.planId].name) || o.planName;
  const msg = te
    ? `Hi ${first}, For Her Wellbeing నుండి డాక్టర్ రాగ దీప్తి team. మీరు \"${planName}\" booking start చేశారు, కానీ payment complete అవ్వలేదు. ఏదైనా help కావాలా? లేదా ముందు ఏదైనా అడగాలనుకుంటున్నారా?`
    : `Hi ${first}, this is Dr Raga Deepthi's team at For Her Wellbeing. You started booking "${planName}" and the payment did not go through. Can we help, or would you like to ask something first?`;
  return `https://wa.me/${String(o.phone).replace(/\D/g, '')}?text=${encodeURIComponent(msg)}`;
}
async function alertAbandoned() {
  if (!ABANDON_ON || !process.env.NOTIFY_EMAIL) return;
  const rows = abandonedCheckouts(DAY_MS).filter((o) => !o.alertedAt && (o.alertTries || 0) < 3);
  for (const o of rows) {
    const mins = Math.round((Date.now() - Date.parse(o.createdAt)) / 60000);
    const mail = await sendEmail({
      to: process.env.NOTIFY_EMAIL,
      replyTo: o.email,
      subject: `Started booking, did not pay: ${o.name} (${o.planName})`,
      text: [
        `${o.name} started booking "${o.planName}" (${formatINR(o.amount)}) about ${mins} minutes ago and did not finish paying.`,
        '',
        `WhatsApp: ${o.phone}`,
        `Email: ${o.email}`,
        `Language: ${o.lang === 'te' ? 'Telugu' : 'English'}`,
        `Page: ${o.page || '-'}   UTM: ${o.utm || '-'}`,
        `Attempts: ${o.tries}`,
        '',
        'One tap to message her (the text is ready; edit it if you like):',
        followUpLink(o),
        '',
        'Ask whether she had a question or a payment problem. No pressure.',
      ].join('\n'),
    });
    const all = readOrders(); // re-read: a payment may have landed while the email was going out
    for (const x of all) {
      if (x.phone !== o.phone || x.planId !== o.planId || x.status !== 'created') continue;
      if (mail.sent) x.alertedAt = new Date().toISOString();
      else if (x.id === o.id) x.alertTries = (x.alertTries || 0) + 1;
    }
    writeOrders(all);
    if (mail.sent) emit('checkout.unfinished', o);
    if (mail.sent && zoho.syncAbandonedCheckout) zoho.syncAbandonedCheckout(o).catch((e) => console.warn('[zoho] Abandoned checkout sync failed:', e.message));
    if (!mail.sent) console.warn('[abandoned] Owner alert not sent:', mail.reason);
  }
}
setInterval(() => alertAbandoned().catch((e) => console.warn('[abandoned] Check failed:', e.message)), 5 * 60 * 1000).unref();
// --- Timed emails to customers (OFF until AUTO_EMAILS=on) -------------------------------------------
// Three short notes, each sent once, each written to help first and never to push:
//   unfinished : 3 hours after a booking she did not finish (the owner gets her own alert at 30 minutes)
//   care7      : 7 days after a paid Root Plate Review ("how are the three changes going?")
//   credit21   : 21 days after a paid review or consult, only if she has not gone further (credit ends at 30 days)
// Telugu is DRAFT until Deepthi reviews it. SITE_URL must be the live site address.
const AUTO_EMAILS = /‌(on|1|true|yes)$/i.test(process.env.AUTO_EMAILS || '');
const SITE_URL = (process.env.SITE_URL || 'https://www.forherwellbeing.com').replace(/\/+$/, '');
function careEmail(kind, o) {
  const te = o.lang === 'te';
  const first = String(o.name || '').trim().split(/\s+/)[0] || '';
  const plan = (te && PLANS_TE[o.planId] && PLANS_TE[o.planId].name) || o.planName;
  const wa = `https://wa.me/${WA_NUMBER}`;
  const page = { 'root-plate-review': 'review.html', masterclass: 'masterclass.html' }[o.planId] || 'programme.html';
  const resume = `${SITE_URL}/${te ? 'te/' : ''}${page}?buy=${o.planId}`;
  const until = new Date(Date.parse(o.paidAt || o.createdAt) + 30 * DAY_MS).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });
  const sign = te ? ['', 'డాక్టర్ రాగ దీప్తి team', 'For Her Wellbeing'] : ['', "Dr Raga Deepthi's team", 'For Her Wellbeing'];
  const T = {
    unfinished: te
      ? [`${first}, మీ booking ఇంకా open గానే ఉంది`, [`Hi ${first},`, '', `మీరు \"${plan}\" booking start చేశారు, కానీ complete అవ్వలేదు. ఇలా జరగడం common: మధ్యలో ఏదో పని వచ్చి ఉండొచ్చు, payment page సరిగ్గా work అవ్వకపోయి ఉండొచ్చు, లేదా ఇంకొంచెం ఆలోచించాలనిపించి ఉండొచ్చు.`, '', `ఇంకా కావాలనుకుంటే, ఇక్కడ continue చేయొచ్చు: ${resume}`, `ముందు ఏదైనా అడగాలనుకుంటే, ఈ email కి reply ఇవ్వండి లేదా WhatsApp లో message చేయండి: ${wa}`, '', `ఇప్పుడు కుదరకపోతే ఏం పర్వాలేదు. Free 7 రోజుల Root Plate ఎప్పుడైనా start చేయొచ్చు: ${wa}?text=ROOT`, '', 'Take care,', ...sign.slice(1), '', 'మీరు booking start చేశారు కాబట్టే ఈ ఒక్క message. మళ్లీ మళ్లీ రాయం.']]
      : [`${first}, your booking is still open`, [`Hi ${first},`, '', `You started booking "${plan}" with For Her Wellbeing and it did not go through. That happens: a call comes in, a payment page misbehaves, or you want to think it over.`, '', `If you would still like it, you can pick up here: ${resume}`, `If you have a question first, reply to this email or message us on WhatsApp: ${wa}`, '', `And if now is not the right time, that is completely fine. The free 7-day Root Plate is there whenever you want it: ${wa}?text=ROOT`, '', 'Take care,', ...sign.slice(1), '', 'You are getting this one note because you started a booking with us. We will not keep writing.']],
    care7: te
      ? [`${first}, మూడు changes ఎలా వెళ్తున్నాయి?`, [`Hi ${first},`, '', 'మీ Root Plate Review తీసుకుని ఒక వారం అయింది. ఆ మూడు changes ఎలా వెళ్తున్నాయి?', '', 'ఏదైనా ఒకటి మీ daily routine లో fit అవ్వడం కష్టంగా ఉంటే, ఏది అని చెప్పండి. చిన్న adjustments common, మేం help చేస్తాం. ఈ email కి reply ఇవ్వండి లేదా WhatsApp లో message చేయండి.', '', 'మీ review ఇంకా మీకు అందకపోతే, వెంటనే చెప్పండి. ఈరోజే చూస్తాం.', 'Doctor దగ్గరికి వెళ్తుంటే, review లో ఉన్న ప్రశ్నలు తీసుకెళ్లండి.', ...sign]]
      : [`How are the three changes going, ${first}?`, [`Hi ${first},`, '', 'It has been a week since your Root Plate Review. How are the three changes going?', '', 'If one of them is hard to fit into your day, tell us which one. Small adjustments are normal and we are glad to help: reply here or message us on WhatsApp.', '', 'If your review has not reached you yet, tell us right away and we will sort it out today.', "If you have a doctor's visit coming up, take the questions from your review with you.", ...sign]],
    credit21: te
      ? ['మీ credit గురించి చిన్న reminder', [`Hi ${first},`, '', `ఎలాంటి pressure లేదు, చిన్న reminder మాత్రమే. "${plan}" కోసం మీరు కట్టిన ${formatINR(o.amount)}, ${until} వరకు consult లేదా The Root Cause 90కి adjust అవుతుంది.`, '', 'ఇప్పుడున్నది మీకు సరిపోతుంటే, ఏమీ చేయాల్సిన పని లేదు. ఇంకా ముందుకు వెళ్లాలనుకుంటే, reply ఇవ్వండి లేదా WhatsApp లో message చేయండి. Options detail గా చెప్తాం.', ...sign]]
      : ['A small reminder about your credit', [`Hi ${first},`, '', `No pressure, just a reminder. What you paid for "${plan}" (${formatINR(o.amount)}) counts towards a consult or The Root Cause 90 until ${until}.`, '', 'If you are happy where you are, you do not need to do anything. If you would like to go further, reply here or message us on WhatsApp and we will explain the options.', ...sign]],
  }[kind];
  return { subject: T[0], text: T[1].join('\n') };
}
async function runTimedEmails() {
  if (!AUTO_EMAILS) return;
  const orders = readOrders();
  const now = Date.now();
  const unfinished = new Set(abandonedCheckouts(2 * DAY_MS).map((x) => x.id));
  const due = [];
  for (const o of orders) {
    if (!o.email || o.test) continue;
    const sent = o.auto || {};
    if (o.status === 'created' && unfinished.has(o.id) && !sent.unfinished && now - Date.parse(o.createdAt) >= 3 * 60 * 60 * 1000) due.push(['unfinished', o]);
    if (o.status !== 'paid' || !o.paidAt) continue;
    const age = now - Date.parse(o.paidAt);
    if (o.planId === 'root-plate-review' && !sent.care7 && age >= 7 * DAY_MS && age < 10 * DAY_MS) due.push(['care7', o]);
    const wentFurther = orders.some((p) => p.status === 'paid' && p.phone === o.phone && p.amount > o.amount && Date.parse(p.paidAt) > Date.parse(o.paidAt));
    if (['root-plate-review', 'consult'].includes(o.planId) && !sent.credit21 && !wentFurther && age >= 21 * DAY_MS && age < 24 * DAY_MS) due.push(['credit21', o]);
  }
  for (const [kind, o] of due) {
    const mail = await sendEmail({ to: o.email, replyTo: process.env.NOTIFY_EMAIL, ...careEmail(kind, o) });
    if (!mail.sent) { console.warn('[auto-email]', kind, mail.reason); continue; }
    const all = readOrders();
    const x = all.find((y) => y.id === o.id);
    if (x) { x.auto = { ...(x.auto || {}), [kind]: new Date().toISOString() }; writeOrders(all); }
  }
}
setInterval(() => runTimedEmails().catch((e) => console.warn('[auto-email] failed:', e.message)), 10 * 60 * 1000).unref();
// Read any of the three notes before switching them on: /api/admin/email-preview?kind=care7&lang=te (admin key).
app.get('/api/admin/email-preview', (req, res) => {
  if (!isAdmin(req)) return res.status(404).send('Not found');
  const kind = ['unfinished', 'care7', 'credit21'].includes(req.query.kind) ? req.query.kind : 'unfinished';
  const sample = { name: 'Priya Rao', lang: req.query.lang === 'te' ? 'te' : 'en', planId: 'root-plate-review', planName: PLANS['root-plate-review'].name, amount: 49900, createdAt: new Date().toISOString(), paidAt: new Date().toISOString() };
  const m = careEmail(kind, sample);
  res.type('text/plain; charset=utf-8').send(`Subject: ${m.subject}\n\n${m.text}`);
});

// Owner's follow-up list for the last 7 days (needs the admin key).
app.get('/api/admin/abandoned', (req, res) => {
  if (!isAdmin(req)) return res.status(404).send('Not found');
  res.setHeader('Cache-Control', 'no-store');
  res.json(abandonedCheckouts(7 * DAY_MS).map((o) => ({ name: o.name, phone: o.phone, email: o.email, plan: o.planName, amount: formatINR(o.amount), language: o.lang === 'te' ? 'Telugu' : 'English', startedAt: o.createdAt, attempts: o.tries, alerted: Boolean(o.alertedAt), message: followUpLink(o) })));
});

// Plan list for the checkout modal (name/price shown = price charged)
app.get('/api/plans', (req, res) => {
  const beforeRise = Date.now() < PRICE_RISE_AT;
  const plans = Object.entries(PLANS).map(([id, p]) => ({ id, ...p, ...(beforeRise && RISE_AMOUNTS[id] ? { regular: RISE_AMOUNTS[id] } : {}), ...(PLANS_TE[id] ? { te: PLANS_TE[id] } : {}) }));
  res.json({ ok: true, enabled: paymentsEnabled, emailOtp: REQUIRE_EMAIL_OTP, plans });
});

// Step 1: create a Razorpay order for a plan
app.post('/api/orders', async (req, res) => {
  try {
    if (!paymentsEnabled) {
      return res.status(503).json({
        ok: false,
        error: 'Online payment is not available yet. Please book on WhatsApp instead.',
      });
    }
    if (orderRateLimited(req.ip)) {
      return res.status(429).json({ ok: false, error: 'Too many attempts. Please try again in a minute.' });
    }

    const { planId, name, email, phone, verificationToken, website, lang, page, utm } = req.body || {};
    if (website) return res.status(400).json({ ok: false, error: 'Could not start the payment. Please try again.' }); // honeypot
    const ownerTest = planId === 'owner-test' && isAdmin(req); // the Rs 1 check on the /owner page
    const plan = ownerTest ? OWNER_TEST_PLAN : typeof planId === 'string' && Object.hasOwn(PLANS, planId) ? PLANS[planId] : null;
    if (!plan) return res.status(400).json({ ok: false, error: 'Unknown plan.' });
    if (!name || !email || !phone) {
      return res.status(400).json({ ok: false, error: 'Name, email and phone are required.' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email))) {
      return res.status(400).json({ ok: false, error: 'Please provide a valid email address.' });
    }
    const cleanPhone = normalisePhone(phone);
    if (!cleanPhone) {
      return res.status(400).json({ ok: false, error: 'Please check your phone number. Outside India, include your country code.' });
    }
    // The emailed code is optional (CHECKOUT_EMAIL_OTP=on turns it back on). Razorpay still authenticates the payment itself.
    const emailVerified = checkVerificationToken(email, verificationToken);
    if (REQUIRE_EMAIL_OTP && !emailVerified) {
      return res.status(400).json({
        ok: false,
        error: 'Please verify your email address first (the verification may have expired).',
      });
    }

    const customer = {
      name: String(name).trim().slice(0, 120),
      email: String(email).trim().slice(0, 200),
      phone: cleanPhone,
    };
    // One contact cannot pile up unpaid orders (a script hammering this endpoint).
    const lastHour = Date.now() - 60 * 60 * 1000;
    const pending = readOrders().filter((o) => o.status === 'created' && Date.parse(o.createdAt) > lastHour && (o.phone === customer.phone || o.email === customer.email));
    if (pending.length >= 8) {
      return res.status(429).json({ ok: false, error: 'Too many attempts. Please message us on WhatsApp and we will help you book.' });
    }
    const amount = plan.amount * 100; // paise

    const rzp = await razorpayPost('/orders', {
      amount,
      currency: 'INR',
      receipt: 'fhw_' + Date.now().toString(36),
      notes: { plan: plan.name, name: customer.name, email: customer.email, phone: customer.phone },
    });

    const orders = readOrders();
    orders.push({
      id: rzp.id,
      planId,
      planName: plan.name,
      amount,
      currency: 'INR',
      ...customer,
      emailVerified,
      lang: lang === 'te' ? 'te' : 'en',
      page: clip(page, 120),
      utm: clip(utm, 160),
      status: 'created',
      createdAt: new Date().toISOString(),
      ...(ownerTest ? { test: true } : {}),
    });
    writeOrders(orders);
    if (!ownerTest) emit('checkout.started', { ...customer, planId, planName: plan.name, amount, lang, page, utm });

    return res.json({
      ok: true,
      orderId: rzp.id,
      amount,
      currency: 'INR',
      keyId: RAZORPAY_KEY_ID,
      planName: plan.name,
    });
  } catch (err) {
    console.error('[payments] Could not create order:', err.message);
    return res.status(502).json({ ok: false, error: 'Could not start the payment. Please try again.' });
  }
});

// Step 2: browser reports a successful payment; we check Razorpay's signature
app.post('/api/orders/verify', async (req, res) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body || {};
    if (![razorpay_order_id, razorpay_payment_id, razorpay_signature].every((v) => typeof v === 'string' && v)) {
      return res.status(400).json({ ok: false, error: 'Missing payment details.' });
    }
    const expected = hmacHex(RAZORPAY_KEY_SECRET || '', `${razorpay_order_id}|${razorpay_payment_id}`);
    if (!paymentsEnabled || !safeEqual(razorpay_signature, expected)) {
      return res.status(400).json({ ok: false, error: 'Payment could not be verified.' });
    }
    const result = await markOrderPaid(razorpay_order_id, razorpay_payment_id);
    if (!result) return res.status(404).json({ ok: false, error: 'Order not found.' });

    return res.json({
      ok: true,
      planName: result.order.planName,
      amount: result.order.amount,
      paymentId: razorpay_payment_id,
      next: nextFor(result.order, razorpay_payment_id),
    });
  } catch (err) {
    console.error('[payments] Verify error:', err);
    return res.status(500).json({ ok: false, error: 'Something went wrong while confirming your payment.' });
  }
});

// Safety net: Razorpay calls this even if the customer closes the tab right after paying.
// Dashboard > Settings > Webhooks: URL https://YOURDOMAIN/api/razorpay/webhook,
// events payment.captured (or order.paid), secret = RAZORPAY_WEBHOOK_SECRET.
app.post('/api/razorpay/webhook', async (req, res) => {
  try {
    if (!RAZORPAY_WEBHOOK_SECRET) return res.status(503).json({ ok: false });
    const signature = req.get('x-razorpay-signature');
    if (!signature || !req.rawBody || !safeEqual(signature, hmacHex(RAZORPAY_WEBHOOK_SECRET, req.rawBody))) {
      return res.status(400).json({ ok: false });
    }
    const event = req.body && req.body.event;
    if (event === 'payment.captured' || event === 'order.paid') {
      const payment = req.body.payload && req.body.payload.payment && req.body.payload.payment.entity;
      if (payment && payment.order_id) {
        const marked = await markOrderPaid(payment.order_id, payment.id, payment.amount);
        if (marked) { // note that Razorpay's own call arrived (the owner page's test reads this)
          const all = readOrders();
          const o = all.find((x) => x.id === payment.order_id);
          if (o && !o.webhookAt) { o.webhookAt = new Date().toISOString(); writeOrders(all); }
        }
        // Money arrived but the order is not in our file (data folder replaced, or an amount mismatch): tell the owner.
        if (!marked && process.env.NOTIFY_EMAIL) {
          await sendEmail({
            to: process.env.NOTIFY_EMAIL,
            subject: `CHECK: payment ${payment.id} could not be matched to a website order`,
            text: [`Razorpay order: ${payment.order_id}`, `Payment: ${payment.id}`, `Amount: ${formatINR(payment.amount)}`, `Email: ${payment.email || '-'}`, `Phone: ${payment.contact || '-'}`,
              `Notes: ${JSON.stringify(payment.notes || {})}`, '', 'The customer has paid. Please contact them and check the Razorpay dashboard.'].join('\n'),
          });
        }
      }
    }
    return res.json({ ok: true });
  } catch (err) {
    console.error('[payments] Webhook error:', err);
    return res.status(500).json({ ok: false });
  }
});

// Deploy check: shows what is switched on, never any secret values.
function healthNow() {
  return {
    ok: true, payments: paymentsEnabled, webhook: Boolean(RAZORPAY_WEBHOOK_SECRET), email: Boolean(RESEND_API_KEY),
    emailFromSet: RESEND_FROM !== 'onboarding@resend.dev', notify: Boolean(process.env.NOTIFY_EMAIL), dataOutsideApp: !DATA_INSIDE_APP,
    emailOtp: REQUIRE_EMAIL_OTP, unfinishedAlert: ABANDON_ON, timedEmails: AUTO_EMAILS, hooks: HOOKS.length, scheduleGuard: true, pricing: afterRise() ? 'founding' : 'year-end', pages2027: fs.existsSync(SITE_2027_DIR), crm: Boolean(zoho.enabled),
    emailFailures24h: mailFails.filter((t) => Date.now() - t < 24 * 60 * 60 * 1000).length, dailySummary: SUMMARY_ON && Boolean(process.env.NOTIFY_EMAIL) && !DATA_INSIDE_APP, ownerKey: Boolean(process.env.ADMIN_KEY), preview: Boolean(process.env.RENDER),
  };
}
// Add ?strict=1 for an uptime monitor: it then answers 503 when payments or email are not set up, not only when the site is down.
app.get('/api/health', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const h = healthNow();
  // ?diag=1 (14 Dec 2026): how the app sees a visitor behind the host's CDN, and which Node runs it. seenAs is the address the per-visitor limits use:
  // it should be the visitor's own address, not a proxy shared by everyone.
  if (req.query.diag) h.diag = { node: process.version, seenAs: req.ip, forwardedForEntries: String(req.get('x-forwarded-for') || '').split(',').filter(Boolean).length, trustProxy: app.get('trust proxy') };
  res.status(req.query.strict && !(h.payments && h.email && h.emailFromSet) ? 503 : 200).json(h);
});

// --- Owner desk: one page for the phone (/owner) and a morning summary email ------------------------
const SUMMARY_ON = !/^(off|0|false|no)$/i.test(process.env.DAILY_SUMMARY || '');
const SUMMARY_HOUR = /^\d+$/.test(process.env.DAILY_SUMMARY_HOUR || '') ? Number(process.env.DAILY_SUMMARY_HOUR) : 8; // India time
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const istDay = (t) => new Date((typeof t === 'number' ? t : Date.parse(t)) + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
const rowId = (kind, who, at) => `${kind}:${crypto.createHash('sha1').update(`${who}|${at}`).digest('hex').slice(0, 16)}`;
function ownerSummary() {
  const now = Date.now();
  const today = istDay(now), yday = istDay(now - DAY_MS), weekAgo = now - 7 * DAY_MS;
  const intake = readJson(INTAKE_FILE, []), checkins = readJson(CHECKIN_FILE, []), inquiries = readJson(INQUIRIES_FILE, []), leads = readJson(LEADS_FILE, []);
  const orders = readOrders().filter((o) => !o.test);
  const paid = orders.filter((o) => o.status === 'paid' && o.paidAt);
  const ticks = readJson(STATE_FILE, {}).done || {};
  const count = (pred) => ({
    questions: intake.filter((x) => pred(x.submittedAt)).length + inquiries.filter((x) => pred(x.submittedAt)).length,
    checkins: checkins.filter((x) => pred(x.submittedAt)).length,
    guides: leads.filter((x) => pred(x.submittedAt)).length,
    started: orders.filter((x) => pred(x.createdAt)).length,
    paid: paid.filter((x) => pred(x.paidAt)).length,
    revenue: paid.filter((x) => pred(x.paidAt)).reduce((sum, x) => sum + x.amount, 0),
  });
  const wa = (phone) => { const d = String(phone || '').replace(/\D/g, ''); return d.length < 10 ? '' : `https://wa.me/${d.length === 10 ? '91' + d : d}`; };
  const lang = (x) => (x === 'te' || /telugu/i.test(x || '') ? 'Telugu' : 'English');
  const recent = (rows, max) => rows.filter((x) => Date.parse(x.at) > weekAgo).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, max);
  const row = (kind, x) => { const id = rowId(kind, x.phone || x.email || x.name, x.at); return { id, done: Boolean(ticks[id]), wa: wa(x.phone), ...x }; };
  return {
    at: new Date(now).toISOString(),
    today: count((t) => Boolean(t) && istDay(t) === today),
    yesterday: count((t) => Boolean(t) && istDay(t) === yday),
    week: count((t) => Boolean(t) && Date.parse(t) > weekAgo),
    unfinished: abandonedCheckouts(7 * DAY_MS).map((o) => ({ ...row('unfinished', { at: o.createdAt, name: o.name, phone: o.phone, email: o.email, what: o.planName, amount: formatINR(o.amount), language: lang(o.lang), attempts: o.tries }), wa: followUpLink(o) })),
    questions: recent([
      ...intake.map((x) => ({ at: x.submittedAt, name: x.name, phone: x.phone, what: x.concern || '', detail: [x.ageBand, x.city].filter(Boolean).join(', '), language: lang(x.language), from: 'Ask us' })),
      ...inquiries.map((x) => ({ at: x.submittedAt, name: x.name, phone: x.phone, email: x.email, what: x.interest || '', detail: clip(x.message, 400), language: '', from: 'Contact form' })),
    ], 30).map((x) => row('question', x)),
    checkins: recent(checkins.map((x) => ({ at: x.submittedAt, name: x.name, phone: x.phone, what: (x.concerns || []).join(', '), detail: [x.ageBand, x.city || x.country, x.goal].filter(Boolean).join(' · '), language: lang(x.language) })), 30).map((x) => row('checkin', x)),
    guides: recent(leads.map((x) => ({ at: x.submittedAt, name: x.name, phone: x.phone, email: x.email, what: x.guide || 'Free guide', detail: '', language: '' })), 30).map((x) => row('guide', x)),
    paid: recent(paid.map((o) => ({ at: o.paidAt, name: o.name, phone: o.phone, email: o.email, what: o.planName, amount: formatINR(o.amount), language: lang(o.lang), receipt: o.mail ? Boolean(o.mail.customer) : null, paymentId: o.paymentId })), 50).map((x) => row('paid', x)),
    health: healthNow(),
    settings: readSettings(),
    showing: upcoming(),
    ownerKeyShort: String(process.env.ADMIN_KEY || '').length < 16,
  };
}
function summaryEmail(sum) {
  const y = sum.yesterday, w = sum.week, dayAgo = Date.now() - DAY_MS;
  const when = (t) => new Date(Date.parse(t)).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const lines = (rows) => (rows.length ? rows.slice(0, 10).map((x) => `- ${x.name}: ${x.what || '-'} (${when(x.at)})${x.wa ? '\n  ' + x.wa : ''}`) : ['- none']);
  const open = sum.unfinished.filter((x) => !x.done);
  const noReceipt = sum.paid.filter((x) => x.receipt === false);
  const h = sum.health;
  return {
    subject: `FHW yesterday: ${y.paid} paid, ${y.questions} questions, ${open.length} to follow up`,
    text: [
      `Yesterday: ${y.questions} questions, ${y.checkins} check-ins, ${y.guides} free guides, ${y.started} bookings started, ${y.paid} paid (${formatINR(y.revenue)}).`,
      `Last 7 days: ${w.questions} questions, ${w.checkins} check-ins, ${w.paid} paid (${formatINR(w.revenue)}).`,
      '',
      'Started a booking and did not pay (the link opens WhatsApp with a kind message ready):',
      ...lines(open),
      '',
      'New questions since yesterday morning:',
      ...lines(sum.questions.filter((q) => Date.parse(q.at) > dayAgo)),
      '',
      'Paid since yesterday morning:',
      ...lines(sum.paid.filter((q) => Date.parse(q.at) > dayAgo)),
      ...(noReceipt.length ? ['', 'CHECK: the receipt email did not go to these customers. Please message them:', ...lines(noReceipt)] : []),
      '',
      `Everything in one place: ${SITE_URL}/owner`,
      `Site check: payments ${h.payments ? 'on' : 'OFF'}, email ${h.email && h.emailFromSet ? 'on' : 'NEEDS SETTING UP'}, CRM ${h.crm ? 'on' : 'off'}${h.emailFailures24h ? `, ${h.emailFailures24h} emails failed in the last day` : ''}.`,
    ].join('\n'),
  };
}
// Sent once a morning (India time). Needs the data folder outside the app: without it the "already sent today" note
// is lost on every update, and the lists themselves would be incomplete.
async function dailySummary() {
  if (!SUMMARY_ON || !process.env.NOTIFY_EMAIL || DATA_INSIDE_APP) return;
  const ist = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  const today = ist.toISOString().slice(0, 10);
  if (ist.getUTCHours() < SUMMARY_HOUR) return;
  if (readJson(STATE_FILE, {}).lastSummary === today) return;
  writeJson(STATE_FILE, { ...readJson(STATE_FILE, {}), lastSummary: today }); // claim first, so two server processes cannot both send
  const mail = await sendEmail({ to: process.env.NOTIFY_EMAIL, ...summaryEmail(ownerSummary()) });
  if (!mail.sent) { const st = readJson(STATE_FILE, {}); if (st.lastSummary === today) { delete st.lastSummary; writeJson(STATE_FILE, st); } }
}
setInterval(() => dailySummary().catch((e) => console.warn('[summary] failed:', e.message)), 10 * 60 * 1000).unref();
// Add ?as=email to read the morning email as it would be sent.
app.get('/api/admin/summary', (req, res) => {
  if (!isAdmin(req)) return res.status(404).send('Not found');
  res.setHeader('Cache-Control', 'no-store');
  const sum = ownerSummary();
  if (req.query.as === 'email') { const m = summaryEmail(sum); return res.type('text/plain; charset=utf-8').send(`Subject: ${m.subject}\n\n${m.text}`); }
  return res.json(sum);
});
// Tick a row off the follow-up lists (or untick it).
app.post('/api/admin/done', (req, res) => {
  if (!isAdmin(req)) return res.status(404).send('Not found');
  const id = req.body && typeof req.body.id === 'string' && /^[a-z]+:[a-f0-9]{16}$/.test(req.body.id) ? req.body.id : '';
  if (!id) return res.status(400).json({ ok: false });
  const state = readJson(STATE_FILE, {});
  const done = state.done || {};
  if (req.body.done === false) delete done[id]; else done[id] = new Date().toISOString();
  const cut = Date.now() - 90 * DAY_MS;
  for (const k of Object.keys(done)) if (Date.parse(done[k]) < cut) delete done[k];
  writeJson(STATE_FILE, { ...state, done });
  return res.json({ ok: true });
});
// "Can the website send email?" One tap on the owner page.
app.post('/api/admin/test-email', async (req, res) => {
  if (!isAdmin(req)) return res.status(404).send('Not found');
  const to = process.env.NOTIFY_EMAIL;
  if (!to) return res.json({ ok: false, reason: 'NOTIFY_EMAIL is not set on the server, so there is no address to send to.' });
  const mail = await sendEmail({ to, subject: 'FHW website: test email', text: ['This is a test from the owner page.', '', 'If you are reading it, the website can send email.', `Sender: ${RESEND_FROM}`, `Time: ${new Date().toISOString()}`].join('\n') });
  return res.json({ ok: Boolean(mail.sent), to: to.replace(/^(.).*(@.*)$/, '$1***$2'), sender: RESEND_FROM, reason: mail.sent ? '' : String(mail.reason || '').slice(0, 300) });
});
// How one order stands (the Rs 1 test on the owner page watches this).
app.get('/api/admin/order/:id', (req, res) => {
  if (!isAdmin(req)) return res.status(404).send('Not found');
  res.setHeader('Cache-Control', 'no-store');
  const o = readOrders().find((x) => x.id === req.params.id);
  if (!o) return res.status(404).json({ ok: false });
  return res.json({ ok: true, status: o.status, paidAt: o.paidAt || null, webhookAt: o.webhookAt || null, mail: o.mail || null, test: Boolean(o.test) });
});

// --- Set from /owner, no rebuild needed: next class dates, next batch start, calendar link ------------
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const SETTING_RULES = {
  masterclassEn: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, // India time, as the page's date-and-time box gives it
  masterclassTe: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/,
  batchStart: /^\d{4}-\d{2}-\d{2}$/,
  calendarUrl: /^https:\/\/[^\s"'<>\\]{4,300}$/,
};
function readSettings() {
  const s = readJson(SETTINGS_FILE, {});
  return s && typeof s === 'object' && !Array.isArray(s) ? s : {};
}
const istMs = (v) => Date.parse(v.length === 10 ? `${v}T23:59:59+05:30` : `${v}:00+05:30`);
// Only dates still ahead are given out, so an old date can never sit on the site.
function upcoming() {
  const s = readSettings(), out = {}, now = Date.now();
  for (const k of ['masterclassEn', 'masterclassTe', 'batchStart']) {
    if (typeof s[k] === 'string' && SETTING_RULES[k].test(s[k]) && istMs(s[k]) > now) out[k] = s[k].length === 10 ? s[k] : `${s[k]}:00+05:30`;
  }
  return out;
}
function calendarUrl() {
  const u = readSettings().calendarUrl;
  return typeof u === 'string' && SETTING_RULES.calendarUrl.test(u) ? u : '';
}
// "Sunday, 10 January, 7 pm India time" / the same in Telugu. A date without a time prints the day only.
function whenText(v, te) {
  const d = new Date(v);
  const fmt = (loc, o) => new Intl.DateTimeFormat(loc, { timeZone: 'Asia/Kolkata', ...o }).format(d);
  // Telugu pages write English words in English letters: Telugu weekday, English month.
  const day = te ? `${fmt('te-IN', { weekday: 'long' })}, ${fmt('en-IN', { day: 'numeric', month: 'long' })}` : fmt('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });
  if (v.length === 10) return day;
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const h = Number(parts.find((x) => x.type === 'hour').value), mm = parts.find((x) => x.type === 'minute').value, h12 = h % 12 || 12;
  if (!te) return `${day}, ${h12}${mm === '00' ? '' : ':' + mm} ${h < 12 ? 'am' : 'pm'} India time`;
  return `${day}, ${h < 12 ? 'ఉదయం' : h < 16 ? 'మధ్యాహ్నం' : h < 19 ? 'సాయంత్రం' : 'రాత్రి'} ${h12}:${mm} (India time)`;
}
// "English batch: Sunday, 10 January, 7 pm India time. Telugu batch: ..." in the page's language; empty when no class is ahead.
function classLine(te) {
  const up = upcoming();
  const bits = [
    up.masterclassEn && (te ? 'English batch: ' : 'English batch: ') + whenText(up.masterclassEn, te),
    up.masterclassTe && (te ? 'తెలుగు batch: ' : 'Telugu batch: ') + whenText(up.masterclassTe, te),
  ].filter(Boolean);
  return bits.length ? bits.join('. ') + '.' : '';
}
// The same keys the pages' date slots read (see /api/schedule).
function scheduleFromOwner() {
  const up = upcoming(), out = {};
  for (const te of [false, true]) {
    const lang = te ? 'te' : 'en', classes = classLine(te);
    if (classes) out[`masterclass_${lang}`] = classes;
    if (up.batchStart) out[`batch_${lang}`] = whenText(up.batchStart, te);
  }
  return out;
}
app.post('/api/admin/settings', (req, res) => {
  if (!isAdmin(req)) return res.status(404).send('Not found');
  const b = req.body || {}, s = readSettings(), bad = [];
  for (const [k, rule] of Object.entries(SETTING_RULES)) {
    if (!(k in b)) continue;
    const v = typeof b[k] === 'string' ? b[k].trim() : '';
    if (!v) delete s[k];
    else if (rule.test(v) && (k === 'calendarUrl' || Number.isFinite(istMs(v)))) s[k] = v;
    else bad.push(k);
  }
  if (bad.length) return res.status(400).json({ ok: false, bad });
  writeJson(SETTINGS_FILE, s);
  return res.json({ ok: true, settings: s, showing: upcoming() });
});
// The page holds no data itself: it signs in and then reads the summary above.
app.get('/owner', (req, res) => {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, 'owner.html'));
});

// Anything else: a helpful page instead of a bare error.
app.use((req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ ok: false, error: 'Not found' });
  const page = path.join(SITE_DIR, /^\/te(\/|$)/.test(req.path) ? 'te/404.html' : '404.html');
  res.status(404);
  if (fs.existsSync(page)) return res.sendFile(page);
  return res.send('Not found');
});

app.listen(PORT, () => {
  console.log(`For Her Wellbeing server running at http://localhost:${PORT}`);
});