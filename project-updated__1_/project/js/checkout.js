/* For Her Wellbeing checkout: any element with data-buy="<plan-id>" opens this.
   Plan names and prices come from the server (/api/plans); the server also decides
   what is charged, so nothing here can change the amount.
   11 Dec 2026: the emailed code is optional (server flag), phone numbers from abroad work,
   and the thank-you screen tells her exactly what to do next. Telugu strings are DRAFT. */
(function () {
  var WHATSAPP = 'https://wa.me/918008383699';
  var TE = location.pathname.indexOf('/te/') === 0 || document.documentElement.lang === 'te';
  var TE_TXT = {"Secure checkout": "Secure checkout", "Full name": "Full name", "Email address": "Email address", "Verify email": "Email verify చేయండి", "Enter the 6-digit code we emailed you": "మేము email చేసిన 6 digit code enter చేయండి", "Confirm": "Confirm", "WhatsApp number": "WhatsApp number", "Secure payment by Razorpay: UPI, cards, netbanking and wallets.": "Razorpay ద్వారా safe payment: UPI, cards, net banking, wallets.", "Payment received": "Payment అందింది", "Message us on WhatsApp": "WhatsApp లో message చేయండి", "Resend code": "Code మళ్లీ పంపండి", "Please enter a valid email address first.": "ముందు సరైన email address enter చేయండి.", "Sending code...": "Code పంపుతున్నాం...", "Could not send the code. Please try again.": "Code పంపలేకపోయాం. మళ్లీ try చేయండి.", "Could not reach the server. Please check your connection and try again.": "Server connect అవ్వలేదు. మీ internet check చేసి మళ్లీ try చేయండి.", "Please enter the 6-digit code.": "6 digit code enter చేయండి.", "Email verified. You can now pay.": "Email verify అయింది. ఇప్పుడు pay చేయొచ్చు.", "Could not verify the code.": "Code verify అవ్వలేదు.", "Could not reach the server. Please try again.": "Server connect అవ్వలేదు. మళ్లీ try చేయండి.", "Loading...": "Load అవుతోంది...", "That plan is not available right now.": "ఈ plan ఇప్పుడు available గా లేదు.", "Online payment is not switched on yet.": "Online payment ఇంకా on అవ్వలేదు.", "Could not load plan details. Please try again.": "Plan details load అవ్వలేదు. మళ్లీ try చేయండి.", "Confirming payment...": "Payment confirm చేస్తున్నాం...", "Please verify your email address before paying.": "Pay చేసే ముందు email verify చేయండి.", "Starting payment...": "Payment start చేస్తున్నాం...", "Could not start the payment.": "Payment start అవ్వలేదు.", "The payment failed. You have not been charged; please try again.": "Payment fail అయింది. మీ డబ్బులు cut అవ్వలేదు, మళ్లీ try చేయండి.", "Something went wrong. Please try again.": "ఏదో problem వచ్చింది. మళ్లీ try చేయండి.", "Pay": "Pay చేయండి",
    "Outside India? Add your country code, like +44.": "India బయట ఉన్నారా? Country code add చేయండి, +44 లాగా.", "Please check your WhatsApp number. Outside India, add your country code.": "WhatsApp number check చేయండి. India బయట ఉంటే country code add చేయండి.", "What happens next": "తర్వాత ఏం చేయాలి", "For your receipt": "మీ receipt కోసం", "We message you here": "ఇక్కడే మీకు message చేస్తాం"};
  function t(s) { return (TE && TE_TXT[s]) || s; }
  var plansCache = null, busy = false, current = null, verifyToken = null, cooldownTimer = null;
  function needOtp() { return !!(plansCache && plansCache.emailOtp); }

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
  // Same rule as the server: Indian mobiles may be typed bare; numbers from abroad need a country code.
  function cleanPhone(raw) {
    var s = String(raw || '').trim(), d = s.replace(/\D/g, '');
    if (/^[6-9]\d{9}$/.test(d)) return '+91' + d;
    if (/^(91|0)[6-9]\d{9}$/.test(d)) return '+91' + d.slice(-10);
    if (s.indexOf('00') === 0) d = d.slice(2);
    if ((s.charAt(0) === '+' || s.indexOf('00') === 0 || d.length >= 11) && d.length >= 8 && d.length <= 15) return '+' + d;
    return null;
  }

  function showError(msg, withWhatsApp) {
    errEl.textContent = msg;
    if (withWhatsApp) {
      errEl.appendChild(document.createTextNode(' '));
      var a = document.createElement('a');
      a.href = WHATSAPP; a.target = '_blank'; a.rel = 'noopener'; a.textContent = t('Message us on WhatsApp');
      errEl.appendChild(a);
    }
    errEl.classList.add('show');
  }
  function clearError() { errEl.classList.remove('show'); errEl.textContent = ''; }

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
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      .then(function (r) { return r.json().then(function (b) { return { ok: r.ok && b.ok, body: b }; }); });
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

  function loadPlans() {
    if (plansCache) return Promise.resolve(plansCache);
    return fetch('/api/plans').then(function (r) { return r.json(); }).then(function (d) { plansCache = d; return d; });
  }

  function loadRazorpay() {
    if (window.Razorpay) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = 'https://checkout.razorpay.com/v1/checkout.js';
      s.onload = resolve;
      s.onerror = function () { reject(new Error('Could not load the payment window. Check your connection and try again.')); };
      document.head.appendChild(s);
    });
  }

  function close() {
    if (busy) return;
    overlay.hidden = true;
    document.body.style.overflow = '';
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
    clearError();
    form.hidden = false;
    document.getElementById('coDone').hidden = true;
    overlay.hidden = false;
    document.body.style.overflow = 'hidden';
    current = null;
    payBtn.disabled = true; payBtn.textContent = t('Loading...');

    loadPlans().then(function (d) {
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
      else form.querySelector('#coName').focus();
    }).catch(function () {
      showError(t('Could not load plan details. Please try again.'), true);
    });
  }

  function onPaid(resp) {
    setBusy(true, t('Confirming payment...'));
    fetch('/api/orders/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ razorpay_order_id: resp.razorpay_order_id, razorpay_payment_id: resp.razorpay_payment_id, razorpay_signature: resp.razorpay_signature })
    }).then(function (r) { return r.json(); }).then(function (d) {
      if (!d.ok) throw new Error(d.error || 'verify failed');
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
      setBusy(false);
      payBtn.disabled = true;
      showError((TE ? 'మీ payment అయింది, కానీ screen మీద confirm చేయలేకపోయాం. మళ్లీ pay చేయకండి. ఈ payment ID మాకు పంపండి: ' : 'Your payment went through, but we could not confirm it on screen. Please do not pay again. Send us this payment ID: ') + resp.razorpay_payment_id + '.', true);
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
    fetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ planId: current.id, name: customer.name, email: customer.email, phone: customer.phone, verificationToken: verifyToken, website: f.website.value, lang: TE ? 'te' : 'en', page: location.pathname, attr: attr, heard: f.heard ? f.heard.value : '' })
    }).then(function (r) { return r.json(); }).then(function (order) {
      if (!order.ok) {
        if (/verify your email/i.test(order.error || '')) resetVerify();
        throw new Error(order.error || t('Could not start the payment.'));
      }
      return loadRazorpay().then(function () {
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
      setBusy(false);
      showError(err.message || t('Something went wrong. Please try again.'), true);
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
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !overlay.hidden) close(); });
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

  window.ForHerCheckout = { open: open };
})();
