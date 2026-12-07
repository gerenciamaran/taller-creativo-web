/* Academia Taller Creativo — tienda: moneda, carrito y pagos.
   Todo lo que se configura está en el bloque CONFIG. */
// Píxel de Meta (js/pixel.js): se carga en todas las páginas; no hace nada mientras no tenga ID ni consentimiento.
(function () {
  if (window.tcTrack) return;
  var q = []; window.tcTrack = function () { q.push(arguments); }; window.tcTrack.q = q;
  var s = document.createElement("script"); s.src = "/js/pixel.js"; s.async = true; document.head.appendChild(s);
})();

(function () {
  "use strict";

  // ===================== CONFIG ============================================
  var CONFIG = {
    // WhatsApp de la Academia (código de país, sin signos).
    whatsapp: "573102454446",

    // Enlaces de pago por producto. Un producto sin enlace no muestra botón
    // de esa pasarela; siempre queda disponible "Pedir por WhatsApp".
    //   gumroad → cobra en dólares (US$)     hotmart → cobra en pesos (COP)
    //   wompi   → cobra en pesos (PSE, Nequi, tarjeta)
    links: {
      gumroad: { dibujo: "", pintura: "", jabones: "", velas: "", "dibujo-pintura": "", "jabones-velas": "", "paquete-completo": "" },
      hotmart: { dibujo: "", pintura: "", jabones: "", velas: "", "dibujo-pintura": "", "jabones-velas": "", "paquete-completo": "" },
      wompi:   { dibujo: "", pintura: "", jabones: "", velas: "", "dibujo-pintura": "", "jabones-velas": "", "paquete-completo": "" }
    }
  };
  // ==========================================================================

  // Los cursos, los precios y los paquetes salen del catálogo en vivo (js/catalog.js, lo que se publica en /admin).
  var TC = window.TC || { courses: [], bundles: [], tiers: [], course: function () { return null; }, price: function () { return { total: 0, base: 0, saving: 0, bundle: null, sku: "" }; }, money: function (n) { return String(n); }, unit: function () { return 0; }, nextTier: function () { return null; }, renderAll: function () {} };
  function titleOf(k) { var c = TC.course(k); return c ? c.title : k; }
  function exists(k) { return !!TC.course(k); }
  var PROVIDERS = [
    { id: "gumroad", label: "Pagar con tarjeta", cur: "usd" },
    { id: "hotmart", label: "Pagar en pesos (Hotmart)", cur: "cop" },
    { id: "wompi",   label: "Pagar con PSE o Nequi", cur: "cop" }
  ];

  var currency = "cop";
  try {
    currency = Intl.DateTimeFormat().resolvedOptions().timeZone === "America/Bogota" ? "cop" : "usd";
    var savedCur = localStorage.getItem("tc_currency");
    if (savedCur === "usd" || savedCur === "cop") currency = savedCur;
  } catch (e) {}

  var cart = [];
  try {
    var raw = JSON.parse(localStorage.getItem("tc_cart") || "[]");
    cart = raw.filter(function (k, i) { return typeof k === "string" && raw.indexOf(k) === i; });
  } catch (e) {}

  function saveCart() { try { localStorage.setItem("tc_cart", JSON.stringify(cart)); } catch (e) {} }

  // ---------- pago en línea con Wompi (pesos) -------------------------------
  // El precio lo calcula y firma la base de datos (create_order); aquí solo se arma el enlace al checkout de Wompi.
  // Se muestra si el administrador lo dejó activo (checkout_enabled). En dólares se sigue pidiendo por WhatsApp.
  var SITE_ORIGIN = "https://tallercreativo.com.co";
  var checkout = { enabled: false, busy: false, invoice: false };
  var buyerEmail = "";
  try { buyerEmail = localStorage.getItem("tc_email") || ""; } catch (e) {}
  function validEmail(v) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v); }
  // Datos para la factura electrónica (solo si el administrador activó la facturación con Alegra).
  var buyer = { name: "", idt: "CC", idn: "" };
  try { var bsaved = JSON.parse(localStorage.getItem("tc_buyer") || "{}"); buyer.name = String(bsaved.name || ""); buyer.idt = String(bsaved.idt || "CC"); buyer.idn = String(bsaved.idn || ""); } catch (e) {}
  if (window.TC && TC.rpc) TC.rpc("checkout_enabled").then(function (r) { checkout.enabled = !!(r.ok && r.data === true); render(); });
  if (window.TC && TC.rpc) TC.rpc("invoicing_enabled").then(function (r) { checkout.invoice = !!(r.ok && r.data === true); render(); });

  function startCheckout(keys, input, note, btn) {
    var em = (input.value || "").trim().toLowerCase();
    if (!validEmail(em)) { note.textContent = "Escribe un correo válido: ahí recibirás el acceso a tus cursos."; note.className = "cart-note err"; input.focus(); return; }
    var params = { p_email: em, p_slugs: keys };
    if (checkout.invoice) {
      var nm = (buyer.name || "").replace(/\s+/g, " ").trim(), dn = (buyer.idn || "").replace(/[\s.\-]/g, "");
      if (nm.length < 3) { note.textContent = "Escribe tu nombre completo: así sale en la factura."; note.className = "cart-note err"; return; }
      if (buyer.idt === "PP" ? !/^[A-Za-z0-9]{5,20}$/.test(dn) : !/^[0-9]{5,12}$/.test(dn)) {
        note.textContent = buyer.idt === "PP" ? "Escribe el número de tu pasaporte." : "Escribe tu número de documento solo con números, sin puntos ni dígito de verificación.";
        note.className = "cart-note err"; return;
      }
      params.p_name = nm; params.p_id_type = buyer.idt; params.p_id_number = dn;
      try { localStorage.setItem("tc_buyer", JSON.stringify({ name: nm, idt: buyer.idt, idn: dn })); } catch (e) {}
    }
    // Solo si aceptó las cookies de Meta: se le avisa a la base para reportar su compra a Meta desde el servidor (API de conversiones).
    var metaOk = false;
    try { metaOk = localStorage.getItem("tc_consent") === "granted" && navigator.globalPrivacyControl !== true; } catch (e) {}
    if (metaOk) {
      var ck = function (n) { var m = document.cookie.match(new RegExp("(?:^|; )" + n + "=([^;]*)")); return m ? decodeURIComponent(m[1]) : null; };
      params.p_meta_consent = true;
      var fbpv = ck("_fbp"), fbcv = ck("_fbc");
      if (fbpv) params.p_fbp = fbpv;
      if (fbcv) params.p_fbc = fbcv;
    }
    buyerEmail = em;
    try { localStorage.setItem("tc_email", em); } catch (e) {}
    checkout.busy = true; btn.disabled = true; btn.textContent = "Preparando el pago…"; note.className = "cart-note";
    tcTrack("InitiateCheckout", { content_ids: keys, content_type: "product", num_items: keys.length, value: TC.price(keys, "cop").total, currency: "COP" });
    TC.rpc("create_order", params).then(function (r) {
      if (!r.ok || !r.data || !r.data.reference) throw new Error((r.data && r.data.message) || "No pudimos preparar el pago.");
      var d = r.data;
      try { localStorage.setItem("tc_last_order", JSON.stringify({ ref: d.reference, value: Number(d.amount_in_cents) / 100, currency: d.currency, ids: keys })); } catch (e) {}
      location.href = "https://checkout.wompi.co/p/?public-key=" + encodeURIComponent(d.public_key) + "&currency=" + encodeURIComponent(d.currency) +
        "&amount-in-cents=" + encodeURIComponent(d.amount_in_cents) + "&reference=" + encodeURIComponent(d.reference) +
        "&signature:integrity=" + encodeURIComponent(d.signature) + "&redirect-url=" + encodeURIComponent(SITE_ORIGIN + "/gracias?ref=" + d.reference) +
        "&customer-data:email=" + encodeURIComponent(em);
    }).catch(function (e) {
      checkout.busy = false; render();
      var n = drawer && drawer.querySelector(".cart-note");
      if (n) { n.textContent = e.message || "No pudimos preparar el pago. Pídelo por WhatsApp."; n.className = "cart-note err"; }
    });
  }

  function money(n, cur) { return TC.money(n, cur || currency); }
  function waLink(text) { return "https://wa.me/" + CONFIG.whatsapp + "?text=" + encodeURIComponent(text); }

  // ---------- precios del carrito ------------------------------------------
  function sortedKeys() { return cart.slice().sort(); }
  function priceOf(keys, cur) { return TC.price(keys, cur || currency); }
  function totalFor(n, keys, cur) { return n === 0 ? 0 : priceOf(keys, cur).total; }
  function hintFor(n, keys) {
    var r = priceOf(keys, currency);
    if (r.bundle) return "¡Paquete con descuento aplicado!";
    var next = TC.nextTier(n);
    if (next) {
      // «Suma otra guía y cada una te queda en $39.000»: precio por guía con el siguiente descuento.
      var add = next.min_qty - n, raw = (r.base / n) * (1 - Number(next.percent_off) / 100);
      var unit = currency === "usd" ? Math.round(raw * 2) / 2 : Math.round(raw / 100) * 100;
      return "Suma " + (add === 1 ? "otra guía" : add + " guías más") + " y cada una te queda en " + money(unit) + ".";
    }
    if (n === 1) return "";
    return "¡Descuento máximo aplicado: el mejor precio!";
  }

  // ---------- carrito: interfaz --------------------------------------------
  var drawer = document.getElementById("cart");
  var overlay = document.getElementById("cart-overlay");

  function openCart() {
    if (!drawer) return;
    drawer.classList.add("open"); overlay.classList.add("open");
    drawer.setAttribute("aria-hidden", "false");
    document.body.classList.add("no-scroll");
    var c = drawer.querySelector(".cart-close"); if (c) c.focus();
  }
  function closeCart() {
    if (!drawer) return;
    drawer.classList.remove("open"); overlay.classList.remove("open");
    drawer.setAttribute("aria-hidden", "true");
    document.body.classList.remove("no-scroll");
  }

  function add(keys, open) {
    var before = cart.length;
    keys.forEach(function (k) { if (exists(k) && cart.indexOf(k) < 0) cart.push(k); });
    if (cart.length > before) tcTrack("AddToCart", { content_ids: keys.filter(exists), content_type: "product", value: TC.price(cart, "cop").total, currency: "COP" });
    saveCart(); render();
    if (open !== false) openCart();
  }
  function remove(key) { cart = cart.filter(function (k) { return k !== key; }); saveCart(); render(); }

  function render() {
    var n = cart.length, keys = sortedKeys();

    // Precios estáticos de la página
    document.querySelectorAll("[data-usd]").forEach(function (el) {
      el.textContent = el.getAttribute("data-" + currency);
    });
    document.querySelectorAll(".currency button").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.getAttribute("data-cur") === currency));
    });

    // Insignia del carrito y botones "agregar"
    document.querySelectorAll("[data-cart-count]").forEach(function (el) {
      el.textContent = n; el.hidden = n === 0;
    });
    document.querySelectorAll("[data-add]").forEach(function (b) {
      var inCart = cart.indexOf(b.getAttribute("data-add")) >= 0;
      b.classList.toggle("in-cart", inCart);
      var label = b.querySelector(".lbl");
      if (label) label.textContent = inCart ? "En tu carrito" : (b.getAttribute("data-label") || "Agregar al carrito");
    });

    // Enlaces de WhatsApp "sueltos"
    document.querySelectorAll("[data-wa]").forEach(function (a) {
      a.href = waLink(a.getAttribute("data-wa")); a.target = "_blank"; a.rel = "noopener";
    });

    if (quizEl && quiz.done) renderQuiz();
    renderOffer();

    if (!drawer) return;
    var list = drawer.querySelector(".cart-items");
    var empty = drawer.querySelector(".cart-empty");
    var summary = drawer.querySelector(".cart-summary");
    list.innerHTML = "";
    empty.hidden = n > 0; summary.hidden = n === 0;

    keys.forEach(function (k) {
      var li = document.createElement("li");
      li.innerHTML = '<span class="ci-name"></span><span class="ci-price"></span><button type="button" class="ci-x" aria-label="Quitar"></button>';
      li.querySelector(".ci-name").textContent = titleOf(k) + (TC.presale && TC.presale(TC.course(k)) ? " · preventa" : "");
      li.querySelector(".ci-price").textContent = money(TC.course(k) ? TC.unit(TC.course(k), currency) : 0);
      li.querySelector(".ci-x").textContent = "×";
      li.querySelector(".ci-x").setAttribute("aria-label", "Quitar " + titleOf(k));
      li.querySelector(".ci-x").addEventListener("click", function () { remove(k); });
      list.appendChild(li);
    });
    var upsold = cartUpsell(keys);
    if (n === 0) return;

    var pr = priceOf(keys, currency);
    var total = pr.total;
    // El ahorro se cuenta contra el precio normal (tachado), igual que en las tarjetas de los paquetes.
    var listSum = keys.reduce(function (t, k) { var c = TC.course(k); return t + (c ? (TC.listOf(c, currency) || TC.unit(c, currency)) : 0); }, 0);
    var saving = Math.max(pr.saving, listSum - total);
    drawer.querySelector(".cart-total").textContent = money(total);
    var sv = drawer.querySelector(".cart-saving");
    sv.textContent = saving > 0 ? "Ahorras " + money(saving) : "";
    sv.hidden = saving <= 0;
    var hint = hintFor(n, keys);
    var pre = keys.filter(function (k) { return TC.presale && TC.presale(TC.course(k)); }).map(titleOf);
    if (pre.length) hint = (hint ? hint + " " : "") + "Preventa (" + pre.join(", ") + "): se paga hoy y el acceso se abre en el lanzamiento.";
    drawer.querySelector(".cart-hint").textContent = upsold ? "" : hint;

    // Botones de pago
    var sku = pr.sku;
    var box = drawer.querySelector(".cart-pay");
    box.innerHTML = "";
    var titles = keys.map(function (k) { return titleOf(k); }).join(" + ");
    var any = false;
    var payNote = "";
    if (checkout.enabled && currency === "cop") {
      any = true;
      var lab = document.createElement("label");
      lab.className = "cart-email-label"; lab.textContent = "Tu correo (aquí recibes el acceso)";
      var inp = document.createElement("input");
      inp.type = "email"; inp.className = "cart-email"; inp.placeholder = "tucorreo@ejemplo.com"; inp.autocomplete = "email"; inp.inputMode = "email";
      inp.value = buyerEmail;
      inp.addEventListener("input", function () { buyerEmail = inp.value; });
      var pay = document.createElement("button");
      pay.type = "button"; pay.className = "btn btn-block";
      pay.textContent = "Pagar con tarjeta, PSE o Nequi · " + money(total, "cop");
      pay.disabled = checkout.busy;
      pay.addEventListener("click", function () { startCheckout(keys, inp, drawer.querySelector(".cart-note"), pay); });
      box.appendChild(lab); box.appendChild(inp);
      if (checkout.invoice) {
        var l2 = document.createElement("label");
        l2.className = "cart-email-label"; l2.textContent = "Datos para tu factura electrónica";
        var nin = document.createElement("input");
        nin.type = "text"; nin.className = "cart-email"; nin.placeholder = "Nombre completo o razón social"; nin.autocomplete = "name"; nin.maxLength = 120;
        nin.value = buyer.name;
        nin.addEventListener("input", function () { buyer.name = nin.value; });
        var row = document.createElement("div");
        row.className = "cart-idrow";
        var sel = document.createElement("select");
        sel.className = "cart-email"; sel.setAttribute("aria-label", "Tipo de documento");
        [["CC", "Cédula"], ["CE", "Cédula extranjería"], ["NIT", "NIT"], ["PP", "Pasaporte"]].forEach(function (o) {
          var op = document.createElement("option"); op.value = o[0]; op.textContent = o[1]; if (o[0] === buyer.idt) op.selected = true; sel.appendChild(op);
        });
        sel.addEventListener("change", function () { buyer.idt = sel.value; });
        var idin = document.createElement("input");
        idin.type = "text"; idin.className = "cart-email"; idin.placeholder = "Número (sin puntos)"; idin.inputMode = "numeric"; idin.maxLength = 20;
        idin.value = buyer.idn;
        idin.addEventListener("input", function () { buyer.idn = idin.value; });
        row.appendChild(sel); row.appendChild(idin);
        box.appendChild(l2); box.appendChild(nin); box.appendChild(row);
      }
      box.appendChild(pay);
      payNote = "Pago seguro con Wompi. Recibes tu acceso apenas se confirma el pago, en el correo que escribas." + (checkout.invoice ? " Tu factura electrónica se genera a tu nombre con estos datos." : "");
    }
    PROVIDERS.forEach(function (pv) {
      var url = sku && CONFIG.links[pv.id] && CONFIG.links[pv.id][sku];
      if (!url) return;
      any = true;
      var a = document.createElement("a");
      a.className = "btn btn-block";
      a.href = url; a.target = "_blank"; a.rel = "noopener";
      a.textContent = pv.label + " · " + money(totalFor(n, keys, pv.cur), pv.cur);
      box.appendChild(a);
    });
    var wa = document.createElement("a");
    wa.className = any ? "btn btn-block btn-ghost" : "btn btn-block";
    wa.href = waLink("Hola, quiero comprar " + titles + " (" + money(total) + ") de la Academia Taller Creativo");
    wa.target = "_blank"; wa.rel = "noopener";
    wa.textContent = any ? "Pedir por WhatsApp" : "Pedir por WhatsApp y pagar";
    box.appendChild(wa);
    var noteEl = drawer.querySelector(".cart-note");
    noteEl.className = "cart-note";
    noteEl.textContent = payNote || (any
      ? "Pago seguro. Recibes tu acceso apenas se confirma el pago."
      : (currency === "usd" ? "Los pagos en dólares se coordinan por WhatsApp. Recibes tu acceso apenas se confirma el pago."
        : "Te enviamos el enlace de pago por WhatsApp. Recibes tu acceso apenas se confirma el pago."));
  }


  // ---------- protocolo de venta: «Llévate los dos cursos» -------------------
  // Quien llega desde un anuncio de Facebook / Instagram (fbclid, utm_source o referencia) ve una franja arriba con la mejor opción:
  // los dos cursos en un paquete, con botón inmediato. En la página de cada curso y en el carrito, el paquete de dos va primero;
  // comprar solo uno sigue siendo posible. Los precios salen del catálogo en vivo (paquetes de 2 cursos de la tabla bundles).
  var OFFER_SLOGAN = "Aprende, crea, vende y emprende";
  var cameFromAd = false;
  try {
    var qsrc = new URLSearchParams(location.search), usrc = (qsrc.get("utm_source") || "").toLowerCase(), rh = "";
    try { rh = document.referrer ? new URL(document.referrer).hostname.toLowerCase() : ""; } catch (e) {}
    if (qsrc.has("fbclid") || /^(fb|facebook|ig|instagram|meta)$/.test(usrc) || /(^|\.)(facebook\.com|instagram\.com|fb\.com|fb\.me)$/.test(rh)) sessionStorage.setItem("tc_src", "ad");
    cameFromAd = sessionStorage.getItem("tc_src") === "ad";
  } catch (e) {}
  function offerDismissed() { try { return sessionStorage.getItem("tc_offer_x") === "1"; } catch (e) { return false; } }

  // Paquete de 2 cursos que incluye el curso dado (o el principal: Jabones + Velas, que es lo que se anuncia).
  function pairBundle(slug) {
    var all = (TC.bundles || []).filter(function (b) { return b.slugs && b.slugs.length === 2 && b.slugs.every(exists); });
    if (slug) return all.filter(function (b) { return b.slugs.indexOf(slug) >= 0; })[0] || null;
    return all.filter(function (b) { return b.code === "jabones-velas"; })[0] || all[0] || null;
  }
  function offerInfo(b) {
    var sum = b.slugs.reduce(function (t, k) { return t + TC.unit(TC.course(k), currency); }, 0);
    var price = currency === "usd" ? Number(b.price_usd) : Number(b.price_cop);
    return { b: b, sum: sum, price: price, save: Math.max(0, sum - price), keys: b.slugs.join(",") };
  }
  // Qué se lleva quien compra los dos. Lo de vender y crear marca solo se promete en Jabones + Velas (son los cursos que tienen esos módulos).
  function offerIncludes(b) {
    var lessons = b.slugs.reduce(function (t, k) { var c = TC.course(k); return t + (c && c.n_les ? c.n_les : 0); }, 0);
    var sells = b.slugs.every(function (k) { return k === "jabones" || k === "velas"; });
    var out = ["Los 2 cursos en video" + (lessons ? " (" + lessons + " lecciones)" : ""), "Guías en PDF de apoyo, plantillas y hoja de costos"];
    if (sells) out.push("Videos para vender y crear tu marca: costos y precio, nombre e identidad, catálogo, Instagram y WhatsApp, primeras ventas");
    return out;
  }
  function bothInCart(b) { return b.slugs.every(function (k) { return cart.indexOf(k) >= 0; }); }

  function renderOffer() {
    if (!drawer || !TC.loaded) return;
    // 1) Franja superior (solo quien llega de un anuncio).
    var bar = document.getElementById("offer-bar");
    var main = pairBundle(null), mi = main && offerInfo(main);
    if (cameFromAd && !offerDismissed() && main && mi.save > 0) {
      if (!bar) { bar = document.createElement("div"); bar.id = "offer-bar"; bar.className = "offer-bar"; bar.setAttribute("role", "region"); bar.setAttribute("aria-label", "Oferta de los dos cursos"); document.body.insertBefore(bar, document.body.firstChild); }
      bar.innerHTML = '<div class="offer-in"><span class="offer-tag">MEJOR OPCIÓN</span>' +
        '<p class="offer-text"><b>Llévate los dos cursos virtuales: ' + esc(main.name) + '</b><span> · ' + OFFER_SLOGAN + '. Ahorras ' + money(mi.save) + '.</span><span class="offer-inc">Incluye: 2 cursos en video + guías en PDF' + (main.slugs.every(function (k) { return k === "jabones" || k === "velas"; }) ? ' + videos para vender y crear tu marca' : '') + '</span></p>' +
        '<span class="offer-price"><s>' + money(mi.sum) + '</s> <b>' + money(mi.price) + '</b></span>' +
        (bothInCart(main) ? '<button type="button" class="btn btn-sm offer-go" data-open-cart>Ir a pagar</button>'
                          : '<button type="button" class="btn btn-sm offer-go" data-add-pack="' + esc(mi.keys) + '">Llevar los dos ahora</button>') +
        '<button type="button" class="offer-x" data-offer-x aria-label="Cerrar">×</button></div>';
    } else if (bar) { bar.remove(); }

    // 2) Página de un curso: la tarjeta «mejor opción» va sobre el botón de comprar solo ese curso.
    var box = document.querySelector(".buybox");
    var single = box && box.querySelector("[data-add]");
    if (box && single) {
      var slug = single.getAttribute("data-add"), b = pairBundle(slug), card = box.querySelector(".offer-card");
      if (!b) { if (card) card.remove(); return; }
      var i = offerInfo(b), other = b.slugs.filter(function (k) { return k !== slug; })[0];
      if (!card) { card = document.createElement("div"); card.className = "offer-card"; box.insertBefore(card, box.querySelector(".buybox-price")); }
      card.innerHTML = '<span class="offer-tag">MEJOR OPCIÓN</span>' +
        '<h3>Llévate los dos cursos virtuales</h3>' +
        '<p class="offer-sub">' + esc(titleOf(b.slugs[0])) + ' + ' + esc(titleOf(b.slugs[1])) + '. ' + OFFER_SLOGAN + '.</p>' +
        '<ul class="offer-list">' + offerIncludes(b).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' +
        '<p class="offer-prices"><b>' + money(i.price) + '</b>' + (i.sum > i.price ? ' <s>' + money(i.sum) + '</s>' : '') + '</p>' +
        (i.save > 0 ? '<p class="offer-save">Ahorras ' + money(i.save) + ' · el segundo curso te sale en ' + money(i.price - TC.unit(TC.course(slug), currency)) + '</p>' : '') +
        (bothInCart(b) ? '<button type="button" class="btn btn-block" data-open-cart>Ya llevas los dos · Ir a pagar</button>'
                       : '<button type="button" class="btn btn-block" data-add-pack="' + esc(i.keys) + '">Llevar los dos ahora · ' + money(i.price) + '</button>');
      if (!single.classList.contains("btn-ghost")) { single.classList.add("btn-ghost"); single.setAttribute("data-label", "Solo este curso"); }
    }
  }

  // En el carrito: con un solo curso se ofrece el paquete de dos, con su botón inmediato.
  function cartUpsell(keys) {
    var up = drawer.querySelector(".cart-upsell"); if (up) up.remove();
    if (keys.length !== 1 || !TC.loaded) return false;
    var b = pairBundle(keys[0]); if (!b) return false;
    var i = offerInfo(b), other = b.slugs.filter(function (k) { return k !== keys[0]; })[0], extra = i.price - TC.unit(TC.course(keys[0]), currency);
    if (extra <= 0) return false;
    up = document.createElement("div"); up.className = "cart-upsell";
    up.innerHTML = '<span class="offer-tag">MEJOR OPCIÓN</span><p><b>Agrega ' + esc(titleOf(other)) + ' y llévate los dos cursos por ' + money(i.price) + '</b></p>' +
      '<p class="offer-sub">Solo ' + money(extra) + ' más' + (i.save > 0 ? ' · ahorras ' + money(i.save) : '') + '. ' + OFFER_SLOGAN + '.</p>' +
      '<ul class="offer-list">' + offerIncludes(b).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' +
      '<button type="button" class="btn btn-block btn-sm" data-add-pack="' + esc(i.keys) + '">Sí, llevar los dos</button>';
    drawer.querySelector(".cart-summary").insertBefore(up, drawer.querySelector(".cart-pay"));
    return true;
  }

  // ---------- buscador «tu taller a la medida» ------------------------------
  // 3 preguntas → recomienda una guía o un paquete. Los textos de cada guía son los reales de la página.
  var QUIZ_STEPS = [
    { id: "interes", q: "¿Qué te gustaría crear?", opts: [
      ["dibujo",   "Dibujar",          "Formas, proporción, luz y sombra"],
      ["pintura",  "Pintar",           "Color y mezcla en acrílico"],
      ["jabones",  "Jabones",          "De glicerina, aptos para principiantes"],
      ["velas",    "Velas",            "Aromáticas, de cera de soja"],
      ["explorar", "Aún no lo sé",     "Quiero explorar y decidir"]
    ] },
    { id: "nivel", q: "¿Cuánta experiencia tienes?", opts: [
      ["cero", "Voy desde cero",           "Nunca lo he intentado"],
      ["poco", "He practicado un poco",    "Ya probé por mi cuenta"],
      ["ya",   "Ya lo hago",               "Quiero mejorar y ordenar lo que sé"]
    ] },
    { id: "meta", q: "¿Para qué lo quieres?", opts: [
      ["hobby",   "Disfrutar y relajarme", "Un tiempo para mí"],
      ["regalar", "Hacer regalos únicos",  "Detalles hechos por mí"],
      ["vender",  "Vender y generar ingresos", "Un ingreso extra"]
    ] }
  ];
  var quiz = { step: 0, answers: {}, done: false };
  var quizEl = document.getElementById("quiz");

  function quizRecommend(a) {
    var keys;
    if (a.interes === "explorar") keys = a.meta === "hobby" ? ["dibujo", "pintura"] : ["jabones", "velas"];
    else keys = [a.interes];
    if ((a.interes === "jabones" || a.interes === "velas") && (a.meta === "vender" || a.meta === "regalar")) keys = ["jabones", "velas"];
    keys.sort();
    var pair = keys.length === 2;
    keys = keys.filter(exists);
    if (!keys.length && TC.courses.length) keys = [TC.courses[0].slug];
    pair = keys.length === 2;
    var title = pair ? keys.map(function (k) { return titleOf(k).replace(" Desde Cero", "").replace(" Artesanales", ""); }).join(" + ") : (keys[0] ? titleOf(keys[0]) : "");

    var why = [];
    var about = {
      dibujo:  "Dibujo Desde Cero va de las formas básicas y la proporción hasta tu primer dibujo terminado, con rostro incluido.",
      pintura: "Pintura Desde Cero enseña teoría del color y mezcla en acrílico, de paisajes a tu primer cuadro terminado.",
      jabones: "Jabones Artesanales usa base de glicerina, sin soda cáustica, así que es apta para principiantes.",
      velas:   "Velas Artesanales usa cera de soja natural en envase de vidrio, sin parafina."
    };
    keys.forEach(function (k) { why.push(about[k]); });
    if (a.nivel === "cero") why.push("Está pensada para empezar desde cero, sin experiencia previa.");
    else if (a.nivel === "poco") why.push("Con lo que ya practicaste, avanzas módulo a módulo; cada uno termina con un ejercicio.");
    else why.push("Como ya tienes práctica, ve al ritmo que quieras: cada módulo tiene su propio ejercicio.");
    var soap = keys.indexOf("jabones") >= 0 || keys.indexOf("velas") >= 0;
    if (a.meta === "vender") why.push(soap ? "Incluye plantillas de costos, etiquetas y catálogo, y tus primeros pasos para vender." : "Incluye una guía de costos y precio de venta para que le pongas precio a lo que creas.");
    else if (a.meta === "regalar") why.push(soap ? "Creas regalos artesanales con diseño y presentación." : "Lo que aprendas lo puedes convertir en regalos hechos por ti.");
    else why.push("Practicas a tu ritmo, con ejercicios cortos y sin presión.");
    return { keys: keys, title: title, why: why, pair: pair };
  }

  function quizHtml(inner) { quizEl.innerHTML = inner; }
  function esc(s) { var d = document.createElement("div"); d.textContent = s; return d.innerHTML; }

  function renderQuiz() {
    if (!quizEl) return;
    var total = QUIZ_STEPS.length;
    if (!quiz.done) {
      var st = QUIZ_STEPS[quiz.step];
      var html = '<div class="quiz-top"><span class="quiz-step">Pregunta ' + (quiz.step + 1) + ' de ' + total + '</span>' +
        '<div class="quiz-track" aria-hidden="true"><i style="width:' + Math.round((quiz.step / total) * 100) + '%"></i></div></div>' +
        '<h3 class="quiz-q">' + esc(st.q) + '</h3><div class="quiz-opts">';
      st.opts.forEach(function (o) {
        html += '<button type="button" class="quiz-opt" data-q-opt="' + o[0] + '"><b>' + esc(o[1]) + '</b><span>' + esc(o[2]) + '</span></button>';
      });
      html += '</div>';
      if (quiz.step > 0) html += '<button type="button" class="quiz-link" data-q-back>← Volver</button>';
      quizHtml(html);
      return;
    }
    var r = quizRecommend(quiz.answers);
    var n = r.keys.length;
    var qp = priceOf(r.keys, currency);
    var tot = qp.total;
    var saving = qp.saving;
    var allSlugs = TC.courses.map(function (c) { return c.slug; });
    var fullPack = allSlugs.length > 1 ? priceOf(allSlugs, currency).total : 0;
    var allIn = r.keys.every(function (k) { return cart.indexOf(k) >= 0; });
    var detail = r.pair ? "#paquetes" : "/guias/" + r.keys[0];
    var h = '<div class="quiz-top"><span class="quiz-step">Tu recomendación</span><div class="quiz-track" aria-hidden="true"><i style="width:100%"></i></div></div>' +
      '<div class="quiz-result"><p class="quiz-kicker">' + (r.pair ? "Tu paquete a la medida" : "Tu taller a la medida") + '</p>' +
      '<h3 class="quiz-title">' + esc(r.title) + '</h3><ul class="quiz-why">';
    r.why.forEach(function (w) { h += "<li>" + esc(w) + "</li>"; });
    h += '</ul><p class="quiz-price"><b>' + money(tot) + '</b>' + (saving > 0 ? ' <span>Ahorras ' + money(saving) + '</span>' : '') + '</p>' +
      '<div class="quiz-cta"><button type="button" class="btn" data-q-add>' + (allIn ? "Ya está en tu carrito" : "Agregar al carrito") + '</button>' +
      '<a class="btn btn-ghost" href="' + detail + '">' + (r.pair ? "Ver paquetes" : "Ver la guía") + '</a></div>' +
      '' + (allSlugs.length > 2 && r.keys.length < allSlugs.length ? '<p class="quiz-alt">¿Prefieres llevarte todo? <a href="#" data-add-pack="' + allSlugs.join(",") + '">Paquete completo · ' + money(fullPack) + '</a></p>' : '') + '</div>' +
      '<button type="button" class="quiz-link" data-q-restart>↺ Volver a empezar</button>';
    quizHtml(h);
  }

  function quizClick(e) {
    var t = e.target.closest ? e.target : e.target.parentNode;
    var opt = t.closest("[data-q-opt]");
    if (opt) {
      quiz.answers[QUIZ_STEPS[quiz.step].id] = opt.getAttribute("data-q-opt");
      if (quiz.step < QUIZ_STEPS.length - 1) quiz.step += 1; else quiz.done = true;
      renderQuiz();
      var focus = quizEl.querySelector(".quiz-opt, .quiz-result .btn"); if (focus) focus.focus({ preventScroll: true });
      return true;
    }
    if (t.closest("[data-q-back]")) { quiz.step = Math.max(0, quiz.step - 1); renderQuiz(); return true; }
    if (t.closest("[data-q-restart]")) { quiz = { step: 0, answers: {}, done: false }; renderQuiz(); return true; }
    if (t.closest("[data-q-add]")) {
      var r = quizRecommend(quiz.answers);
      if (r.keys.every(function (k) { return cart.indexOf(k) >= 0; })) openCart(); else add(r.keys);
      return true;
    }
    return false;
  }

  // ---------- eventos ------------------------------------------------------
  document.addEventListener("click", function (e) {
    var t = e.target.closest ? e.target : e.target.parentNode;
    if (quizEl && quizEl.contains(t) && quizClick(e)) { e.preventDefault(); return; }
    var addBtn = t.closest("[data-add]");
    if (addBtn) {
      e.preventDefault();
      var k = addBtn.getAttribute("data-add");
      if (cart.indexOf(k) >= 0) openCart(); else add([k]);
      return;
    }
    var pack = t.closest("[data-add-pack]");
    if (pack) { e.preventDefault(); add(pack.getAttribute("data-add-pack").split(",")); return; }
    if (t.closest("[data-offer-x]")) { e.preventDefault(); try { sessionStorage.setItem("tc_offer_x", "1"); } catch (err) {} renderOffer(); return; }
    if (t.closest("[data-open-cart]")) { e.preventDefault(); openCart(); return; }
    if (t.closest(".cart-close") || t === overlay) { closeCart(); return; }
    var cur = t.closest(".currency button");
    if (cur) {
      currency = cur.getAttribute("data-cur");
      try { localStorage.setItem("tc_currency", currency); } catch (err) {}
      render();
    }
  });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeCart(); });

  var y = document.getElementById("year"); if (y) y.textContent = new Date().getFullYear();

  // Botones de la cuenta del menú: «Únete gratis» y «Entrar» si no hay sesión; «Mis cursos» si la hay.
  function hasSession() {
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf("sb-") === 0 && k.slice(-11) === "-auth-token") {
          var v = JSON.parse(localStorage.getItem(k) || "null");
          if (v && v.access_token && (!v.expires_at || v.expires_at * 1000 > Date.now() - 86400000 * 30)) return true;
        }
      }
    } catch (e) {}
    return false;
  }
  var logged = hasSession();
  document.querySelectorAll("[data-auth]").forEach(function (el) { el.hidden = el.getAttribute("data-auth") === (logged ? "out" : "in"); });

  // Primer dibujo con lo que haya (puede venir de la memoria del navegador) y se repite cuando llegan los datos.
  function paint() {
    if (TC.loaded && TC.courses.length) { cart = cart.filter(exists); saveCart(); }
    TC.renderAll();
    renderQuiz();
    render();
  }
  render();
  if (window.TC && window.TC.ready) {
    if (TC.loaded) paint();
    TC.ready.then(paint);
  } else { renderQuiz(); render(); }
})();
