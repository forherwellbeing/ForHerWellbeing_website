# Website QA: the quality gate for forherwellbeing.com

Automatic checks that run in GitHub's cloud (the Mac can be off) so that a bad change cannot go live unnoticed. Nothing in this folder is part of the site and nothing here is served to visitors.

| When | What runs | How long |
|---|---|---|
| Every push to `main` | **This commit**: the code checks on exactly that commit (stand-in payments and email). **The live site**: waits up to 12 minutes for Hostinger to deploy, then checks the live site against the commit | about 2.5 minutes when the site itself did not change; up to about 14 when it did (Hostinger needs about 2 minutes to deploy). A first failure adds a 5-minute second look |
| Every pull request into `main` | The code checks only | about 2.5 minutes |
| **Every day at 07:17 India time** (01:47 UTC) | The live site, read-only. Also checks that the live files still equal `main` | about 2 minutes |
| By hand: Actions tab, Website QA, Run workflow | Either of the above, or a **self-test** that breaks a copy of the site on purpose to prove the alarm works | |

The workflow is `.github/workflows/website-qa.yml`. It runs only in the private repo `forherwellbeing2025-design/forherwellbeing-website`. The checks never change the site: the live checks send GET requests only (the helper they use cannot send anything else), and the code checks run against a throwaway copy of the server with made-up keys and stand-ins for Razorpay and Resend (anything else that tries to leave the machine is refused).

## What it checks

**The live site (read-only)** and, with the same code, a local copy of this commit:

