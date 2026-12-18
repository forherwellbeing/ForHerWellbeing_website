/* For Her Wellbeing: privacy choice banner + Google Analytics 4 + Meta Pixel + Microsoft Clarity + conversion events.
   Nothing loads until the visitor chooses "OK to analytics". No health details are ever sent.
   A "Privacy choices" link in the footer of every page (a[data-fhw-choices]) brings the choice box back, so a choice can be changed or withdrawn as easily as it
   was made. Without an OK, and after "Essential only", the Google Analytics and Meta cookies (_ga, _ga_*, _fbp, _fbc) are deleted, as Clarity's already were.
   The Meta Pixel never loads on pages about a health condition (PCOS, weight, fertility, the PCOS journey),
   so an ad platform cannot link a person to a condition.
   Microsoft Clarity (page-use recordings and heatmaps) is held to a stricter rule, because its terms for health
   sites forbid sensitive data: it loads ONLY on the short CLARITY_PAGE list of offer pages, never on a page about
   a condition, never on a page with a form, only for a visitor who said OK under the wording that names it
   (fhw_consent_v), and the Clarity project is set to Strict masking (all text hidden).
   >>> IDs live here only. <<< */
(function () {
  var CFG = {
    META_PIXEL_ID: '918392181930061',    // the company's own Meta pixel (automatic advanced matching is switched off in Events Manager)
    GA4_ID: 'G-EBB2FHVPTY',              // FHW Google Analytics 4 property (forherwellbeing.com)
    CLARITY_ID: 'zsqpz9ap9h',            // Microsoft Clarity project "For Her Wellbeing", Strict masking (14 Dec 2026)
    DEBUG: /[?&]fhw_debug=1/.test(location.search)
  };
  var TE = location.pathname.indexOf('/te/') === 0 || document.documentElement.lang === 'te';
  var page = (location.pathname.replace(/\/+$/, '').split('/').pop() || 'index').replace(/\.html$/, '');
  var CONDITION_PAGE = /^(pcos|weight|lower-weight|fertility|journey)$/.test(page);
  // Clarity runs only on these pages (English and Telugu alike). Adding a page here is a privacy decision.
  var slug = location.pathname.replace(/^\/te(\/|$)/, '/').replace(/\/+$/, '').split('/').pop().replace(/\.html$/, '') || 'index';
  var CLARITY_PAGE = /^(index|programme|review|masterclass|about|abroad|root-plate|videos)$/.test(slug);
  var loaded = false;
  function consented() { try { return localStorage.getItem('fhw_cookie') === 'accepted'; } catch (e) { return false; } }
  // Clarity was added on 14 Dec 2026. A visitor who said OK before then never saw it named, so their old
  // "accepted" does not cover it: Clarity needs the OK given under the new wording (stored as fhw_consent_v).
  var CLARITY_CONSENT = 'clarity-2026-12-14';
  function clarityConsented() { try { return consented() && localStorage.getItem('fhw_consent_v') === CLARITY_CONSENT; } catch (e) { return false; } }
  // Without consent (or after it is withdrawn) Clarity must leave nothing behind on this site.
  function clearClarityCookies() {
    var host = location.hostname, bare = host.replace(/^www\./, '');
    ['_clck', '_clsk'].forEach(function (n) {
      [host, '.' + bare, ''].forEach(function (d) {
        document.cookie = n + '=; Max-Age=0; path=/' + (d ? '; domain=' + d : '');
      });
    });
  }
  // The same for Google Analytics and the Meta Pixel. Their cookies are set on our own address after an OK; without an OK (a choice that was withdrawn, or none yet)
  // they are deleted too. Names: _ga, _ga_<measurement id> (and the old _gid, _gat), _fbp, _fbc. Added 18 Dec 2026 with the "Privacy choices" link.
  var ANALYTICS_COOKIE = /^(_ga(_.+)?|_gid|_gat(_.+)?|_fbp|_fbc)$/;
  function clearAnalyticsCookies() {
    var host = location.hostname, bare = host.replace(/^www\./, '');
    document.cookie.split(';').forEach(function (c) {
      var n = c.split('=')[0].replace(/^\s+/, '');
      if (!ANALYTICS_COOKIE.test(n)) return;
      [host, '.' + host, bare, '.' + bare, ''].forEach(function (d) {
        document.cookie = n + '=; Max-Age=0; path=/' + (d ? '; domain=' + d : '');
      });
    });
  }

  function load() {
    if (loaded || !consented()) return; loaded = true;
    if (CFG.GA4_ID) {
      var g = document.createElement('script'); g.async = true;
      g.src = 'https://www.googletagmanager.com/gtag/js?id=' + CFG.GA4_ID; document.head.appendChild(g);
      window.dataLayer = window.dataLayer || []; window.gtag = function () { dataLayer.push(arguments); };
      gtag('js', new Date()); gtag('config', CFG.GA4_ID, CFG.DEBUG ? { debug_mode: true } : {});
    }
    if (CFG.META_PIXEL_ID && !CONDITION_PAGE) {
      !function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};
      if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;
      s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');
      fbq('init', CFG.META_PIXEL_ID); fbq('track', 'PageView');
    }
    if (CFG.CLARITY_ID && CLARITY_PAGE && clarityConsented()) {
      (function (c, l, a, r, i, t, y) {
        c[a] = c[a] || function () { (c[a].q = c[a].q || []).push(arguments); };
        t = l.createElement(r); t.async = 1; t.src = 'https://www.clarity.ms/tag/' + i;
        y = l.getElementsByTagName(r)[0]; y.parentNode.insertBefore(t, y);
      })(window, document, 'clarity', 'script', CFG.CLARITY_ID);
      // The visitor said OK to analytics, not to ads: tell Clarity so, so it sets no ad cookie.
      window.clarity('consentv2', { ad_Storage: 'denied', analytics_Storage: 'granted' });
    }
    var offer = { review: 'root-plate-review', programme: 'root-cause-90', masterclass: 'masterclass' }[page];
    if (offer) fhwTrack('ViewContent', { content_type: 'product', content_ids: [offer] });
  }

  var GA = { Contact: 'contact', Lead: 'generate_lead', InitiateCheckout: 'begin_checkout', Purchase: 'purchase', ViewContent: 'view_item' };
  window.fhwTrack = function (name, params, opts) {
    params = params || {}; opts = opts || {};
    var id = opts.eventID || (window.crypto && crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random());
    if (window.fbq) fbq(GA[name] ? 'track' : 'trackCustom', name, params, { eventID: id });
    if (window.gtag) gtag('event', GA[name] || name, Object.assign({}, params, opts.ga || {}));
    if (CFG.DEBUG) console.log('[fhwTrack]', name, params, id);
    return id;
  };

  // WhatsApp clicks count as contacts. (Checkout starts and purchases are sent by checkout.js.)
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href]'); if (!a) return;
    if (/wa\.me\//.test(a.getAttribute('href') || '')) fhwTrack('Contact', { content_name: 'whatsapp_click' });
  }, true);

  function banner() {
    try { if (localStorage.getItem('fhw_cookie') || /[?&]fhw_preview=1/.test(location.search)) return; } catch (e) { return; }
    var css = '#fhw-cookie{position:fixed;left:0;right:0;bottom:0;z-index:120;background:#26101F;color:#EADFE3;border-top:1px solid rgba(201,164,92,.45);padding:12px 18px;font-size:.84rem;line-height:1.45}' +
      '#fhw-cookie .in{max-width:1100px;margin:0 auto;display:flex;gap:14px;align-items:center;justify-content:space-between;flex-wrap:wrap}' +
      '#fhw-cookie p{margin:0;flex:1 1 320px}#fhw-cookie a{color:#E2C98F}#fhw-cookie .b{display:flex;gap:10px}' +
      '#fhw-cookie button{font:inherit;font-weight:600;padding:10px 16px;min-height:44px;border-radius:999px;cursor:pointer;min-width:130px;border:1.5px solid #C9A45C;background:transparent;color:#fff}' +
      'body.fhw-has-cookie .ask,body.fhw-has-cookie .stick{display:none!important}' +
      '@media(max-width:600px){#fhw-cookie .b{width:100%}#fhw-cookie button{flex:1;min-width:0}}';
    var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    var d = document.createElement('div'); d.id = 'fhw-cookie'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-label', 'Privacy choice');
    d.innerHTML = TE
      ? '<div class=\"in\"><p><strong>మీ privacy, మీ choice.</strong> Site work అవ్వడానికి అవసరమైన storage వాడతాం. మీరు OK అంటే, visits, ads measure చేయడానికి Google Analytics, Meta Pixel కూడా వాడతాం. కొన్ని pages లో ఎక్కడ tap చేస్తున్నారో చూడటానికి Microsoft Clarity వాడతాం (screen మీద text అంతా hide అవుతుంది). Health details ఎప్పుడూ పంపం. <a href=\"/te/privacy-policy.html\">Privacy Policy</a></p>' +
        '<div class="b"><button class="n" type="button">అవసరమైనవి మాత్రమే</button><button class="y" type="button">Analytics OK</button></div></div>'
      : '<div class="in"><p><strong>Your privacy choice.</strong> We use essential storage to run this site. With your OK, we also use Google Analytics and the Meta Pixel to measure visits and ads. On a few pages we also use Microsoft Clarity to see where people tap (it hides all text on screen). No health details are ever sent. <a href="/privacy-policy.html">Privacy Policy</a></p>' +
        '<div class="b"><button class="n" type="button">Essential only</button><button class="y" type="button">OK to analytics</button></div></div>';
    document.body.appendChild(d); document.body.classList.add('fhw-has-cookie');
    function close(v) { try { localStorage.setItem('fhw_cookie', v); if (v === 'accepted') localStorage.setItem('fhw_consent_v', CLARITY_CONSENT); else localStorage.removeItem('fhw_consent_v'); } catch (e) {} d.remove(); document.body.classList.remove('fhw-has-cookie'); if (v === 'accepted') load(); else { clearClarityCookies(); clearAnalyticsCookies(); } }
    d.querySelector('.y').onclick = function () { close('accepted'); };
    d.querySelector('.n').onclick = function () { close('essential'); };
  }
  window.fhwCookieSettings = function () { try { localStorage.removeItem('fhw_cookie'); localStorage.removeItem('fhw_consent_v'); } catch (e) {} location.reload(); return false; };
  // The "Privacy choices" link in every footer. Without this script (or before it has run) it is a plain link to the privacy policy.
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[data-fhw-choices]'); if (!a) return;
    e.preventDefault(); window.fhwCookieSettings();
  });

  function init() { if (!clarityConsented()) clearClarityCookies(); if (!consented()) clearAnalyticsCookies(); banner(); load(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
