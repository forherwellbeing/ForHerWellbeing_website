#!/usr/bin/env node
'use strict';
// Tells the owner when the website check failed, and says "back to normal" when it recovers. Runs as the last job of the workflow.
//
//   node qa/alert/alert.js --results qa/results --repo failure --live success [--dry-run]
//
// Two routes of its own, besides GitHub's own "run failed" email (which goes to the GitHub account's notification address):
//   1. EMAIL, through Resend (the service that already sends the receipts) to the .official address. Used only when the repository has
//      the secret FHW_ALERT_RESEND_KEY (a Resend key that can only send mail). Without it this route is skipped and says so.
//   2. A GITHUB ISSUE titled "Website QA is failing": opened on the first failure, commented on by every later failing run, closed by
//      the first green run. It needs nothing but the workflow's own built-in token.
// --dry-run (used by the self-test) prints what would be sent and sends nothing.
// A job that was CANCELLED counts as a failure too, except in a push or a pull request run, where a newer run replaces (cancels) the older one. The daily watch and
// a run started by hand are never replaced, so a cancelled job there ran out of time or was stopped, and the owner is told (see REPLACEABLE below).
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const opt = (name, fallback = '') => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : fallback; };
const DRY = args.includes('--dry-run');
const RESULTS = opt('results', path.join(__dirname, '..', 'results'));
const STATUS = { 'This commit (code checks)': opt('repo', 'skipped'), 'The live site (daily watch and after a push)': opt('live', 'skipped') };
const FILES = { 'This commit (code checks)': /^(local|selftest-local-.*)\.json$/, 'The live site (daily watch and after a push)': /^(live|selftest-live-.*)\.json$/ };

const env = process.env;
const REPO = env.GITHUB_REPOSITORY || 'owner/repo';
const RUN_URL = `${env.GITHUB_SERVER_URL || 'https://github.com'}/${REPO}/actions/runs/${env.GITHUB_RUN_ID || '0'}`;
const TO = (env.ALERT_TO || 'forherwellbeing.official@gmail.com').trim();
const FROM = (env.ALERT_FROM || 'FHW website check <care@forherwellbeing.com>').trim();
const KEY = (env.RESEND_KEY || '').trim();
const TITLE = 'Website QA is failing';
const LABEL = 'qa-alert';

const when = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date()) + ' IST';
const event = env.GITHUB_EVENT_NAME || '';
const what = event === 'schedule' ? 'the daily watch' : event === 'push' ? `a push (commit ${(env.GITHUB_SHA || '').slice(0, 7)})` : event === 'workflow_dispatch' ? 'a run started by hand' : event;

function readResults(job) {
  const out = [];
  if (!fs.existsSync(RESULTS)) return out;
  for (const f of fs.readdirSync(RESULTS)) if (FILES[job].test(f)) { try { out.push(JSON.parse(fs.readFileSync(path.join(RESULTS, f), 'utf8'))); } catch (e) { /* unreadable result: reported as a missing result below */ } }
  return out;
}

// "cancelled" means "a newer run replaced this one" only where the workflow cancels older runs: a push or a pull request. The daily watch and a run started by
// hand are never replaced, so for them "cancelled" means a time limit ran out or a person stopped the job, and the owner must be told. (18 Dec 2026: a live check
// that ran into GitHub's 30-minute limit was read as "replaced" and raised no alert, while the website host was turning the check machine away.)
const REPLACEABLE = event === 'push' || event === 'pull_request';
const failedJobs = Object.keys(STATUS).filter((j) => STATUS[j] === 'failure' || (STATUS[j] === 'cancelled' && !REPLACEABLE));
const cancelled = Object.values(STATUS).includes('cancelled');

// A short reading, in plain words, of the two failures that mean "the check could not see the site", so the owner knows what to do first.
const HINT_SILENT = 'What this usually means: the check machine got no answer from forherwellbeing.com. Either the site is down, or the website host is turning GitHub\'s machine away for a while (that happened on 18 Dec 2026 for about 35 minutes, while the site was fine for everyone else). Open forherwellbeing.com on your phone. If it opens, nothing is wrong with the site: on the run page press "Re-run jobs" and then "Re-run failed jobs" in an hour or so, or just wait for the next daily check at 07:17. If it does not open, tell Claude "the website is down" with the run link.';
const HINT_SLOW = 'What this usually means: the check ran out of time, most often because the site stopped answering part-way through (the run page shows which step it was in). Open forherwellbeing.com on your phone. If it opens, press "Re-run jobs" and then "Re-run failed jobs" on the run page in a while.';

