/**
 * CannonSync — Pluggable local-first sync layer.
 * - Mode "native": Runs inside Android APK WebView using window.CannonNative bridge
 *   (queries cannonhome.cl/graphql directly without CORS, saves cache & photos locally).
 * - Mode "server": Uses configured shared server URL (Settings) or HTTP origin /api/*.
 * - Mode "local": Browser preview fallback using bundled catalog + localStorage.
 */
(function () {
  "use strict";

  const SERVER_URL_KEY = "cannon-server-url";
  const CATALOG_CACHE_KEY = "cannon-catalog-cache";
  const PENDING_QUEUE_KEY = "cannon-pending-mutations";
  const DEFAULT_SERVER_URL = "";
  const STANDALONE_SENTINEL = "__local__";
  const GRAPHQL_URL = "https://cannonhome.cl/graphql";

  async function apiFetch(url, options) {
    const opts = { ...(options || {}), credentials: "same-origin" };
    const res = await fetch(url, opts);
    if (res.status === 401) {
      window.dispatchEvent(new CustomEvent("cannon:unauthorized"));
    }
    return res;
  }

  const SKU_BATCH_QUERY = `
    query($skus: [String!]) {
      products(filter: { sku: { in: $skus } }, pageSize: 50) {
        items {
          sku
          name
          url_key
          stock_status
          image { url label }
          small_image { url label }
          media_gallery { url label disabled position }
          short_description { html }
          description { html }
          price_range {
            minimum_price {
              regular_price { value currency }
              final_price { value currency }
            }
          }
        }
      }
    }
  `;

  const pendingNativeReqs = new Map();
  let reqSeq = 1;

  window.__cannonNativeCallback = function (reqId, ok, responseText) {
    const entry = pendingNativeReqs.get(reqId);
    if (!entry) return;
    pendingNativeReqs.delete(reqId);
    clearTimeout(entry.timer);
    if (ok) {
      entry.resolve(responseText);
    } else {
      entry.reject(new Error(responseText || "Error de conexión nativa"));
    }
  };

  function hasNativeBridge() {
    try {
      return Boolean(
        window.CannonNative &&
          typeof window.CannonNative.isNativeApp === "function" &&
          window.CannonNative.isNativeApp()
      );
    } catch {
      return false;
    }
  }

  function normalizeServerUrl(raw) {
    const s = (raw || "").trim().replace(/\/+$/, "");
    if (!s) return "";
    if (!/^https?:\/\//i.test(s)) return "";
    return s;
  }

  function readRawServerSetting() {
    try {
      return localStorage.getItem(SERVER_URL_KEY);
    } catch {
      return null;
    }
  }

  function isStandaloneHostFallback() {
    return false;
  }

  function getServerUrl() {
    const raw = readRawServerSetting();
    if (raw === STANDALONE_SENTINEL) return "";
    if (raw !== null && raw !== "") return normalizeServerUrl(raw);
    if (hasNativeBridge() || window.location.protocol === "file:" || window.location.hostname === "appassets.androidplatform.net") {
      return DEFAULT_SERVER_URL;
    }
    if (window.location.protocol === "http:" || window.location.protocol === "https:") {
      return window.location.origin;
    }
    return "";
  }

  function setServerUrl(raw) {
    const trimmed = String(raw || "").trim();
    const clean = normalizeServerUrl(trimmed);
    try {
      if (!trimmed) {
        localStorage.setItem(SERVER_URL_KEY, STANDALONE_SENTINEL);
      } else if (clean) {
        localStorage.setItem(SERVER_URL_KEY, clean);
      } else {
        localStorage.removeItem(SERVER_URL_KEY);
      }
    } catch {}
    return clean;
  }

  function getApiBase() {
    const raw = readRawServerSetting();
    if (raw === STANDALONE_SENTINEL) return null;
    if (raw !== null && raw !== "") {
      const custom = normalizeServerUrl(raw);
      if (custom) return custom;
    }
    const inferred = getServerUrl();
    if (inferred) return inferred;
    if ((window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost") && !isStandaloneHostFallback()) {
      return "";
    }
    return null;
  }

  function getMode() {
    if (getApiBase() !== null) return "server";
    if (hasNativeBridge()) return "native";
    return "local";
  }

  function resolveAssetUrl(url) {
    const s = String(url || "").trim();
    if (!s) return "";
    if (s.startsWith("/uploads/")) {
      const apiBase = getApiBase();
      if (apiBase) return `${apiBase}${s}`;
    }
    return s;
  }

  function floorClp10(amount) {
    const n = Math.round(Number(amount) || 0);
    return n > 0 ? Math.floor(n / 10) * 10 : 0;
  }

  function notifyNativeTheme(isDark) {
    if (!hasNativeBridge()) return;
    try {
      if (typeof window.CannonNative.setSystemBarTheme === "function") {
        window.CannonNative.setSystemBarTheme(Boolean(isDark));
      }
    } catch {}
  }

  function loadCatalogCache(expectedBuildId) {
    try {
      let raw = "";
      if (hasNativeBridge() && typeof window.CannonNative.loadCatalogCache === "function") {
        raw = window.CannonNative.loadCatalogCache() || "";
      }
      if (!raw) {
        raw = localStorage.getItem(CATALOG_CACHE_KEY) || "";
      }
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.products) || !parsed.products.length) return null;
      if (expectedBuildId && (!parsed.meta || parsed.meta.catalogBuildId !== expectedBuildId)) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  function saveCatalogCache(catalog) {
    if (!catalog) return;
    try {
      const jsonStr = JSON.stringify(catalog);
      if (hasNativeBridge() && typeof window.CannonNative.saveCatalogCache === "function") {
        window.CannonNative.saveCatalogCache(jsonStr);
        return;
      }
      localStorage.setItem(CATALOG_CACHE_KEY, jsonStr);
    } catch {}
  }

  function clearCatalogCache() {
    try {
      if (hasNativeBridge() && typeof window.CannonNative.clearCatalogCache === "function") {
        window.CannonNative.clearCatalogCache();
      }
    } catch {}
    try {
      localStorage.removeItem(CATALOG_CACHE_KEY);
    } catch {}
  }

  function decodeEntities(str) {
    if (!str) return "";
    const txt = document.createElement("textarea");
    txt.innerHTML = str;
    return txt.value;
  }

  function stripTags(rawHtml) {
    const noStyle = (rawHtml || "").replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ");
    const noScript = noStyle.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ");
    const noTags = noScript.replace(/<[^>]+>/g, " ");
    return decodeEntities(noTags).replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
  }

  function sanitizeDescription(shortHtml, descHtml) {
    const rawShort = stripTags(shortHtml);
    const cleaned = (descHtml || "")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ");

    const specs = [];
    const seenLabels = new Set();
    const trMatches = cleaned.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) || [];
    for (const tr of trMatches) {
      const cellMatches = tr.match(/<t[dh]\b[^>]*>[\s\S]*?<\/t[dh]>/gi) || [];
      const cells = cellMatches.map((c) => stripTags(c)).filter(Boolean);
      if (cells.length >= 2) {
        const label = cells[0].replace(/:+$/, "");
        const val = cells.slice(1).join(" · ");
        if (label && val && !seenLabels.has(label.toLowerCase()) && label.length < 42 && val.length < 90) {
          seenLabels.add(label.toLowerCase());
          specs.push({ label, value: val });
          if (specs.length >= 6) break;
        }
      }
    }

    const highlights = [];
    const seenHl = new Set();
    const liMatches = cleaned.match(/<li\b[^>]*>[\s\S]*?<\/li>/gi) || [];
    for (const li of liMatches) {
      const liFmt = li.replace(/<(strong|b|h[1-6])\b[^>]*>([\s\S]*?)<\/\1>\s*/i, (_, __, inner) => {
        const cleanInner = stripTags(inner).replace(/:+$/, "");
        return cleanInner ? cleanInner + ": " : "";
      });
      const text = stripTags(liFmt).replace(/:\s*:/g, ":");
      const core = text.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 28);
      if (text.length > 10 && text.length < 180 && core && !seenHl.has(core)) {
        seenHl.add(core);
        highlights.push(text);
        if (highlights.length >= 5) break;
      }
    }

    const pMatches = cleaned.match(/<p\b[^>]*>[\s\S]*?<\/p>/gi) || [];
    const paragraphs = pMatches.map((p) => stripTags(p)).filter((p) => p.length > 25 && !p.startsWith("#html-body"));
    let summary = rawShort || paragraphs[0] || stripTags(cleaned);
    if (summary.length > 240) {
      const cut = summary.slice(0, 240);
      const lastDot = cut.lastIndexOf(".");
      summary = lastDot > 60 ? cut.slice(0, lastDot + 1) : cut.slice(0, cut.lastIndexOf(" ")) + "...";
    }

    return { summary, highlights, specs };
  }

  function nativeGraphqlPost(urlStr, jsonPayload) {
    return new Promise((resolve, reject) => {
      if (!hasNativeBridge()) {
        reject(new Error("Puente nativo no disponible"));
        return;
      }
      const reqId = `gql_${Date.now()}_${reqSeq++}`;
      const timer = setTimeout(() => {
        pendingNativeReqs.delete(reqId);
        reject(new Error("Tiempo de espera agotado al consultar cannonhome.cl"));
      }, 20000);
      pendingNativeReqs.set(reqId, { resolve, reject, timer });
      window.CannonNative.graphqlPostAsync(reqId, urlStr, jsonPayload);
    });
  }

  async function graphqlFetchSkusNative(skus, onProgress) {
    const cleanSkus = Array.from(new Set(skus.map((s) => (s || "").trim().toUpperCase()).filter(Boolean)));
    const itemsBySku = {};
    const chunks = [];
    for (let i = 0; i < cleanSkus.length; i += 40) {
      chunks.push(cleanSkus.slice(i, i + 40));
    }

    let doneCount = 0;
    let cursor = 0;
    const WORKERS = 3;

    async function worker() {
      while (cursor < chunks.length) {
        const myIdx = cursor++;
        const chunk = chunks[myIdx];
        try {
          const rawText = await nativeGraphqlPost(
            GRAPHQL_URL,
            JSON.stringify({ query: SKU_BATCH_QUERY, variables: { skus: chunk } })
          );
          const parsed = JSON.parse(rawText);
          const items = (parsed && parsed.data && parsed.data.products && parsed.data.products.items) || [];
          for (const item of items) {
            if (item && item.sku) {
              itemsBySku[String(item.sku).trim().toUpperCase()] = item;
            }
          }
        } catch {
          // Skip transient batch error so sync continues smoothly
        }
        doneCount = Math.min(cleanSkus.length, doneCount + chunk.length);
        if (typeof onProgress === "function") {
          onProgress(doneCount, cleanSkus.length);
        }
      }
    }

    await Promise.all(Array.from({ length: Math.min(WORKERS, chunks.length || 1) }, worker));
    return itemsBySku;
  }

  function mergeGraphqlItemsIntoCatalog(catalog, itemsBySku) {
    if (!catalog || !Array.isArray(catalog.products)) return 0;
    let updated = 0;
    const canCacheImg =
      hasNativeBridge() && typeof window.CannonNative.downloadImageToLocal === "function";

    for (const product of catalog.products) {
      let updatedDescForProduct = false;
      for (const v of product.variants || []) {
        const sku = (v.sku || "").trim().toUpperCase();
        const item = itemsBySku[sku];
        if (!item) continue;

        const minP = (item.price_range && item.price_range.minimum_price) || {};
        const regVal = floorClp10(minP.regular_price && minP.regular_price.value);
        const finVal = floorClp10(minP.final_price && minP.final_price.value);
        const webPrice = finVal || regVal;

        if (webPrice > 0) v.webPrice = webPrice;
        if (regVal > 0 && !v.pvp) v.pvp = regVal;
        if (item.url_key) v.urlKey = item.url_key;
        if (item.stock_status) v.stockStatusWeb = item.stock_status;

        const media = Array.isArray(item.media_gallery)
          ? [...item.media_gallery].sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0))
          : [];
        const remoteUrls = [];
        for (const m of media) {
          if (m && !m.disabled && m.url && !m.url.includes("placeholder") && !remoteUrls.includes(m.url)) {
            remoteUrls.push(m.url);
          }
        }
        const mainImg =
          (item.image && item.image.url && !item.image.url.includes("placeholder") && item.image.url) ||
          (item.small_image && item.small_image.url && !item.small_image.url.includes("placeholder") && item.small_image.url) ||
          remoteUrls[0] ||
          null;

        if (!v.image && mainImg) {
          let resolvedImg = mainImg;
          if (canCacheImg) {
            try {
              const localUrl = window.CannonNative.downloadImageToLocal(mainImg);
              if (localUrl) resolvedImg = localUrl;
            } catch {}
          }
          v.image = resolvedImg;
          v.gallery = [resolvedImg];
          if (!product.image) product.image = resolvedImg;
        }

        const extra = remoteUrls.filter((u) => u !== mainImg).slice(0, 2);
        if (extra.length) {
          v.extraGallery = extra;
        }

        if (!updatedDescForProduct) {
          const shortHtml = item.short_description && item.short_description.html;
          const descHtml = item.description && item.description.html;
          if (shortHtml || descHtml) {
            const clean = sanitizeDescription(shortHtml, descHtml);
            if (clean.summary || clean.highlights.length) {
              product.description = {
                summary: clean.summary || (product.description && product.description.summary) || "",
                highlights: clean.highlights.length ? clean.highlights : (product.description && product.description.highlights) || [],
                specs: clean.specs.length ? clean.specs : (product.description && product.description.specs) || [],
              };
              updatedDescForProduct = true;
            }
          }
        }
        updated += 1;
      }
    }
    return updated;
  }

  function readPendingQueue() {
    try {
      const raw = localStorage.getItem(PENDING_QUEUE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function writePendingQueue(items) {
    try {
      if (!items || !items.length) {
        localStorage.removeItem(PENDING_QUEUE_KEY);
      } else {
        localStorage.setItem(PENDING_QUEUE_KEY, JSON.stringify(items));
      }
    } catch {}
  }

  function enqueueMutation(key, kind, payload, clientUpdatedAt) {
    const ts = clientUpdatedAt || new Date().toISOString();
    const queue = readPendingQueue().filter((it) => it && it.key !== key);
    queue.push({ key, kind, payload: { ...(payload || {}), clientUpdatedAt: ts }, queuedAt: ts });
    writePendingQueue(queue);
  }

  function removeQueuedMutation(key) {
    const queue = readPendingQueue();
    const next = queue.filter((it) => it && it.key !== key);
    if (next.length !== queue.length) writePendingQueue(next);
  }

  function getPendingCount() {
    return readPendingQueue().length;
  }

  function getPendingMutations() {
    return readPendingQueue();
  }

  async function sendStoreOfferRequest(apiBase, productId, offerObj, clientUpdatedAt) {
    const ts = clientUpdatedAt || new Date().toISOString();
    if (offerObj && offerObj.price > 0) {
      return apiFetch(`${apiBase}/api/products/${encodeURIComponent(productId)}/store-offer`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ price: offerObj.price, note: offerObj.note || "", clientUpdatedAt: ts }),
      });
    }
    return apiFetch(
      `${apiBase}/api/products/${encodeURIComponent(productId)}/store-offer?clientUpdatedAt=${encodeURIComponent(ts)}`,
      { method: "DELETE" }
    );
  }

  async function sendAvailabilityRequest(apiBase, sku, isOutOfStock, clientUpdatedAt) {
    const ts = clientUpdatedAt || new Date().toISOString();
    return apiFetch(`${apiBase}/api/variants/${encodeURIComponent(sku)}/availability`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ outOfStock: Boolean(isOutOfStock), clientUpdatedAt: ts }),
    });
  }

  async function sendSizeAvailabilityRequest(apiBase, productId, size, isOutOfStock, clientUpdatedAt) {
    const ts = clientUpdatedAt || new Date().toISOString();
    return apiFetch(`${apiBase}/api/products/${encodeURIComponent(productId)}/size-availability`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ size, outOfStock: Boolean(isOutOfStock), clientUpdatedAt: ts }),
    });
  }

  async function sendPhotoRequest(apiBase, productId, fileObj, dataUrlOrUrl, clientUpdatedAt) {
    const ts = clientUpdatedAt || new Date().toISOString();
    if (!fileObj && !dataUrlOrUrl) {
      const res = await apiFetch(
        `${apiBase}/api/products/${encodeURIComponent(productId)}/photo?clientUpdatedAt=${encodeURIComponent(ts)}`,
        { method: "DELETE" }
      );
      return res.ok ? { ok: true, photoUrl: null } : null;
    }
    if (fileObj) {
      const fd = new FormData();
      fd.append("file", fileObj);
      fd.append("clientUpdatedAt", ts);
      const res = await apiFetch(`${apiBase}/api/products/${encodeURIComponent(productId)}/photo`, {
        method: "POST",
        body: fd,
      });
      if (res.ok) {
        const data = await res.json();
        return { ok: true, photoUrl: data.photoUrl || null };
      }
      return null;
    }
    if (dataUrlOrUrl) {
      const res = await apiFetch(`${apiBase}/api/products/${encodeURIComponent(productId)}/photo`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: dataUrlOrUrl, clientUpdatedAt: ts }),
      });
      if (res.ok) {
        const data = await res.json();
        return { ok: true, photoUrl: data.photoUrl || null };
      }
    }
    return null;
  }

  async function flushPendingMutations() {
    const apiBase = getApiBase();
    if (apiBase === null) return { flushed: 0, remaining: getPendingCount() };
    const queue = readPendingQueue();
    if (!queue.length) return { flushed: 0, remaining: 0 };

    const validItems = queue.filter((it) => it && it.kind && it.payload);
    if (!validItems.length) {
      writePendingQueue([]);
      return { flushed: 0, remaining: 0 };
    }

    // Try atomic batch endpoint first so concurrent vendor edits merge additively in one round-trip
    try {
      const batchPayload = {
        mutations: validItems.map((it) => ({
          kind: it.kind,
          productId: it.payload.productId || null,
          sku: it.payload.sku || null,
          size: it.payload.size || null,
          outOfStock: typeof it.payload.isOutOfStock === "boolean" ? it.payload.isOutOfStock : null,
          offerObj: it.payload.offerObj || null,
          urlOrNull: Object.prototype.hasOwnProperty.call(it.payload, "urlOrNull") ? it.payload.urlOrNull : null,
          clientUpdatedAt: it.payload.clientUpdatedAt || it.queuedAt || new Date().toISOString(),
        })),
      };
      const res = await apiFetch(`${apiBase}/api/sync/mutations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(batchPayload),
      });
      if (res.ok) {
        const data = await res.json();
        writePendingQueue([]);
        return {
          flushed: validItems.length,
          applied: data.applied || 0,
          skippedStale: data.skippedStale || 0,
          remaining: 0,
        };
      }
      if (res.status !== 404 && res.status !== 405) {
        return { flushed: 0, remaining: validItems.length };
      }
    } catch {
      return { flushed: 0, remaining: validItems.length };
    }

    // Fallback for older server instances
    const remaining = [];
    let flushed = 0;
    for (let i = 0; i < validItems.length; i += 1) {
      const item = validItems[i];
      const ts = item.payload.clientUpdatedAt || item.queuedAt;
      let ok = false;
      try {
        if (item.kind === "storeOffer") {
          const res = await sendStoreOfferRequest(apiBase, item.payload.productId, item.payload.offerObj, ts);
          ok = res.ok;
        } else if (item.kind === "availability") {
          const res = await sendAvailabilityRequest(apiBase, item.payload.sku, item.payload.isOutOfStock, ts);
          ok = res.ok;
        } else if (item.kind === "sizeAvail") {
          const res = await sendSizeAvailabilityRequest(
            apiBase,
            item.payload.productId,
            item.payload.size,
            item.payload.isOutOfStock,
            ts
          );
          ok = res.ok;
        } else if (item.kind === "photo") {
          const sent = await sendPhotoRequest(apiBase, item.payload.productId, null, item.payload.urlOrNull, ts);
          ok = Boolean(sent && sent.ok);
        }
      } catch {
        ok = false;
      }
      if (ok) flushed += 1;
      else remaining.push(item);
    }
    writePendingQueue(remaining);
    return { flushed, remaining: remaining.length };
  }

  async function fetchCatalog(opts) {
    const apiBase = getApiBase();
    if (apiBase === null) return null;
    const options = opts || {};
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      const headers = {};
      if (options.etag) {
        headers["If-None-Match"] = options.etag;
      }
      const res = await apiFetch(`${apiBase}/api/catalog`, {
        cache: "no-store",
        headers,
        signal: ctrl.signal,
      });
      if (res.status === 304) {
        return { notModified: true, etag: res.headers.get("etag") || options.etag };
      }
      if (!res.ok) return null;
      const data = await res.json();
      return { ...data, etag: res.headers.get("etag") || null };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function syncCannonWeb(catalog, onProgress) {
    const apiBase = getApiBase();
    if (apiBase !== null) {
      const res = await apiFetch(`${apiBase}/api/sync/cannon-web`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    }

    if (hasNativeBridge()) {
      const noPhotoSkus = [];
      const withPhotoSkus = [];
      for (const p of catalog.products || []) {
        for (const v of p.variants || []) {
          if (!v.sku) continue;
          if (!v.image) noPhotoSkus.push(v.sku);
          else withPhotoSkus.push(v.sku);
        }
      }
      const orderedSkus = noPhotoSkus.concat(withPhotoSkus);
      const itemsBySku = await graphqlFetchSkusNative(orderedSkus, onProgress);
      const updated = mergeGraphqlItemsIntoCatalog(catalog, itemsBySku);
      return {
        ok: true,
        directNative: true,
        source: "cannonhome.cl (directo desde tablet)",
        skus_requested: orderedSkus.length,
        skus_updated: updated,
        updated_at: new Date().toISOString(),
      };
    }

    throw new Error("Sin puente nativo ni servidor configurado");
  }

  async function saveStoreOffer(productId, offerObj) {
    if (!productId) return;
    const ts = new Date().toISOString();
    const apiBase = getApiBase();
    if (apiBase === null) return;
    const key = `offer:${productId}`;
    try {
      const res = await sendStoreOfferRequest(apiBase, productId, offerObj, ts);
      if (res.ok) {
        removeQueuedMutation(key);
        return { queued: false, updatedAt: ts };
      }
    } catch {}
    enqueueMutation(key, "storeOffer", { productId, offerObj }, ts);
    return { queued: true, updatedAt: ts };
  }

  async function savePhoto(productId, fileObj, dataUrlOrUrl) {
    if (!productId) return null;
    const ts = new Date().toISOString();
    const key = `photo:${productId}`;

    if (!dataUrlOrUrl && !fileObj) {
      if (hasNativeBridge()) {
        try {
          window.CannonNative.deleteLocalPhoto(productId);
        } catch {}
      }
      const apiBase = getApiBase();
      if (apiBase !== null) {
        try {
          const sent = await sendPhotoRequest(apiBase, productId, null, null, ts);
          if (sent && sent.ok) {
            removeQueuedMutation(key);
            return null;
          }
        } catch {}
        enqueueMutation(key, "photo", { productId, urlOrNull: null }, ts);
      }
      return null;
    }

    let nativeLocalUri = null;
    if (hasNativeBridge() && dataUrlOrUrl && dataUrlOrUrl.startsWith("data:image/")) {
      try {
        nativeLocalUri = window.CannonNative.saveLocalPhoto(productId, dataUrlOrUrl) || null;
      } catch {}
    }

    const apiBase = getApiBase();
    if (apiBase !== null) {
      try {
        const sent = await sendPhotoRequest(apiBase, productId, fileObj, dataUrlOrUrl, ts);
        if (sent && sent.ok) {
          removeQueuedMutation(key);
          return sent.photoUrl || nativeLocalUri;
        }
      } catch {}
      if (dataUrlOrUrl) {
        enqueueMutation(key, "photo", { productId, urlOrNull: dataUrlOrUrl }, ts);
      }
    }
    return nativeLocalUri;
  }

  async function saveAvailability(sku, isOutOfStock) {
    const apiBase = getApiBase();
    if (apiBase === null || !sku) return;
    const ts = new Date().toISOString();
    const cleanSku = String(sku).trim().toUpperCase();
    const key = `avail:${cleanSku}`;
    try {
      const res = await sendAvailabilityRequest(apiBase, cleanSku, isOutOfStock, ts);
      if (res.ok) {
        removeQueuedMutation(key);
        return { queued: false, updatedAt: ts };
      }
    } catch {}
    enqueueMutation(key, "availability", { sku: cleanSku, isOutOfStock: Boolean(isOutOfStock) }, ts);
    return { queued: true, updatedAt: ts };
  }

  async function saveSizeAvailability(productId, size, isOutOfStock) {
    const apiBase = getApiBase();
    if (apiBase === null || !productId || !size) return;
    const ts = new Date().toISOString();
    const key = `sizeAvail:${productId}:${String(size).trim().toLowerCase()}`;
    try {
      const res = await sendSizeAvailabilityRequest(apiBase, productId, size, isOutOfStock, ts);
      if (res.ok) {
        removeQueuedMutation(key);
        return { queued: false, updatedAt: ts };
      }
    } catch {}
    enqueueMutation(key, "sizeAvail", { productId, size, isOutOfStock: Boolean(isOutOfStock) }, ts);
    return { queued: true, updatedAt: ts };
  }

  async function queryCannonWebLive({ sku = "", nombre = "", plaza = "", forzar = true } = {}) {
    const apiBase = getApiBase();
    if (apiBase === null) {
      throw new Error("Sin conexión al servidor.");
    }
    const params = new URLSearchParams();
    if (sku) params.set("sku", String(sku).trim());
    if (nombre) params.set("nombre", String(nombre).trim());
    if (plaza) params.set("plaza", String(plaza).trim());
    params.set("forzar", forzar ? "1" : "0");
    params.set("solo_consulta", "1");

    const res = await apiFetch(`${apiBase}/api/web?${params.toString()}`);
    if (!res.ok) {
      let detail = "";
      try {
        const errBody = await res.json();
        detail = errBody && errBody.detail ? String(errBody.detail) : "";
      } catch {}
      throw new Error(detail || `Error HTTP ${res.status} al consultar cannonhome.cl`);
    }
    return await res.json();
  }

  window.CannonSync = {
    DEFAULT_SERVER_URL,
    hasNativeBridge,
    getMode,
    getServerUrl,
    setServerUrl,
    getApiBase,
    resolveAssetUrl,
    notifyNativeTheme,
    loadCatalogCache,
    saveCatalogCache,
    clearCatalogCache,
    fetchCatalog,
    flushPendingMutations,
    getPendingCount,
    getPendingMutations,
    syncCannonWeb,
    queryCannonWebLive,
    saveStoreOffer,
    savePhoto,
    saveAvailability,
    saveSizeAvailability,
  };
})();
