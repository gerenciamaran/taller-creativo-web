/* Academia Taller Creativo — píxel de Meta (Facebook e Instagram).
   · Solo carga el script de Meta si hay un ID de píxel puesto aquí abajo Y la persona aceptó las cookies.
   · No envía correos ni datos personales: solo el evento, los cursos (slug) y el valor.
   · Lo carga app.js en todas las páginas (excepto /admin). Mientras PIXEL_ID esté vacío no pasa nada. */
(function () {
  "use strict";

  // ID del píxel (solo números), del Administrador de eventos de Meta. Vacío = apagado.
  var PIXEL_ID = "1715860416848190";

  var queued = (window.tcTrack && window.tcTrack.q) || [];
  var noop = function () {};
  var off = !/^\d{8,20}$/.test(PIXEL_ID) || location.pathname.indexOf("/admin") === 0 || document.body.getAttribute("data-page") === "admin";
  if (off) { window.tcTrack = noop; return; }

  var KEY = "tc_consent";   // "granted" | "denied"
  function getConsent() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
  function setConsent(v) { try { localStorage.setItem(KEY, v); } catch (e) {} }
  // Si el navegador envía la señal «no me rastrees» (Global Privacy Control), se respeta sin preguntar.
  if (navigator.globalPrivacyControl === true) setConsent("denied");

  var loaded = false;
  function loadMeta() {
    if (loaded) return; loaded = true;
    /* eslint-disable */
    !function (f, b, e, v, n, t, s) { if (f.fbq) return; n = f.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); }; if (!f._fbq) f._fbq = n; n.push = n; n.loaded = !0; n.version = "2.0"; n.queue = []; t = b.createElement(e); t.async = !0; t.src = v; s = b.getElementsByTagName(e)[0]; s.parentNode.insertBefore(t, s); }(window, document, "script", "https://connect.facebook.net/en_US/fbevents.js");
    /* eslint-enable */
    window.fbq("init", PIXEL_ID);
  }

  function track(name, params, eventId) {
    if (getConsent() !== "granted") return;
    loadMeta();
    if (eventId) window.fbq("track", name, params || {}, { eventID: eventId });
    else window.fbq("track", name, params || {});
  }
  window.tcTrack = track;

  // ---- eventos de página ----
  function pageEvents() {
    track("PageView");
    // Eventos que quedaron pendientes de la página anterior (por ejemplo, el registro justo antes de redirigir).
    try {
      var pend = sessionStorage.getItem("tc_px_pending");
      if (pend) { sessionStorage.removeItem("tc_px_pending"); track(pend); }
    } catch (e) {}
    // Página de un curso: /guias/<slug>
    var m = location.pathname.match(/^\/guias\/([a-z0-9-]+)\/?$/);
    if (m && window.TC && TC.ready) {
      TC.ready.then(function () {
        var c = TC.course(m[1]); if (!c) return;
        track("ViewContent", { content_ids: [m[1]], content_type: "product", content_name: c.title, value: TC.price([m[1]], "cop").total, currency: "COP" });
      });
    }
  }

  // ---- aviso de cookies ----
  function banner() {
    if (document.getElementById("tc-consent")) return;
    var d = document.createElement("div");
    d.id = "tc-consent"; d.className = "tc-consent"; d.setAttribute("role", "dialog"); d.setAttribute("aria-label", "Cookies");
    d.innerHTML = "<p>Usamos cookies de Meta (Facebook e Instagram) para medir si nuestros anuncios funcionan y mostrártelos a quien le interesen. Tú decides: puedes aceptarlas o rechazarlas, y cambiar de opinión cuando quieras desde el pie de página. <a href=\"/privacidad\">Política de privacidad</a>.</p>" +
      '<div class="tc-consent-b"><button type="button" class="btn btn-sm" data-c="granted">Aceptar</button><button type="button" class="btn btn-sm btn-ghost" data-c="denied">Rechazar</button></div>';
    d.addEventListener("click", function (e) {
      var b = e.target.closest("button[data-c]"); if (!b) return;
      setConsent(b.getAttribute("data-c"));
      d.remove();
      if (b.getAttribute("data-c") === "granted") pageEvents();
    });
    document.body.appendChild(d);
  }
  function footerLink() {
    var f = document.querySelector(".foot-in"); if (!f || f.querySelector(".tc-cookie-link")) return;
    var b = document.createElement("button");
    b.type = "button"; b.className = "tc-cookie-link"; b.textContent = "Preferencias de cookies";
    b.addEventListener("click", function () { setConsent(""); banner(); });
    f.appendChild(b);
  }

  function start() {
    footerLink();
    var c = getConsent();
    if (c === "granted") {
      pageEvents();
      // Eventos que app.js alcanzó a pedir antes de que este archivo cargara.
      queued.forEach(function (a) { track.apply(null, a); });
    } else if (c !== "denied") banner();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
