/* For Her Wellbeing: menu, videos in view, share copy. No tracking here (fhw-track.js does that after consent). */
/* Indian mobiles may be typed bare; numbers from abroad need a country code. Same rule as the server and as checkout.js (a QA check keeps the three in step).
   India is 91 and then exactly ten digits starting 6 to 9. A trunk 0 typed after the code (+91 098765 43210) is dropped; any other number that
   starts with 91 has a digit missing or added, so it is refused and she is asked to check it. A number that starts with 0 has no country code
   (07700 900123 is a UK mobile, 022 2345 6789 a landline): it is refused rather than guessed to be Indian, because a wrong number reaches a stranger. */
function fhwPhone(raw) {
  const s = String(raw || '').trim(); let d = s.replace(/\D/g, '');
  if (/^[6-9]\d{9}$/.test(d)) return '+91' + d;
  if (/^91[6-9]\d{9}$/.test(d)) return '+91' + d.slice(-10);
  if (s.startsWith('00')) d = d.slice(2);
  if (d.startsWith('91')) return /^910?[6-9]\d{9}$/.test(d) ? '+91' + d.slice(-10) : null;
  if (d.startsWith('0')) return null;
  if ((s.startsWith('+') || s.startsWith('00') || d.length >= 11) && d.length >= 8 && d.length <= 15) return '+' + d;
  return null;
}
/* Where she came from. A link we tagged (utm_source, utm_medium, utm_campaign) or an ad click is kept in this browser tab only
   (sessionStorage, no cookie) and goes to us only when she sends a form. We never read the referrer or her browsing history. */
(function () {
  try {
    const q = new URLSearchParams(location.search), g = k => (q.get(k) || '').slice(0, 80);
    const a = { s: g('utm_source'), m: g('utm_medium'), c: g('utm_campaign'), t: g('utm_content') || g('utm_term'), lp: location.pathname.slice(0, 120),
      gc: (q.get('gclid') || q.get('gbraid') || q.get('wbraid')) ? 1 : 0, fb: q.get('fbclid') ? 1 : 0 };
    if (a.s || a.m || a.c || a.gc || a.fb) sessionStorage.setItem('fhwAttr', JSON.stringify(a));
  } catch (_) {}
})();
function fhwAttr() { try { return JSON.parse(sessionStorage.getItem('fhwAttr') || 'null') || {}; } catch (_) { return {}; } }
/* "How did you hear about us?" is optional and off until the owner switches it on (server says so at /api/features). Wording is in #heardData. */
const fhwHeard = (() => {
  let p = null;
  return () => p || (p = (document.getElementById('heardData')
    ? fetch('/api/features').then(r => r.json()).then(d => (d && d.heard ? JSON.parse(document.getElementById('heardData').textContent) : null)).catch(() => null)
    : Promise.resolve(null)));
})();
{
  const menu = document.querySelector('.menu'), nav = document.getElementById('nav');
  if (menu && nav) menu.addEventListener('click', () => {
    const open = nav.classList.toggle('open');
    menu.setAttribute('aria-expanded', open);
  });
  // the Book button inside the phone menu opens the booking window: close the menu behind it
  if (menu && nav) nav.addEventListener('click', (e) => {
    if (e.target.closest && e.target.closest('[data-buy]')) { nav.classList.remove('open'); menu.setAttribute('aria-expanded', 'false'); }
  });

  const vids = [...document.querySelectorAll('video[data-src]')];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const vio = new IntersectionObserver(es => es.forEach(en => {
    const v = en.target;
    if (en.isIntersecting) { if (!v.src) v.src = v.dataset.src; if (!reduce) v.play().catch(() => {}); }
    else v.pause();
  }), { threshold: 0.4 });
  vids.forEach(v => vio.observe(v));
  document.querySelectorAll('.sound').forEach(b => b.addEventListener('click', () => {
    const v = b.parentNode.querySelector('video'), turnOn = v.muted;
    vids.forEach(o => { o.muted = true; });
    document.querySelectorAll('.sound').forEach(x => { x.textContent = '🔈'; });
    if (turnOn) { if (!v.src) v.src = v.dataset.src; v.muted = false; v.currentTime = 0; v.play().catch(() => {}); b.textContent = '🔊'; }
  }));

  document.querySelectorAll('.copy').forEach(b => b.addEventListener('click', () => {
    navigator.clipboard.writeText(b.dataset.url).then(() => { b.textContent = b.dataset.done; }).catch(() => {});
  }));
}

