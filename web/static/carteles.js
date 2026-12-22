(() => {
  "use strict";

  function getTenantRuntime() {
    return window.TenantRuntime || null;
  }

  function getTenantCfg() {
    const rt = getTenantRuntime();
    return rt && typeof rt.get === "function" ? rt.get() : null;
  }

  function getPublicBase() {
    const rt = getTenantRuntime();
    if (rt && typeof rt.getPublicBaseUrl === "function") return rt.getPublicBaseUrl();
    return window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1"
      ? "https://c.spirifly.app"
      : window.location.origin;
  }

  let CATALOGO = [];
  let logoActualUrl = "/static/logo-cartel.png";
  let layoutActual = "1-1";
  let qrMode = "ficha";

  const $ = (id) => document.getElementById(id);

  function normalizar(texto) {
    return String(texto || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function escapeHtml(texto) {
    return String(texto || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatearNumero(numero) {
    return Math.round(numero).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  }

  function calcularPrecioOferta(precioNormal, descPorcentaje) {
    const rt = getTenantRuntime();
    if (rt && typeof rt.calculateOfferPrice === "function") {
      return rt.calculateOfferPrice(precioNormal, descPorcentaje);
    }
    if (!descPorcentaje || descPorcentaje <= 0) return Math.round(precioNormal);
    const raw = precioNormal * (1 - descPorcentaje / 100);
    return Math.max(0, Math.round(raw / 100) * 100 - 10);
  }

  function aplicarEstilosCssVariables() {
    const sheet = $("cartel-sheet");
    if (!sheet) return;
    const logoVal = Number($("range-logo-size").value) || 24;
    const headVal = Number($("range-font-headers").value) || 16;
    const nameVal = Number($("range-font-name").value) || 18;
    const antesVal = Number($("range-font-antes").value) || 18;
    const priceVal = Number($("range-font-price").value) || 20;
    const qrVal = Number($("range-qr-size").value) || 20;
    const badgeVal = Number($("range-badge-size").value) || 250;

    sheet.style.setProperty("--fs-campana", `${logoVal}px`);
    sheet.style.setProperty("--logo-h", `${Math.round(logoVal * 2.6)}px`);
    sheet.style.setProperty("--fs-header", `${headVal}px`);
    sheet.style.setProperty("--fs-name", `${nameVal}px`);
    sheet.style.setProperty("--fs-antes", `${antesVal}px`);
    sheet.style.setProperty("--fs-ahora", `${priceVal}px`);
    sheet.style.setProperty("--qr-size", `${qrVal}mm`);
    sheet.style.setProperty("--fs-badge", `${badgeVal}px`);

    $("lbl-logo-size").textContent = `${logoVal} px`;
    $("lbl-font-headers").textContent = `${headVal} px`;
    $("lbl-font-name").textContent = `${nameVal} px`;
    $("lbl-font-antes").textContent = `${antesVal} px`;
    $("lbl-font-price").textContent = `${priceVal} px`;
    $("lbl-qr-size").textContent = `${qrVal} mm`;
    $("lbl-badge-size").textContent = `${badgeVal} px`;
  }

  function obtenerQrPayload(sku) {
    const limpio = String(sku || "").trim();
    if (!limpio || qrMode === "none") return "";
    if (qrMode === "ficha") return `${getPublicBase()}/p/${encodeURIComponent(limpio)}`;
    if (qrMode === "web") {
      const rt = getTenantRuntime();
      if (rt && typeof rt.getExternalSearchUrl === "function") {
        return rt.getExternalSearchUrl(limpio);
      }
      return `https://cannonhome.cl/catalogsearch/result/?q=${encodeURIComponent(limpio)}`;
    }
    return limpio;
  }

  function formatearPieQr(texto) {
    const limpio = escapeHtml(texto || "");
    return limpio.replace(/(c[oó]digo de barra)/i, "<strong>$1</strong>");
  }

  function construirCajaQr(skuPrincipal, conNotaCaja = false) {
    const tcfg = getTenantCfg();
    const signs = (tcfg && tcfg.signs) || {};
    const footerNote = escapeHtml(signs.footerNote || "CONFIRMAR PRECIOS EN CAJA");
    const payload = obtenerQrPayload(skuPrincipal);
    if (!payload) {
      return `
        <div class="poster-bottom">
          <div class="footer-msg-only">${footerNote}</div>
        </div>
      `;
    }
    const qrUrl = `/api/qr.svg?data=${encodeURIComponent(payload)}`;
    const titulo = escapeHtml($("qr-titulo").value.trim() || signs.qrTitle || "ESCANEA EL QR");
    const sub = escapeHtml($("qr-subtitulo").value.trim() || signs.qrSubtitle || "Y CONSULTA TU PRECIO");
    const pie = formatearPieQr($("qr-pie").value.trim() || signs.qrFooter || "con el código de barra del producto.");
    const nota = conNotaCaja ? `<div class="full-footer-note">${footerNote}</div>` : "";

    return `
      <div class="poster-bottom">
        <div class="qr-banner-box">
          <img class="qr-img" src="${qrUrl}" alt="QR ${escapeHtml(skuPrincipal)}">
          <div class="qr-banner-text">
            <div class="qr-title">${titulo}</div>
            <div class="qr-sub">${sub}</div>
            <div class="qr-foot">${pie}</div>
          </div>
        </div>
        ${nota}
      </div>
    `;
  }

  function ordenarVariantes(variantes) {
    const rt = getTenantRuntime();
    return [...variantes].sort((a, b) => {
      const diffPrecio = (Number(a.precio_normal) || 0) - (Number(b.precio_normal) || 0);
      if (diffPrecio !== 0) return diffPrecio;
      const pA = rt && typeof rt.getVariantWeight === "function" ? rt.getVariantWeight(a.plaza_codigo) : 50;
      const pB = rt && typeof rt.getVariantWeight === "function" ? rt.getVariantWeight(b.plaza_codigo) : 50;
      if (pA !== pB) return pA - pB;
      return String(a.plaza_codigo || "").localeCompare(String(b.plaza_codigo || ""));
    });
  }

  function obtenerSkuPrincipal(prodIdx) {
    const prod = CATALOGO[prodIdx];
    if (!prod || !prod.variantes.length) return "";
    return ordenarVariantes(prod.variantes)[0].sku || "";
  }

  function construirCabeceraMedia() {
    const tipoCabecera = $("tipo-cabecera").value;
    if (tipoCabecera === "imagen") {
      return `
        <div class="poster-top">
          <div class="header-logo-container">
            <img src="${logoActualUrl}" class="header-logo-img" alt="Logo Cannon">
          </div>
        </div>
      `;
    }
    const campana = escapeHtml($("input-campana").value);
    const marca = escapeHtml($("input-marca").value);
    return `
      <div class="poster-top">
        <div class="header-logo-container">
          <div class="header-logo-text">
            <div class="title-campana">${campana}</div>
            <div class="title-marca">${marca}</div>
          </div>
        </div>
      </div>
    `;
  }

  function construirTablaProducto(prodIdx, descPorcentaje, nombreCustom = "") {
    const prod = CATALOGO[prodIdx];
    if (!prod || !prod.variantes.length) return "";
    const nombreVisible = String(nombreCustom || "").trim() || prod.nombre;
    const varsOrdenadas = ordenarVariantes(prod.variantes);
    const filas = varsOrdenadas.map((v) => {
      const oferta = calcularPrecioOferta(v.precio_normal, descPorcentaje);
      const etiqueta = v.plaza_codigo === "Única" ? nombreVisible : `${nombreVisible} /${v.plaza_codigo}`;
      return `
        <tr>
          <td class="col-name">${escapeHtml(etiqueta)}</td>
          <td class="col-antes"><span class="price-cell"><span class="cur">$</span><span class="num">${formatearNumero(v.precio_normal)}</span></span></td>
          <td class="col-ahora"><span class="price-cell"><span class="cur">$</span><span class="num">${formatearNumero(oferta)}</span></span></td>
        </tr>
      `;
    }).join("");

    return `
      <div class="poster-table">
        <table class="poster-price-table">
          <thead>
            <tr>
              <th class="col-head-spacer"></th>
              <th class="col-head-antes">ANTES</th>
              <th class="col-head-ahora">AHORA</th>
            </tr>
          </thead>
          <tbody>
            ${filas}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderCartel() {
    const sheet = $("cartel-sheet");
    aplicarEstilosCssVariables();
    if (!CATALOGO.length) {
      sheet.innerHTML = "";
      return;
    }

    if (layoutActual === "full-badge") {
      const idx1 = $("select-p1").value;
      const desc1 = parseFloat($("desc-p1").value) || 0;
      const nombre1 = $("name-p1").value;
      const prod = CATALOGO[idx1];
      if (!prod) return;
      const nombreVisible = String(nombre1 || "").trim() || prod.nombre;
      const sku1 = obtenerSkuPrincipal(idx1);

      sheet.innerHTML = `
        <div class="full-header-container">
          <div class="full-title-prod">${escapeHtml(nombreVisible)}</div>
          <div class="full-subtitle-line">${escapeHtml(prod.categoria || "Cannon Home")}</div>
          <div class="full-big-badge">
            <span class="full-badge-num">${Math.round(desc1)}</span>
            <span class="full-badge-pct">%</span>
          </div>
        </div>
        <div class="full-table-container">
          ${construirTablaProducto(idx1, desc1, nombre1)}
          ${construirCajaQr(sku1, true)}
        </div>
      `;
      return;
    }

    const p1 = $("select-p1").value;
    const d1 = parseFloat($("desc-p1").value) || 0;
    const n1 = $("name-p1").value;
    const p2 = $("select-p2").value;
    const d2 = parseFloat($("desc-p2").value) || 0;
    const n2 = $("name-p2").value;

    const skuSup = obtenerSkuPrincipal(p1);
    const skuInf = obtenerSkuPrincipal(p2);

    const htmlSup = `
      <div class="sign-half" id="half-superior">
        ${construirCabeceraMedia()}
        ${construirTablaProducto(p1, d1, n1)}
        ${construirCajaQr(skuSup, false)}
      </div>
    `;

    const htmlInf = `
      <div class="sign-half" id="half-inferior">
        ${construirCabeceraMedia()}
        ${construirTablaProducto(p2, d2, n2)}
        ${construirCajaQr(skuInf, false)}
      </div>
    `;

    sheet.innerHTML = `
      ${htmlSup}
      <div class="cut-line-fixed">
        <span class="cut-line-tag">✄ LÍNEA DE CORTE ✄</span>
      </div>
      ${htmlInf}
    `;
  }

  function poblarSelectores(skuPreseleccionado = "") {
    for (let i = 1; i <= 2; i++) {
      filtrarOpciones(i, true);
    }
    if (!CATALOGO.length) return;

    let idxMatch = -1;
    let dctoMatch = null;
    if (skuPreseleccionado) {
      const target = normalizar(skuPreseleccionado);
      idxMatch = CATALOGO.findIndex((p) =>
        p.variantes.some((v) => normalizar(v.sku) === target)
      );
      if (idxMatch >= 0) {
        const varMatch = CATALOGO[idxMatch].variantes.find((v) => normalizar(v.sku) === target);
        if (varMatch && Number(varMatch.descuento) > 0) {
          dctoMatch = Math.round(Number(varMatch.descuento));
        }
      }
    }

    for (let i = 1; i <= 2; i++) {
      const s = $(`select-p${i}`);
      if (!s || !s.options.length) continue;
      if (i === 1 && idxMatch >= 0) {
        s.value = String(idxMatch);
      } else {
        s.value = String(Math.min(i - 1, CATALOGO.length - 1));
      }
      const p = CATALOGO[s.value];
      const nInput = $(`name-p${i}`);
      if (nInput && p) nInput.value = p.nombre;
      const dInput = $(`desc-p${i}`);
      if (dInput) {
        if (i === 1 && dctoMatch !== null) {
          dInput.value = dctoMatch;
        } else if (p && p.descuento_sugerido > 0) {
          dInput.value = p.descuento_sugerido;
        }
      }
    }
  }

  function filtrarOpciones(num, mantenerValor = false) {
    const select = $(`select-p${num}`);
    const search = $(`search-p${num}`);
    if (!select) return;

    const valorPrevio = select.value;
    const tokens = normalizar(search ? search.value : "").split(" ").filter(Boolean);

    select.innerHTML = "";
    if (!CATALOGO.length) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "-- Sin productos cargados --";
      select.appendChild(opt);
      return;
    }

    let coincidencias = 0;
    CATALOGO.forEach((prod, idx) => {
      const skusStr = prod.variantes.map((v) => v.sku).join(" ");
      const hay = normalizar(`${prod.categoria} ${prod.nombre} ${skusStr}`);
      if (!tokens.length || tokens.every((t) => hay.includes(t))) {
        const opt = document.createElement("option");
        opt.value = String(idx);
        const varCount = prod.variantes.length;
        const etiquetaVars = varCount > 1 ? ` (${varCount} plazas)` : "";
        opt.textContent = `[${prod.categoria}] ${prod.nombre}${etiquetaVars}`;
        select.appendChild(opt);
        coincidencias++;
      }
    });

    if (coincidencias === 0) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "-- Sin coincidencias --";
      select.appendChild(opt);
    } else if (mantenerValor && valorPrevio !== "" && select.querySelector(`option[value="${valorPrevio}"]`)) {
      select.value = valorPrevio;
    } else if (!mantenerValor) {
      select.selectedIndex = 0;
      actualizarProducto(num);
    }
  }

  function actualizarProducto(productoNum) {
    const idx = $(`select-p${productoNum}`).value;
    const prod = CATALOGO[idx];
    if (prod) {
      const nInput = $(`name-p${productoNum}`);
      if (nInput) nInput.value = prod.nombre;
      if (prod.descuento_sugerido > 0) {
        $(`desc-p${productoNum}`).value = prod.descuento_sugerido;
      }
    }
    renderCartel();
  }

  function cambiarLayout() {
    layoutActual = $("select-layout").value;
    const sheet = $("cartel-sheet");
    const cardInf = $("card-inf-1");
    const cardCabecera = $("card-cabecera");
    const ctrlSliderLogo = $("ctrl-slider-logo");
    const ctrlSliderBadge = $("ctrl-slider-badge");
    const titleP1 = $("title-p1");

    if (layoutActual === "full-badge") {
      sheet.className = "sheet full-page-mode";
      titleP1.textContent = "Producto Cartel Grande";
      cardInf.style.display = "none";
      cardCabecera.style.display = "none";
      ctrlSliderLogo.style.display = "none";
      ctrlSliderBadge.style.display = "flex";
    } else {
      sheet.className = "sheet";
      titleP1.textContent = "Producto Superior";
      cardInf.style.display = "flex";
      cardCabecera.style.display = "flex";
      ctrlSliderLogo.style.display = "flex";
      ctrlSliderBadge.style.display = "none";
    }

    renderCartel();
  }

  function bindEvents() {
    $("select-layout").addEventListener("change", cambiarLayout);
    $("select-qr-mode").addEventListener("change", (e) => {
      qrMode = e.target.value;
      $("qr-text-fields").style.display = qrMode === "none" ? "none" : "block";
      renderCartel();
    });

    [
      "range-logo-size",
      "range-font-headers",
      "range-font-name",
      "range-font-antes",
      "range-font-price",
      "range-qr-size",
      "range-badge-size",
    ].forEach((id) => {
      $(id).addEventListener("input", aplicarEstilosCssVariables);
    });

    $("tipo-cabecera").addEventListener("change", (e) => {
      const esImg = e.target.value === "imagen";
      $("seccion-cabecera-img").style.display = esImg ? "block" : "none";
      $("seccion-cabecera-txt").style.display = esImg ? "none" : "block";
      renderCartel();
    });

    $("input-logo").addEventListener("change", (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        logoActualUrl = ev.target.result;
        renderCartel();
      };
      reader.readAsDataURL(file);
    });

    ["input-campana", "input-marca", "qr-titulo", "qr-subtitulo", "qr-pie"].forEach((id) => {
      $(id).addEventListener("input", renderCartel);
    });

    for (let i = 1; i <= 2; i++) {
      $(`search-p${i}`).addEventListener("input", () => filtrarOpciones(i));
      $(`select-p${i}`).addEventListener("change", () => actualizarProducto(i));
      $(`name-p${i}`).addEventListener("input", renderCartel);
      $(`desc-p${i}`).addEventListener("input", renderCartel);
    }

    document.querySelectorAll(".quick-discounts .badge-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const prodNum = btn.parentElement.dataset.prod;
        $(`desc-p${prodNum}`).value = btn.dataset.dcto;
        renderCartel();
      });
    });

    $("btn-print").addEventListener("click", () => window.print());
  }

  function aplicarConfigTienda() {
    const rt = getTenantRuntime();
    const cfg = getTenantCfg();
    if (!cfg) return;
    const branding = cfg.branding || {};
    if (branding.posterLogoUrl) {
      logoActualUrl = branding.posterLogoUrl;
    }
    const selQr = $("select-qr-mode");
    if (selQr && rt && typeof rt.isExternalWebEnabled === "function") {
      const webOpt = selQr.querySelector('option[value="web"]');
      if (webOpt) {
        const extOk = rt.isExternalWebEnabled();
        webOpt.hidden = !extOk;
        webOpt.disabled = !extOk;
        if (extOk) {
          const lbl = rt.getExternalWebLabel();
          if (lbl) webOpt.textContent = `Web oficial ${lbl} (por SKU)`;
        } else if (selQr.value === "web") {
          selQr.value = "ficha";
          qrMode = "ficha";
        }
      }
    }
  }

  async function init() {
    const rt = getTenantRuntime();
    if (rt && rt.ready) {
      await rt.ready;
    }
    aplicarConfigTienda();
    window.addEventListener("tenant:ready", () => {
      aplicarConfigTienda();
      if (CATALOGO.length) renderCartel();
    });
    bindEvents();
    const params = new URLSearchParams(window.location.search);
    const skuParam = params.get("sku") || "";

    try {
      const res = await fetch("/api/catalogo");
      if (res.status === 401) {
        window.location.href = "/";
        return;
      }
      if (!res.ok) throw new Error("No se pudo cargar el catálogo");
      const data = await res.json();

      CATALOGO = (data.productos || []).map((p) => {
        const descuentos = (p.plazas || []).map((x) => Number(x.descuento) || 0).filter((d) => d > 0);
        return {
          nombre: p.nombre,
          categoria: p.categoria || "Otros",
          descuento_sugerido: descuentos.length ? Math.round(descuentos[0]) : 40,
          variantes: (p.plazas || []).map((x) => ({
            sku: x.sku,
            plaza_codigo: x.plaza_codigo || x.plaza || "Única",
            plaza: x.plaza || x.plaza_codigo || "Única",
            precio_normal: Number(x.precio_normal) || 0,
            descuento: Number(x.descuento) || 0,
          })),
        };
      });

      $("badge-origen").textContent = `${data.total_skus} SKUs`;
      $("catalogo-meta").textContent = `${CATALOGO.length} productos vigentes listos para imprimir.`;
      poblarSelectores(skuParam);
      cambiarLayout();
    } catch (err) {
      $("badge-origen").textContent = "Error";
      $("catalogo-meta").textContent = err.message || "Error cargando catálogo.";
    }
  }

  init();
})();
