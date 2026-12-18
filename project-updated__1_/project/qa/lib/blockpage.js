'use strict';
// The host's own bot wall (written 18 Dec 2026). Hostinger's CDN sometimes answers a real browser (not a plain request) with HTTP 403 and a page titled
// "Just a moment..." or "Checking your browser", which our own server never sends. It says nothing about our site. The browser checks do NOT try to get past
// it: they stand down for the day, say so in the report, and leave the verdict to the checks that read the site with plain GET requests (those are not
// turned away). Only the real site has such a host: on a local copy a 403 is a real failure, so it never counts there.
const BLOCK_TITLE = /just a moment|checking your browser/i;

// status: the HTTP status of the page the browser was shown; title: the title of that page.
function hostTurnedAway(ctx, status, title) {
  return !!ctx.real && (status === 403 || BLOCK_TITLE.test(String(title || '')));
}

module.exports = { hostTurnedAway, BLOCK_TITLE };