/* "Ask us" assistant: details first, then guided answers. No free-text medical advice; anything open goes to the team on WhatsApp. */
{
  const dataEl = document.getElementById('botData'), panel = document.querySelector('.botp'), askBtn = document.querySelector('.ask');
  if (dataEl && panel && askBtn) {
    const B = JSON.parse(dataEl.textContent), body = panel.querySelector('.botbody');
    const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const WA = 'https://wa.me/919987462349?text=';
    let me = null;
    try { me = JSON.parse(localStorage.getItem('fhwIntake') || 'null'); } catch (_) {}
    const opts = a => a.map((x, i) => `<option value="${i}">${esc(x)}</option>`).join('');
    const summary = () => `Hi, I am ${me.name} (${me.city || '-'}, ${B.ages[me.age]}). Concern: ${B.concerns[me.concern]}. Language: ${B.langs[me.lang]}. My question: `;
    function form() {
      const direct = B.wa_direct ? `<a class="botwa" target="_blank" rel="noopener" href="${WA + encodeURIComponent('Hi, I have a question (from the ' + (B.wa_page || 'home') + ' page)')}">${esc(B.wa_direct)} →</a>` : '';
      body.innerHTML = `<h2 id="botT">${esc(B.title)}</h2><p class="small">${esc(B.sub)}</p>${direct}
<form class="botf" novalidate>
<label>${esc(B.name)}<input name="name" autocomplete="name" required></label>
<label>${esc(B.phone)}<input name="phone" type="tel" inputmode="tel" autocomplete="tel" required></label>
<div class="row"><label>${esc(B.age)}<select name="age" required><option value="" selected disabled hidden>...</option>${opts(B.ages)}</select></label><label>${esc(B.city)}<input name="city" autocomplete="address-level2"></label></div>
<label>${esc(B.concern)}<select name="concern">${opts(B.concerns)}</select></label>
<label>${esc(B.lang)}<select name="lang">${opts(B.langs)}</select></label>
<input name="website" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">
<label class="chk"><input type="checkbox" name="consent"> <span>${esc(B.consent)} <a href="${esc(B.privacy)}">↗</a></span></label>
<p class="err" role="alert" hidden>${esc(B.err)}</p><button class="btn" type="submit">${esc(B.go)}</button></form>`;
      fhwHeard().then(H => {
        const f = body.querySelector('form.botf');
        if (!H || !f || f.heard) return;
        const wrap = document.createElement('div');
        wrap.innerHTML = `<label>${esc(H.q)}<select name="heard"><option value="">${esc(H.none)}</option>${H.opts.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('')}</select></label><label class="heardd" hidden>${esc(H.detail)}<input name="heardDetail" maxlength="80" autocomplete="off"></label>`;
        const anchor = f.querySelector('.hp');
        [...wrap.children].forEach(n => f.insertBefore(n, anchor));
        f.heard.addEventListener('change', () => { f.querySelector('.heardd').hidden = !f.heard.value; });
      });
      body.querySelector('form').addEventListener('submit', ev => {
        ev.preventDefault();
        const f = ev.target, phone = fhwPhone(f.phone.value);
        if (!f.name.value.trim() || !phone || f.age.value === '' || !f.consent.checked) { f.querySelector('.err').hidden = false; return; }
        if (f.website.value) return;
        me = { name: f.name.value.trim().slice(0, 80), phone, age: +f.age.value, city: f.city.value.trim().slice(0, 60), concern: +f.concern.value, lang: +f.lang.value };
        try { localStorage.setItem('fhwIntake', JSON.stringify(me)); } catch (_) {}
        // Under 18: nothing goes to us or to an ad platform. The next screen asks her to have a parent message us, as the privacy policy promises.
        if (me.age !== 0) {
          const payload = JSON.stringify({ ...me, ageBand: B.ages[me.age], concernText: B.concerns[me.concern], language: B.langs[me.lang], consent: true, page: location.pathname,
            attr: fhwAttr(), heard: f.heard ? f.heard.value : '', heardDetail: f.heardDetail ? f.heardDetail.value.trim().slice(0, 80) : '' });
          // If the connection or the server fails, try once more a few seconds later, so her details are not lost without a word (window.fhwFormTiming.retry lets a test shorten the wait).
          const retryMs = (window.fhwFormTiming && window.fhwFormTiming.retry) || 4000;
          const sendIntake = tries => fetch('/api/intake', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload })
            .then(r => { if (r.status >= 500) throw new Error('server'); })
            .catch(() => { if (tries > 0) setTimeout(() => sendIntake(tries - 1), retryMs); });
          sendIntake(1);
          if (window.fhwTrack) fhwTrack('Lead', { content_name: 'intake' }); // never send the health concern to ad platforms
        }
        next();
      });
    }
    function next() {
      const first = me.name.split(' ')[0];
      let note = '';
      if (me.age === 0) note = `<p class="note">${esc(B.under18)}</p>`;
      else if (me.concern === 3) note = `<p class="note">${esc(B.pregnancy)}</p>`;
      const paths = me.age === 0 ? '' : B.paths.map(([l, h]) => `<a class="btn ghost" href="${esc(h)}">${esc(l)}</a>`).join('');
      const faqs = B.faqs.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('');
      body.innerHTML = `<h2 id="botT">${esc(B.hi.replace('{name}', first))}</h2>${note}<div class="paths">${paths}</div>
<h3>${esc(B.faq_h)}</h3><div class="faq">${faqs}</div><p class="small">${esc(B.other)}</p>
<a class="btn wa" target="_blank" rel="noopener" href="${WA + encodeURIComponent(summary())}">${esc(B.wa_btn)}</a>`;
    }
    const open = () => { panel.hidden = false; me ? next() : form(); (body.querySelector('input,a,button') || panel).focus(); };
    const close = () => { panel.hidden = true; askBtn.focus(); };
    askBtn.addEventListener('click', open);
    document.querySelectorAll('.stickask').forEach(b => b.addEventListener('click', open));
    panel.querySelector('.botx').addEventListener('click', close);
    panel.addEventListener('click', ev => { if (ev.target === panel) close(); });
    addEventListener('keydown', ev => { if (ev.key === 'Escape' && !panel.hidden) close(); });
    // The panel is a dialog: Tab stays inside it. Without this, Tab walks off into the page hidden behind it.
    addEventListener('keydown', ev => {
      if (ev.key !== 'Tab' || panel.hidden) return;
      const items = [...panel.querySelectorAll('a[href],button,input,select,textarea,summary,[tabindex]')].filter(el => !el.disabled && el.tabIndex >= 0 && el.offsetWidth + el.offsetHeight > 0);
      if (!items.length) return ev.preventDefault();
      const first = items[0], last = items[items.length - 1], at = document.activeElement;
      if (!panel.contains(at) || (ev.shiftKey && at === first)) { ev.preventDefault(); (ev.shiftKey ? last : first).focus(); }
      else if (!ev.shiftKey && at === last) { ev.preventDefault(); first.focus(); }
    });
  }
}

