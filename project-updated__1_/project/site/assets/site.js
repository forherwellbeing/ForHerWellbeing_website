/* For Her Wellbeing site script: config, nav, consent, Meta Pixel + GA4, conversion events, lead form, batches. */
const FHW = {
  WHATSAPP: '918008383699',          // change here only when the new number goes live
  META_PIXEL_ID: '3728312173978097', // confirm this is the 4HerWellbeing dataset
  GA4_ID: 'G-1SNV602017',
  CAPI_ENDPOINT: '',                 // set to '/api/meta-event' once the Vercel function from tracking-install.md is deployed
  FORM_ENDPOINT: '',                 // optional: Formspree or /api/lead URL. Empty = enquiries go by WhatsApp only.
  DEBUG: /[?&]fhw_debug=1/.test(location.search)
};

/* ---------- nav ---------- */
document.addEventListener('DOMContentLoaded', () => {
  const b = document.querySelector('.burger'), n = document.querySelector('.nav');
  if (b && n) b.addEventListener('click', () => { const o = n.classList.toggle('open'); b.setAttribute('aria-expanded', o); });
  document.querySelectorAll('[data-year]').forEach(e => e.textContent = new Date().getFullYear());
  document.querySelectorAll('[data-wa]').forEach(a => {
    a.href = 'https://wa.me/' + FHW.WHATSAPP + '?text=' + encodeURIComponent(a.dataset.wa || 'Hi, I would like to know more about For Her Wellbeing.');
    a.target = '_blank'; a.rel = 'noopener';
  });
});

/* ---------- consent + analytics ---------- */
let _loaded = false;
const consented = () => localStorage.getItem('fhw_cookie') === 'accepted';
function loadAnalytics() {
  if (_loaded || !consented()) return; _loaded = true;
  if (FHW.GA4_ID) {
    const s = document.createElement('script'); s.async = true; s.src = 'https://www.googletagmanager.com/gtag/js?id=' + FHW.GA4_ID; document.head.appendChild(s);
    window.dataLayer = window.dataLayer || []; window.gtag = function(){ dataLayer.push(arguments); };
    gtag('js', new Date()); gtag('config', FHW.GA4_ID, FHW.DEBUG ? { debug_mode: true } : {});
  }
  if (FHW.META_PIXEL_ID) {
    !function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};
    if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;
    s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');
    fbq('init', FHW.META_PIXEL_ID); fbq('track', 'PageView');
  }
  pageEvents();
}
function showCookie() {
  if (localStorage.getItem('fhw_cookie') || /[?&]fhw_preview=1/.test(location.search)) return; // preview screenshots only
  const d = document.createElement('div'); d.id = 'fhw-cookie'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-label', 'Privacy choice');
  d.innerHTML = '<div class="wrap"><p><strong>Your privacy choice.</strong> We use essential storage to run this site. With your OK, we also use Google Analytics and the Meta Pixel to understand visits and measure our ads. We never sell your data. <a href="privacy-policy.html">Privacy Policy</a></p>' +
    '<div class="btns"><button class="no" type="button">Essential only</button><button class="yes" type="button">Accept analytics</button></div></div>';
  document.body.appendChild(d); document.body.classList.add('has-cookie');
  const close = v => { localStorage.setItem('fhw_cookie', v); d.remove(); document.body.classList.remove('has-cookie'); if (v === 'accepted') loadAnalytics(); };
  d.querySelector('.yes').onclick = () => close('accepted');
  d.querySelector('.no').onclick = () => close('essential');
}
window.fhwCookieSettings = () => { localStorage.removeItem('fhw_cookie'); location.reload(); return false; };

