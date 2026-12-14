'use strict';
// A tiny recorder for check results: prints PASS / FAIL / WARN lines (the same style as the older qa-harness scripts),
// makes GitHub "annotations" when it runs in GitHub Actions, and writes a JSON file and a Markdown summary.
//   FAIL = something is wrong: the run goes red and the owner is told.
//   WARN = worth knowing, never turns a run red.
const fs = require('fs');
const path = require('path');

const clip = (v, n = 420) => {
  if (v === undefined) return undefined;
  const s = typeof v === 'string' ? v : Array.isArray(v) && v.every((x) => typeof x === 'string') ? v.join(' | ') : JSON.stringify(v);
  return s.length > n ? s.slice(0, n) + '...' : s;
};
// GitHub workflow commands need these three characters escaped.
const gh = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');

class Report {
  constructor(name) {
    this.name = name;
    this.rows = [];
    this.currentSection = '';
    this.prefix = ''; // e.g. "[founding prices] " while the second pricing mode is being checked
    this.startedAt = new Date();
  }

  section(title) {
    this.currentSection = this.prefix + title;
    console.log('\n== ' + this.currentSection);
  }

  add(status, label, detail) {
    const row = { status, section: this.currentSection, label, detail: clip(detail) };
    this.rows.push(row);
    const text = label + (row.detail !== undefined && status !== 'pass' ? ' -> ' + row.detail : '');
    console.log(status.toUpperCase() + ' ' + text);
    if (process.env.GITHUB_ACTIONS && status !== 'pass') {
      console.log(`::${status === 'fail' ? 'error' : 'warning'}::${gh('[' + this.name + '] ' + this.currentSection + ': ' + text)}`);
    }
    return status === 'pass';
  }

  ok(cond, label, detail) { return this.add(cond ? 'pass' : 'fail', label, detail); }
  fail(label, detail) { return this.add('fail', label, detail); }
  warn(label, detail) { return this.add('warn', label, detail); }

  // Lines printed by the older scripts ("PASS ..." / "FAIL ... -> detail") become rows here.
  absorb(output, section) {
    if (section) this.section(section);
    for (const line of String(output).split('\n')) {
      const m = /^(PASS|FAIL) (.*)$/.exec(line.trim());
      if (!m) continue;
      const [label, ...rest] = m[2].split(' -> ');
      this.add(m[1] === 'PASS' ? 'pass' : 'fail', label, rest.length ? rest.join(' -> ') : undefined);
    }
  }

  count(status) { return this.rows.filter((r) => r.status === status).length; }
  get failures() { return this.rows.filter((r) => r.status === 'fail'); }
  get warnings() { return this.rows.filter((r) => r.status === 'warn'); }

  toJSON() {
    return {
      suite: this.name,
      startedAt: this.startedAt.toISOString(),
      durationSeconds: Math.round((Date.now() - this.startedAt.getTime()) / 1000),
      passed: this.count('pass'), failed: this.count('fail'), warned: this.count('warn'),
      failures: this.failures.map(({ section, label, detail }) => ({ section, label, detail })),
      warnings: this.warnings.map(({ section, label, detail }) => ({ section, label, detail })),
      sections: Object.entries(this.rows.reduce((acc, r) => {
        const s = (acc[r.section] = acc[r.section] || { pass: 0, fail: 0, warn: 0 });
        s[r.status] += 1;
        return acc;
      }, {})).map(([section, c]) => ({ section, ...c })),
    };
  }

  toMarkdown() {
    const j = this.toJSON();
    const out = [];
    out.push(`### ${this.name}: ${j.failed ? 'FAILED' : 'passed'}`);
    out.push('');
    out.push(`${j.passed} checks passed, ${j.failed} failed, ${j.warned} warnings (${j.durationSeconds} s)`);
    out.push('');
    out.push('| Area | Passed | Failed | Warnings |');
    out.push('|---|---:|---:|---:|');
    for (const s of j.sections) out.push(`| ${s.section || '-'} | ${s.pass} | ${s.fail} | ${s.warn} |`);
    if (j.failures.length) {
      out.push('', '**What failed**', '');
      for (const f of j.failures) out.push(`- ${f.section}: ${f.label}${f.detail ? ' (' + f.detail.replace(/\|/g, '/') + ')' : ''}`);
    }
    if (j.warnings.length) {
      out.push('', '**Worth knowing (does not fail the run)**', '');
      for (const f of j.warnings) out.push(`- ${f.section}: ${f.label}${f.detail ? ' (' + f.detail.replace(/\|/g, '/') + ')' : ''}`);
    }
    out.push('');
    return out.join('\n');
  }

  // Writes results/<file>.json and appends to the GitHub run summary page when there is one.
  save(dir, file) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, file + '.json'), JSON.stringify(this.toJSON(), null, 2));
    if (process.env.GITHUB_STEP_SUMMARY) {
      try { fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, this.toMarkdown() + '\n'); } catch (e) { /* the summary is a courtesy */ }
    }
  }
}

module.exports = { Report, clip };