function compose() {
  const lines = [], md = [], allFailures = [];
  let count = 0, first = '';
  for (const job of failedJobs) {
    const results = readResults(job);
    const failures = results.flatMap((r) => r.failures);
    allFailures.push(...failures);
    lines.push(job);
    md.push(`**${job}**`, '');
    if (!failures.length) {
      const stopped = STATUS[job] === 'cancelled';
      const note = stopped
        ? 'The job was stopped before it finished: it ran past its time limit (most often because the live site stopped answering), or somebody cancelled it. Open the run to see where it stopped.'
        : 'The job failed before its checks produced a result (a set-up step such as installing packages, or a crash). Open the run to see why.';
      lines.push('  - ' + note); md.push('- ' + note); count += 1; if (!first) first = stopped ? 'a job was stopped before it finished' : 'a job failed before its checks ran';
    }
    for (const f of failures.slice(0, 25)) {
      const detail = f.detail ? ` (${f.detail.replace(/\s+/g, ' ').slice(0, 220)})` : '';
      lines.push(`  - ${f.section}: ${f.label}${detail}`);
      md.push(`- ${f.section}: ${f.label}${detail.replace(/\|/g, '/')}`);
      count += 1; if (!first) first = f.label;
    }
    if (failures.length > 25) { lines.push(`  ... and ${failures.length - 25} more (see the run)`); md.push(`- ... and ${failures.length - 25} more (see the run)`); count += failures.length - 25; }
    lines.push(''); md.push('');
  }
  const hints = [];
  if (allFailures.some((f) => /did not answer/i.test(f.label))) hints.push(HINT_SILENT);
  else if (allFailures.some((f) => /did not finish/i.test(f.label)) || failedJobs.some((j) => STATUS[j] === 'cancelled')) hints.push(HINT_SLOW);
  const subject = `FHW website check FAILED (${count} problem${count === 1 ? '' : 's'}): ${first}`.slice(0, 120);
  const text = [
    'The automatic check of the For Her Wellbeing website found a problem.',
    '',
    `When: ${when}, found by ${what}.`,
    `The run: ${RUN_URL}`,
    '',
    'What failed:', '', ...lines,
    ...hints.flatMap((h) => [h, '']),
    'The check only reports; it changes nothing on the site. To look into it, open the run above and read the red lines, or tell Claude "the website QA is red" with that link.',
    'When a later run is green again you get no email; the "Website QA is failing" issue on GitHub is closed.',
  ].join('\n');
  const issue = [`Found ${when} by ${what}. [Open the run](${RUN_URL}).`, '', ...md, ...hints.flatMap((h) => [h, '']), 'The check only reports; it changes nothing on the site. This issue closes by itself when a run is green again.'].join('\n');
  return { subject, text, issue };
}

async function gh(method, url, body) {
  const r = await fetch('https://api.github.com' + url, { method, headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'content-type': 'application/json', 'user-agent': 'fhw-website-qa' }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch (e) { json = null; }
  return { status: r.status, json };
}

async function openIssues() {
  const r = await gh('GET', `/repos/${REPO}/issues?state=open&labels=${LABEL}&per_page=5`);
  if (r.status !== 200) throw new Error(`could not list issues (HTTP ${r.status})`);
  return r.json.filter((i) => !i.pull_request);
}

async function sendEmail(msg) {
  if (!KEY) { console.log('EMAIL: skipped. The repository secret FHW_ALERT_RESEND_KEY is not set, so no email is sent from here. (GitHub\'s own failure email and the issue below still go out.)'); return true; }
  const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' }, body: JSON.stringify({ from: FROM, to: [TO], subject: msg.subject, text: msg.text }) });
  const body = await r.text();
  if (r.ok) { console.log(`EMAIL: sent to ${TO} (HTTP ${r.status}).`); return true; }
  console.log(`::error::The alert email was refused by Resend (HTTP ${r.status}): ${body.slice(0, 200)}`);
  return false;
}

async function raiseIssue(msg) {
  if (!env.GITHUB_TOKEN) { console.log('ISSUE: skipped (no GITHUB_TOKEN here).'); return true; }
  try {
    await gh('POST', `/repos/${REPO}/labels`, { name: LABEL, color: 'B60205', description: 'The automatic website check failed' }); // 422 when it exists: fine
    const open = await openIssues();
    if (open.length) {
      const r = await gh('POST', `/repos/${REPO}/issues/${open[0].number}/comments`, { body: msg.issue });
      console.log(`ISSUE: commented on #${open[0].number} (HTTP ${r.status}).`);
    } else {
      const r = await gh('POST', `/repos/${REPO}/issues`, { title: TITLE, body: msg.issue, labels: [LABEL] });
      console.log(`ISSUE: opened ${r.json && r.json.html_url} (HTTP ${r.status}).`);
      if (r.status >= 300) return false;
    }
    return true;
  } catch (e) { console.log(`::warning::Could not write the GitHub issue: ${e.message}`); return true; }
}

async function recover() {
  if (!env.GITHUB_TOKEN) return;
  try {
    const open = await openIssues();
    for (const i of open) {
      await gh('POST', `/repos/${REPO}/issues/${i.number}/comments`, { body: `Back to green: ${when}, ${what}. [The run](${RUN_URL}) passed. Closing.` });
      await gh('PATCH', `/repos/${REPO}/issues/${i.number}`, { state: 'closed', state_reason: 'completed' });
      console.log(`ISSUE: #${i.number} closed, the checks are green again.`);
    }
  } catch (e) { console.log(`::warning::Could not close the issue: ${e.message}`); }
}

(async () => {
  console.log('Job results:', JSON.stringify(STATUS));
  if (cancelled && !failedJobs.length) { console.log('The run was cancelled (a newer run replaced it). Nothing to report.'); return; }
  if (!failedJobs.length) {
    if (DRY) console.log('DRY RUN: everything is green; a real run would close an open "Website QA is failing" issue, if there is one.');
    else await recover();
    return;
  }
  const msg = compose();
  fs.mkdirSync(RESULTS, { recursive: true });
  fs.writeFileSync(path.join(RESULTS, 'alert-preview.txt'), `Subject: ${msg.subject}\nTo: ${TO}\n\n${msg.text}\n`);
  console.log(`\n----- the alert -----\nTo: ${TO}\nSubject: ${msg.subject}\n\n${msg.text}\n---------------------`);
  if (DRY) { console.log('DRY RUN: nothing was sent and no issue was written.'); return; }
  const a = await sendEmail(msg);
  const b = await raiseIssue(msg);
  if (!a || !b) process.exit(1);
})().catch((e) => { console.error('The alert script crashed:', e); process.exit(1); });
