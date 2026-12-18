/* For Her Wellbeing checkout: any element with data-buy="<plan-id>" opens this.
   Plan names and prices come from the server (/api/plans); the server also decides
   what is charged, so nothing here can change the amount.
   11 Dec 2026: the emailed code is optional (server flag), phone numbers from abroad work,
   and the thank-you screen tells her exactly what to do next. Telugu strings are DRAFT.
   14 Dec 2026: built for slow connections. The plans are fetched before she taps, every wait has a limit and a plain
   message, a step that fails offers "Try again" and WhatsApp with a ready message, and the payment window's script is
   fetched while the order is being made. After a review the same day: the limits also cover reading the answer, a payment
   confirmation that gets no answer is asked for once more, and a price that changed since the window opened is shown
   again instead of being charged unseen. */
(function () {
  var WHATSAPP = 'https://wa.me/919987462349';
  var TE = location.pathname.indexOf('/te/') === 0 || document.documentElement.lang === 'te';
  var TE_TXT = {"Secure checkout": "Secure checkout", "Full name": "Full name", "Email address": "Email address", "Verify email": "Email verify చేయండి", "Enter the 6-digit code we emailed you": "మేము email చేసిన 6 digit code enter చేయండి", "Confirm": "Confirm", "WhatsApp number": "WhatsApp number", "Secure payment by Razorpay: UPI, cards, netbanking and wallets.": "Razorpay ద్వారా safe payment: UPI, cards, net banking, wallets.", "Payment received": "Payment అందింది", "Message us on WhatsApp": "WhatsApp లో message చేయండి", "Resend code": "Code మళ్లీ పంపండి", "Please enter a valid email address first.": "ముందు సరైన email address enter చేయండి.", "Sending code...": "Code పంపుతున్నాం...", "Could not send the code. Please try again.": "Code పంపలేకపోయాం. మళ్లీ try చేయండి.", "Could not reach the server. Please check your connection and try again.": "Server connect అవ్వలేదు. మీ internet check చేసి మళ్లీ try చేయండి.", "Please enter the 6-digit code.": "6 digit code enter చేయండి.", "Email verified. You can now pay.": "Email verify అయింది. ఇప్పుడు pay చేయొచ్చు.", "Could not verify the code.": "Code verify అవ్వలేదు.", "Could not reach the server. Please try again.": "Server connect అవ్వలేదు. మళ్లీ try చేయండి.", "Loading...": "Load అవుతోంది...", "That plan is not available right now.": "ఈ plan ఇప్పుడు available గా లేదు.", "Online payment is not switched on yet.": "Online payment ఇంకా on అవ్వలేదు.", "Could not load plan details. Please try again.": "Plan details load అవ్వలేదు. మళ్లీ try చేయండి.", "Confirming payment...": "Payment confirm చేస్తున్నాం...", "Please verify your email address before paying.": "Pay చేసే ముందు email verify చేయండి.", "Starting payment...": "Payment start చేస్తున్నాం...", "Could not start the payment.": "Payment start అవ్వలేదు.", "The payment failed. You have not been charged; please try again.": "Payment fail అయింది. మీ డబ్బులు cut అవ్వలేదు, మళ్లీ try చేయండి.", "Something went wrong. Please try again.": "ఏదో problem వచ్చింది. మళ్లీ try చేయండి.", "Pay": "Pay చేయండి",
    "Outside India? Add your country code, like +44.": "India బయట ఉన్నారా? Country code add చేయండి, +44 లాగా.", "Please check your WhatsApp number. Outside India, add your country code.": "WhatsApp number check చేయండి. India బయట ఉంటే country code add చేయండి.", "What happens next": "తర్వాత ఏం చేయాలి", "For your receipt": "మీ receipt కోసం", "We message you here": "ఇక్కడే మీకు message చేస్తాం",
    "Try again": "మళ్లీ try చేయండి", "Taking longer than usual. Your connection may be slow. Please wait, or message us on WhatsApp and we will book you in.": "ఎప్పటికంటే ఎక్కువ time పడుతోంది. మీ internet slow గా ఉండొచ్చు. కొంచెం wait చేయండి, లేదా WhatsApp లో message చేయండి, మేము book చేస్తాం.", "Still working...": "Process అవుతోంది...", "Still working. Please wait and do not press again.": "Process అవుతోంది. కొంచెం wait చేయండి, మళ్లీ press చేయకండి.", "That took too long. You have not been charged. Please try again, or message us on WhatsApp.": "ఎక్కువ time పట్టింది. మీ డబ్బులు cut అవ్వలేదు. మళ్లీ try చేయండి, లేదా WhatsApp లో message చేయండి.", "Could not load the payment window. Check your connection and try again.": "Payment window load అవ్వలేదు. మీ internet check చేసి మళ్లీ try చేయండి.", "The price has changed. Please check it and press Pay again.": "Price మారింది. కొత్త price check చేసి, మళ్లీ Pay చేయండి."};
  function t(s) { return (TE && TE_TXT[s]) || s; }
  var plansCache = null, plansAt = 0, plansLoading = null, plansFailAt = 0, rzpLoading = null;
  var busy = false, current = null, wanted = '', verifyToken = null, cooldownTimer = null, slowTimer = null, orderSlowTimer = null;
  function needOtp() { return !!(plansCache && plansCache.emailOtp); }

  // How long to wait before saying "this is slow", and before giving up (milliseconds). A test page may shorten them with window.fhwCheckoutTiming.
  var TIMING = { plansTry: 8000, plansRetry: 12000, retryPause: 700, plansFresh: 600000, slowNote: 4000, orderSlow: 7000, orderGiveUp: 40000, scriptGiveUp: 25000, verifyGiveUp: 30000, staleWait: 2500 };
  (function () { var o = window.fhwCheckoutTiming, k; if (o) for (k in o) if (Object.prototype.hasOwnProperty.call(TIMING, k)) TIMING[k] = o[k]; })();

  // Ready messages for the WhatsApp fallback: the same words as the WhatsApp buttons on the pages.
  var WA_MSG = { 'root-plate-review': 'Hi, I want to book the Root Plate Review', 'consult': 'Hi, I want to book a one-to-one consultation', 'masterclass': 'Hi, I want to book the PCOS masterclass', 'root-cause-90': 'Hi, I want to know about the next batch of The Root Cause 90' };
  // text: a ready message of its own (for someone who has already paid); otherwise the message for the plan she is looking at.
  function waLink(text) {
    var id = (current && current.id) || wanted, m = text || (Object.prototype.hasOwnProperty.call(WA_MSG, id) ? WA_MSG[id] : '');
    return WHATSAPP + (m ? '?text=' + encodeURIComponent(m) : '');
  }

  var css =
    '.btn-outline{background:transparent;color:var(--plum,#3B1530);box-shadow:inset 0 0 0 1.5px var(--plum,#3B1530);border:0;font-family:inherit;cursor:pointer;}' +
    '.btn-outline:hover{background:var(--plum,#3B1530);color:#fff;}' +
    'button.btn{border:0;font-family:inherit;cursor:pointer;}' +
    '.btn-row{display:flex;flex-wrap:wrap;gap:12px;align-items:center;}' +
    '.btn-row .btn{line-height:1.5;}' +
    '.co-overlay{position:fixed;inset:0;z-index:200;background:rgba(38,16,31,.62);display:flex;align-items:center;justify-content:center;padding:20px;overflow:auto;}' +
    '.co-overlay[hidden]{display:none;}' +
    '.co-modal{position:relative;background:#fff;width:100%;max-width:460px;border-radius:24px;padding:30px 28px 24px;box-shadow:0 24px 60px rgba(0,0,0,.35);font-family:Inter,-apple-system,"Segoe UI",Helvetica,Arial,sans-serif;color:var(--ink,#2A2621);max-height:calc(100svh - 24px);overflow:auto;}' +
    '.co-close{position:absolute;top:8px;right:10px;width:44px;height:44px;background:none;border:0;font-size:1.7rem;line-height:1;color:var(--ink-soft,#6B655C);cursor:pointer;border-radius:50%;}' +
    '.co-kicker{font-size:.8rem;font-weight:600;letter-spacing:.04em;color:var(--berry,#9C3D63);margin:0 0 6px;}' +
    '.co-modal h2{font-family:Playfair,Georgia,serif;color:var(--plum,#3B1530);font-weight:500;font-size:1.6rem;line-height:1.2;margin:0 34px 6px 0;}' +
    '.co-summary{color:var(--ink-soft,#6B655C);font-size:.95rem;margin:0 0 12px;}' +
    '.co-price{font-family:Playfair,Georgia,serif;color:var(--plum,#3B1530);font-size:1.7rem;margin-bottom:4px;}' +
    '.co-note{font-size:.86rem;color:var(--ink-soft,#6B655C);margin:0 0 6px;}' +
    '.co-assure{font-size:.86rem;color:#2E6B3E;font-weight:600;margin:0 0 16px;}' +
    '.co-field{margin-bottom:13px;}' +
    '.co-field label{display:block;font-size:.86rem;font-weight:600;margin-bottom:5px;color:var(--ink,#2A2621);}' +
    '.co-field label small{font-weight:400;color:var(--ink-soft,#6B655C);}' +
    '.co-field input{width:100%;box-sizing:border-box;padding:12px 14px;border:1.5px solid #DED0C0;border-radius:12px;font:inherit;font-size:16px;background:#fff;}' +
    '.co-field input:focus{outline:2px solid var(--plum-mid,#6C3159);outline-offset:1px;border-color:transparent;}' +
    '.co-field select{width:100%;box-sizing:border-box;padding:12px 14px;border:1.5px solid #DED0C0;border-radius:12px;font:inherit;font-size:16px;background:#fff;color:inherit;}' +
    '.co-field select:focus{outline:2px solid var(--plum-mid,#6C3159);outline-offset:1px;border-color:transparent;}' +
    '.co-hint{font-size:.78rem;color:var(--ink-soft,#6B655C);margin:5px 0 0;}' +
    '.co-hp{position:absolute;left:-9999px;width:1px;height:1px;opacity:0;}' +
    '.co-pay{width:100%;text-align:center;margin-top:6px;min-height:52px;font-size:1.02rem;}' +
    '.co-pay:disabled{opacity:.6;cursor:not-allowed;}' +
    '.co-fine{font-size:.78rem;color:var(--ink-soft,#6B655C);text-align:center;margin:10px 0 0;}' +
    '.co-error{display:none;margin-top:14px;padding:10px 12px;border:1px solid #c0392b;color:#c0392b;font-size:.9rem;border-radius:12px;}' +
    '.co-error.show{display:block;}' +
    '.co-error a{color:inherit;font-weight:600;}' +
    '.co-done{padding:6px 0 4px;}' +
    '.co-tick{width:54px;height:54px;border-radius:50%;background:#2E6B3E;margin:0 0 14px;display:flex;align-items:center;justify-content:center;}' +
    '.co-done p{color:var(--ink-soft,#6B655C);font-size:.95rem;margin:0 0 10px;}' +
    '.co-done h3{font:600 .95rem Inter,sans-serif;color:var(--plum,#3B1530);margin:14px 0 6px;}' +
    '.co-done ol{margin:0 0 14px;padding-left:20px;color:var(--ink,#2A2621);font-size:.95rem;line-height:1.5;}' +
    '.co-done li{margin-bottom:6px;}' +
    '.co-done .btn{width:100%;text-align:center;box-sizing:border-box;}' +
    '.co-pid{font-size:.78rem;word-break:break-all;}' +
    '.co-vrow{display:flex;gap:8px;}' +
    '.co-vrow input{flex:1;min-width:0;}' +
    '.co-vbtn{padding:0 14px;border:1.5px solid var(--plum,#3B1530);background:#fff;color:var(--plum,#3B1530);border-radius:12px;font:inherit;font-size:.85rem;cursor:pointer;white-space:nowrap;}' +
    '.co-vbtn:disabled{opacity:.6;cursor:not-allowed;}' +
    '.co-vbtn[hidden]{display:none;}' +
    '.co-vbox{margin-top:10px;}' +
    '.co-vbox[hidden]{display:none;}' +
    '.co-vstatus{font-size:.82rem;margin-top:6px;min-height:0;color:var(--ink-soft,#6B655C);}' +
    '.co-vstatus.ok{color:#2E6B3E;}' +
    '.co-vstatus.err{color:#c0392b;}' +
    '.co-slow{margin:10px 0 0;padding:10px 12px;background:#FBF3E8;border-radius:12px;font-size:.86rem;line-height:1.5;color:var(--ink,#2A2621);}' +
    '.co-slow[hidden]{display:none;}' +
    '.co-slow a{color:inherit;font-weight:600;}' +
    '.co-error .co-linkbtn{background:none;border:0;padding:0;font:inherit;font-weight:600;color:inherit;text-decoration:underline;cursor:pointer;}' +
    '@media(max-width:600px){.co-overlay{padding:0;align-items:flex-end;}.co-modal{border-radius:24px 24px 0 0;max-height:94svh;padding:26px 20px 22px;}}';

  var consentHtml = TE
    ? '<a href=\"/privacy-policy.html\" target=\"_blank\">Privacy Policy</a>కి ఒప్పుకుంటున్నాను. ఇది nutrition, lifestyle coaching అని, medical diagnosis లేదా treatment కాదని అర్థం చేసుకున్నాను. ఈ booking గురించి WhatsApp లో లేదా email లో message చేయొచ్చు.'
    : 'I agree to the <a href="/privacy-policy.html" target="_blank">Privacy Policy</a> and understand this is nutrition and lifestyle coaching, not medical diagnosis or treatment. We may message you on WhatsApp or email about this booking.';

  var html =
    '<div class="co-modal" role="dialog" aria-modal="true" aria-labelledby="coTitle" data-clarity-mask="True">' +
      '<button type="button" class="co-close" aria-label="Close">&times;</button>' +
      '<form id="coForm" novalidate>' +
        '<p class="co-kicker">' + t('Secure checkout') + '</p>' +
        '<h2 id="coTitle"></h2>' +
        '<p class="co-summary"></p>' +
        '<div class="co-price"></div>' +
        '<p class="co-note"></p><p class="co-assure"></p>' +
        '<div class="co-field"><label for="coName">' + t('Full name') + '</label><input id="coName" name="name" autocomplete="name" enterkeyhint="next" required></div>' +
        '<div class="co-field"><label for="coPhone">' + t('WhatsApp number') + ' <small>(' + t('We message you here') + ')</small></label><input id="coPhone" name="phone" type="tel" inputmode="tel" autocomplete="tel" enterkeyhint="next" required>' +
          '<p class="co-hint">' + t('Outside India? Add your country code, like +44.') + '</p></div>' +
        '<div class="co-field"><label for="coEmail">' + t('Email address') + ' <small>(' + t('For your receipt') + ')</small></label>' +
          '<div class="co-vrow"><input id="coEmail" name="email" type="email" inputmode="email" autocomplete="email" enterkeyhint="done" required><button type="button" class="co-vbtn" id="coSendCode" hidden>' + t('Verify email') + '</button></div>' +
          '<div class="co-vbox" id="coVBox" hidden><label for="coCode">' + t('Enter the 6-digit code we emailed you') + '</label>' +
            '<div class="co-vrow"><input id="coCode" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="123456"><button type="button" class="co-vbtn" id="coCheckCode">' + t('Confirm') + '</button></div></div>' +
          '<p class="co-vstatus" id="coVStatus" aria-live="polite"></p></div>' +
        '<input class="co-hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">' +
        '<label class="co-consent" style="display:flex;gap:10px;align-items:flex-start;font-size:0.82rem;line-height:1.5;margin:4px 0 12px;"><input type="checkbox" name="consent" required style="margin-top:2px;width:22px;height:22px;flex:none;"> <span>' + consentHtml + '</span></label>' +
        '<button type="submit" class="btn btn-primary co-pay"></button>' +
        '<p class="co-slow" id="coSlow" role="status" aria-live="polite" hidden></p>' +
        '<p class="co-fine">' + t('Secure payment by Razorpay: UPI, cards, netbanking and wallets.') + '<br>For Her Wellbeing, Lebensphere Life Sciences Pvt Ltd</p>' +
        '<div class="co-error" id="coError" role="alert"></div>' +
      '</form>' +
      '<div class="co-done" id="coDone" hidden>' +
        '<div class="co-tick"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4"><path d="M4 12l5 5L20 6"/></svg></div>' +
        '<h2>' + t('Payment received') + '</h2>' +
        '<p id="coDoneMsg"></p>' +
        '<div id="coNext"></div>' +
        '<a class="btn btn-primary" id="coDoneWa" href="' + WHATSAPP + '" target="_blank" rel="noopener">' + t('Message us on WhatsApp') + '</a>' +
        '<p class="co-pid" id="coPid" style="margin-top:12px"></p>' +
      '</div>' +
    '</div>';

  var overlay, form, errEl, payBtn;

  function inr(rupees) { return '₹' + Number(rupees).toLocaleString('en-IN'); }
  // Same rule as the server and as site.js (a QA check keeps the three in step): Indian mobiles may be typed bare; numbers from abroad need a country code.
  // India is 91 and then exactly ten digits starting 6 to 9; a trunk 0 typed after the code (+91 098765 43210) is dropped, and any other number that
  // starts with 91 has a digit missing or added, so it is refused and she is asked to check it. A number that starts with 0 has no country code
  // (07700 900123 is a UK mobile, 022 2345 6789 a landline): it is refused rather than guessed to be Indian, because a wrong number reaches a stranger.
  function cleanPhone(raw) {
    var s = String(raw || '').trim(), d = s.replace(/\D/g, '');
    if (/^[6-9]\d{9}$/.test(d)) return '+91' + d;
    if (/^91[6-9]\d{9}$/.test(d)) return '+91' + d.slice(-10);
    if (s.indexOf('00') === 0) d = d.slice(2);
    if (d.indexOf('91') === 0) return /^910?[6-9]\d{9}$/.test(d) ? '+91' + d.slice(-10) : null;
    if (d.indexOf('0') === 0) return null;
    if ((s.charAt(0) === '+' || s.indexOf('00') === 0 || d.length >= 11) && d.length >= 8 && d.length <= 15) return '+' + d;
    return null;
  }

  // opts: true, or { wa: true, waText: 'ready message', retry: fn }. "Try again" runs fn; the WhatsApp link opens a chat with a ready message (about this plan unless waText says otherwise).
  function showError(msg, opts) {
    var o = opts === true ? { wa: true } : (opts || {});
    errEl.textContent = msg;
    if (o.retry) {
      errEl.appendChild(document.createTextNode(' '));
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'co-linkbtn'; b.textContent = t('Try again');
      b.addEventListener('click', function () { clearError(); o.retry(); });
      errEl.appendChild(b);
    }
    if (o.wa) {
      errEl.appendChild(document.createTextNode(' '));
      var a = document.createElement('a');
      a.href = waLink(o.waText); a.target = '_blank'; a.rel = 'noopener'; a.textContent = t('Message us on WhatsApp');
      errEl.appendChild(a);
    }
    errEl.classList.add('show');
    bringIntoView(errEl);
  }
  function clearError() { errEl.classList.remove('show'); errEl.textContent = ''; }
  // On a phone the message can sit below the part of the window that is on screen: scroll just far enough to show it.
  function bringIntoView(el) {
    try { if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' }); } catch (e) { /* an old browser: the message is still there, only not scrolled to */ }
  }
  // A calm note under the pay button while something is slow, with a way out. scroll: bring it into view (only when she has just pressed Pay, never while she may be typing).
  function showSlow(msg, scroll, waText) {
    var el = document.getElementById('coSlow');
    if (!el) return;
    el.textContent = msg + ' ';
    var a = document.createElement('a');
    a.href = waLink(waText); a.target = '_blank'; a.rel = 'noopener'; a.textContent = t('Message us on WhatsApp');
    el.appendChild(a);
    el.hidden = false;
    if (scroll) bringIntoView(el);
  }
  function hideSlow() { var el = document.getElementById('coSlow'); if (el) { el.hidden = true; el.textContent = ''; } }
  // A request that gives up after ms instead of waiting for ever: on a stalled mobile connection the window would otherwise stay on "Loading..." for good.
  // The limit runs until the whole answer has been read (a stalled body would hold the window just as long). Resolves { ok, status, body }; an answer that is not JSON rejects.
  function timedJSON(url, opts, ms) {
    var ctl = typeof AbortController === 'function' ? new AbortController() : null, o = {}, k;
    for (k in (opts || {})) o[k] = opts[k];
    if (ctl) o.signal = ctl.signal;
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () { if (ctl) ctl.abort(); reject(new Error('timeout')); }, ms);
      fetch(url, o).then(function (r) {
        return r.json().then(function (b) { return { ok: r.ok, status: r.status, body: b }; });
      }).then(function (x) { clearTimeout(timer); resolve(x); }, function (e) { clearTimeout(timer); reject(e); });
    });
  }
  // Plain words for what went wrong. A message from the server (for example "Too many attempts") is shown as it is.
  function problemText(err) {
    var m = (err && err.message) || '';
    if (m === 'timeout') return t('That took too long. You have not been charged. Please try again, or message us on WhatsApp.');
    if (/failed to fetch|networkerror|load failed|network request failed|network connection was lost|appears to be offline|not connected to the internet/i.test(m)) return t('Could not reach the server. Please check your connection and try again.');
    if (err instanceof SyntaxError || !m) return t('Something went wrong. Please try again.');
    return m;
  }

  function setBusy(on, label) {
    busy = on;
    payBtn.disabled = on || (needOtp() && !verifyToken) || !(current && plansCache && plansCache.enabled);
    payBtn.textContent = on ? label : (current ? (TE ? inr(current.amount) + ' Safe గా pay చేయండి' : 'Pay ' + inr(current.amount) + ' securely') : t('Pay'));
  }

  // ---- email code (only when the server asks for it) ----
  function vEl(id) { return document.getElementById(id); }
  function vStatus(msg, kind) {
    var el = vEl('coVStatus');
    el.textContent = msg || '';
    el.className = 'co-vstatus' + (kind ? ' ' + kind : '');
  }
  function postJSON(url, payload) {
    return timedJSON(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }, 20000)
      .then(function (x) { var b = x.body || {}; return { ok: x.ok && b.ok, body: b }; });
  }
  function startCooldown(seconds) {
    clearTimeout(cooldownTimer);
    var left = seconds, btn = vEl('coSendCode');
    btn.disabled = true;
    (function tick() {
      if (left <= 0) { btn.disabled = false; btn.textContent = t('Resend code'); return; }
      btn.textContent = (TE ? left + ' Seconds లో మళ్లీ పంపొచ్చు' : 'Resend in ' + left + 's');
      left -= 1;
      cooldownTimer = setTimeout(tick, 1000);
    })();
  }
  function resetVerify() {
    clearTimeout(cooldownTimer);
    verifyToken = null;
    vEl('coVBox').hidden = true;
    vEl('coCode').value = '';
    vEl('coSendCode').hidden = !needOtp();
    vEl('coSendCode').disabled = false;
    vEl('coSendCode').textContent = t('Verify email');
    vStatus('');
    if (current) setBusy(false);
  }
  function sendCode() {
    var input = vEl('coEmail'), email = input.value.trim(), btn = vEl('coSendCode');
    if (!email || !input.checkValidity()) { vStatus(t('Please enter a valid email address first.'), 'err'); return; }
    vStatus(t('Sending code...'));
    btn.disabled = true;
    postJSON('/api/verify-email/send', { email: email }).then(function (r) {
      if (r.ok) {
        vEl('coVBox').hidden = false;
        vEl('coCode').focus();
        vStatus((TE ? email + 'కి 6 digit code పంపాం. ' + r.body.expiresInMinutes + ' నిమిషాల్లో expire అవుతుంది.' : 'We sent a 6-digit code to ' + email + '. It expires in ' + r.body.expiresInMinutes + ' minutes.'));
        startCooldown(r.body.resendAfterSeconds || 60);
      } else {
        vStatus((r.body && r.body.error) || t('Could not send the code. Please try again.'), 'err');
        btn.disabled = false;
      }
    }).catch(function () {
      vStatus(t('Could not reach the server. Please check your connection and try again.'), 'err');
      btn.disabled = false;
    });
  }
  function checkCode() {
    var code = vEl('coCode').value.trim(), btn = vEl('coCheckCode');
    if (!/^\d{6}$/.test(code)) { vStatus(t('Please enter the 6-digit code.'), 'err'); return; }
    btn.disabled = true;
    postJSON('/api/verify-email/check', { email: vEl('coEmail').value.trim(), code: code }).then(function (r) {
      if (r.ok) {
        verifyToken = r.body.token;
        vEl('coVBox').hidden = true;
        clearTimeout(cooldownTimer);
        vEl('coSendCode').disabled = true;
        vEl('coSendCode').textContent = (TE ? 'Verify అయింది ✓' : 'Verified ✓');
        vStatus(t('Email verified. You can now pay.'), 'ok');
        setBusy(false);
      } else {
        vStatus((r.body && r.body.error) || t('Could not verify the code.'), 'err');
      }
    }).catch(function () {
      vStatus(t('Could not reach the server. Please try again.'), 'err');
    }).then(function () { btn.disabled = false; });
  }

  function plansFresh() { return plansCache && Date.now() - plansAt < TIMING.plansFresh ? plansCache : null; }
  function fetchPlans(ms) {
    return timedJSON('/api/plans', {}, ms).then(function (x) {
      var d = x.body;
      if (!x.ok) throw new Error('plans ' + x.status);
      if (!d || !d.plans) throw new Error('plans');
      return d;
    });
  }
  // One request shared by everyone who asks, one automatic second try, and the copy she already has is used if a refresh fails.
  function loadPlans() {
    var fresh = plansFresh();
    if (fresh) return Promise.resolve(fresh);
    if (plansLoading) return plansLoading;
    plansLoading = fetchPlans(TIMING.plansTry).catch(function () {
      return new Promise(function (r) { setTimeout(r, TIMING.retryPause); }).then(function () { return fetchPlans(TIMING.plansRetry); });
    }).then(function (d) {
      plansCache = d; plansAt = Date.now(); plansFailAt = 0; plansLoading = null;
      return d;
    }, function (e) {
      plansLoading = null; plansFailAt = Date.now();
      if (plansCache) return plansCache;
      throw e;
    });
    return plansLoading;
  }
  // Fetch the plans before she taps, so the window opens already full.
  function prefetchPlans() {
    if (plansFresh() || plansLoading || (plansFailAt && Date.now() - plansFailAt < 15000)) return;
    loadPlans().catch(function () {});
  }

  function loadRazorpay() {
    if (window.Razorpay) return Promise.resolve();
    if (rzpLoading) return rzpLoading;
    rzpLoading = new Promise(function (resolve, reject) {
      var s = document.createElement('script'), done = false, timer;
      function fail() {
        if (done) return;
        done = true; clearTimeout(timer); rzpLoading = null;
        if (s.parentNode) s.parentNode.removeChild(s);
        reject(new Error(t('Could not load the payment window. Check your connection and try again.')));
      }
      timer = setTimeout(fail, TIMING.scriptGiveUp);
      s.src = 'https://checkout.razorpay.com/v1/checkout.js';
      s.onload = function () { if (done) return; done = true; clearTimeout(timer); resolve(); };
      s.onerror = fail;
      document.head.appendChild(s);
    });
    return rzpLoading;
  }

  var opener = null; // the button she pressed: focus goes back to it when the window closes
  function close() {
    if (busy) return;
    clearTimeout(slowTimer); clearTimeout(orderSlowTimer); hideSlow();
    overlay.hidden = true;
    document.body.style.overflow = '';
    if (opener && opener.focus) { try { opener.focus(); } catch (e) { /* the button is gone */ } }
    opener = null;
  }

  // Optional "How did you hear about us?", only when the owner has switched it on (the server says so in /api/plans). Wording is on the page (#heardData).
  function addHeard(d) {
    if (!d || !d.heard || form.elements.heard) return;
    var el = document.getElementById('heardData'), H = null;
    try { H = el ? JSON.parse(el.textContent) : null; } catch (e) {}
    if (!H || !H.opts) return;
    var box = document.createElement('div'); box.className = 'co-field';
    var lab = document.createElement('label'); lab.setAttribute('for', 'coHeard'); lab.textContent = H.q;
    var sel = document.createElement('select'); sel.id = 'coHeard'; sel.name = 'heard';
    var o0 = document.createElement('option'); o0.value = ''; o0.textContent = H.none; sel.appendChild(o0);
    H.opts.forEach(function (x) { var o = document.createElement('option'); o.value = x[0]; o.textContent = x[1]; sel.appendChild(o); });
    box.appendChild(lab); box.appendChild(sel);
    form.insertBefore(box, form.querySelector('.co-hp'));
  }

  function open(planId) {
    ensureDom();
    if (overlay.hidden) opener = document.activeElement && document.activeElement !== document.body ? document.activeElement : null; // not on a "Try again" that re-opens it
    clearError(); hideSlow();
    clearTimeout(slowTimer);
    wanted = planId;
    form.hidden = false;
    document.getElementById('coDone').hidden = true;
    overlay.hidden = false;
    document.body.style.overflow = 'hidden';
    current = null;
    payBtn.disabled = true; payBtn.textContent = t('Loading...');

    function show(d) {
      clearTimeout(slowTimer); hideSlow();
      var plan = (d.plans || []).filter(function (p) { return p.id === planId; })[0];
      if (!plan) { showError(t('That plan is not available right now.'), true); return; }
      current = plan;
      if (window.fhwTrack) fhwTrack('InitiateCheckout', { value: plan.amount, currency: 'INR', content_ids: [plan.id] });
      var L = (TE && plan.te) || plan;
      form.querySelector('#coTitle').textContent = L.name || plan.name;
      form.querySelector('.co-summary').textContent = L.summary || '';
      var pe = form.querySelector('.co-price');
      pe.textContent = inr(plan.amount);
      form.querySelector('.co-note').textContent = L.note || '';
      form.querySelector('.co-assure').textContent = L.assure || plan.assure || '';
      resetVerify();
      addHeard(d);
      setBusy(false);
      if (!d.enabled) showError(t('Online payment is not switched on yet.'), true);
      else if (!overlay.hidden) form.querySelector('#coName').focus();
    }
    function fail() {
      clearTimeout(slowTimer); hideSlow();
      payBtn.textContent = t('Pay');
      showError(t('Could not load plan details. Please try again.'), { wa: true, retry: function () { open(planId); } });
    }

    var have = plansFresh();
    if (have) { try { show(have); } catch (e) { fail(); } return; }  // fetched earlier: the window opens full
    // Not here yet: clear what an earlier plan left behind, and say so if it takes long.
    form.querySelector('#coTitle').textContent = ''; form.querySelector('.co-summary').textContent = '';
    form.querySelector('.co-price').textContent = ''; form.querySelector('.co-note').textContent = ''; form.querySelector('.co-assure').textContent = '';
    if (plansCache) {
      // An older copy exists (the page has been open a while): if the refresh is slow, show the older copy rather than a blank window. The refresh carries on behind it,
      // and the server decides the price at payment, so a price that has changed since is caught there (see onSubmit).
      var older = plansCache, shown = false;
      var olderTimer = setTimeout(function () {
        if (shown || wanted !== planId || overlay.hidden) return;
        shown = true; try { show(older); } catch (e) { fail(); }
      }, TIMING.staleWait);
      loadPlans().then(function (d) {
        clearTimeout(olderTimer);
        if (shown || wanted !== planId || overlay.hidden) return;
        shown = true; try { show(d); } catch (e) { fail(); }
      }, function () {
        clearTimeout(olderTimer);
        if (!shown && wanted === planId && !overlay.hidden) { shown = true; fail(); }
      });
      return;
    }
    slowTimer = setTimeout(function () {
      if (!current && !overlay.hidden) showSlow(t('Taking longer than usual. Your connection may be slow. Please wait, or message us on WhatsApp and we will book you in.'));
    }, TIMING.slowNote);
    loadPlans().then(show).catch(fail);
  }

  function onPaid(resp) {
    setBusy(true, t('Confirming payment...'));
    var payload = JSON.stringify({ razorpay_order_id: resp.razorpay_order_id, razorpay_payment_id: resp.razorpay_payment_id, razorpay_signature: resp.razorpay_signature });
    // The WhatsApp message for someone who has already paid carries the payment ID, so one tap tells us everything.
    var paidText = 'Hi, I paid for ' + ((current && current.name) || 'my booking') + '. My payment ID is ' + resp.razorpay_payment_id + '.';
    // She has paid. If no answer comes (slow host, dropped connection) ask once more: the server treats a repeated confirmation as the same payment and answers at once.
    function verify(again) {
      return timedJSON('/api/orders/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload }, TIMING.verifyGiveUp).catch(function (err) {
        if (again) throw err;
        showSlow(t('Still working. Please wait and do not press again.'), true, paidText);
        return new Promise(function (r) { setTimeout(r, TIMING.retryPause); }).then(function () { return verify(true); });
      });
    }
    verify(false).then(function (x) {
      var d = x.body || {};
      if (!d.ok) throw new Error(d.error || 'verify failed');
      hideSlow();
      busy = false;
      form.hidden = true;
      document.getElementById('coDone').hidden = false;
      var L = (TE && current && current.te) || current || {};
      document.getElementById('coDoneMsg').textContent = (TE ? 'Thank you! ' + (L.name || d.planName) + ' కోసం ' + inr(d.amount / 100) + ' అందింది. Receipt మీ email కి వస్తోంది.' : 'Thank you. We have received ' + inr(d.amount / 100) + ' for ' + d.planName + '. A receipt is on its way to your email.');
      var nx = document.getElementById('coNext'), wa = document.getElementById('coDoneWa');
      nx.textContent = '';
      if (d.next && d.next.steps) {
        var h = document.createElement('h3'); h.textContent = t('What happens next'); nx.appendChild(h);
        var ol = document.createElement('ol');
        d.next.steps.forEach(function (x) { var li = document.createElement('li'); li.textContent = x; ol.appendChild(li); });
        nx.appendChild(ol);
        wa.href = d.next.wa; wa.textContent = d.next.btn;
        // a calendar link set on the owner page: she picks her own time, WhatsApp stays as the second button
        var oldCal = document.getElementById('coDoneCal'); if (oldCal) oldCal.remove();
        wa.className = 'btn btn-primary';
        if (d.next.calendar && /^https:\/\//.test(d.next.calendar)) {
          var cal = document.createElement('a');
          cal.id = 'coDoneCal'; cal.className = 'btn btn-primary'; cal.target = '_blank'; cal.rel = 'noopener'; cal.style.marginBottom = '10px';
          cal.href = d.next.calendar; cal.textContent = d.next.calendarBtn || 'Pick my time';
          wa.parentNode.insertBefore(cal, wa); wa.className = 'btn ghost';
        }
      }
      document.getElementById('coPid').textContent = (TE ? 'Payment ID: ' : 'Payment ID: ') + d.paymentId;
      if (window.fhwTrack) fhwTrack('Purchase', { value: d.amount / 100, currency: 'INR', content_ids: [current && current.id] }, { eventID: d.paymentId, ga: { transaction_id: d.paymentId } });
      form.reset();
      resetVerify();
    }).catch(function () {
      hideSlow();
      setBusy(false);
      payBtn.disabled = true;
      showError((TE ? 'మీ payment అయింది, కానీ screen మీద confirm చేయలేకపోయాం. మళ్లీ pay చేయకండి. ఈ payment ID మాకు పంపండి: ' : 'Your payment went through, but we could not confirm it on screen. Please do not pay again. Send us this payment ID: ') + resp.razorpay_payment_id + '.', { wa: true, waText: paidText });
    });
  }

  function onSubmit(e) {
    e.preventDefault();
    if (busy || !current) return;
    clearError();
    if (!form.reportValidity()) return;
    var f = form.elements, phone = cleanPhone(f.phone.value);
    if (!phone) { showError(t('Please check your WhatsApp number. Outside India, add your country code.')); f.phone.focus(); return; }
    if (needOtp() && !verifyToken) { showError(t('Please verify your email address before paying.')); return; }
    var customer = { name: f.name.value.trim(), email: f.email.value.trim(), phone: phone };
    var attr = window.fhwAttr ? window.fhwAttr() : {};

    setBusy(true, t('Starting payment...'));
    clearTimeout(orderSlowTimer);
    orderSlowTimer = setTimeout(function () {
      if (!busy) return;
      setBusy(true, t('Still working...'));
      showSlow(t('Still working. Please wait and do not press again.'), true);
    }, TIMING.orderSlow);
    function settle() { clearTimeout(orderSlowTimer); hideSlow(); }
    // The payment window's script is fetched while the order is being made, not after it: one round trip less on a slow connection.
    var scriptReady = loadRazorpay().then(function () { return null; }, function (e) { return e; });
    // The price on screen is not the price the server just set (the page was open across a price change): show the new price and let her decide again, never charge it unseen.
    function priceChanged(paise) {
      plansAt = 0; // fetch the plans again next time
      current.amount = paise / 100;
      form.querySelector('.co-price').textContent = inr(current.amount);
      settle(); setBusy(false);
      showError(t('The price has changed. Please check it and press Pay again.'));
    }
    timedJSON('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ planId: current.id, name: customer.name, email: customer.email, phone: customer.phone, verificationToken: verifyToken, website: f.website.value, lang: TE ? 'te' : 'en', page: location.pathname, attr: attr, heard: f.heard ? f.heard.value : '' })
    }, TIMING.orderGiveUp).then(function (x) {
      var order = x.body || {};
      if (!order.ok) {
        if (/verify your email/i.test(order.error || '')) resetVerify();
        throw new Error(order.error || t('Could not start the payment.'));
      }
      if (typeof order.amount === 'number' && current && order.amount !== Math.round(current.amount * 100)) { priceChanged(order.amount); return; }
      return scriptReady.then(function (loadErr) {
        if (loadErr) throw loadErr;
        settle();
        var rzp = new window.Razorpay({
          key: order.keyId,
          amount: order.amount,
          currency: order.currency,
          order_id: order.orderId,
          name: 'For Her Wellbeing',
          description: order.planName,
          prefill: { name: customer.name, email: customer.email, contact: customer.phone },
          theme: { color: '#3B1530' },
          handler: onPaid,
          modal: { ondismiss: function () { if (busy) setBusy(false); } }
        });
        rzp.on('payment.failed', function (resp) {
          setBusy(false);
          showError((resp.error && resp.error.description) || t('The payment failed. You have not been charged; please try again.'), true);
        });
        rzp.open();
      });
    }).catch(function (err) {
      settle();
      setBusy(false);
      showError(problemText(err), true);
    });
  }

  function ensureDom() {
    if (overlay) return;
    overlay = document.createElement('div');
    overlay.className = 'co-overlay';
    overlay.hidden = true;
    overlay.innerHTML = html;
    document.body.appendChild(overlay);
    form = overlay.querySelector('#coForm');
    errEl = overlay.querySelector('#coError');
    payBtn = overlay.querySelector('.co-pay');
    form.addEventListener('submit', onSubmit);
    overlay.querySelector('#coSendCode').addEventListener('click', sendCode);
    overlay.querySelector('#coCheckCode').addEventListener('click', checkCode);
    // Changing the email after sending/verifying means starting over
    overlay.querySelector('#coEmail').addEventListener('input', function () {
      if (needOtp() && (verifyToken || !vEl('coVBox').hidden || vEl('coSendCode').disabled)) resetVerify();
    });
    overlay.querySelector('.co-close').addEventListener('click', close);
    overlay.addEventListener('mousedown', function (e) { if (e.target === overlay) close(); });
    document.addEventListener('keydown', function (e) {
      if (overlay.hidden) return;
      if (e.key === 'Escape') { close(); return; }
      if (e.key !== 'Tab') return;
      // The window is a dialog: Tab stays inside it. Without this, Tab walks off into the page hidden behind it.
      var items = [].filter.call(overlay.querySelectorAll('a[href],button,input,select,textarea,[tabindex]'), function (el) {
        return !el.disabled && el.tabIndex >= 0 && el.offsetWidth + el.offsetHeight > 0;
      });
      if (!items.length) { e.preventDefault(); return; }
      var first = items[0], last = items[items.length - 1], at = document.activeElement;
      if (!overlay.contains(at) || (e.shiftKey && at === first)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
      else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
    });
  }

  // styles for the buttons must exist before the modal is ever opened
  var early = document.createElement('style');
  early.textContent = css;
  document.head.appendChild(early);

  document.addEventListener('click', function (e) {
    var el = e.target.closest && e.target.closest('[data-buy]');
    if (!el) return;
    e.preventDefault();
    open(el.getAttribute('data-buy'));
  });

  // Deep link, e.g. review.html?buy=root-plate-review (handy for Instagram bio / WhatsApp messages)
  window.addEventListener('DOMContentLoaded', function () {
    var id = new URLSearchParams(location.search).get('buy');
    if (id) open(id);
  });

  // Fetch the plans early: shortly after the page is ready (unless Data Saver is on), and at the first touch or hover on a booking button.
  function warm() {
    if (navigator.connection && navigator.connection.saveData) return;
    if (window.requestIdleCallback) window.requestIdleCallback(prefetchPlans, { timeout: 4000 }); else setTimeout(prefetchPlans, 1500);
  }
  if (document.readyState === 'complete') warm(); else window.addEventListener('load', warm);
  ['pointerdown', 'touchstart', 'mouseover', 'focusin'].forEach(function (ev) {
    document.addEventListener(ev, function (e) { if (e.target && e.target.closest && e.target.closest('[data-buy]')) prefetchPlans(); }, { passive: true, capture: true });
  });

  window.ForHerCheckout = { open: open };
})();
