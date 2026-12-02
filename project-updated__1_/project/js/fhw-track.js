/* ForHerWellbeing: privacy choice banner + Meta Pixel + GA4 + conversion events.
   Nothing loads until the visitor clicks "Accept analytics". No health details are ever sent.
   >>> IDs live here only. <<< */
(function () {
  var CFG = {
    META_PIXEL_ID: '3728312173978097',   // 4HerWellbeing Meta dataset (confirm in Events Manager)
    GA4_ID: 'G-1SNV602017',              // FHW Google Analytics 4 property
    DEBUG: /[?&]fhw_debug=1/.test(location.search)
  };
  var loaded = false;
  function consented() { try { return localStorage.getItem('fhw_cookie') === 'accepted'; } catch (e) { return false; } }

  function load() {
    if (loaded || !consented()) return; loaded = true;
    if (CFG.GA4_ID) {
      var g = document.createElement('script'); g.async = true;
      g.src = 'https://www.googletagmanager.com/gtag/js?id=' + CFG.GA4_ID; document.head.appendChild(g);
      window.dataLayer = window.dataLayer || []; window.gtag = function () { dataLayer.push(arguments); };
      gtag('js', new Date()); gtag('config', CFG.GA4_ID, CFG.DEBUG ? { debug_mode: true } : {});
    }
    if (CFG.META_PIXEL_ID) {
      !function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};
      if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;
      s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');
      fbq('init', CFG.META_PIXEL_ID); fbq('track', 'PageView');
    }
    if (/programs(\.html)?$/.test(location.pathname)) fhwTrack('ViewContent', { content_type: 'product', content_ids: ['programs'] });
  }

  var GA = { Contact: 'contact', Lead: 'generate_lead', InitiateCheckout: 'begin_checkout', Purchase: 'purchase', ViewContent: 'view_item' };
  window.fhwTrack = function (name, params, opts) {
    params = params || {}; opts = opts || {};
    var id = opts.eventID || (window.crypto && crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random());
    if (window.fbq) fbq('track', name, params, { eventID: id });
    if (window.gtag) gtag('event', GA[name] || name, Object.assign({}, params, opts.ga || {}));
    if (CFG.DEBUG) console.log('[fhwTrack]', name, params, id);
    return id;
  };

  // WhatsApp clicks count as leads; "Book Discovery Call" links count as checkout starts.
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href]'); if (!a) return;
    var h = a.getAttribute('href') || '';
    if (/wa\.me\//.test(h)) fhwTrack('Contact', { content_name: 'whatsapp_click' });
    else if (/(^|\/)contact(\.html)?([?#].*)?$/.test(h)) fhwTrack('InitiateCheckout', { value: 1000, currency: 'INR', content_ids: ['discovery-call'] });
  }, true);

  function banner() {
    try { if (localStorage.getItem('fhw_cookie') || /[?&]fhw_preview=1/.test(location.search)) return; } catch (e) { return; }
    var css = '#fhw-cookie{position:fixed;left:0;right:0;bottom:0;z-index:120;background:#26101F;color:#EADFE3;border-top:1px solid rgba(201,164,92,.45);padding:16px 24px;font-size:.9rem;line-height:1.5}' +
      '#fhw-cookie .in{max-width:1100px;margin:0 auto;display:flex;gap:18px;align-items:center;justify-content:space-between;flex-wrap:wrap}' +
      '#fhw-cookie a{color:#E2C98F}#fhw-cookie .b{display:flex;gap:10px}' +
      '#fhw-cookie button{font:inherit;font-weight:600;padding:10px 18px;border-radius:999px;cursor:pointer;min-width:140px;border:1px solid #C9A45C}' +
      '#fhw-cookie .y{background:#C9A45C;color:#26101F}#fhw-cookie .n{background:transparent;color:#fff}' +
      'body.fhw-has-cookie .social-float{bottom:120px!important}' +
      '@media(max-width:600px){#fhw-cookie .b{width:100%}#fhw-cookie button{flex:1;min-width:0}body.fhw-has-cookie .social-float{bottom:170px!important}}';
    var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    var d = document.createElement('div'); d.id = 'fhw-cookie'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-label', 'Privacy choice');
    d.innerHTML = '<div class="in"><p><strong>Your privacy choice.</strong> We use essential storage to run this site. With your OK, we also use Google Analytics and the Meta Pixel to understand visits and measure our ads. We never sell your data. <a href="privacy-policy.html">Privacy Policy</a></p>' +
      '<div class="b"><button class="n" type="button">Essential only</button><button class="y" type="button">Accept analytics</button></div></div>';
    document.body.appendChild(d); document.body.classList.add('fhw-has-cookie');
    function close(v) { try { localStorage.setItem('fhw_cookie', v); } catch (e) {} d.remove(); document.body.classList.remove('fhw-has-cookie'); if (v === 'accepted') load(); }
    d.querySelector('.y').onclick = function () { close('accepted'); };
    d.querySelector('.n').onclick = function () { close('essential'); };
  }
  window.fhwCookieSettings = function () { try { localStorage.removeItem('fhw_cookie'); } catch (e) {} location.reload(); return false; };

  function init() { banner(); load(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
