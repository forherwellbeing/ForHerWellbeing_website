'use strict';
// What every check receives: where to look (base), a recorder (rep), the owner's expectations, and a cached GET.
const fs = require('fs');
const path = require('path');
const { get } = require('./http');
const { parseSitemap } = require('./sitemap');

const EXPECT = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'expectations.json'), 'utf8'));

// The mode the server is meant to be in at a given moment: year-end prices until the rise, founding prices from it.
const expectedPricing = (now = Date.now()) => (now >= Date.parse(EXPECT.priceRiseAt) ? 'founding' : 'year-end');

class Context {
  // base: address of the site under test, no trailing slash. kind: 'live' (the real site: GET only) or 'local' (a throwaway copy).
  // projectDir: the project folder of this repository (site/, site-2027/, js/ ...), used to compare and to start a local server.
  constructor({ rep, base, kind, projectDir, pricing, tmpDir }) {
    this.rep = rep;
    this.base = base.replace(/\/$/, '');
    this.kind = kind;
    this.projectDir = projectDir;
    this.pricing = pricing || expectedPricing();
    this.expect = EXPECT;
    this.tmpDir = tmpDir;
    this.cache = new Map();
    this.sitemap = [];
  }

  // GET once per run, whatever asks for it. Paths start with "/".
  async page(p, opts) {
    const key = p;
    if (!this.cache.has(key)) this.cache.set(key, get(this.base + p, opts));
    return this.cache.get(key);
  }

  async loadSitemap() {
    const r = await this.page('/sitemap.xml');
    this.sitemapResponse = r;
    this.sitemap = r.status === 200 ? parseSitemap(r.text) : [];
    return this.sitemap;
  }

  get sitemapPaths() { return this.sitemap.map((e) => e.path); }

  // true when the base is a real https site (secure-address checks only make sense there).
  // QA_ASSUME_REAL=1 is for the monitor test only (checks/monitor.js): it lets a stand-in host on this machine play the real site's host, so that the code for
  // "the host turned the browser away" can be run end to end. It is never set in the workflow.
  get real() { return process.env.QA_ASSUME_REAL === '1' || /^https:\/\//.test(this.base); }

  // The folder the server serves the normal pages from right now: site/ before the price rise, site-2027/ from it.
  htmlDir() { return path.join(this.projectDir, this.pricing === 'founding' ? 'site-2027' : 'site'); }

  readRepo(rel) { try { return fs.readFileSync(path.join(this.projectDir, rel)); } catch (e) { return null; } }
}

module.exports = { Context, EXPECT, expectedPricing };
