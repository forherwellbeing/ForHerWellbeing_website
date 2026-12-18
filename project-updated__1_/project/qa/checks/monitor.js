'use strict';
// The monitor itself (18 Dec 2026). LOCAL COPY ONLY: it starts its own fake sites on this machine and runs the real runner (run.js) and the real alert script
// (alert/alert.js) against them as child processes. Nothing real is contacted, nothing is sent, and the children write their results to a temporary folder (a stray
// live.json in the real results folder would be read by the alert job as the live site's result).
//
// Why it exists. On 18 Dec 2026 the website host turned GitHub's machine away for about 35 minutes. Every request hung, the live job ran into GitHub's 30-minute limit,
// GitHub called it "cancelled", and the alert step read "cancelled" as "a newer run replaced it", so the owner was told nothing. What this holds in place:
//   Silent site     a site that takes every connection and never answers: the run ends in seconds (not at a time limit), with exit code 1 and ONE clear failure
//                   ("did not answer"), and the other live checks are skipped on purpose, not run into timeouts.
//   The owner told  for that result the alert names the problem and says what to do first; a CANCELLED job on the daily watch or a run started by hand (a time limit, a
//                   person) raises an alert; on a push a cancelled job stays quiet (a newer push replaced the run); a green run stays quiet.
//   Time limit      a site that answers the home page and then hangs: the run stops itself at its limit, exit code 1, names the check it was in, and keeps what it had.
//   No false alarm  any answer counts as "reached", an error page too (the other checks judge what the site says).
//   Drift wording   files that never answered are called "did not answer", not "differ" and not "the deploy did not finish".
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const QA = path.join(__dirname, '..');

// A site that takes every connection and never answers: what the live site looked like from GitHub's machine on 18 Dec 2026.
function silentServer() {
  const sockets = new Set();
  const server = net.createServer((s) => { sockets.add(s); s.on('error', () => {}); s.on('close', () => sockets.delete(s)); });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    base: `http://127.0.0.1:${server.address().port}`,
    stop: () => new Promise((done) => { for (const s of sockets) s.destroy(); server.close(() => done()); }),
  })));
}

// A site that answers the home page (with the given status) and never answers any other address.
function homeOnlyServer(status) {
  const sockets = new Set();
  const server = http.createServer((req, res) => {
    if (req.url === '/') { res.writeHead(status, { 'content-type': 'text/html' }); res.end('<!doctype html><title>stand-in</title><p>stand-in</p>'); }
  });
  server.on('connection', (s) => { sockets.add(s); s.on('error', () => {}); s.on('close', () => sockets.delete(s)); });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    base: `http://127.0.0.1:${server.address().port}`,
    stop: () => new Promise((done) => { for (const s of sockets) s.destroy(); server.close(() => done()); }),
  })));
}

// An address nothing listens on (the connection is refused at once).
function closedAddress() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(`http://127.0.0.1:${port}`)); });
  });
}

// Runs node with the given arguments in the qa folder; never throws. The environment is cleaned so that nothing from the real GitHub run reaches the child.
function runNode(args, env, limitMs) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const clean = { ...process.env };
    for (const k of ['QA_DEADLINE_SECONDS', 'QA_REACH_TRIES', 'QA_REACH_GAP_SECONDS', 'QA_REACH_TIMEOUT_SECONDS', 'QA_RESULTS_DIR', 'GITHUB_EVENT_NAME']) delete clean[k];
    const child = spawn(process.execPath, args, { cwd: QA, env: { ...clean, GITHUB_ACTIONS: '', GITHUB_STEP_SUMMARY: '', GITHUB_TOKEN: '', RESEND_KEY: '', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', timedOut = false;
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, limitMs);
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out: String(e), timedOut, seconds: (Date.now() - t0) / 1000 }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out, timedOut, seconds: (Date.now() - t0) / 1000 }); });
  });
}

