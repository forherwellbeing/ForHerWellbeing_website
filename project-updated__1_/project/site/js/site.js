/* For Her Wellbeing: menu, videos in view, share copy. No tracking here (fhw-track.js does that after consent). */
{
  const menu = document.querySelector('.menu'), nav = document.getElementById('nav');
  if (menu && nav) menu.addEventListener('click', () => {
    const open = nav.classList.toggle('open');
    menu.setAttribute('aria-expanded', open);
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
    const WA = 'https://wa.me/918008383699?text=';
    let me = null;
    try { me = JSON.parse(localStorage.getItem('fhwIntake') || 'null'); } catch (_) {}
    const opts = a => a.map((x, i) => `<option value="${i}">${esc(x)}</option>`).join('');
    const summary = () => `Hi, I am ${me.name} (${me.city || '-'}, ${B.ages[me.age]}). Concern: ${B.concerns[me.concern]}. Language: ${B.langs[me.lang]}. My question: `;
    function form() {
      body.innerHTML = `<h2 id="botT">${esc(B.title)}</h2><p class="small">${esc(B.sub)}</p>
<form class="botf" novalidate>
<label>${esc(B.name)}<input name="name" autocomplete="name" required></label>
<label>${esc(B.phone)}<input name="phone" type="tel" inputmode="numeric" autocomplete="tel" required></label>
<div class="row"><label>${esc(B.age)}<select name="age">${opts(B.ages)}</select></label><label>${esc(B.city)}<input name="city" autocomplete="address-level2"></label></div>
<label>${esc(B.concern)}<select name="concern">${opts(B.concerns)}</select></label>
<label>${esc(B.lang)}<select name="lang">${opts(B.langs)}</select></label>
<input name="website" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">
<label class="chk"><input type="checkbox" name="consent"> <span>${esc(B.consent)} <a href="${esc(B.privacy)}">↗</a></span></label>
<p class="err" role="alert" hidden>${esc(B.err)}</p><button class="btn" type="submit">${esc(B.go)}</button></form>`;
      body.querySelector('form').addEventListener('submit', ev => {
        ev.preventDefault();
        const f = ev.target, phone = f.phone.value.replace(/\D/g, '').slice(-10);
        if (!f.name.value.trim() || phone.length !== 10 || !f.consent.checked) { f.querySelector('.err').hidden = false; return; }
        if (f.website.value) return;
        me = { name: f.name.value.trim().slice(0, 80), phone, age: +f.age.value, city: f.city.value.trim().slice(0, 60), concern: +f.concern.value, lang: +f.lang.value };
        try { localStorage.setItem('fhwIntake', JSON.stringify(me)); } catch (_) {}
        const q = new URLSearchParams(location.search);
        fetch('/api/intake', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...me, ageBand: B.ages[me.age], concernText: B.concerns[me.concern], language: B.langs[me.lang], consent: true, page: location.pathname,
            utm: { source: q.get('utm_source'), medium: q.get('utm_medium'), campaign: q.get('utm_campaign') } }) }).catch(() => {});
        if (window.fhwTrack) fhwTrack('Lead', { content_name: 'intake' }); // never send the health concern to ad platforms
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
    panel.querySelector('.botx').addEventListener('click', close);
    panel.addEventListener('click', ev => { if (ev.target === panel) close(); });
    addEventListener('keydown', ev => { if (ev.key === 'Escape' && !panel.hidden) close(); });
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
/* prices behind a tap: one tap shows every price on the page, remembered for the visit */
(function(){var B=document.body;try{if(sessionStorage.getItem("fhwPrices"))B.classList.add("prices")}catch(e){}
function show(ev){var p=ev.target.closest&&ev.target.closest(".pz");if(!p||B.classList.contains("prices"))return;
if(ev.type==="keydown"&&ev.key!=="Enter"&&ev.key!==" ")return;ev.preventDefault();ev.stopPropagation();B.classList.add("prices");try{sessionStorage.setItem("fhwPrices","1")}catch(e){}}
document.addEventListener("click",show,true);document.addEventListener("keydown",show,true)})();
