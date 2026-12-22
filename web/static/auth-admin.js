(function () {
  "use strict";

  const loginOverlay = document.getElementById("cannonLoginOverlay");
  const loginForm = document.getElementById("cannonLoginForm");
  const loginAlias = document.getElementById("cannonLoginAlias");
  const loginClave = document.getElementById("cannonLoginClave");
  const loginError = document.getElementById("cannonLoginError");
  const loginSubmit = document.getElementById("cannonLoginSubmit");

  const openAdminBtn = document.getElementById("openAdminBtn");
  const authSessionBtn = document.getElementById("authSessionBtn");
  const authSessionLabel = document.getElementById("authSessionLabel");

  const adminDialog = document.getElementById("cannonAdminDialog");
  const adminCloseBtn = document.getElementById("cannonAdminCloseBtn");
  const adminExcelForm = document.getElementById("adminExcelForm");
  const adminExcelInput = document.getElementById("adminExcelInput");
  const adminExcelStatus = document.getElementById("adminExcelStatus");
  const adminCampanaForm = document.getElementById("adminCampanaForm");
  const adminCampanaActiva = document.getElementById("adminCampanaActiva");
  const adminCampanaNombre = document.getElementById("adminCampanaNombre");
  const adminCampanaFin = document.getElementById("adminCampanaFin");
  const adminClaveActual = document.getElementById("adminClaveActual");
  const adminClaveForm = document.getElementById("adminClaveForm");
  const adminNuevaClave = document.getElementById("adminNuevaClave");
  const adminRevisionCount = document.getElementById("adminRevisionCount");
  const adminRevisionList = document.getElementById("adminRevisionList");
  const adminSesionesCount = document.getElementById("adminSesionesCount");
  const adminSesionesList = document.getElementById("adminSesionesList");

  let currentUser = null;
  let fallbackActive = false;

  function formatearFechaCorta(iso) {
    if (!iso) return "";
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return "";
      return d.toLocaleDateString("es-CL", { day: "2-digit", month: "2-digit", year: "numeric" });
    } catch {
      return "";
    }
  }

  function mostrarBannerRespaldo(activo, updatedAt) {
    fallbackActive = Boolean(activo);
    let banner = document.getElementById("cannonFallbackBanner");
    if (!fallbackActive) {
      if (banner) banner.hidden = true;
      document.body.classList.remove("has-fallback-banner");
      return;
    }
    if (!banner) {
      banner = document.createElement("div");
      banner.id = "cannonFallbackBanner";
      banner.className = "cannon-fallback-banner";
      banner.setAttribute("role", "status");
      banner.setAttribute("aria-live", "polite");
      document.body.prepend(banner);
    }
    const fecha = formatearFechaCorta(updatedAt);
    banner.textContent = fecha
      ? `Modo respaldo activo (solo lectura) · Precios al ${fecha}`
      : "Modo respaldo activo (solo lectura)";
    banner.hidden = false;
    document.body.classList.add("has-fallback-banner");
    if (openAdminBtn) openAdminBtn.hidden = true;
  }

  async function apiJson(url, opts) {
    const res = await fetch(url, { ...(opts || {}), credentials: "same-origin" });
    const esFallback = res.headers.get("X-Cannon-Mode") === "fallback";
    if (res.status === 401) {
      if (esFallback) mostrarBannerRespaldo(true);
      showLogin();
      throw new Error("No autenticado");
    }
    const data = await res.json().catch(() => ({}));
    if (esFallback || data.fallback === true) {
      mostrarBannerRespaldo(true, data.updated_at || data.meta?.updatedAt || "");
    } else if (res.ok && !esFallback && url === "/api/me") {
      mostrarBannerRespaldo(false);
    }
    if (!res.ok) {
      if (res.status === 503) {
        throw new Error(
          data.detail || "Servidor principal sin conexión (modo respaldo solo lectura)."
        );
      }
      throw new Error(data.detail || `Error HTTP ${res.status}`);
    }
    return data;
  }

  function showLogin() {
    currentUser = null;
    if (openAdminBtn) openAdminBtn.hidden = true;
    if (authSessionLabel) authSessionLabel.textContent = "Entrar";
    if (loginError) loginError.hidden = true;
    if (loginOverlay) {
      loginOverlay.hidden = false;
      try {
        const lastAlias = localStorage.getItem("cannon-last-alias") || "";
        if (lastAlias && loginAlias && !loginAlias.value) loginAlias.value = lastAlias;
      } catch {}
    }
  }

  function applySession(user) {
    currentUser = user;
    if (loginOverlay) loginOverlay.hidden = true;
    if (authSessionLabel) {
      authSessionLabel.textContent = user && user.alias ? `${user.alias} · Salir` : "Salir";
    }
    if (openAdminBtn) {
      openAdminBtn.hidden = fallbackActive || !(user && user.rol === "admin");
    }
  }

  async function checkSession() {
    try {
      const me = await apiJson("/api/me");
      applySession(me);
      if (typeof window.CannonReloadCatalog === "function") {
        window.CannonReloadCatalog();
      }
    } catch {
      showLogin();
    }
  }

  if (loginForm) {
    loginForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (loginError) loginError.hidden = true;
      const alias = (loginAlias && loginAlias.value || "").trim();
      const clave = (loginClave && loginClave.value || "").trim();
      if (!alias || !clave) {
        if (loginError) {
          loginError.textContent = "Ingresa tu nombre y la clave de acceso.";
          loginError.hidden = false;
        }
        return;
      }
      if (loginSubmit) loginSubmit.disabled = true;
      try {
        const data = await apiJson("/api/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ alias, clave }),
        });
        try {
          localStorage.setItem("cannon-last-alias", alias);
        } catch {}
        if (loginClave) loginClave.value = "";
        applySession({ alias: data.alias, rol: data.rol });
        if (typeof window.CannonReloadCatalog === "function") {
          window.CannonReloadCatalog();
        }
      } catch (err) {
        if (loginError) {
          loginError.textContent = err.message || "Error al iniciar sesión";
          loginError.hidden = false;
        }
      } finally {
        if (loginSubmit) loginSubmit.disabled = false;
      }
    });
  }

  if (authSessionBtn) {
    authSessionBtn.addEventListener("click", async () => {
      if (!currentUser) {
        showLogin();
        return;
      }
      try {
        await fetch("/api/logout", { method: "POST", credentials: "same-origin" });
      } catch {}
      showLogin();
    });
  }

  async function loadAdminData() {
    const [sesRes, claveRes, revRes, campRes] = await Promise.all([
      apiJson("/api/admin/sesiones"),
      apiJson("/api/admin/clave-actual"),
      apiJson("/api/admin/revision"),
      apiJson("/api/admin/campana"),
    ]);

    if (adminClaveActual) {
      adminClaveActual.textContent = claveRes.visible ? claveRes.clave_actual : "(definida por entorno)";
    }
    if (adminCampanaActiva) adminCampanaActiva.checked = Boolean(campRes.campana_activa);
    if (adminCampanaNombre) adminCampanaNombre.value = campRes.campana_nombre || "";
    if (adminCampanaFin) adminCampanaFin.value = campRes.campana_fin || "";

    const pendientes = revRes.pendientes || [];
    if (adminRevisionCount) adminRevisionCount.textContent = String(pendientes.length);
    if (adminRevisionList) {
      adminRevisionList.innerHTML = "";
      if (!pendientes.length) {
        adminRevisionList.innerHTML = '<p class="cannon-admin-note">Sin productos manuales pendientes.</p>';
      } else {
        pendientes.forEach((item) => {
          const row = document.createElement("div");
          row.className = "cannon-admin-row";
          const info = document.createElement("div");
          info.textContent = `${item.nombre} (${item.plaza}) · $${Number(item.precio_normal).toLocaleString("es-CL")} · ${item.autor || ""}`;
          const actions = document.createElement("div");
          actions.className = "cannon-admin-row-actions";

          const btnOk = document.createElement("button");
          btnOk.type = "button";
          btnOk.className = "btn-primary";
          btnOk.textContent = "Aprobar";
          btnOk.addEventListener("click", async () => {
            await apiJson(`/api/admin/revision/${encodeURIComponent(item.sku)}`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ accion: "aprobar" }),
            });
            loadAdminData();
          });

          const btnRej = document.createElement("button");
          btnRej.type = "button";
          btnRej.className = "btn-tonal";
          btnRej.textContent = "Rechazar";
          btnRej.addEventListener("click", async () => {
            await apiJson(`/api/admin/revision/${encodeURIComponent(item.sku)}`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ accion: "rechazar" }),
            });
            loadAdminData();
          });

          actions.append(btnOk, btnRej);
          row.append(info, actions);
          adminRevisionList.appendChild(row);
        });
      }
    }

    const sesiones = sesRes.sesiones || [];
    if (adminSesionesCount) adminSesionesCount.textContent = String(sesiones.length);
    if (adminSesionesList) {
      adminSesionesList.innerHTML = "";
      sesiones.forEach((s) => {
        const row = document.createElement("div");
        row.className = "cannon-admin-row";
        const info = document.createElement("div");
        info.textContent = `${s.alias} (${s.rol}) · ${s.ip || ""}`;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn-tonal";
        btn.textContent = "Expulsar";
        btn.addEventListener("click", async () => {
          await apiJson(`/api/admin/sesiones/${encodeURIComponent(s.id)}`, { method: "DELETE" });
          loadAdminData();
        });
        row.append(info, btn);
        adminSesionesList.appendChild(row);
      });
    }
  }

  if (openAdminBtn && adminDialog) {
    openAdminBtn.addEventListener("click", () => {
      if (typeof adminDialog.showModal === "function") adminDialog.showModal();
      else adminDialog.setAttribute("open", "");
      loadAdminData().catch(() => {});
    });
  }

  if (adminCloseBtn && adminDialog) {
    adminCloseBtn.addEventListener("click", () => {
      if (typeof adminDialog.close === "function") adminDialog.close();
      else adminDialog.removeAttribute("open");
    });
  }

  if (adminExcelForm) {
    adminExcelForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!adminExcelInput || !adminExcelInput.files || !adminExcelInput.files[0]) return;
      if (adminExcelStatus) adminExcelStatus.textContent = "Importando Excel...";
      const fd = new FormData();
      fd.append("archivo", adminExcelInput.files[0]);
      try {
        const res = await apiJson("/api/admin/catalogo", { method: "POST", body: fd });
        if (adminExcelStatus) {
          adminExcelStatus.textContent = `Importado: ${res.total_skus} SKUs (${res.productos_unicos} productos, v${res.version}).`;
        }
        if (typeof window.CannonReloadCatalog === "function") window.CannonReloadCatalog();
      } catch (err) {
        if (adminExcelStatus) adminExcelStatus.textContent = err.message;
      }
    });
  }

  if (adminCampanaForm) {
    adminCampanaForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      await apiJson("/api/admin/campana", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          campana_activa: Boolean(adminCampanaActiva && adminCampanaActiva.checked),
          campana_nombre: adminCampanaNombre ? adminCampanaNombre.value.trim() : "",
          campana_fin: adminCampanaFin ? adminCampanaFin.value.trim() : "",
        }),
      });
      if (typeof window.CannonReloadCatalog === "function") window.CannonReloadCatalog();
      loadAdminData();
    });
  }

  if (adminClaveForm) {
    adminClaveForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const nueva = (adminNuevaClave && adminNuevaClave.value || "").trim();
      if (nueva.length < 4) return;
      await apiJson("/api/admin/rotar-clave", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nueva_clave: nueva }),
      });
      if (adminNuevaClave) adminNuevaClave.value = "";
      loadAdminData();
    });
  }

  window.addEventListener("cannon:unauthorized", () => {
    showLogin();
  });

  checkSession();
})();
