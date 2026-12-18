'use strict';
// Starts a throwaway copy of the real site server (server/index.js) from a given project folder, on a free port, with made-up
// test keys and stand-ins for Razorpay and Resend (money/mock-net.js). Replaces qa-harness/run.sh.
// Nothing real is used: the environment is built from scratch (no .env file is read, no real key can leak in), the data folder is a
// temporary one, and anything that tries to reach another host is refused.
const { spawn } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const rand = (n) => crypto.randomBytes(n).toString('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

// pricing: 'year-end' | 'founding' forces the mode (by moving the rise date far into the future or the past); anything else keeps the real date.
// env: extra settings for this one server (the lead-to-client test uses fast timers); the pricing mode and the test keys cannot be overridden.
// secrets: made-up test keys to use instead of fresh random ones (the lead-to-client test runs four sites that must accept the same keys).
// name: what the copy of the server log is called in the results folder (default: the pricing mode).
// seed: a function given the data folder BEFORE the server starts, to put files there (the email allowance test starts a server that already "remembers" a day's count).
async function start({ projectDir, pricing, resultsDir, env: extraEnv, secrets: given, name, seed }) {
  const port = await freePort();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fhw-qa-server-'));
  const dataDir = path.join(tmp, 'data');
  fs.mkdirSync(dataDir);
  if (typeof seed === 'function') seed(dataDir);
  const secrets = given || { adminKey: rand(16), rzpSecret: rand(12), webhookSecret: rand(12), crmKey: 'crm-test-key' };
  const logFile = path.join(tmp, 'server.log');
  const blockedLog = path.join(tmp, 'blocked.log');
  const env = {
    PATH: process.env.PATH, HOME: tmp, TMPDIR: tmp,
    PORT: String(port), DATA_DIR: dataDir, MOCK_MAIL_LOG: path.join(dataDir, 'mail.log'), MOCK_BLOCKED_LOG: blockedLog,
    RAZORPAY_KEY_ID: 'rzp_test_local', RAZORPAY_KEY_SECRET: secrets.rzpSecret, RAZORPAY_WEBHOOK_SECRET: secrets.webhookSecret,
    RESEND_API_KEY: 're_local_test', RESEND_FROM: 'hello@forherwellbeing.com', NOTIFY_EMAIL: 'owner@example.test',
    ADMIN_KEY: secrets.adminKey, ABANDON_ALERT_MIN: '0.001', CRM_WEBHOOK_SECRET: secrets.crmKey,
  };
  Object.assign(env, extraEnv || {}, { ADMIN_KEY: secrets.adminKey, RAZORPAY_KEY_SECRET: secrets.rzpSecret, RAZORPAY_WEBHOOK_SECRET: secrets.webhookSecret, CRM_WEBHOOK_SECRET: secrets.crmKey });
  if (pricing === 'year-end') env.PRICE_RISE_AT = '2999-01-01T00:00:00+05:30';
  if (pricing === 'founding') env.PRICE_RISE_AT = '2000-01-01T00:00:00+05:30';

  const logFd = fs.openSync(logFile, 'w');
  // cwd is the empty temp folder: the server's dotenv would read a .env file from the working folder, and there must be none.
  const child = spawn(process.execPath, ['-r', path.join(__dirname, '..', 'money', 'mock-net.js'), path.join(projectDir, 'server', 'index.js')], { cwd: tmp, env, stdio: ['ignore', logFd, logFd] });
  let exited = null;
  child.on('exit', (code, sig) => { exited = { code, sig }; });
  const killNow = () => { try { child.kill('SIGKILL'); } catch (e) { /* already gone */ } };
  process.once('exit', killNow);

  const tail = (n = 25) => { try { return fs.readFileSync(logFile, 'utf8').trim().split('\n').slice(-n).join('\n'); } catch (e) { return ''; } };
  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 25000;
  for (;;) {
    if (exited) throw new Error(`the local test server stopped at start (exit ${exited.code || exited.sig}): ${tail(8)}`);
    try { const r = await fetch(base + '/api/health', { signal: AbortSignal.timeout(2000) }); if (r.ok) break; } catch (e) { /* not up yet */ }
    if (Date.now() > deadline) { killNow(); throw new Error('the local test server did not start within 25 s: ' + tail(8)); }
    await sleep(200);
  }

  return {
    base, port, dataDir, secrets, tmp, logFile, tail,
    blockedCalls: () => { try { return [...new Set(fs.readFileSync(blockedLog, 'utf8').trim().split('\n').filter(Boolean))]; } catch (e) { return []; } },
    mails: () => { try { return fs.readFileSync(path.join(dataDir, 'mail.log'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (e) { return []; } },
    async stop() {
      process.removeListener('exit', killNow);
      if (!exited) { child.kill('SIGTERM'); for (let i = 0; i < 25 && !exited; i++) await sleep(100); if (!exited) killNow(); }
      try { fs.closeSync(logFd); } catch (e) { /* closed */ }
      if (resultsDir) { try { fs.mkdirSync(resultsDir, { recursive: true }); fs.copyFileSync(logFile, path.join(resultsDir, `server-${name || pricing || 'now'}.log`)); } catch (e) { /* log copy is a courtesy */ } }
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* temp files */ }
    },
  };
}

module.exports = { start };
