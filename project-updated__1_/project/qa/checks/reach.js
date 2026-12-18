'use strict';
// Reach (live site only, added 18 Dec 2026). It runs first. See lib/reach.js for why: a site that gives no answer at all used to hang the whole job until
// GitHub's time limit cut it off, and nobody was told. When nothing answers this records ONE clear failure and sets ctx.silent, and run.js then skips the
// other live checks (they could only have timed out). Any HTTP answer, even an error page, passes here; the other checks judge what the site says.
const { probe } = require('../lib/reach');

module.exports = async function reach(ctx) {
  const { rep } = ctx;
  rep.section('Reach: the live site answers the check machine at all');
  const r = await probe(ctx.base);
  if (r.answered) {
    rep.ok(true, `the live site answered (HTTP ${r.status}${r.tries > 1 ? `, on try ${r.tries} of ${r.maxTries}` : ''})`);
    return;
  }
  ctx.silent = true;
  const took = r.seconds >= 90 ? `${(r.seconds / 60).toFixed(1).replace(/\.0$/, '')} min` : `${Math.round(r.seconds)} s`;
  const why = [...new Set(r.reasons)].join(', ');
  rep.fail(`the live site did not answer (${r.tries} tries over ${took}: ${why})`,
    'Nothing got any answer, so the other live checks were not run (they could only have timed out). Either the site is down, or the host is turning this check machine away for a while.');
};
