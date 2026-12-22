(function () {
  "use strict";

  const DEFAULT_CONFIG = {
    branding: {
      slug: "cannon",
      name: "Cannon Home",
      shortName: "Cannon",
      brandName: "Cannon",
      branch: "Mall Florida Center",
      branchShort: "Florida Center",
      tagline: "Consulta de Precios",
      clientNotice: "Precios vigentes hoy en Cannon Home · Mall Florida Center · Sujeto a disponibilidad en sala.",
      fichaFooter: "Confirmar precios en caja",
      posterLogoUrl: "/static/logo-cartel.png",
      downloadFilename: "Catalogo_Cannon_Actual.xlsx",
    },
    pwa: {
      name: "Cannon Web — Cotizador",
      shortName: "Cannon",
      description: "Cotizador y catálogo comercial Cannon",
      themeColor: "#8B2635",
      manifestThemeColor: "#1b4d89",
      backgroundColor: "#f6f8fc",
    },
    theme: {
      primaryLight: "#A6192E",
      primaryDark: "#D94457",
      primaryHoverLight: "#8E1426",
      primaryHoverDark: "#E5586A",
      primaryContainerLight: "#FCE8EB",
      primaryContainerDark: "#5D1924",
      onPrimaryContainerLight: "#72101F",
      onPrimaryContainerDark: "#FFDADF",
      fichaPrimary: "#0f2d52",
      fichaTitle: "#0c2340",
      fichaAccent: "#1f4e79",
      fichaBadge: "#c00000",
    },
    currency: {
      code: "CLP",
      symbol: "$",
      thousandsSeparator: ".",
      spaceAfterSymbol: true,
    },
    pricing: {
      roundingRule: "cannon_90",
      storeSourceLabel: "Navidad",
      webSourceLabel: "Solo Web",
    },
    variants: {
      mode: "plazas",
      defaultLabel: "Única",
      order: {
        "1.0": 1,
        "1.5": 2,
        "2.0": 3,
        "2.5": 4,
        "3.0": 5,
        "40x60": 10,
        "50x70": 11,
        "50x90": 12,
        Visita: 20,
        Mano: 21,
        Baño: 22,
        Sábana: 23,
        "Sábana Baño": 24,
        Única: 99,
      },
      aliases: {},
    },
    signs: {
      defaultHeaderLine1: "ESTA NAVIDAD",
      defaultHeaderLine2: "REGALA CANNON",
      defaultBrandSubtitle: "Cannon Home",
      qrTitle: "ESCANEA EL QR",
      qrSubtitle: "Y CONSULTA TU PRECIO",
      qrFooter: "con el código de barra del producto.",
      footerNote: "CONFIRMAR PRECIOS EN CAJA",
    },
    catalog: {
      preferredSheetNames: ["Catálogo Cannon", "Resumen General"],
      defaultProductFallback: "Producto Cannon Home",
    },
    features: {
      externalWebLookup: {
        enabled: true,
        provider: "cannonhome",
        label: "cannonhome.cl",
        searchUrlTemplate: "https://cannonhome.cl/catalogsearch/result/?q={sku}",
      },
      storeStock: true,
      campaignMode: true,
      signs: true,
    },
    publicBaseUrl: "https://c.spirifly.app",
  };

  const REPLACE_KEYS = new Set(["order", "aliases", "preferredSheetNames"]);

  function deepMerge(base, override) {
    const out = Array.isArray(base) ? base.slice() : { ...base };
    if (!override || typeof override !== "object") return out;
    Object.keys(override).forEach((key) => {
      const val = override[key];
      if (REPLACE_KEYS.has(key)) {
        out[key] = Array.isArray(val) ? val.slice() : val && typeof val === "object" ? { ...val } : val;
      } else if (val && typeof val === "object" && !Array.isArray(val) && out[key] && typeof out[key] === "object") {
        out[key] = deepMerge(out[key], val);
      } else {
        out[key] = val;
      }
    });
    return out;
  }

  function resolvePath(obj, pathStr) {
    if (!obj || !pathStr) return undefined;
    return String(pathStr)
      .split(".")
      .reduce((acc, part) => (acc && typeof acc === "object" ? acc[part] : undefined), obj);
  }

  let currentConfig = deepMerge(DEFAULT_CONFIG, window.TENANT_CONFIG || {});
  window.TENANT_CONFIG = currentConfig;

  function applyTheme(cfg) {
    const theme = cfg.theme || {};
    const rootStyle = document.documentElement.style;
    if (theme.primaryLight && theme.primaryDark) {
      rootStyle.setProperty("--primary", `light-dark(${theme.primaryLight}, ${theme.primaryDark})`);
    }
    if (theme.primaryHoverLight && theme.primaryHoverDark) {
      rootStyle.setProperty("--primary-hover", `light-dark(${theme.primaryHoverLight}, ${theme.primaryHoverDark})`);
    }
    if (theme.primaryContainerLight && theme.primaryContainerDark) {
      rootStyle.setProperty(
        "--primary-container",
        `light-dark(${theme.primaryContainerLight}, ${theme.primaryContainerDark})`
      );
    }
    if (theme.onPrimaryContainerLight && theme.onPrimaryContainerDark) {
      rootStyle.setProperty(
        "--on-primary-container",
        `light-dark(${theme.onPrimaryContainerLight}, ${theme.onPrimaryContainerDark})`
      );
    }

    const pwa = cfg.pwa || {};
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta && pwa.themeColor) themeMeta.setAttribute("content", pwa.themeColor);
    const appleTitle = document.querySelector('meta[name="apple-mobile-web-app-title"]');
    if (appleTitle && pwa.shortName) appleTitle.setAttribute("content", pwa.shortName);
  }

  function applyToDom(cfg) {
    const active = cfg || currentConfig;
    applyTheme(active);

    document.querySelectorAll("[data-tenant-text]").forEach((el) => {
      const val = resolvePath(active, el.getAttribute("data-tenant-text"));
      if (typeof val === "string" && val.length > 0) {
        el.textContent = val;
      }
    });

    document.querySelectorAll("[data-tenant-placeholder]").forEach((el) => {
      const val = resolvePath(active, el.getAttribute("data-tenant-placeholder"));
      if (typeof val === "string") {
        el.setAttribute("placeholder", val);
      }
    });

    document.querySelectorAll("[data-tenant-value]").forEach((el) => {
      if (el.dataset.tenantDirty === "true") return;
      const val = resolvePath(active, el.getAttribute("data-tenant-value"));
      if (typeof val === "string") {
        el.value = val;
      }
    });

    const titleEl = document.querySelector("title[data-tenant-title]");
    if (titleEl) {
      const tpl = titleEl.getAttribute("data-tenant-title") || "";
      const branding = active.branding || {};
      document.title = tpl
        .replace(/\{name\}/g, branding.name || "")
        .replace(/\{branch\}/g, branding.branch || "")
        .replace(/\{branchShort\}/g, branding.branchShort || "")
        .replace(/\{shortName\}/g, branding.shortName || "");
    }

    const extEnabled = Boolean(
      active.features && active.features.externalWebLookup && active.features.externalWebLookup.enabled
    );
    document.querySelectorAll('[data-tenant-feature="externalWebLookup"]').forEach((el) => {
      el.hidden = !extEnabled;
    });
  }

  function calculateOfferPrice(normalPrice, discountPct) {
    const base = Number(normalPrice) || 0;
    const pct = Math.max(0, Math.min(99, Number(discountPct) || 0));
    if (base <= 0 || pct <= 0) return Math.max(0, Math.round(base));
    const raw = base * (1 - pct / 100);
    const rule = String((currentConfig.pricing && currentConfig.pricing.roundingRule) || "standard").toLowerCase();
    if (rule === "cannon_90") return Math.max(0, Math.round(raw / 100) * 100 - 10);
    if (rule === "round_100") return Math.max(0, Math.round(raw / 100) * 100);
    if (rule === "round_10") return Math.max(0, Math.round(raw / 10) * 10);
    return Math.max(0, Math.round(raw));
  }

  function formatCurrency(value) {
    const cur = currentConfig.currency || {};
    const symbol = cur.symbol || "$";
    const sep = cur.thousandsSeparator || ".";
    const space = cur.spaceAfterSymbol !== false ? " " : "";
    const num = Math.round(Number(value) || 0)
      .toString()
      .replace(/\B(?=(\d{3})+(?!\d))/g, sep);
    return `${symbol}${space}${num}`;
  }

  function getVariantWeight(label) {
    const order = (currentConfig.variants && currentConfig.variants.order) || {};
    const key = String(label || "").trim();
    return Object.prototype.hasOwnProperty.call(order, key) ? order[key] : 50;
  }

  function isExternalWebEnabled() {
    return Boolean(
      currentConfig.features &&
        currentConfig.features.externalWebLookup &&
        currentConfig.features.externalWebLookup.enabled
    );
  }

  function getExternalWebLabel() {
    return (
      (currentConfig.features &&
        currentConfig.features.externalWebLookup &&
        currentConfig.features.externalWebLookup.label) ||
      ""
    );
  }

  function getExternalSearchUrl(query) {
    if (!isExternalWebEnabled()) return "";
    const tpl =
      (currentConfig.features &&
        currentConfig.features.externalWebLookup &&
        currentConfig.features.externalWebLookup.searchUrlTemplate) ||
      "";
    if (!tpl) return "";
    return tpl.replace(/\{sku\}/g, encodeURIComponent(String(query || "").trim()));
  }

  function getPublicBaseUrl() {
    const isLocal = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
    if (isLocal) {
      return String(currentConfig.publicBaseUrl || window.location.origin).replace(/\/+$/, "");
    }
    return window.location.origin;
  }

  const readyPromise = (async function fetchTenantConfig() {
    try {
      const res = await fetch("/api/tenant-config", { cache: "no-cache" });
      if (!res.ok) return currentConfig;
      const data = await res.json();
      currentConfig = deepMerge(DEFAULT_CONFIG, data);
      window.TENANT_CONFIG = currentConfig;
      applyToDom(currentConfig);
      window.dispatchEvent(new CustomEvent("tenant:ready", { detail: currentConfig }));
    } catch {
      // Mantiene defaults locales cuando opera offline o en vista previa sin backend
    }
    return currentConfig;
  })();

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => applyToDom(currentConfig), { once: true });
  } else {
    applyToDom(currentConfig);
  }

  window.TenantRuntime = {
    get: () => currentConfig,
    ready: readyPromise,
    applyToDom: () => applyToDom(currentConfig),
    isExternalWebEnabled,
    getExternalWebLabel,
    getExternalSearchUrl,
    calculateOfferPrice,
    formatCurrency,
    getVariantWeight,
    getPublicBaseUrl,
  };
})();