/* Dates pushed from the CRM (POST /api/crm/webhook) appear in [data-sched] slots. */
{
  const slots = document.querySelectorAll('[data-sched]');
  if (slots.length) fetch('/api/schedule').then(r => r.json()).then(d => {
    const s = (d && d.schedule) || {};
    slots.forEach(el => {
      const k = el.dataset.sched, v = s[k + '_' + el.dataset.lang] || s[k];
      if (v) { el.querySelector('span').textContent = v; el.hidden = false; }
    });
  }).catch(() => {});
}

/* scroll reveal */
(function(){if(!("IntersectionObserver" in window))return;var els=document.querySelectorAll("main section h2, .tile, .sw, .flow li, .gift-row, .guide-grid, .tier, .card");
var io=new IntersectionObserver(function(es){es.forEach(function(x){if(x.isIntersecting){x.target.classList.add("in");io.unobserve(x.target)}})},{rootMargin:"0px 0px -8% 0px"});
els.forEach(function(el){if(el.getBoundingClientRect().top>innerHeight){el.classList.add("rv");io.observe(el)}})})();

/* scroll story: swap the sticky picture as each step enters */
(function(){var st=document.querySelector(".story");if(!st||!("IntersectionObserver" in window))return;
var steps=[].slice.call(st.querySelectorAll(".sstep")),imgs=st.querySelectorAll(".sframe img"),bar=st.querySelector(".sbar i");
function show(i){steps.forEach(function(s,j){s.classList.toggle("on",j===i)});var k=steps[i].getAttribute("data-k");
[].forEach.call(imgs,function(im){im.classList.toggle("on",im.getAttribute("data-k")===k)});if(bar)bar.style.width=((i+1)/steps.length*100)+"%"}
var io=new IntersectionObserver(function(es){es.forEach(function(x){if(x.isIntersecting)show(steps.indexOf(x.target))})},{rootMargin:"-45% 0px -45% 0px"});
steps.forEach(function(s){io.observe(s)});show(0)})();
/* phone booking bar: shows once the hero's own buttons scroll away; hides at the page's booking box, the check-in form and the footer */
{
  const bar = document.querySelector('.stick'), hero = document.querySelector('.hero .actions');
  if (bar && hero && 'IntersectionObserver' in window) {
    const seen = new Set();
    const io = new IntersectionObserver(es => {
      es.forEach(en => { if (en.isIntersecting) seen.add(en.target); else seen.delete(en.target); });
      bar.hidden = seen.size > 0; document.body.classList.toggle('has-stick', !bar.hidden);
      document.body.classList.toggle('hero-in', seen.has(hero)); // phones: the round chat button waits until the first buttons have scrolled away
    });
    [hero, document.getElementById('book'), document.querySelector('.cform'), document.querySelector('.foot')].filter(Boolean).forEach(el => io.observe(el));
  }
}