module.exports = async function monitor(ctx) {
  const { rep } = ctx;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fhw-qa-monitor-'));
  const dir = (name) => { const d = path.join(tmp, name); fs.mkdirSync(d, { recursive: true }); return d; };
  const live = (d) => { try { return JSON.parse(fs.readFileSync(path.join(d, 'live.json'), 'utf8')); } catch (e) { return null; } };
  const servers = [];
  try {
    const silent = await silentServer(); servers.push(silent);
    const home = await homeOnlyServer(200); servers.push(home);
    const busy = await homeOnlyServer(503); servers.push(busy);
    const closed = await closedAddress();
    const d = { silent: dir('silent'), limit: dir('limit'), ok: dir('ok'), busy: dir('busy'), drift: dir('drift'), empty: dir('empty') };
    const fast = { QA_REACH_TRIES: '2', QA_REACH_GAP_SECONDS: '1', QA_REACH_TIMEOUT_SECONDS: '2' }; // small settings: the real ones take minutes
    const go = (base, extra, env) => runNode(['run.js', 'live', '--base', base, ...extra], env, 60000);
    // Independent runs, all at once (each uses its own fake site and results folder).
    const [a, b, c, e, f] = await Promise.all([
      go(silent.base, [], { ...fast, QA_RESULTS_DIR: d.silent }),
      go(home.base, ['--only', 'reach,drift'], { ...fast, QA_RESULTS_DIR: d.limit, QA_DEADLINE_SECONDS: '6' }),
      go(home.base, ['--only', 'reach'], { ...fast, QA_RESULTS_DIR: d.ok }),
      go(busy.base, ['--only', 'reach'], { ...fast, QA_RESULTS_DIR: d.busy }),
      go(closed, ['--only', 'drift', '--wait-for-deploy', '0.02'], { QA_RESULTS_DIR: d.drift }), // 0.02 minutes: the wait path without its 45-second sleeps
    ]);
    const ra = live(d.silent), rb = live(d.limit), rc = live(d.ok), re = live(d.busy), rf = live(d.drift);
    const sec = (r) => (r ? `exit ${r.code}, ${r.seconds.toFixed(1)} s` : 'no result');

    rep.section('Monitor: a site that never answers is reported in seconds, as one clear failure');
    rep.ok(!a.timedOut && a.code === 1, 'the live checks against a site that never answers end with a failure (not a pass, not a hang)', `${sec(a)}${a.timedOut ? ', killed after 60 s' : ''}`);
    rep.ok(a.seconds < 40, 'they end within seconds, not at a time limit', `${a.seconds.toFixed(1)} s`);
    rep.ok(!!ra && ra.failed === 1 && ra.passed === 0 && ra.warned === 0, 'the result holds exactly one problem and nothing else', ra ? `${ra.passed} passed, ${ra.failed} failed, ${ra.warned} warned` : 'no result file');
    rep.ok(!!ra && !!ra.failures[0] && /^Reach/.test(ra.failures[0].section) && /did not answer/.test(ra.failures[0].label), 'that problem says the live site "did not answer"', ra && ra.failures[0] && ra.failures[0].label);
    rep.ok(/these checks were not run: drift, pages/.test(a.out), 'the other live checks were skipped on purpose (named in the log), not run into timeouts');

    rep.section('Monitor: the owner is told');
    const alert = (resultsDir, repo, liveStatus, event) => runNode(['alert/alert.js', '--results', resultsDir, '--repo', repo, '--live', liveStatus, '--dry-run'],
      { GITHUB_EVENT_NAME: event, GITHUB_REPOSITORY: 'test/repo', GITHUB_RUN_ID: '1', GITHUB_SERVER_URL: 'https://github.example', GITHUB_SHA: 'abcdef1234' }, 20000);
    const [t1, t2, t3, t4, t5] = await Promise.all([
      alert(d.silent, 'success', 'failure', 'schedule'),
      alert(d.empty, 'success', 'cancelled', 'schedule'),
      alert(d.empty, 'success', 'cancelled', 'push'),
      alert(d.empty, 'success', 'cancelled', 'workflow_dispatch'),
      alert(d.empty, 'success', 'success', 'schedule'),
    ]);
    const ALERT = '----- the alert -----';
    rep.ok(t1.out.includes(ALERT) && /FHW website check FAILED \(1 problem\): the live site did not answer/.test(t1.out), 'a silent live site raises an alert whose subject says the site did not answer', t1.out.slice(0, 160).replace(/\s+/g, ' '));
    rep.ok(t1.out.includes('Open forherwellbeing.com on your phone') && t1.out.includes('Re-run failed jobs'), 'the alert says what to do first (open the site on a phone, re-run later)');
    rep.ok(t2.out.includes(ALERT) && t2.out.includes('stopped before it finished') && t2.out.includes('ran out of time'), 'a CANCELLED live job on the daily watch raises an alert (it ran out of time or was stopped)', t2.out.slice(0, 160).replace(/\s+/g, ' '));
    rep.ok(t4.out.includes(ALERT) && t4.out.includes('stopped before it finished'), 'a CANCELLED live job in a run started by hand raises an alert too');
    rep.ok(!t3.out.includes(ALERT) && t3.out.includes('Nothing to report'), 'a cancelled job in a PUSH run stays quiet (a newer push replaced the run)', t3.out.slice(0, 160).replace(/\s+/g, ' '));
    rep.ok(!t5.out.includes(ALERT) && t5.out.includes('everything is green'), 'a green run stays quiet', t5.out.slice(0, 160).replace(/\s+/g, ' '));

    rep.section('Monitor: a run that cannot finish stops itself and keeps what it had');
    rep.ok(!b.timedOut && b.code === 1 && b.seconds < 30, 'a site that answers the home page and then hangs: the run stops at its own time limit (6 s here) with exit code 1', `${sec(b)}${b.timedOut ? ', killed after 60 s' : ''}`);
    rep.ok(!!rb && rb.failures.some((x) => /did not finish within 6 seconds/.test(x.label) && /"drift"/.test(x.detail || '')), 'the failure says how long the limit was and names the check it was stopped in', rb && JSON.stringify(rb.failures.map((x) => x.label)));
    rep.ok(!!rb && rb.passed >= 1, 'what had been checked before the stop is kept in the result', rb ? `${rb.passed} passed` : 'no result file');

    rep.section('Monitor: a site that answers is not reported');
    rep.ok(c.code === 0 && !!rc && rc.passed === 1 && rc.failed === 0, 'a site that answers passes the Reach check', `${sec(c)}${rc ? `, ${rc.passed} passed, ${rc.failed} failed` : ''}`);
    rep.ok(e.code === 0 && !!re && re.failed === 0, 'an error page (HTTP 503) is still an answer: the other checks judge what the site says', `${sec(e)}${re ? `, ${re.passed} passed, ${re.failed} failed` : ''}`);

    rep.section('Monitor: files that never answered are not called "different"');
    const fText = rf ? rf.failures.map((x) => `${x.label} ${x.detail || ''}`).join(' ') : '';
    rep.ok(f.code === 1 && !!rf && /did not answer within/.test(fText) && fText.includes('did not answer (connection refused)'), 'the drift check says "did not answer" for files the site never answered', fText.slice(0, 200));
    rep.ok(!!rf && !/the deploy did not finish/.test(fText) && !/ differs \(/.test(fText), 'it does not blame the deploy and does not say the files "differ"', fText.slice(0, 200));
  } finally {
    for (const s of servers) { try { await s.stop(); } catch (e) { /* already closed */ } }
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* temp files */ }
  }
};
