'use strict';
// Proof that the checks really turn red. Makes a COPY of the project folder in a temporary place and breaks the copy on purpose.
// The real files, the checkout and the live site are never touched.
//
//   price         a rupee price is written into the programme page (English and Telugu, both pricing versions)
//   missing-page  a page the sitemap lists is deleted (the Telugu masterclass page)
//   consent       the tracking script is changed so Google Analytics and the Meta pixel load before any choice
//   banner        the tracking script is changed so the privacy banner never shows (the check tries three times before it says so)
//   leads         the lead-to-client logic stops telling a doctor referral from a friend referral (the source of a woman comes out wrong)
//   booking       the top-right and phone-menu "Book your review" on the review pages are plain links to the review page again (the 14 Dec 2026 fault: pressing
//                 them only reloaded the page) and the checkout window stops scrolling its messages into view
//   all           price, missing-page, consent and leads together (banner is separate: it would hide the consent break; booking is separate too)
const fs = require('fs');
const path = require('path');

const KINDS = ['price', 'missing-page', 'consent', 'banner', 'leads', 'booking', 'all'];
// Not copied: packages (linked instead), saved data, these checks, git, the unrelated tools folder.
const SKIP = new Set(['node_modules', 'qa', 'data', 'tools', '.git', '.github', 'results']);

function copyProject(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    if (SKIP.has(name)) continue;
    fs.cpSync(path.join(src, name), path.join(dst, name), { recursive: true });
  }
  if (fs.existsSync(path.join(src, 'node_modules'))) fs.symlinkSync(path.join(src, 'node_modules'), path.join(dst, 'node_modules'), 'dir');
  fs.mkdirSync(path.join(dst, 'data'), { recursive: true });
}

function replaceOnce(file, from, to) {
  const text = fs.readFileSync(file, 'utf8');
  if (!text.includes(from)) throw new Error(`self-test could not break ${path.basename(file)}: the text it looks for is gone (${from.slice(0, 50)}). Update qa/selftest/break.js.`);
  fs.writeFileSync(file, text.replace(from, to));
}

function breakPrice(dir) {
  for (const f of ['site/programme.html', 'site/te/programme.html', 'site-2027/programme.html', 'site-2027/te/programme.html']) {
    replaceOnce(path.join(dir, f), '</main>', '<p class="small">One-to-one consultation: only ₹2,500 this week</p></main>');
  }
}

function breakMissingPage(dir) {
  for (const f of ['site/te/masterclass.html', 'site-2027/te/masterclass.html']) fs.rmSync(path.join(dir, f), { force: true });
}

function breakConsent(dir) {
  replaceOnce(path.join(dir, 'site/js/fhw-track.js'), 'if (loaded || !consented()) return; loaded = true;', 'if (loaded) return; loaded = true;');
}

function breakBanner(dir) {
  replaceOnce(path.join(dir, 'site/js/fhw-track.js'), 'function banner() {', 'function banner() { return;');
}

function breakLeads(dir) {
  replaceOnce(path.join(dir, 'server/leads.js'), "const base = s === 'referral' ?", "const base = s === 'referral-off' ?");
}

function breakBooking(dir) {
  // the checkout script stops scrolling its messages into view (on a phone the "you have not been charged" message ends up below the screen)
  replaceOnce(path.join(dir, 'site/js/checkout.js'), "el.scrollIntoView({ block: 'nearest' })", 'void 0'); // both site versions share this script
  for (const f of ['site/review.html', 'site/te/review.html', 'site-2027/review.html', 'site-2027/te/review.html']) {
    const file = path.join(dir, f);
    replaceOnce(file, '<a class="navbook" href="#book" data-buy="root-plate-review">', '<a class="navbook" href="review.html">');
    replaceOnce(file, '<a class="btn small" href="#book" data-buy="root-plate-review">', '<a class="btn small" href="review.html">');
  }
}

// Returns the path of the broken copy.
function breakCopy(projectDir, dst, kind) {
  if (!KINDS.includes(kind)) throw new Error(`--self-test must be one of: ${KINDS.join(', ')}`);
  copyProject(projectDir, dst);
  if (kind === 'price' || kind === 'all') breakPrice(dst);
  if (kind === 'missing-page' || kind === 'all') breakMissingPage(dst);
  if (kind === 'consent' || kind === 'all') breakConsent(dst);
  if (kind === 'banner') breakBanner(dst);
  if (kind === 'leads' || kind === 'all') breakLeads(dst);
  if (kind === 'booking') breakBooking(dst);
  return dst;
}

module.exports = { breakCopy, KINDS };