/* testimonial videos: our play button first, the browser's controls after the tap */
document.querySelectorAll('.tvframe').forEach(fr => {
  const v = fr.querySelector('video'), b = fr.querySelector('.tvplay'); if (!v || !b) return;
  v.controls = false; b.hidden = false;
  b.addEventListener('click', () => { b.hidden = true; fr.classList.add('playing'); v.controls = true; v.play().catch(() => {}); });
});

/* health check-in: steps, checks, send to /api/checkin */
{
  const f = document.querySelector('.cform');
  if (f) {
    const steps = [...f.querySelectorAll('.cstep')], n = steps.length, err = f.querySelector('.err');
    const back = f.querySelector('.cback'), next = f.querySelector('.cnext'), send = f.querySelector('.csend'), end = f.querySelector('.cend');
    let i = 0;
    const say = m => { err.textContent = m || ''; err.hidden = !m; };
    const show = () => {
      steps.forEach((st, j) => { st.hidden = j !== i; });
      back.hidden = i === 0; next.hidden = i === n - 1; send.hidden = end.hidden = i !== n - 1;
      f.querySelector('.cprog b').textContent = i + 1; f.querySelector('.cbar i').style.width = ((i + 1) / n * 100) + '%';
      say(''); f.scrollIntoView({ block: 'start' });
    };
    fhwHeard().then(H => {
      if (!H || f.querySelector('[name=heard]')) return;
      const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
      const box = document.createElement('div');
      box.innerHTML = `<fieldset class="fq" data-kind="one"><legend>${esc(H.q)}</legend><div class="chips">${H.opts.map(([v, l]) => `<label class="chip"><input type="radio" name="heard" value="${esc(v)}"><span>${esc(l)}</span></label>`).join('')}</div></fieldset><label class="fq ftext"><span>${esc(H.detail)}</span><input name="heardDetail" type="text" maxlength="80" autocomplete="off"></label>`;
      const last = steps[steps.length - 1];
      [...box.children].forEach(n => last.appendChild(n));
    });
    next.addEventListener('click', () => { if (i === 0 && !f.querySelector('[name=ageBand]:checked')) return say(f.dataset.eAge); i++; show(); });
    back.addEventListener('click', () => { i--; show(); });
    f.addEventListener('submit', ev => {
      ev.preventDefault();
      const d = { consentCare: f.consentCare.checked, consentResearch: f.consentResearch.checked, website: f.website.value, page: location.pathname };
      f.querySelectorAll('fieldset.fq').forEach(fs => {
        const k = fs.querySelector('input').name, on = [...fs.querySelectorAll('input:checked')].map(x => x.value);
        if (fs.dataset.kind === 'many') d[k] = on; else if (on[0]) d[k] = on[0];
      });
      f.querySelectorAll('.ftext input').forEach(x => { if (x.value.trim()) d[x.name] = x.value.trim(); });
      if (!d.name || !fhwPhone(d.phone)) return say(f.dataset.eContact);
      if (!d.consentCare) return say(f.dataset.eConsent);
      d.attr = fhwAttr();
      send.disabled = true;
      // A slow or broken connection must never leave Send stuck, or show her a programmer's error: after 30 seconds we stop waiting, and anything
      // that is not our own answer (a gateway page, a dropped connection) gets the plain message (window.fhwFormTiming.giveUp lets a test shorten the wait).
      const giveUp = (window.fhwFormTiming && window.fhwFormTiming.giveUp) || 30000;
      const ctl = window.AbortController ? new AbortController() : null, timer = setTimeout(() => { if (ctl) ctl.abort(); }, giveUp);
      const stop = m => { clearTimeout(timer); send.disabled = false; say(m || f.dataset.eSend); };
      fetch('/api/checkin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(d), signal: ctl ? ctl.signal : undefined })
        .then(r => r.json().catch(() => null))
        .then(r => {
          if (!r || !r.ok) return stop(r && r.error);
          clearTimeout(timer);
          const done = document.querySelector('.cdone'); f.hidden = true; done.hidden = false;
          if (r.onSugarMedicine) done.querySelector('.csafe').hidden = false;
          if (window.fhwTrack) fhwTrack('Lead', { content_name: 'checkin' }); // never the answers
          done.scrollIntoView({ block: 'start' });
        }).catch(() => stop());
    });
  }
}

/* dots under rows that swipe sideways on phones, so it is clear there is more to the right */
(function () {
  var rows = [].slice.call(document.querySelectorAll('.swipe,.scards,.rgrid,.qgrid,.tvgrid,.cards.c2,.cards.c3,.ladder'));
  var builders = rows.map(function (row) {
    var dots = null, raf = 0;
    function mark() {
      raf = 0; if (!dots) return;
      var kids = row.children, left = row.getBoundingClientRect().left, best = 0, gap = 1e9;
      for (var i = 0; i < kids.length; i++) { var d = Math.abs(kids[i].getBoundingClientRect().left - left); if (d < gap) { gap = d; best = i; } }
      if (row.scrollLeft + row.clientWidth >= row.scrollWidth - 4) best = kids.length - 1;
      for (var k = 0; k < dots.children.length; k++) dots.children[k].className = k === best ? 'on' : '';
    }
    function build() {
      var n = row.children.length, scrolls = row.scrollWidth > row.clientWidth + 8;
      if (!scrolls || n < 2 || n > 12) { if (dots) { dots.remove(); dots = null; } return; }
      if (!dots || dots.children.length !== n) {
        if (dots) dots.remove();
        dots = document.createElement('div'); dots.className = 'dots'; dots.setAttribute('aria-hidden', 'true');
        for (var i = 0; i < n; i++) dots.appendChild(document.createElement('i'));
        row.insertAdjacentElement('afterend', dots);
      }
      mark();
    }
    row.addEventListener('scroll', function () { if (!raf) raf = requestAnimationFrame(mark); }, { passive: true });
    build();
    return build;
  });
  var again = function () { builders.forEach(function (b) { b(); }); };
  window.addEventListener('resize', again);
  window.addEventListener('load', again);
  document.addEventListener('toggle', again, true);
})();

/* prices behind a tap: one tap shows every price on the page, remembered for the visit. After that the chips are plain text for screen readers too. */
(function(){var B=document.body;
function open(track){B.classList.add("prices");[].forEach.call(document.querySelectorAll(".pz"),function(p){p.removeAttribute("aria-label");p.removeAttribute("role");p.removeAttribute("tabindex")});
if(track&&window.fhwTrack)fhwTrack("PriceReveal",{})}
try{if(sessionStorage.getItem("fhwPrices"))open(false)}catch(e){}
function show(ev){var p=ev.target.closest&&ev.target.closest(".pz");if(!p||B.classList.contains("prices"))return;
if(ev.type==="keydown"&&ev.key!=="Enter"&&ev.key!==" ")return;ev.preventDefault();ev.stopPropagation();open(true);try{sessionStorage.setItem("fhwPrices","1")}catch(e){}}
document.addEventListener("click",show,true);document.addEventListener("keydown",show,true)})();
