(() => {
  "use strict";

  const CLP = new Intl.NumberFormat("es-CL", {
    style: "currency",
    currency: "CLP",
    maximumFractionDigits: 0,
  });

  const STORAGE_CACHE = "cannon_catalogo_cache_v1";
  const STORAGE_PROPIOS = "cannon_propios_v1";
  const STORAGE_ALIAS = "cannon_last_alias";
  const STORAGE_THEME = "cannon_theme";

  const state = {
    user: null,
    catalogo: null,
    propios: [],
    selectedProd: null,
    selectedPlazaIdx: 0,
    descuentoActual: 0,
    catFiltro: "Todos",
    catQuery: "",
    catLimit: 60,
    scannerStream: null,
    scannerLoopActive: false,
    scannerTimer: null,
    scannerTrack: null,
    scannerTorchOn: false,
    scannerZoomOn: false,
    scannerCanvas: null,
    zxingReady: false,
    webQuerySeq: 0,
  };

  const $ = (id) => document.getElementById(id);

  function normalizar(texto) {
    return String(texto || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function formatCLP(valor) {
    return CLP.format(Math.round(Number(valor) || 0));
  }

  function showToast(msg) {
    const toast = $("toast");
    toast.textContent = msg;
    toast.hidden = false;
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => {
      toast.hidden = true;
    }, 2600);
  }

  async function copiarSku(sku) {
    const limpio = String(sku || "").trim();
    if (!limpio) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(limpio);
      } else {
        throw new Error("clipboard_unavailable");
      }
      showToast(`SKU copiado: ${limpio}`);
    } catch (_) {
      try {
        const ta = document.createElement("textarea");
        ta.value = limpio;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
        showToast(`SKU copiado: ${limpio}`);
      } catch (__) {
        showToast("No se pudo copiar el SKU");
      }
    }
  }

  // --- Tema claro / oscuro ---
  function getEffectiveTheme() {
    const meta = document.querySelector('meta[name="color-scheme"]').content;
    if (meta === "light" || meta === "dark") return meta;
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  function updateThemeIcon() {
    const eff = getEffectiveTheme();
    $("themeIcon").textContent = eff === "dark" ? "☀️" : "🌙";
  }

  function toggleTheme() {
    const current = getEffectiveTheme();
    const target = current === "dark" ? "light" : "dark";
    const sysDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const sysTheme = sysDark ? "dark" : "light";
    const meta = document.querySelector('meta[name="color-scheme"]');

    if (target === sysTheme) {
      localStorage.removeItem(STORAGE_THEME);
      meta.content = "light dark";
    } else {
      localStorage.setItem(STORAGE_THEME, target);
      meta.content = target;
    }
    updateThemeIcon();
  }

  // --- Dialogs (light-dismiss fallback para Safari) ---
  function setupDialogs() {
    document.querySelectorAll("[data-close-dialog]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const dlg = $(btn.dataset.closeDialog);
        if (dlg) dlg.close();
      });
    });

    if (!("closedBy" in HTMLDialogElement.prototype)) {
      document.querySelectorAll("dialog.m3-dialog").forEach((dialog) => {
        dialog.addEventListener("click", (event) => {
          if (event.target !== dialog) return;
          const rect = dialog.getBoundingClientRect();
          const inside =
            rect.top <= event.clientY &&
            event.clientY <= rect.top + rect.height &&
            rect.left <= event.clientX &&
            event.clientX <= rect.left + rect.width;
          if (!inside) dialog.close();
        });
      });
    }

    $("scannerDialog").addEventListener("close", stopScanner);
  }

  // --- Navegación ---
  function switchTab(tabId) {
    document.querySelectorAll(".tab-panel").forEach((p) => {
      p.hidden = p.id !== tabId;
    });
    document.querySelectorAll(".nav-item").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === tabId);
    });
  }

  // --- Datos locales (Mis productos) ---
  function loadPropios() {
    try {
      const raw = localStorage.getItem(STORAGE_PROPIOS);
      state.propios = raw ? JSON.parse(raw) : [];
    } catch (_) {
      state.propios = [];
    }
  }

  function savePropios() {
    localStorage.setItem(STORAGE_PROPIOS, JSON.stringify(state.propios));
  }

  function getTodosProductos() {
    const serverProds = state.catalogo?.productos || [];
    return [...state.propios, ...serverProds];
  }

  // --- Auth y carga inicial ---
  async function checkSession() {
    try {
      const res = await fetch("/api/me");
      if (res.ok) {
        state.user = await res.json();
        enterApp();
        return;
      }
    } catch (_) {
      // Si está offline pero hay caché de catálogo, permitir uso offline
      const cached = localStorage.getItem(STORAGE_CACHE);
      if (cached) {
        state.user = { alias: localStorage.getItem(STORAGE_ALIAS) || "Offline", rol: "usuario" };
        enterApp(true);
        return;
      }
    }
    showLogin();
  }

  function showLogin() {
    $("appView").hidden = true;
    $("loginView").hidden = false;
    const lastAlias = localStorage.getItem(STORAGE_ALIAS);
    if (lastAlias) $("loginAlias").value = lastAlias;
  }

  async function enterApp(offlineFallback = false) {
    $("loginView").hidden = true;
    $("appView").hidden = false;
    $("userAliasLabel").textContent = state.user.alias;
    $("navAdmin").hidden = state.user.rol !== "admin";
    loadPropios();
    renderPropios();
    await loadCatalogo(offlineFallback);
    if (state.user.rol === "admin" && !offlineFallback) {
      loadAdminPanel();
    }
  }

  async function loadCatalogo(offlineFallback = false) {
    try {
      if (offlineFallback) throw new Error("offline");
      const res = await fetch("/api/catalogo");
      if (res.status === 401) {
        showLogin();
        return;
      }
      if (!res.ok) throw new Error("Error cargando catálogo");
      const data = await res.json();
      state.catalogo = data;
      localStorage.setItem(STORAGE_CACHE, JSON.stringify(data));
      renderMetaCatalogo(data, false);
    } catch (_) {
      const cached = localStorage.getItem(STORAGE_CACHE);
      if (cached) {
        state.catalogo = JSON.parse(cached);
        renderMetaCatalogo(state.catalogo, true);
      } else {
        $("syncStatus").textContent = "Sin conexión y sin caché";
      }
    }

    renderCategoryChips();
    renderCatalogList();
  }

  function renderMetaCatalogo(data, isOffline) {
    const fechaStr = data.actualizado_en
      ? new Date(data.actualizado_en).toLocaleString("es-CL", {
          day: "2-digit",
          month: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
        })
      : "reciente";
    $("syncStatus").textContent = isOffline
      ? `Sin señal · caché (${fechaStr})`
      : `Actualizado ${fechaStr} · ${data.total_skus} SKUs`;

    const badge = $("campanaBadge");
    if (data.campana && data.campana.activa) {
      const fin = (data.campana.fin || "").split("-").reverse().slice(0, 2).join("-");
      badge.textContent = `🎄 Campaña · hasta ${fin}`;
      badge.hidden = false;
    } else {
      badge.hidden = true;
    }
  }

  // --- Cotizador ---
  function buscarCoincidencias(query, maxItems = 15) {
    const q = normalizar(query);
    if (!q) return [];
    const tokens = q.split(" ").filter(Boolean);
    const matches = [];

    for (const prod of getTodosProductos()) {
      const skusStr = prod.plazas.map((p) => p.sku).join(" ");
      const plazasStr = prod.plazas.map((p) => `${p.plaza} ${p.plaza_codigo}`).join(" ");
      const haystack = normalizar(`${prod.nombre_normalizado || prod.nombre} ${prod.categoria} ${skusStr} ${plazasStr}`);

      if (tokens.every((t) => haystack.includes(t))) {
        const skuExactIdx = prod.plazas.findIndex((p) => normalizar(p.sku) === q);
        matches.push({ prod, skuExactIdx });
        if (matches.length >= maxItems) break;
      }
    }
    return matches;
  }

  function renderSuggestions() {
    const val = $("cotSearchInput").value;
    $("cotClearBtn").hidden = !val;
    const list = $("cotSuggestions");

    if (val.trim().length < 2) {
      list.hidden = true;
      list.innerHTML = "";
      return;
    }

    const matches = buscarCoincidencias(val, 15);
    list.innerHTML = "";

    for (const { prod, skuExactIdx } of matches) {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "suggestion-item";

      const refPlaza = prod.plazas[skuExactIdx >= 0 ? skuExactIdx : 0];
      const extraPlazas = prod.plazas.length > 1 && skuExactIdx < 0 ? ` (+${prod.plazas.length - 1})` : "";
      const left = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = prod.nombre;
      const sub = document.createElement("span");
      sub.className = "suggestion-sub";
      sub.textContent = `${prod.categoria} · ${prod.plazas.length} plaza(s) · SKU: ${refPlaza.sku}${extraPlazas}`;
      left.append(title, sub);

      const right = document.createElement("span");
      right.textContent = formatCLP(refPlaza.precio_normal);

      btn.append(left, right);
      btn.addEventListener("click", () => {
        selectProducto(prod, skuExactIdx >= 0 ? skuExactIdx : 0);
        list.hidden = true;
      });
      li.appendChild(btn);
      list.appendChild(li);
    }

    const liWeb = document.createElement("li");
    const btnWeb = document.createElement("button");
    btnWeb.type = "button";
    btnWeb.className = "suggestion-item";
    const textoLimpio = val.trim();
    btnWeb.innerHTML = matches.length
      ? `<strong>Buscar "${textoLimpio}" en cannonhome.cl</strong><span class="cat-badge">Web</span>`
      : `<span>No está en catálogo · <strong>Buscar "${textoLimpio}" en cannonhome.cl</strong></span><span class="cat-badge">Web</span>`;
    btnWeb.addEventListener("click", () => {
      list.hidden = true;
      buscarWebDirecto(textoLimpio);
    });
    liWeb.appendChild(btnWeb);
    list.appendChild(liWeb);

    list.hidden = false;
  }

  function selectProducto(prod, plazaIdx = 0) {
    state.selectedProd = prod;
    state.selectedPlazaIdx = Math.min(plazaIdx, prod.plazas.length - 1);

    $("cotEmptyState").hidden = true;
    $("cotDirectWebBox").hidden = true;
    $("cotProductCard").hidden = false;
    $("cotProdCat").textContent = prod.local ? `${prod.categoria} · Local` : prod.categoria;
    $("cotProdName").textContent = prod.nombre;
    $("cotWebResults").hidden = true;
    $("cotWebResults").innerHTML = "";

    renderPlazasChips();
    applyPlaza(state.selectedPlazaIdx);
  }

  function renderPlazasChips() {
    const wrap = $("cotPlazasChips");
    wrap.innerHTML = "";
    state.selectedProd.plazas.forEach((p, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `chip ${idx === state.selectedPlazaIdx ? "active" : ""}`;
      btn.textContent = p.plaza;
      btn.addEventListener("click", () => applyPlaza(idx));
      wrap.appendChild(btn);
    });
  }

  const PRECIOS_ESPECIALES_TIENDA = {
    ALCNBLA01A57Z: "Precio tienda: 1× $19.990 · 2× $25.990",
    ALRSGDA01A57Z: "Precio tienda: 1× $25.990 · 2× $30.990",
  };

  function actualizarControlesPlaza(plaza) {
    const skuEl = $("cotProdSku");
    skuEl.textContent = `SKU: ${plaza.sku}`;
    skuEl.dataset.sku = plaza.sku || "";
    $("cotCopySkuBtn").dataset.sku = plaza.sku || "";
    const especial = PRECIOS_ESPECIALES_TIENDA[String(plaza.sku || "").toUpperCase()];
    const banner = $("cotSpecialBanner");
    if (especial) {
      banner.textContent = `${especial} (no se pisa con web)`;
      banner.hidden = false;
    } else {
      banner.hidden = true;
    }
    const dctoOficial = Number(plaza.descuento) || 0;
    const offBtn = $("cotUseOfficialBtn");
    if (dctoOficial > 0) {
      offBtn.textContent = `Usar oficial (${dctoOficial}%)`;
      offBtn.hidden = false;
    } else {
      offBtn.hidden = true;
    }
    setDescuento(dctoOficial);
  }

  function applyPlaza(idx) {
    state.selectedPlazaIdx = idx;
    const plaza = state.selectedProd.plazas[idx];

    document.querySelectorAll("#cotPlazasChips .chip").forEach((c, i) => {
      c.classList.toggle("active", i === idx);
    });

    actualizarControlesPlaza(plaza);

    const sku = String(plaza.sku || "");
    if (sku && !sku.startsWith("MAN-") && !sku.startsWith("LOC-")) {
      consultarWeb(false, { silencioso: true });
    }
  }

  function setDescuento(pct) {
    const val = Math.max(0, Math.min(100, Number(pct) || 0));
    state.descuentoActual = val;

    document.querySelectorAll("#cotDctoChips .chip").forEach((c) => {
      c.classList.toggle("active", Number(c.dataset.dcto) === val);
    });
    const manualInput = $("cotDctoManual");
    const isPreset = [0, 10, 20, 30, 40, 50].includes(val);
    manualInput.value = isPreset ? "" : String(val);

    updateRecibo();
  }

  function updateRecibo() {
    if (!state.selectedProd) return;
    const plaza = state.selectedProd.plazas[state.selectedPlazaIdx];
    const base = Number(plaza.precio_normal) || 0;
    const dcto = state.descuentoActual;
    const ahorro = Math.round(base * (dcto / 100));
    const final = Math.max(0, base - ahorro);

    $("recPrecioBase").textContent = formatCLP(base);
    $("recDctoPct").textContent = `${dcto}%`;
    $("recAhorro").textContent = `-${formatCLP(ahorro)}`;
    $("recPrecioFinal").textContent = formatCLP(final);
  }

  // --- Catálogo ---
  function renderCategoryChips() {
    const wrap = $("catCategoryChips");
    wrap.innerHTML = "";
    const cats = ["Todos", ...(state.catalogo?.categorias || [])];
    cats.forEach((cat) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `chip ${state.catFiltro === cat ? "active" : ""}`;
      btn.textContent = cat;
      btn.addEventListener("click", () => {
        state.catFiltro = cat;
        state.catLimit = 60;
        renderCategoryChips();
        renderCatalogList();
      });
      wrap.appendChild(btn);
    });
  }

  function renderCatalogList() {
    const container = $("catList");
    container.innerHTML = "";
    const prods = state.catalogo?.productos || [];
    const tokens = normalizar(state.catQuery).split(" ").filter(Boolean);

    const filtrados = prods.filter((p) => {
      if (state.catFiltro !== "Todos" && p.categoria !== state.catFiltro) return false;
      if (!tokens.length) return true;
      const skus = p.plazas.map((x) => x.sku).join(" ");
      const hay = normalizar(`${p.nombre_normalizado || p.nombre} ${skus}`);
      return tokens.every((t) => hay.includes(t));
    });

    $("catCountLabel").textContent = `${filtrados.length} productos`;
    const visibles = filtrados.slice(0, state.catLimit);

    const frag = document.createDocumentFragment();
    for (const p of visibles) {
      frag.appendChild(crearTarjetaProducto(p, false));
    }
    container.appendChild(frag);
    $("catMoreWrap").hidden = filtrados.length <= state.catLimit;
  }

  function crearTarjetaProducto(prod, esLocal) {
    const card = document.createElement("article");
    card.className = "cat-card";

    const top = document.createElement("div");
    const badge = document.createElement("span");
    badge.className = "cat-badge";
    badge.textContent = prod.categoria;

    const title = document.createElement("h3");
    title.textContent = prod.nombre;

    const plazasInfo = document.createElement("p");
    plazasInfo.className = "muted small-note";
    plazasInfo.textContent = prod.plazas.map((x) => x.plaza).join(" · ");

    const skusRow = document.createElement("div");
    skusRow.className = "sku-inline";
    const skusVisibles = prod.plazas.slice(0, 2);
    skusVisibles.forEach((px) => {
      const btnSku = document.createElement("button");
      btnSku.type = "button";
      btnSku.className = "sku-chip-copy";
      btnSku.title = `Copiar SKU ${px.sku}`;
      btnSku.textContent = prod.plazas.length > 1 ? `${px.plaza}: ${px.sku}` : `SKU: ${px.sku}`;
      btnSku.addEventListener("click", (ev) => {
        ev.stopPropagation();
        copiarSku(px.sku);
      });
      skusRow.appendChild(btnSku);
    });
    if (prod.plazas.length > 2) {
      const mas = document.createElement("span");
      mas.textContent = `+${prod.plazas.length - 2} más`;
      skusRow.appendChild(mas);
    }

    top.append(badge, title, plazasInfo, skusRow);

    const bottom = document.createElement("div");
    bottom.className = "row-between";

    const precios = prod.plazas.map((x) => x.precio_normal);
    const minP = Math.min(...precios);
    const priceEl = document.createElement("span");
    priceEl.className = "cat-card-price";
    priceEl.textContent = prod.plazas.length > 1 ? `Desde ${formatCLP(minP)}` : formatCLP(minP);

    const btns = document.createElement("div");
    btns.className = "row-between gap-sm";

    const btnCot = document.createElement("button");
    btnCot.type = "button";
    btnCot.className = "btn btn-tonal btn-sm";
    btnCot.textContent = "Cotizar";
    btnCot.addEventListener("click", () => {
      selectProducto(prod, 0);
      switchTab("tabCotizador");
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
    btns.appendChild(btnCot);

    if (esLocal) {
      const btnDel = document.createElement("button");
      btnDel.type = "button";
      btnDel.className = "btn btn-ghost btn-sm";
      btnDel.textContent = "Borrar";
      btnDel.addEventListener("click", () => {
        state.propios = state.propios.filter((x) => x.id !== prod.id);
        savePropios();
        renderPropios();
        showToast("Producto local eliminado");
      });
      btns.appendChild(btnDel);
    }

    bottom.append(priceEl, btns);
    card.append(top, bottom);
    return card;
  }

  function renderPropios() {
    const list = $("propiosList");
    list.innerHTML = "";
    $("propiosEmpty").hidden = state.propios.length > 0;
    for (const p of state.propios) {
      list.appendChild(crearTarjetaProducto(p, true));
    }
  }

  // --- Agregar producto (compartido o local) ---
  function openAddDialog(destinoDefault) {
    $("addError").hidden = true;
    $("addProductForm").reset();
    $("addPlaza").value = "Única";
    $("addDescuento").value = "0";
    $("addDestino").value = destinoDefault;
    $("addProductDialog").showModal();
  }

  async function handleAddSubmit(event) {
    event.preventDefault();
    const err = $("addError");
    err.hidden = true;

    const nombre = $("addNombre").value.trim();
    const categoria = $("addCategoria").value;
    const plaza = $("addPlaza").value.trim() || "Única";
    const precio = Number($("addPrecio").value);
    const descuento = Number($("addDescuento").value) || 0;
    const destino = $("addDestino").value;

    if (!nombre || precio <= 0) {
      err.textContent = "Ingresa un nombre y un precio mayor a 0.";
      err.hidden = false;
      return;
    }

    if (destino === "local") {
      state.propios.unshift({
        id: `LOC-${Date.now()}`,
        local: true,
        nombre,
        nombre_normalizado: normalizar(nombre),
        categoria,
        plazas: [
          {
            sku: `LOC-${Math.floor(Math.random() * 9000 + 1000)}`,
            plaza_codigo: plaza,
            plaza,
            precio_normal: precio,
            descuento,
          },
        ],
      });
      savePropios();
      renderPropios();
      $("addProductDialog").close();
      showToast("Guardado en Mis productos");
      return;
    }

    try {
      const res = await fetch("/api/catalogo/manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nombre,
          categoria,
          plaza_codigo: plaza,
          precio_normal: precio,
          descuento,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "No se pudo guardar");
      $("addProductDialog").close();
      showToast("Agregado al catálogo compartido");
      await loadCatalogo();
    } catch (e) {
      err.textContent = e.message;
      err.hidden = false;
    }
  }

  // --- Escáner SKU ---
  const SCAN_FORMATS_ZXING = [
    "EAN-13",
    "EAN-8",
    "Code128",
    "Code39",
    "UPC-A",
    "UPC-E",
    "ITF",
    "QRCode",
  ];

  function buscarPorSkuExacto(codigo) {
    const raw = String(codigo || "").trim();
    if (!raw) return false;
    const candidatos = Array.from(
      new Set([
        normalizar(raw),
        normalizar(raw.replace(/^0+/, "")),
        normalizar(raw.replace(/[\s-]+/g, "")),
      ].filter(Boolean))
    );
    for (const candidato of candidatos) {
      for (const prod of getTodosProductos()) {
        const idx = prod.plazas.findIndex((p) => {
          const skuNorm = normalizar(p.sku);
          return skuNorm === candidato || skuNorm.replace(/[\s-]+/g, "") === candidato;
        });
        if (idx >= 0) {
          selectProducto(prod, idx);
          $("scannerDialog").close();
          showToast(`SKU encontrado: ${prod.plazas[idx].sku}`);
          return true;
        }
      }
    }
    return false;
  }

  function resolverCodigoEscaneado(codigo) {
    const limpio = String(codigo || "").trim();
    if (!limpio) return false;
    if (buscarPorSkuExacto(limpio)) {
      navigator.vibrate?.(50);
      return true;
    }
    navigator.vibrate?.([40, 40, 40]);
    $("manualSkuInput").value = limpio;
    if ($("cotSearchInput")) $("cotSearchInput").value = limpio;
    $("scannerDialog").close();
    showToast(`Código ${limpio} no está en Excel · buscando en web…`);
    buscarWebDirecto(limpio);
    return true;
  }

  function stopScanner() {
    state.scannerLoopActive = false;
    if (state.scannerTimer) {
      clearTimeout(state.scannerTimer);
      state.scannerTimer = null;
    }
    if (state.scannerTrack && state.scannerTorchOn) {
      state.scannerTrack.applyConstraints({ advanced: [{ torch: false }] }).catch(() => {});
    }
    if (state.scannerStream) {
      state.scannerStream.getTracks().forEach((t) => t.stop());
      state.scannerStream = null;
    }
    state.scannerTrack = null;
    state.scannerTorchOn = false;
    state.scannerZoomOn = false;
    const video = $("scannerVideo");
    video.pause();
    video.srcObject = null;
    video.hidden = true;
    $("scannerOverlay").hidden = true;
    $("scannerControls").hidden = true;
    $("scannerTorchBtn").hidden = true;
    $("scannerZoomBtn").hidden = true;
    $("scannerTorchBtn").textContent = "Linterna";
    $("scannerZoomBtn").textContent = "Zoom 1×";
  }

  function initZxingWasm() {
    if (!window.ZXingWASM) return false;
    if (!state.zxingReady) {
      window.ZXingWASM.setZXingModuleOverrides({
        locateFile: (path, prefix) =>
          path.endsWith(".wasm")
            ? "/static/vendor/zxing/zxing_reader.wasm"
            : prefix + path,
      });
      state.zxingReady = true;
    }
    return true;
  }

  async function configurarControlesCamara(track) {
    state.scannerTrack = track;
    const caps = track.getCapabilities ? track.getCapabilities() : {};

    if (Array.isArray(caps.focusMode) && caps.focusMode.includes("continuous")) {
      track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }).catch(() => {});
    }

    const torchBtn = $("scannerTorchBtn");
    if (caps.torch) {
      torchBtn.hidden = false;
      torchBtn.onclick = async () => {
        state.scannerTorchOn = !state.scannerTorchOn;
        try {
          await track.applyConstraints({ advanced: [{ torch: state.scannerTorchOn }] });
          torchBtn.textContent = state.scannerTorchOn ? "Linterna ON" : "Linterna";
        } catch (_) {
          state.scannerTorchOn = false;
        }
      };
    }

    const zoomBtn = $("scannerZoomBtn");
    if (caps.zoom && caps.zoom.max > caps.zoom.min) {
      const zMin = Math.max(caps.zoom.min, 1);
      const zMax = Math.min(caps.zoom.max, 2.2);
      if (zMax > zMin + 0.2) {
        zoomBtn.hidden = false;
        zoomBtn.onclick = async () => {
          state.scannerZoomOn = !state.scannerZoomOn;
          const target = state.scannerZoomOn ? zMax : zMin;
          try {
            await track.applyConstraints({ advanced: [{ zoom: target }] });
            zoomBtn.textContent = state.scannerZoomOn ? `Zoom ${target.toFixed(1)}×` : "Zoom 1×";
          } catch (_) {
            state.scannerZoomOn = false;
          }
        };
      }
    }
  }

  function capturarRoiImageData(video) {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!vw || !vh) return null;

    if (!state.scannerCanvas) {
      state.scannerCanvas = document.createElement("canvas");
    }
    const sx = Math.round(vw * 0.07);
    const sy = Math.round(vh * 0.28);
    const sw = Math.round(vw * 0.86);
    const sh = Math.round(vh * 0.44);

    const scale = sw > 1280 ? 1280 / sw : 1;
    const dw = Math.max(1, Math.round(sw * scale));
    const dh = Math.max(1, Math.round(sh * scale));

    const canvas = state.scannerCanvas;
    if (canvas.width !== dw || canvas.height !== dh) {
      canvas.width = dw;
      canvas.height = dh;
    }
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, dw, dh);
    return ctx.getImageData(0, 0, dw, dh);
  }

  async function obtenerStreamCamara() {
    // Sin mínimos estrictos (min: 1280) porque iOS Safari en vertical rechaza con OverconstrainedError
    const intentos = [
      {
        audio: false,
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
      },
      {
        audio: false,
        video: {
          facingMode: { ideal: "environment" },
        },
      },
      {
        audio: false,
        video: true,
      },
    ];

    let ultimoError = null;
    for (const constraints of intentos) {
      try {
        return await navigator.mediaDevices.getUserMedia(constraints);
      } catch (err) {
        ultimoError = err;
        if (
          err?.name === "NotAllowedError" ||
          err?.name === "PermissionDeniedError" ||
          err?.name === "NotFoundError"
        ) {
          throw err;
        }
      }
    }
    throw ultimoError;
  }

  async function openScanner() {
    const dialog = $("scannerDialog");
    dialog.showModal();
    const status = $("scannerStatus");
    const hint = $("scannerHint");
    status.hidden = false;
    status.textContent = "Iniciando cámara…";

    if (!navigator.mediaDevices?.getUserMedia) {
      status.textContent = "Cámara no disponible en este navegador. Escribe el SKU abajo.";
      return;
    }

    const useZxing = initZxingWasm();
    const hasNative = "BarcodeDetector" in window;
    if (!useZxing && !hasNative) {
      status.textContent = "Escáner no disponible en este navegador. Escribe el SKU abajo.";
      return;
    }

    try {
      const stream = await obtenerStreamCamara();
      if (!dialog.open) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      state.scannerStream = stream;
      const video = $("scannerVideo");
      video.playsInline = true;
      video.muted = true;
      video.autoplay = true;
      video.hidden = false;
      video.srcObject = stream;
      try {
        await video.play();
      } catch (playErr) {
        if (playErr?.name !== "AbortError") throw playErr;
      }

      const track = stream.getVideoTracks()[0];
      if (track) await configurarControlesCamara(track);

      status.hidden = true;
      $("scannerOverlay").hidden = false;
      $("scannerControls").hidden = false;
      hint.textContent = "Centra el código de barras en la franja";

      const nativeDetector = !useZxing && hasNative
        ? new BarcodeDetector({
            formats: ["code_128", "ean_13", "ean_8", "upc_a", "upc_e", "itf", "qr_code", "code_39"],
          })
        : null;

      let ultimoCandidato = "";
      let ultimoTiempo = 0;
      let conteo = 0;
      state.scannerLoopActive = true;

      const tick = async () => {
        if (!state.scannerLoopActive) return;
        try {
          let val = "";
          if (useZxing) {
            const imgData = capturarRoiImageData(video);
            if (imgData) {
              const res = await window.ZXingWASM.readBarcodes(imgData, {
                formats: SCAN_FORMATS_ZXING,
                tryHarder: true,
                tryRotate: true,
                maxNumberOfSymbols: 1,
              });
              if (res.length && res[0].isValid !== false && res[0].text) {
                val = res[0].text.trim();
              }
            }
          } else if (nativeDetector) {
            const codes = await nativeDetector.detect(video);
            if (codes.length && codes[0].rawValue) {
              val = codes[0].rawValue.trim();
            }
          }

          if (val.length >= 4) {
            // Si calza exacto en el catálogo local, abrir de inmediato
            if (buscarPorSkuExacto(val)) {
              navigator.vibrate?.(50);
              return;
            }
            // Si no está en el catálogo local, exigir 2 lecturas idénticas para evitar letras basura
            const ahora = Date.now();
            if (val === ultimoCandidato && ahora - ultimoTiempo < 1400) {
              conteo += 1;
            } else {
              ultimoCandidato = val;
              conteo = 1;
            }
            ultimoTiempo = ahora;
            hint.textContent = `Leyendo ${val}…`;
            if (conteo >= 2) {
              resolverCodigoEscaneado(val);
              return;
            }
          }
        } catch (_) {}

        if (state.scannerLoopActive) {
          state.scannerTimer = setTimeout(tick, 130);
        }
      };

      state.scannerTimer = setTimeout(tick, 180);
    } catch (err) {
      const nombre = err?.name || "";
      if (nombre === "NotAllowedError" || nombre === "PermissionDeniedError") {
        status.textContent = "Permiso de cámara bloqueado. Actívalo en Safari o ingresa el SKU abajo.";
      } else if (nombre === "NotFoundError" || nombre === "DevicesNotFoundError") {
        status.textContent = "No se detectó cámara disponible. Ingresa el SKU abajo.";
      } else {
        status.textContent = "No se pudo abrir la cámara. Ingresa el SKU abajo.";
      }
    }
  }

  async function buscarWebDirecto(query) {
    const box = $("cotDirectWebBox");
    $("cotEmptyState").hidden = true;
    $("cotProductCard").hidden = true;
    box.hidden = false;
    box.innerHTML = `<p class="muted small-note">Buscando "${query}" en cannonhome.cl…</p>`;

    const pareceSku = /^[a-z0-9-_]{4,}$/i.test(query) && /\d/.test(query);
    const params = new URLSearchParams({
      sku: pareceSku ? query.toUpperCase() : "",
      nombre: query,
      plaza: "",
    });

    try {
      const res = await fetch(`/api/web?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "No se pudo consultar cannonhome.cl");

      if (data.catalogo_actualizado) {
        loadCatalogo(true).catch(() => {});
      }

      const resultados = data.resultados || [];
      box.innerHTML = "";
      if (!resultados.length) {
        box.innerHTML = `<p class="muted small-note">Sin resultados en cannonhome.cl para "${query}".</p>`;
        return;
      }

      const titulo = document.createElement("span");
      titulo.className = "section-label";
      titulo.textContent = `Resultados en cannonhome.cl (${resultados.length})`;
      box.appendChild(titulo);

      resultados.forEach((item) => {
        const card = document.createElement("div");
        card.className = "web-result-card";
        const stockTxt = item.stock ? "Con stock" : "Sin stock";

        card.innerHTML = `
          <div class="row-between">
            <span class="cat-badge">${item.sku || "WEB"}</span>
            <span class="small-note">${stockTxt}</span>
          </div>
          <strong>${item.nombre}</strong>
          <div class="row-between">
            <span class="muted small-note">Normal: ${formatCLP(item.precio_normal)}</span>
            <strong class="ahorro-text">Web: ${formatCLP(item.precio_oferta)} (-${item.descuento}%)</strong>
          </div>
        `;

        const actions = document.createElement("div");
        actions.className = "actions-row";

        if (item.sku) {
          const btnCopyWeb = document.createElement("button");
          btnCopyWeb.type = "button";
          btnCopyWeb.className = "btn btn-tonal btn-xs";
          btnCopyWeb.textContent = `Copiar ${item.sku}`;
          btnCopyWeb.addEventListener("click", () => copiarSku(item.sku));
          actions.appendChild(btnCopyWeb);
        }

        const btnCot = document.createElement("button");
        btnCot.type = "button";
        btnCot.className = "btn btn-tonal btn-sm";
        btnCot.textContent = "Cotizar este precio";
        btnCot.addEventListener("click", () => {
          selectProducto({
            nombre: item.nombre,
            categoria: "cannonhome.cl",
            plazas: [{
              sku: item.sku || "WEB",
              plaza_codigo: "Única",
              plaza: "Web",
              precio_normal: item.precio_normal,
              descuento: item.descuento,
            }],
          }, 0);
        });

        const link = document.createElement("a");
        link.href = item.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.className = "btn btn-outline btn-sm";
        link.textContent = "Abrir web ↗";

        actions.append(btnCot, link);
        card.appendChild(actions);
        box.appendChild(card);
      });
    } catch (e) {
      box.innerHTML = `<p class="error-banner">${e.message}</p>`;
    }
  }

  // --- Proxy cannonhome.cl ---
  async function consultarWeb(forzar = false, opts = {}) {
    if (!state.selectedProd) return;
    const silencioso = Boolean(opts.silencioso);
    const prodRef = state.selectedProd;
    const plazaIdxRef = state.selectedPlazaIdx;
    const plaza = prodRef.plazas[plazaIdxRef];
    const seq = ++state.webQuerySeq;

    const box = $("cotWebResults");
    box.hidden = false;
    box.innerHTML = `<p class="muted small-note">${
      silencioso ? "Verificando precio en SQLite / cannonhome.cl…" : "Consultando cannonhome.cl…"
    }</p>`;

    const params = new URLSearchParams({
      sku: plaza.sku.startsWith("MAN-") || plaza.sku.startsWith("LOC-") ? "" : plaza.sku,
      nombre: prodRef.nombre,
      plaza: plaza.plaza_codigo || plaza.plaza,
      forzar: forzar ? "1" : "0",
    });

    try {
      const res = await fetch(`/api/web?${params.toString()}`);
      const data = await res.json();
      if (seq !== state.webQuerySeq) return;
      if (!res.ok) throw new Error(data.detail || "Error consultando cannonhome.cl");

      box.innerHTML = "";
      const resultados = data.resultados || [];
      if (!resultados.length) {
        box.innerHTML = `<p class="muted small-note">No se encontró coincidencia exacta en cannonhome.cl.</p>`;
        return;
      }

      const principal = resultados[0];
      const skuKey = String(plaza.sku || "").toUpperCase();
      const esEspecialTienda = Boolean(PRECIOS_ESPECIALES_TIENDA[skuKey]);
      const mismoSku =
        principal.sku &&
        plaza.sku &&
        normalizar(principal.sku) === normalizar(plaza.sku);
      if (!esEspecialTienda && (mismoSku || principal.encontrado_por === "sku") && Number(principal.precio_normal) > 0) {
        const cambioPrecio =
          Number(plaza.precio_normal) !== Number(principal.precio_normal) ||
          Number(plaza.descuento) !== Number(principal.descuento);
        if (cambioPrecio) {
          plaza.precio_normal = Number(principal.precio_normal);
          plaza.descuento = Number(principal.descuento) || 0;
          if (state.selectedProd === prodRef && state.selectedPlazaIdx === plazaIdxRef) {
            actualizarControlesPlaza(plaza);
          }
          showToast("Precio actualizado y guardado desde cannonhome.cl");
        }
      }

      if (data.catalogo_actualizado) {
        loadCatalogo(true).catch(() => {});
      }

      const head = document.createElement("div");
      head.className = "row-between";
      const lbl = document.createElement("span");
      lbl.className = "muted small-note";
      const origenTxt =
        data.cache === "fresco" || data.cache === "vencido"
          ? "SQLite (caché web)"
          : data.cache === "memoria"
            ? "Memoria"
            : "cannonhome.cl (guardado en SQLite)";
      lbl.textContent = `Origen: ${origenTxt}`;
      const btnForzar = document.createElement("button");
      btnForzar.type = "button";
      btnForzar.className = "link-btn";
      btnForzar.textContent = "Forzar actualización";
      btnForzar.addEventListener("click", () => consultarWeb(true));
      head.append(lbl, btnForzar);
      box.appendChild(head);

      resultados.forEach((item) => {
        const card = document.createElement("div");
        card.className = "web-result-card";
        const tag = item.encontrado_por === "sku" ? "Encontrado por SKU" : "Encontrado por nombre";
        const stockTxt = item.stock ? "Con stock" : "Sin stock";

        card.innerHTML = `
          <div class="row-between">
            <span class="cat-badge">${tag}</span>
            <span class="small-note">${stockTxt}</span>
          </div>
          <strong>${item.nombre}</strong>
          <div class="row-between">
            <span class="muted small-note">Normal: ${formatCLP(item.precio_normal)}</span>
            <strong class="ahorro-text">Web: ${formatCLP(item.precio_oferta)} (-${item.descuento}%)</strong>
          </div>
          <a href="${item.url}" target="_blank" rel="noopener noreferrer" class="link-btn">Ver en cannonhome.cl ↗</a>
        `;
        if (item.sku) {
          const skuBtn = document.createElement("button");
          skuBtn.type = "button";
          skuBtn.className = "sku-chip-copy";
          skuBtn.textContent = `SKU: ${item.sku}`;
          skuBtn.title = "Copiar SKU web";
          skuBtn.addEventListener("click", () => copiarSku(item.sku));
          card.insertBefore(skuBtn, card.querySelector("strong"));
        }
        box.appendChild(card);
      });
    } catch (e) {
      if (seq !== state.webQuerySeq) return;
      if (silencioso) {
        box.innerHTML = `<p class="muted small-note">Sin conexión con cannonhome.cl · usando precio guardado.</p>`;
      } else {
        box.innerHTML = `<p class="error-banner">${e.message}</p>`;
      }
    }
  }

  // --- Panel Admin ---
  async function loadAdminPanel() {
    if (state.user?.rol !== "admin") return;
    try {
      const [revRes, sesRes, campRes, histRes] = await Promise.all([
        fetch("/api/admin/revision"),
        fetch("/api/admin/sesiones"),
        fetch("/api/admin/campana"),
        fetch("/api/admin/historial-web"),
      ]);
      if (revRes.ok) renderAdminRevision((await revRes.json()).pendientes || []);
      if (sesRes.ok) renderAdminSesiones((await sesRes.json()).sesiones || []);
      if (campRes.ok) {
        const c = await campRes.json();
        $("admCampActiva").checked = Boolean(c.campana_activa);
        $("admCampNombre").value = c.campana_nombre || "";
        $("admCampFin").value = c.campana_fin || "";
      }
      if (histRes.ok) {
        const h = await histRes.json();
        renderAdminWebGuardados(h.guardados || [], h.total_guardados || 0);
        renderAdminHistorial(h.historial || []);
      }
    } catch (_) {}
  }

  function formatFechaCorta(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString("es-CL", { dateStyle: "short", timeStyle: "short" });
  }

  function renderAdminWebGuardados(guardados, total) {
    $("adminWebCount").textContent = `${total} en SQLite`;
    const list = $("adminWebGuardadosList");
    list.innerHTML = "";
    if (!guardados.length) {
      list.innerHTML = `<p class="muted small-note">Aún no hay precios web guardados.</p>`;
      return;
    }
    guardados.forEach((g) => {
      const row = document.createElement("div");
      row.className = "admin-row";
      row.innerHTML = `
        <div class="row-between">
          <strong>${g.nombre || g.sku}</strong>
          <strong class="ahorro-text">${formatCLP(g.precio_oferta || g.precio_normal)} (-${g.descuento || 0}%)</strong>
        </div>
        <div class="row-between">
          <span class="muted small-note">SKU: ${g.sku} · Normal: ${formatCLP(g.precio_normal)}</span>
          <span class="muted small-note">${formatFechaCorta(g.revisado_en)}</span>
        </div>
      `;
      list.appendChild(row);
    });
  }

  function renderAdminHistorial(historial) {
    const list = $("adminHistorialList");
    list.innerHTML = "";
    if (!historial.length) {
      list.innerHTML = `<p class="muted small-note">Sin cambios de precio registrados todavía.</p>`;
      return;
    }
    historial.forEach((h) => {
      const row = document.createElement("div");
      row.className = "admin-row";
      row.innerHTML = `
        <div class="row-between">
          <strong>SKU: ${h.sku}</strong>
          <span class="muted small-note">${formatFechaCorta(h.detectado_en)}</span>
        </div>
        <span class="small-note">Normal: ${formatCLP(h.precio_normal_anterior)} → ${formatCLP(h.precio_normal_nuevo)} · Oferta: ${formatCLP(h.precio_oferta_anterior)} → ${formatCLP(h.precio_oferta_nuevo)}</span>
      `;
      list.appendChild(row);
    });
  }

  function renderAdminRevision(pendientes) {
    const badge = $("adminRevBadge");
    const navBadge = $("navAdminBadge");
    badge.textContent = `${pendientes.length} por revisar`;
    badge.hidden = pendientes.length === 0;
    navBadge.textContent = String(pendientes.length);
    navBadge.hidden = pendientes.length === 0;

    const list = $("adminRevisionList");
    list.innerHTML = "";
    if (!pendientes.length) {
      list.innerHTML = `<p class="muted small-note">Sin productos manuales pendientes.</p>`;
      return;
    }

    pendientes.forEach((p) => {
      const row = document.createElement("div");
      row.className = "admin-row";
      row.innerHTML = `
        <div class="row-between">
          <strong>${p.nombre}</strong>
          <span class="small-note">${p.plaza} · ${formatCLP(p.precio_normal)} (-${p.descuento}%)</span>
        </div>
        <span class="muted small-note">Por: ${p.autor || "Anónimo"} · ${p.categoria}</span>
      `;
      const actions = document.createElement("div");
      actions.className = "actions-row";

      const btnOk = document.createElement("button");
      btnOk.type = "button";
      btnOk.className = "btn btn-tonal btn-sm";
      btnOk.textContent = "Aprobar";
      btnOk.addEventListener("click", () => resolverRevision(p.sku, "aprobar"));

      const btnRej = document.createElement("button");
      btnRej.type = "button";
      btnRej.className = "btn btn-outline btn-sm";
      btnRej.textContent = "Rechazar";
      btnRej.addEventListener("click", () => resolverRevision(p.sku, "rechazar"));

      actions.append(btnOk, btnRej);
      row.appendChild(actions);
      list.appendChild(row);
    });
  }

  async function resolverRevision(sku, accion) {
    const res = await fetch(`/api/admin/revision/${encodeURIComponent(sku)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accion }),
    });
    if (res.ok) {
      showToast(accion === "aprobar" ? "Producto aprobado" : "Producto ocultado");
      await loadAdminPanel();
      await loadCatalogo();
    }
  }

  function renderAdminSesiones(lista) {
    const wrap = $("adminSesionesList");
    wrap.innerHTML = "";
    lista.forEach((s) => {
      const row = document.createElement("div");
      row.className = "admin-row";
      const estado = s.online ? "🟢 En línea" : "⚪ Inactivo";
      row.innerHTML = `
        <div class="row-between">
          <strong>${s.alias} (${s.rol})</strong>
          <span class="small-note">${estado}</span>
        </div>
        <span class="muted small-note">${(s.dispositivo || "").slice(0, 65)}</span>
      `;
      const btnExp = document.createElement("button");
      btnExp.type = "button";
      btnExp.className = "btn btn-ghost btn-sm";
      btnExp.textContent = "Expulsar";
      btnExp.addEventListener("click", async () => {
        const res = await fetch(`/api/admin/sesiones/${encodeURIComponent(s.id)}`, { method: "DELETE" });
        if (res.ok) {
          showToast(`Sesión de ${s.alias} cerrada`);
          loadAdminPanel();
        }
      });
      row.appendChild(btnExp);
      wrap.appendChild(row);
    });
  }

  async function handleAdminUpload(e) {
    e.preventDefault();
    const file = $("adminExcelInput").files[0];
    if (!file) return;
    const fd = new FormData();
    fd.append("archivo", file);
    const res = await fetch("/api/admin/catalogo", { method: "POST", body: fd });
    const data = await res.json();
    if (res.ok) {
      showToast(`Catálogo actualizado (${data.total_skus} SKUs)`);
      $("adminUploadForm").reset();
      await loadCatalogo();
    } else {
      showToast(data.detail || "Error al subir Excel");
    }
  }

  async function handleAdminCampana(e) {
    e.preventDefault();
    const res = await fetch("/api/admin/campana", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        campana_activa: $("admCampActiva").checked,
        campana_nombre: $("admCampNombre").value.trim(),
        campana_fin: $("admCampFin").value,
      }),
    });
    if (res.ok) {
      showToast("Campaña actualizada");
      await loadCatalogo();
    }
  }

  async function handleAdminRotar(e) {
    e.preventDefault();
    const nueva_clave = $("admNuevaClave").value.trim();
    const res = await fetch("/api/admin/rotar-clave", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nueva_clave }),
    });
    const data = await res.json();
    if (res.ok) {
      $("admNuevaClave").value = "";
      showToast(`Clave rotada (${data.sesiones_cerradas} sesiones cerradas)`);
      loadAdminPanel();
    } else {
      showToast(data.detail || "No se pudo rotar la clave");
    }
  }

  // --- Eventos ---
  function bindEvents() {
    $("themeToggleBtn").addEventListener("click", toggleTheme);

    $("loginForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const err = $("loginError");
      err.hidden = true;
      const alias = $("loginAlias").value.trim();
      const clave = $("loginClave").value;
      const btn = $("loginBtn");
      btn.disabled = true;

      try {
        const res = await fetch("/api/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ alias, clave }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.detail || "No se pudo iniciar sesión");
        }
        localStorage.setItem(STORAGE_ALIAS, alias);
        state.user = { alias: data.alias, rol: data.rol };
        $("loginClave").value = "";
        await enterApp();
      } catch (ex) {
        err.textContent = ex.message;
        err.hidden = false;
      } finally {
        btn.disabled = false;
      }
    });

    $("logoutBtn").addEventListener("click", async () => {
      await fetch("/api/logout", { method: "POST" }).catch(() => {});
      state.user = null;
      showLogin();
    });

    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    $("cotSearchInput").addEventListener("input", renderSuggestions);
    $("cotClearBtn").addEventListener("click", () => {
      $("cotSearchInput").value = "";
      renderSuggestions();
      $("cotSearchInput").focus();
    });

    document.querySelectorAll("#cotDctoChips .chip").forEach((btn) => {
      btn.addEventListener("click", () => setDescuento(btn.dataset.dcto));
    });
    $("cotDctoManual").addEventListener("input", (e) => {
      if (e.target.value !== "") setDescuento(e.target.value);
    });
    $("cotUseOfficialBtn").addEventListener("click", () => {
      const plaza = state.selectedProd.plazas[state.selectedPlazaIdx];
      setDescuento(plaza.descuento || 0);
    });

    $("cotProdSku").addEventListener("click", () => {
      const sku = $("cotProdSku").dataset.sku || state.selectedProd?.plazas?.[state.selectedPlazaIdx]?.sku;
      copiarSku(sku);
    });
    $("cotCopySkuBtn").addEventListener("click", () => {
      const sku = $("cotCopySkuBtn").dataset.sku || state.selectedProd?.plazas?.[state.selectedPlazaIdx]?.sku;
      copiarSku(sku);
    });

    $("cotCopyBtn").addEventListener("click", async () => {
      if (!state.selectedProd) return;
      const plaza = state.selectedProd.plazas[state.selectedPlazaIdx];
      const txt = [
        `*${state.selectedProd.nombre}* (${plaza.plaza})`,
        `SKU: ${plaza.sku}`,
        `Normal: ${$("recPrecioBase").textContent}`,
        `Descuento: ${state.descuentoActual}% (${$("recAhorro").textContent})`,
        `Final: *${$("recPrecioFinal").textContent}*`,
      ].join("\n");
      try {
        await navigator.clipboard.writeText(txt);
        showToast("Cotización copiada");
      } catch (_) {
        showToast("No se pudo copiar al portapapeles");
      }
    });

    $("cotCartelBtn").addEventListener("click", () => {
      if (!state.selectedProd) return;
      const plaza = state.selectedProd.plazas[state.selectedPlazaIdx];
      const sku = plaza?.sku || "";
      window.location.href = sku ? `/carteles?sku=${encodeURIComponent(sku)}` : "/carteles";
    });

    $("cotWebBtn").addEventListener("click", () => consultarWeb(false));

    $("adminRefreshBtn").addEventListener("click", loadAdminPanel);
    $("adminUploadForm").addEventListener("submit", handleAdminUpload);
    $("adminCampanaForm").addEventListener("submit", handleAdminCampana);
    $("adminRotarForm").addEventListener("submit", handleAdminRotar);

    $("catSearchInput").addEventListener("input", (e) => {
      state.catQuery = e.target.value;
      state.catLimit = 60;
      renderCatalogList();
    });
    $("catMoreBtn").addEventListener("click", () => {
      state.catLimit += 60;
      renderCatalogList();
    });
    $("catRefreshBtn").addEventListener("click", () => loadCatalogo(false));

    $("openAddModalBtn").addEventListener("click", () => openAddDialog("compartido"));
    $("openAddLocalBtn").addEventListener("click", () => openAddDialog("local"));
    $("addProductForm").addEventListener("submit", handleAddSubmit);

    $("scanSkuBtn").addEventListener("click", openScanner);
    $("manualSkuForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const val = $("manualSkuInput").value.trim();
      if (!val) return;
      resolverCodigoEscaneado(val);
    });
  }

  function registerSW() {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }

  // --- Init ---
  updateThemeIcon();
  setupDialogs();
  bindEvents();
  registerSW();
  checkSession();
})();