| Area | Rule |
|---|---|
| Pages | Every address in `sitemap.xml` answers 200 (21 English, 20 Telugu), no redirects, complete HTML; every page has a title and description; every JSON block (Ask-us panel, structured data) is valid; unknown addresses answer 404 in English and Telugu; every script, style sheet, picture and internal link works |
| SEO | Each page's canonical address and hreflang pairs equal the sitemap's; twins list each other; `x-default` is English; `<html lang>` is right; no `noindex`; `robots.txt` stays open and names the sitemap |
| Telugu | In the text a visitor reads (page text, picture descriptions, the page title, the JSON strings the panels show, and the text as the browser renders it): no `^` (the joiner marker of `content_te.py`), no `[[ ]]` or `{{ }}` leftovers, no stray joiner marks; every Telugu page really is Telugu with `lang="te"`; the surname is never spelled ఎడిగ. A zero-width joiner after a virama and before a Telugu letter (వాట్సాప్‌లో) is correct Telugu and is allowed |
| No price | No rupee sign, price data or price wording on any of 43 pages (and on the free guide page, which is not in the sitemap) **and on the 41 pages that go live on 1 January** (`/preview-2027/`), in any public API (`/api/health`, `/api/schedule`), `llms.txt`, `robots.txt`, `sitemap.xml` or the site scripts; the consult buttons all say "Book a one-to-one consultation"; 144 WhatsApp links carry no price. The only places an amount may be: `/api/plans` (the pay pop-up reads it; it must equal the ladder in `expectations.json`) and `js/checkout.js` |
| Health | `/api/health?strict=1` answers 200; payments, webhook, receipt sender, data folder outside the app, schedule guard, owner key and the 1 January pages are all on; the server is in the right pricing mode for today's date; the live Node is 22; **Razorpay and the email service ACCEPT the keys** (`razorpayAccepted` and `emailKeyAccepted` are not `false`; a provider that does not answer is a warning, not a failure) and the live site holds Razorpay **live** keys (`razorpayMode`). Added 14 Dec 2026, after both keys were set but refused for days |
| Booking and WhatsApp | The buttons a visitor really presses (added 14 Dec 2026, after the top-right "Book your review" on the review page turned out to be a link to that same page, so it only reloaded it). Static: every booking button opens a plan the site sells; no button links to its own page; on the review pages the top-right and phone-menu Book buttons open the booking window; every WhatsApp chat link goes to our number with a ready message. Browser: the buttons open the window (desktop, phone menu, Telugu); the plans are fetched before a tap; a slow or failing connection gets a plain note, "Try again" and WhatsApp with a ready message; the payment script is fetched while the order is made; an order that hangs ends with "you have not been charged". Live: one light visit that types and sends nothing |
| Security | Server code, saved data, settings and these checks cannot be downloaded; owner-only addresses answer "not found" to a stranger; protective headers; `http://` redirects to `https://` |
| Drift | Every page and script on the live site, and the free guide page and its PDF, is byte for byte the file in this commit. After a push this is how "did it go live?" is answered |
| Consent | In a real headless browser with the real `js/fhw-track.js` and the real pages, every third-party request is recorded and blocked (nothing ever reaches Google, Meta or Microsoft). No Google, Meta or Clarity request before a choice or after "Essential only"; Google and Meta after OK (Meta never on condition pages); **Clarity only on the 8 offer pages, English and Telugu, and only for a visitor who said OK under the new wording (`fhw_consent_v`)**; Clarity cookies deleted without Clarity consent; no other outside address except the ones listed in `expectations.json`; banner buttons do what they say; the privacy policy and the banner (English and Telugu) name every tool the script can load. On the live site only "no choice" and "Essential only" are tried, and the host is asked for as little as possible: the checker says who it is (`FHW-QA-Watch/1.0` in its user agent), two visits at a time with a pause between them, each script and style sheet fetched once for the whole crawl, favicons and subtitle files skipped (about 120 requests for the whole crawl instead of about 550). When the host answers 429 or 5xx ("slow down") the visit is repeated after a wait (8 s, then 16 s, or what the host asks for) and the pause between visits grows; if the host keeps refusing, the crawl stops and says how much it could not check. Only then does it turn the run red |
| Money path (this commit only) | `money/flow.js`: owner sign-in, leads, checkout, forged payment refused, webhook, receipts, Rs 1 owner test, unfinished-booking alert, lost-receipt flag, export and erase. Every plan is charged its amount |
| Schedule guard (this commit only) | `money/schedule-check.js`: a date pushed from the CRM that carries a price never reaches a page; dates set on the owner page win |
| Lead to client (this commit only) | `money/leads-unit.js`: the logic of `server/leads.js` on its own (where a woman came from, India working time and reply targets, one record per woman, the funnel by source, hostile values). `money/ctwa-check.js`: click-to-WhatsApp ads end to end (the code in her first message names the ad and the ad set, the signed WavesFlo link logs first messages and poll answers and refuses anything unsigned, her city, the funnel by ad set, city and ad, the 15-minute reply target for a woman from a paid ad, the link off by default). `money/leadflow-check.js`: the whole flow on four test sites with fast timers (source capture, one record per woman, the funnel, the owner's step marks, the "log a woman" form and its export and erase, the stale-lead alert to the owner only, the review request: one only, honest, no price; every new switch OFF by default; a held-back kind stays held). Runs once per run, in the first pricing version |
| Forms and hostile input (this commit only, added 17 Dec 2026 after a devil's-advocate pass) | `checks/forms.js`, on its own throwaway copy. Phone rule: the page script, the booking script and the server give the same answer on a table of 34 numbers, and a mistyped +91 number, a UK mobile typed with its own leading 0 and a landline are refused instead of saved as someone else's number. Hostile input: an email value of 90,000 dots (the email pattern used to run for 5 seconds on it and freeze the whole server) is answered fast on every route that takes an email; the guide email greets by first name only; names with line breaks cannot forge lines in the owner's alert; at most `GUIDE_MAILS_PER_HOUR` guide emails go out an hour; erase by phone finds a record that kept the number with spaces. In a browser: the health check-in gives the plain message (never a programmer's error) on a gateway page, a silent server and no connection, and never leaves Send stuck; "Ask us" sends nothing for an under-18 visitor (the privacy policy promises it) and tries once more when the first send fails; Tab stays inside the "Ask us" panel and the booking window, Escape gives the focus back to the button she pressed; the booking window refuses a +91 number with a digit missing and takes the same number with a trunk 0. Runs once per run, in the first pricing version (about 25 s). Run alone: `node run.js local --only forms --modes year-end` |
| Email allowance guard (this commit only, added 18 Dec 2026) | `checks/emailguard.js`, on its own throwaway servers with a stand-in Resend. Resend's free plan allows 100 emails a day (the day ends at midnight UTC, 05:30 India time), shared by every alert, receipt and owner email; the guard (`server/emailguard.js`) keeps the last 30 for payments. The guard on its own, with the clock moved by hand (27 checks): payments are never held, alerts stop at the limit minus the reserve, a burst cannot overshoot, a failed send uses nothing, a new UTC day starts clean, Resend's own "daily or monthly quota" answer pauses the alerts and the first email it accepts clears that ("too many a second" pauses nothing), a damaged saved file is ignored, 0 switches it off. On a server with limit 10 and 4 kept: after six alerts the seventh is held, yet the woman is saved and told "ok" and the owner gets ONE notice; a payment still sends the receipt and the owner's alert; the owner's summary and the owner page (in a browser) show the numbers; the public health page shows only two yes/no answers; a restart remembers the count; yesterday's numbers reach the morning summary; a damaged file does not stop the site. With Resend refusing (the stand-in answers 429 from a flag file): alerts are held without trying, payments are still tried, a started-booking alert waits without using up a try and goes when email is accepted again. Settings: `EMAIL_DAILY_LIMIT` (100; 0 = off, for a paid plan) and `EMAIL_RESERVED_FOR_PAYMENTS` (30). The proof that it bites: against the last pushed server (no guard) 20 checks fail and the guard's own 27 cannot load; each of 12 deliberate breaks of the guard, and each of 7 of the server wiring, turns it red. Runs once per run, in the first pricing version (about 10 s). Run alone: `node run.js local --only emailguard --modes year-end` |

**Both pricing versions, every time.** The code checks run twice, once with the year-end prices and once with the founding prices (the server's rise date is moved), so the switch on 1 January is tested long before it happens. The lead-to-client checks run once (year-end prices), because they do not depend on prices except one amount, which is taken from the version under test.

**Lead-to-client tests change together with the code.** The tests test the committed `server/leads.js` (and `server/index.js`), so a change to how a woman's source, reply time or funnel is worked out must edit `money/leads-unit.js`, `money/leadflow-check.js` and (for ads, the WavesFlo link, ad set and city) `money/ctwa-check.js` in the same commit. Before pushing, run `node run.js local --only leads --modes year-end` (about 40 seconds). These files are the maintained copies; the originals in `website-build/qa-harness/` are not run by GitHub. The check also fails when a script reports fewer checks than it should (a skipped part counts as a failure): the minimums are the numbers in `checks/leads.js`.

## Reading a red run

1. Actions tab, the red run. The **summary page** lists what failed in plain words; the log has the same `FAIL` lines; failing checks also appear as red annotations.
2. A line looks like `FAIL <rule> -> <what it found>`: the page, the quoted text, the host that was requested.
3. If the live site is wrong and the last push is the cause, fix and push again; the next push re-checks the live site. If the change was **meant** (a new price, a new Clarity page, a new Telugu-free English page) change the matching line in `expectations.json` **in the same commit**. Never loosen a check to make it green.
4. `Drift` red after a push usually means the deploy has not finished or failed in Hostinger (hPanel, Git, deployments); red every day with nothing pushed means someone changed the live files by hand.
5. A WARN never turns a run red. Today's warnings: emails that failed to send in the last 24 hours (a customer may be missing a receipt; see `/owner`); and live-site visits that the host first refused (HTTP 429 or 5xx) and that were fine after a wait.
6. `the host refused: <page> HTTP 429 from hcdn, id ..` in a Consent line means the host in front of the site (Hostinger's CDN, `server: hcdn`; the app itself answers 429 only on its form and payment routes) asked the checker to slow down on all three tries, so those pages were **not checked**; it says nothing about consent. First seen on 14 December after the click-to-WhatsApp push (nothing a visitor loads had changed in it): `hcdn` refused the GitHub machine's browser visits, on many pages and without a `Retry-After`, on the first look of run 11 and again on both looks of run 12, while it answered 200 to a Mac at home (even 300 requests in 3 seconds). Why only the GitHub machine was refused is not established. The crawl was therefore made light (see the Consent row) and every refusal names who answered and its request id. If it keeps happening, the `id` is what Hostinger support needs, and the owner may have to ask them to let the checker through (user agent `FHW-QA-Watch`). Re-running the workflow uses another GitHub machine.

## The alert: how a red run reaches the owner

When a run is red, up to three messages go out. The last job of the workflow, `Tell the owner`, sends the second and the third.

1. **GitHub's own "run failed" email**, to the notification address of the GitHub account. The account's Actions notifications are already "failed workflows only", so green runs are silent. Today that address is `forherwellbeing2025@gmail.com`, whose mailbox is 97% full, so these emails can be lost. **The fix (recommended: two minutes, no secret, nothing to store):** GitHub > Settings > Emails > add `forherwellbeing.official@gmail.com` (GitHub sends a verification link to that inbox: open it) > Settings > Notifications > Default notifications email > choose `forherwellbeing.official@gmail.com`. From then on every GitHub email, including the issue below, goes to the .official inbox.
2. **A GitHub issue** titled "Website QA is failing" (label `qa-alert`) that says what failed and links to the run: opened on the first red run, commented on by each later red run, closed by the first green run. It needs no secret and is also on the repo's Issues tab and the GitHub phone app.
3. **Optional extra, one secret: a plain-English email through Resend** to `forherwellbeing.official@gmail.com` (sender `care@forherwellbeing.com`, the service that already sends the receipts). It does not depend on GitHub's notification settings. It is sent only if the repository has the secret `FHW_ALERT_RESEND_KEY`. Setting it up is the owner's one-time job (nobody else needs to see the key):
   1. Resend (signed in as the .official account) > API Keys > Create API Key > name `GitHub website QA`, permission **Sending access**, domain `forherwellbeing.com` > copy the key.
   2. GitHub > the repo `forherwellbeing-website` > Settings > Secrets and variables > Actions > New repository secret > Name `FHW_ALERT_RESEND_KEY`, paste the key > Add secret. (A Sending-access key can send mail as `care@forherwellbeing.com`, so keep it in this one place only.)
   3. Test: Actions > Website QA > Run workflow > `self_test` = `price`, tick `send_alert` > Run. The run turns red on purpose and the email arrives within a minute. (The issue it opens closes itself on the next green run, or close it by hand.)
   To send to another address, add a repository *variable* (not a secret) `FHW_ALERT_TO`.

Nothing about alerts needs a token to be shared with anyone.

## Prove it works (self-test)

A self-test copies the site into a temporary folder, breaks the copy on purpose and runs the checks on it. It never pushes anything, never changes the checkout and never touches the live site.

```
cd project-updated__1_/project/qa
npm ci
node run.js local --self-test price          # a rupee price written into the programme page
node run.js local --self-test missing-page   # the Telugu masterclass page deleted
node run.js local --self-test consent        # Google and Meta loading before any choice
node run.js local --self-test banner         # the privacy banner never showing
node run.js local --self-test leads --only leads --modes year-end   # a doctor referral no longer counted as Doctor
node run.js local --self-test all            # price, missing page, consent and leads together (not banner)
node run.js live  --self-test missing-page   # the live-site checks pointed at a broken local copy
```

Each must exit with code 1 and list the broken rule. (`leads` breaks only the lead-to-client logic, which the live-site job does not test, so in GitHub only the code job turns red for that one.) In GitHub: Actions > Website QA > Run workflow > choose `self_test`. The run is named "Website QA SELF-TEST ..." and is red by design; its alert is only printed unless `send_alert` is ticked. In a self-test the live job installs the site's own packages (the broken copy of the site has to start), and each job has a last guard step: if its checks never wrote a results file, the run says "SELF-TEST BROKEN" instead of passing a crash off as a planted fault being found. (The three self-test runs of 14 Dec, `all` twice and then `leads`, missed this: their live job crashed at start because those packages were not installed, so it turned red without having tested anything. Fixed the same day.)

## Running the checks by hand

Node 22 (the live site runs Node 22).

```
cd project-updated__1_/project && npm ci      # the site's own packages, needed for the local copy
cd qa && npm ci                                # Playwright (browser driver)
npx playwright-core install chromium           # once; or on a Mac with Chrome: export QA_BROWSER_CHANNEL=chrome
node run.js live                               # the live site, read-only; add --only pages,seo,noprice to run part of it
node run.js local                              # this checkout in a throwaway server; add --modes year-end to run one pricing version
```

`--only` takes any of `drift, pages, seo, telugu, noprice, health, security, consent, booking` (live) or those plus `money` and `leads` (local). The browser checks (`consent`, `booking`) need a test browser: GitHub installs one; on a Mac without it, `QA_BROWSER_CHANNEL=chrome` uses Google Chrome. Results are written to `qa/results/` (JSON, plus the server logs); that folder is not committed. `QA_TIMINGS=1` prints how long each check took.

Run `node run.js local` before pushing a change to pages, scripts or the server: it tests your working copy, not only the last commit.

## Changing the rules

`expectations.json` holds every owner decision the checks enforce (prices, which pages may load Clarity, which tools are named in the privacy policy, which switches must be on, banned Telugu spellings). Every key starting with `_` is a note. `lib/prices.js` holds what counts as a price. A new third-party tool in `js/fhw-track.js` fails the check until it is named in the privacy policy and the banner (English and Telugu) and listed under `trackerTools`.

## If GitHub refuses the workflow file

Pushes with the deploy key normally may add `.github/workflows/`. If GitHub ever refuses one ("refusing to allow ... to create or update workflow"), add the file in the browser instead: GitHub > the repo > Add file > Create new file > name it `.github/workflows/website-qa.yml` > paste the contents of that file from this repository > Commit directly to `main`. No token is involved.

## Cost and limits

Measured in GitHub on 14 Dec 2026 (run for `075a876`): the whole run 2 min 38 s, of which the code job 2 min 23 s (it was about 2 minutes before the lead-to-client tests were added), the live job 1 min 13 s and the alert job 9 s. Billed per job and rounded up that is roughly 6 runner minutes per push and 3 per day. Private repositories get 2,000 free minutes a month; 10 pushes a week plus the daily run use about 350. A newer push cancels the older run's wait. `GITHUB_TOKEN` has read access to the code, and write access to issues only in the alert job. If the GitHub account is ever renamed, change `forherwellbeing2025-design` in the three `if:` lines of the workflow (they stop the copy in the old public repo from running).

## Files

```
run.js              the two suites (live, local) and their options
expectations.json   the owner's rules, in one place
lib/                report recorder, GET-only HTTP helper, HTML and sitemap readers, price patterns, throwaway-server starter
checks/             pages, seo, telugu, noprice, health, booking, security, drift, consent, money, leads, forms, emailguard
money/              flow.js, schedule-check.js, leads-unit.js, leadflow-check.js, ctwa-check.js (all five first written in website-build/qa-harness; THESE copies are the maintained ones) and mock-net.js (stand-ins for Razorpay and Resend)
selftest/break.js   breaks a copy of the site on purpose
alert/alert.js      email + GitHub issue
```