/* ---------- events (no health data ever sent) ---------- */
const GA_NAMES = { Lead: 'generate_lead', InitiateCheckout: 'begin_checkout', ViewContent: 'view_item', Contact: 'contact' };
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(16).slice(2));
const cookie = n => (document.cookie.match('(?:^|; )' + n + '=([^;]*)') || [])[1] || '';
window.fhwTrack = function (name, params, opts) {
  params = params || {}; opts = opts || {};
  const eventID = opts.eventID || uid();
  if (window.fbq) fbq('track', name, params, { eventID });
  if (window.gtag) gtag('event', GA_NAMES[name] || name, params);
  if (FHW.CAPI_ENDPOINT && (consented() || opts.adsConsent)) {
    const body = JSON.stringify({ event_name: name, event_id: eventID, event_source_url: location.origin + location.pathname,
      custom_data: params, user: opts.user || {}, fbp: cookie('_fbp'), fbc: cookie('_fbc') });
    try { navigator.sendBeacon(FHW.CAPI_ENDPOINT, new Blob([body], { type: 'application/json' })); } catch (e) {}
  }
  if (FHW.DEBUG) console.log('[fhwTrack]', name, params, eventID);
  return eventID;
};
document.addEventListener('click', e => {
  const a = e.target.closest && e.target.closest('a[href]'); if (!a) return;
  const h = a.getAttribute('href') || '';
  if (/wa\.me\//.test(h)) fhwTrack('Lead', { content_name: 'whatsapp_click' });
  else if (/(^|\/)contact\.html/.test(h)) fhwTrack('InitiateCheckout', { value: 1000, currency: 'INR', num_items: 1 });
}, true);
function pageEvents() {
  if (document.body.dataset.page === 'workshops')
    fhwTrack('ViewContent', { content_type: 'product', content_ids: ['workshop-3m'], value: 15000, currency: 'INR' });
}

/* ---------- workshop enquiry form ---------- */
document.addEventListener('submit', e => {
  const f = e.target; if (f.id !== 'enquiry-form') return;
  e.preventDefault();
  const v = n => (f.elements[n] ? f.elements[n].value.trim() : '');
  const adsConsent = !!(f.elements.ads_consent && f.elements.ads_consent.checked);
  fhwTrack('Lead', { content_name: 'workshop_enquiry' }, { adsConsent, user: { phone: v('phone'), first_name: v('name').split(' ')[0] } });
  if (FHW.FORM_ENDPOINT) {  // fire and forget, so the WhatsApp window below still opens on the click
    fetch(FHW.FORM_ENDPOINT, { method: 'POST', headers: { Accept: 'application/json' }, body: new FormData(f), keepalive: true }).catch(() => {});
  }
  const msg = 'Hi, I would like to join a 3-month workshop.\n\nName: ' + v('name') + '\nWhatsApp: ' + v('phone') +
    '\nCity/country: ' + v('city') + '\nInterested in: ' + v('track') + '\nLanguage: ' + v('lang') + (v('note') ? '\nNote: ' + v('note') : '');
  const url = 'https://wa.me/' + FHW.WHATSAPP + '?text=' + encodeURIComponent(msg);
  document.getElementById('form-ok').style.display = 'block';
  const link = document.getElementById('form-ok-link'); if (link) link.href = url;
  window.open(url, '_blank', 'noopener');
});

/* ---------- batches (auto-hide on start date, real seat counts only) ---------- */
const FHW_BATCHES = [
  // start/end YYYY-MM-DD, India time. seatsTaken: real paid enrolments or null. Dates approved 2 Dec 2026.
  { name: 'PCOS & PMOS Workshop', track: 'pcos', start: '2027-01-11', end: '2027-04-11', seatsTotal: 20, seatsTaken: null },
  { name: 'Weight & Metabolism Workshop', track: 'weight', start: '2027-01-18', end: '2027-04-18', seatsTotal: 20, seatsTaken: null },
  { name: 'Fertility Nutrition Workshop', track: 'fertility', start: '2027-02-01', end: '2027-05-01', seatsTotal: 20, seatsTaken: null },
  { name: 'Midlife & Perimenopause Workshop', track: 'midlife', start: '2027-02-08', end: '2027-05-08', seatsTotal: 20, seatsTaken: null }
];
function renderBatches() {
  const list = document.getElementById('fhw-batch-list'); if (!list) return;
  const max = +list.dataset.max || 4;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const isDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
  const fmt = (d, o) => new Date(d + 'T00:00:00+05:30').toLocaleDateString('en-IN', Object.assign({ timeZone: 'Asia/Kolkata' }, o));
  const up = FHW_BATCHES.filter(b => isDate(b.start) && b.start > today).sort((a, b) => a.start.localeCompare(b.start)).slice(0, max);
  if (!up.length) { const e = document.getElementById('fhw-batch-empty'); if (e) e.hidden = false; return; }
  up.forEach(b => {
    let seats = 'Up to ' + b.seatsTotal + ' women', full = false;
    if (typeof b.seatsTaken === 'number') { const left = Math.max(0, b.seatsTotal - b.seatsTaken); full = !left; seats = full ? 'Batch full · join the waitlist' : left + ' of ' + b.seatsTotal + ' seats left'; }
    const c = document.createElement('div'); c.className = 'fhw-batch-card';
    c.innerHTML = '<div class="fhw-batch-month">' + fmt(b.start, { month: 'long', year: 'numeric' }) + '</div><div class="fhw-batch-name"></div>' +
      '<div class="fhw-batch-meta">Starts ' + fmt(b.start, { day: 'numeric', month: 'short' }) + ' · Ends ' + fmt(b.end, { day: 'numeric', month: 'short' }) + ' · 3 months</div>' +
      '<div class="fhw-batch-seats">' + seats + '</div><a class="btn btn-plum" href="workshops.html#enquire">' + (full ? 'Join the waitlist' : 'Enquire now') + '</a>';
    c.querySelector('.fhw-batch-name').textContent = b.name; list.appendChild(c);
  });
}

document.addEventListener('DOMContentLoaded', () => { renderBatches(); showCookie(); loadAnalytics(); });
