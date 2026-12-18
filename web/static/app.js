(function () {
  "use strict";

  const STORAGE_KEYS = {
    theme: "cannon-theme",
    offline: "cannon-offline",
    priceSource: "cannon-price-source",
    cardSize: "cannon-card-size",
    sellerName: "cannon-seller-name",
    sellerPhone: "cannon-seller-phone",
    photos: "cannon-custom-photos",
    storeOffers: "cannon-store-offers",
    outOfStock: "cannon-out-of-stock",
    cart: "cannon-cart",
    printSigns: "cannon-print-signs",
    lastSyncAt: "cannon-last-sync-at",
  };

  const GRID_PAGE_SIZE = 36;
  const CARD_SIZES = ["normal", "medium", "compact"];
  const CARD_SIZE_LABELS = {
    normal: "Normal",
    medium: "Mediana",
    compact: "Compacta",
  };

  let CATALOG = window.CANNON_CATALOG || { meta: {}, categories: [], products: [] };
  const BUNDLED_BUILD_ID = (CATALOG.meta && CATALOG.meta.catalogBuildId) || "";

  // Load persisted updated catalog only if its build ID matches this APK release
  if (window.CannonSync && typeof window.CannonSync.loadCatalogCache === "function") {
    const cached = window.CannonSync.loadCatalogCache(BUNDLED_BUILD_ID);
    if (cached && Array.isArray(cached.products) && cached.products.length > 0) {
      CATALOG = cached;
    }
  }

  let PRODUCT_MAP = new Map();
  let SKU_MAP = new Map();
  let searchTimer = null;
  let gridObserver = null;

  const gridState = {
    items: [],
    rendered: 0,
  };

  const scannerState = {
    stream: null,
    track: null,
    torchOn: false,
    detector: null,
    zxingReader: null,
    canvas: null,
    timer: null,
    paused: false,
    session: 0,
  };

  const state = {
    category: "all",
    storeOffersOnly: false,
    search: "",
    priceSource: localStorage.getItem(STORAGE_KEYS.priceSource) || "store", // 'store' (Navidad) | 'web'
    cardSize: CARD_SIZES.includes(localStorage.getItem(STORAGE_KEYS.cardSize))
      ? localStorage.getItem(STORAGE_KEYS.cardSize)
      : "normal",
    offline: readJson(STORAGE_KEYS.offline, false),
    backendOnline: false,
    catalogEtag: null,
    refreshingBackend: false,
    lastSyncAt: localStorage.getItem(STORAGE_KEYS.lastSyncAt) || null,
    syncing: false,
    theme: localStorage.getItem(STORAGE_KEYS.theme) || "light",
    frame: "full", // 'full' | 'landscape' | 'portrait'
    customPhotos: readJson(STORAGE_KEYS.photos, {}),
    storeOfferOverrides: readJson(STORAGE_KEYS.storeOffers, {}),
    outOfStock: readJson(STORAGE_KEYS.outOfStock, {}),
    cart: readJson(STORAGE_KEYS.cart, []),
    activeView: "catalog", // 'catalog' | 'signs'
    signs: {
      items: readJson(STORAGE_KEYS.printSigns, []),
      activeId: null,
      previewPage: 0,
      mobilePane: "edit",
      search: "",
      pickerCategory: "all",
      pickerLimit: 36,
      pickerExpandedProductId: null,
    },
    detail: {
      productId: null,
      sku: null,
      qty: 1,
      imgIndex: 0,
      lastPriceStr: "",
    },
    photoTargetProductId: null,
    pendingPhotoUrl: null,
    pendingPhotoFile: null,
    offerTargetProductId: null,
  };

  const els = {
    appViewport: document.getElementById("appViewport"),
    appShell: document.getElementById("appShell"),
    brandHomeBtn: document.getElementById("brandHomeBtn"),
    navTabs: Array.from(document.querySelectorAll(".nav-item[data-view]")),
    navCartBtn: document.getElementById("navCartBtn"),
    navCartBadge: document.getElementById("navCartBadge"),
    navCartTotal: document.getElementById("navCartTotal"),
    signsNavBadge: document.getElementById("signsNavBadge"),
    openSettingsBtn: document.getElementById("openSettingsBtn"),
    catalogWorkspace: document.getElementById("catalogWorkspace"),
    signsWorkspace: document.getElementById("signsWorkspace"),
    statusPillBtn: document.getElementById("statusPillBtn"),
    statusText: document.getElementById("statusText"),
    searchInput: document.getElementById("searchInput"),
    clearSearchBtn: document.getElementById("clearSearchBtn"),
    openScannerBtn: document.getElementById("openScannerBtn"),
    categoryBar: document.getElementById("categoryBar"),
    categoryScroll: document.getElementById("categoryScroll"),
    categoryIndicator: document.getElementById("categoryIndicator"),
    storeOffersFilterBtn: document.getElementById("storeOffersFilterBtn"),
    cardSizeToggleBtn: document.getElementById("cardSizeToggleBtn"),
    resultCount: document.getElementById("resultCount"),
    resetFiltersBtn: document.getElementById("resetFiltersBtn"),
    gridScrollRegion: document.getElementById("gridScrollRegion"),
    productGrid: document.getElementById("productGrid"),
    gridLoadMoreSentinel: document.getElementById("gridLoadMoreSentinel"),
    emptyState: document.getElementById("emptyState"),
    emptyResetBtn: document.getElementById("emptyResetBtn"),

    // Detail dialog
    productDialog: document.getElementById("productDialog"),
    closeDetailBtn: document.getElementById("closeDetailBtn"),
    detailMainImg: document.getElementById("detailMainImg"),
    detailMissingPhoto: document.getElementById("detailMissingPhoto"),
    detailMissingUploadBtn: document.getElementById("detailMissingUploadBtn"),
    detailPhotoBadge: document.getElementById("detailPhotoBadge"),
    editPhotoBtn: document.getElementById("editPhotoBtn"),
    editPhotoBtnLabel: document.getElementById("editPhotoBtnLabel"),
    detailGalleryStrip: document.getElementById("detailGalleryStrip"),
    detailCategoryLabel: document.getElementById("detailCategoryLabel"),
    detailSkuChip: document.getElementById("detailSkuChip"),
    detailSkuText: document.getElementById("detailSkuText"),
    detailTitle: document.getElementById("detailTitle"),
    detailPriceContext: document.getElementById("detailPriceContext"),
    detailPriceOdometer: document.getElementById("detailPriceOdometer"),
    detailPvpOld: document.getElementById("detailPvpOld"),
    detailSavingsPill: document.getElementById("detailSavingsPill"),
    detailStockRow: document.getElementById("detailStockRow"),
    detailStockText: document.getElementById("detailStockText"),
    detailMarkAvailBtn: document.getElementById("detailMarkAvailBtn"),
    detailMarkOutBtn: document.getElementById("detailMarkOutBtn"),
    detailSizeAllOutBtn: document.getElementById("detailSizeAllOutBtn"),
    detailStoreOfferBtn: document.getElementById("detailStoreOfferBtn"),
    detailStoreOfferBtnLabel: document.getElementById("detailStoreOfferBtnLabel"),
    detailStoreOfferNote: document.getElementById("detailStoreOfferNote"),
    detailPackBlock: document.getElementById("detailPackBlock"),
    detailPackSavingsNote: document.getElementById("detailPackSavingsNote"),
    detailPackGrid: document.getElementById("detailPackGrid"),
    detailColorBlock: document.getElementById("detailColorBlock"),
    detailColorName: document.getElementById("detailColorName"),
    detailColorRow: document.getElementById("detailColorRow"),
    detailSizeHeaderLabel: document.getElementById("detailSizeHeaderLabel"),
    detailSizeRow: document.getElementById("detailSizeRow"),
    detailSingleSizePill: document.getElementById("detailSingleSizePill"),
    detailAdminDetails: document.getElementById("detailAdminDetails"),
    detailQtyMinus: document.getElementById("detailQtyMinus"),
    detailQtyValue: document.getElementById("detailQtyValue"),
    detailQtyPlus: document.getElementById("detailQtyPlus"),
    addToCartBtn: document.getElementById("addToCartBtn"),
    addToSignBtn: document.getElementById("addToSignBtn"),
    addToCartLabel: document.getElementById("addToCartLabel"),
    detailMoreTrigger: document.getElementById("detailMoreTrigger"),
    detailMorePanel: document.getElementById("detailMorePanel"),
    detailDescSummary: document.getElementById("detailDescSummary"),
    detailDescHighlights: document.getElementById("detailDescHighlights"),
    detailDescSpecs: document.getElementById("detailDescSpecs"),

    // Cart & Client mode
    cartDialog: document.getElementById("cartDialog"),
    cartDialogTitle: document.getElementById("cartDialogTitle"),
    cartSubtitle: document.getElementById("cartSubtitle"),
    closeCartBtn: document.getElementById("closeCartBtn"),
    cartItemsList: document.getElementById("cartItemsList"),
    cartEmptyState: document.getElementById("cartEmptyState"),
    cartFooter: document.getElementById("cartFooter"),
    cartSubtotalPvp: document.getElementById("cartSubtotalPvp"),
    cartSavingsLine: document.getElementById("cartSavingsLine"),
    cartTotalSavings: document.getElementById("cartTotalSavings"),
    cartTotalFinal: document.getElementById("cartTotalFinal"),
    openClientModeBtn: document.getElementById("openClientModeBtn"),
    openPdfExportBtn: document.getElementById("openPdfExportBtn"),
    clearCartBtn: document.getElementById("clearCartBtn"),

    clientModeDialog: document.getElementById("clientModeDialog"),
    clientModeTitle: document.getElementById("clientModeTitle"),
    clientExportPdfBtn: document.getElementById("clientExportPdfBtn"),
    closeClientModeBtn: document.getElementById("closeClientModeBtn"),
    clientQuoteList: document.getElementById("clientQuoteList"),
    clientNormalTotal: document.getElementById("clientNormalTotal"),
    clientSavingsBanner: document.getElementById("clientSavingsBanner"),
    clientTotalValue: document.getElementById("clientTotalValue"),

    // PDF Export dialog
    pdfExportDialog: document.getElementById("pdfExportDialog"),
    pdfExportTitle: document.getElementById("pdfExportTitle"),
    pdfExportSubtitle: document.getElementById("pdfExportSubtitle"),
    closePdfExportBtn: document.getElementById("closePdfExportBtn"),
    pdfSummaryMeta: document.getElementById("pdfSummaryMeta"),
    pdfSummaryOriginal: document.getElementById("pdfSummaryOriginal"),
    pdfSummaryDiscount: document.getElementById("pdfSummaryDiscount"),
    pdfSummaryTotal: document.getElementById("pdfSummaryTotal"),
    pdfSellerNameInput: document.getElementById("pdfSellerNameInput"),
    pdfSellerPhoneInput: document.getElementById("pdfSellerPhoneInput"),
    pdfClearSellerBtn: document.getElementById("pdfClearSellerBtn"),
    cancelPdfExportBtn: document.getElementById("cancelPdfExportBtn"),
    pdfSaveOnlyBtn: document.getElementById("pdfSaveOnlyBtn"),
    pdfShareBtn: document.getElementById("pdfShareBtn"),

    // Photo dialog
    photoDialog: document.getElementById("photoDialog"),
    photoDialogTitle: document.getElementById("photoDialogTitle"),
    photoProductSubtitle: document.getElementById("photoProductSubtitle"),
    closePhotoBtn: document.getElementById("closePhotoBtn"),
    photoFileInput: document.getElementById("photoFileInput"),
    photoPreviewImg: document.getElementById("photoPreviewImg"),
    photoDropPrompt: document.getElementById("photoDropPrompt"),
    photoUrlInput: document.getElementById("photoUrlInput"),
    resetPhotoBtn: document.getElementById("resetPhotoBtn"),
    cancelPhotoBtn: document.getElementById("cancelPhotoBtn"),
    savePhotoBtn: document.getElementById("savePhotoBtn"),

    // Store offer dialog
    storeOfferDialog: document.getElementById("storeOfferDialog"),
    storeOfferTitle: document.getElementById("storeOfferTitle"),
    offerProductSubtitle: document.getElementById("offerProductSubtitle"),
    closeStoreOfferBtn: document.getElementById("closeStoreOfferBtn"),
    offerProductSelectGroup: document.getElementById("offerProductSelectGroup"),
    offerProductSelect: document.getElementById("offerProductSelect"),
    offerRefPrice: document.getElementById("offerRefPrice"),
    quickPctBtns: Array.from(document.querySelectorAll(".pct-chip[data-pct]")),
    offerPriceInput: document.getElementById("offerPriceInput"),
    offerNoteInput: document.getElementById("offerNoteInput"),
    deleteStoreOfferBtn: document.getElementById("deleteStoreOfferBtn"),
    cancelStoreOfferBtn: document.getElementById("cancelStoreOfferBtn"),
    saveStoreOfferBtn: document.getElementById("saveStoreOfferBtn"),

    // Scanner dialog
    scannerDialog: document.getElementById("scannerDialog"),
    scannerTitle: document.getElementById("scannerTitle"),
    closeScannerBtn: document.getElementById("closeScannerBtn"),
    scannerViewfinder: document.getElementById("scannerViewfinder"),
    scannerVideo: document.getElementById("scannerVideo"),
    scannerTorchBtn: document.getElementById("scannerTorchBtn"),
    scannerFeedback: document.getElementById("scannerFeedback"),
    scannerRetryBtn: document.getElementById("scannerRetryBtn"),
    scannerManualForm: document.getElementById("scannerManualForm"),
    scannerSkuInput: document.getElementById("scannerSkuInput"),
    demoScanBtns: Array.from(document.querySelectorAll(".demo-scan-btn[data-scan-sku]")),

    // Settings dialog
    settingsDialog: document.getElementById("settingsDialog"),
    settingsTitle: document.getElementById("settingsTitle"),
    closeSettingsBtn: document.getElementById("closeSettingsBtn"),
    offlineSwitch: document.getElementById("offlineSwitch"),
    soundSwitch: document.getElementById("soundSwitch"),
    syncWebCard: document.getElementById("syncWebCard"),
    syncStatusText: document.getElementById("syncStatusText"),
    syncWebBtn: document.getElementById("syncWebBtn"),
    priceSourceSegBtns: Array.from(document.querySelectorAll(".seg3-btn[data-price-source]")),
    cardSizeSegBtns: Array.from(document.querySelectorAll(".seg3-btn[data-card-size]")),
    serverUrlInput: document.getElementById("serverUrlInput"),
    saveServerUrlBtn: document.getElementById("saveServerUrlBtn"),
    themeSegBtns: Array.from(document.querySelectorAll(".seg3-btn[data-theme-val]")),
    frameSegBtns: Array.from(document.querySelectorAll(".seg3-btn[data-frame-val]")),
    settingsLocalStats: document.getElementById("settingsLocalStats"),
    resetDemoDataBtn: document.getElementById("resetDemoDataBtn"),

    toastStack: document.getElementById("toastStack"),

    // Print Signs Studio (Carteles)
    signsSheetSummary: document.getElementById("signsSheetSummary"),
    signsActiveBanner: document.getElementById("signsActiveBanner"),
    signsClearBtn: document.getElementById("signsClearBtn"),
    signsAddBtn: document.getElementById("signsAddBtn"),
    signsExportPdfBtn: document.getElementById("signsExportPdfBtn"),
    signsTabStrip: document.getElementById("signsTabStrip"),
    signsMobileViewSeg: document.getElementById("signsMobileViewSeg"),
    signsStudioGrid: document.getElementById("signsStudioGrid"),
    signMovePrevBtn: document.getElementById("signMovePrevBtn"),
    signMoveNextBtn: document.getElementById("signMoveNextBtn"),
    signDuplicateBtn: document.getElementById("signDuplicateBtn"),
    signDeleteBtn: document.getElementById("signDeleteBtn"),
    signModeSeg: document.getElementById("signModeSeg"),
    signTemplateGrid: document.getElementById("signTemplateGrid"),
    openSignPickerModalBtn: document.getElementById("openSignPickerModalBtn"),
    signClearItemsBtn: document.getElementById("signClearItemsBtn"),
    signVisualItemsList: document.getElementById("signVisualItemsList"),
    signAdvancedDetails: document.getElementById("signAdvancedDetails"),
    signTogglePreviewJumpBtn: document.getElementById("signTogglePreviewJumpBtn"),
    signPickerDialog: document.getElementById("signPickerDialog"),
    closeSignPickerBtn: document.getElementById("closeSignPickerBtn"),
    signPickerContextBadge: document.getElementById("signPickerContextBadge"),
    signPickerModalSearch: document.getElementById("signPickerModalSearch"),
    signPickerModalClear: document.getElementById("signPickerModalClear"),
    signPickerCatScroll: document.getElementById("signPickerCatScroll"),
    signPickerBody: document.getElementById("signPickerBody"),
    signPickerGrid: document.getElementById("signPickerGrid"),
    signPickerLoadMoreBtn: document.getElementById("signPickerLoadMoreBtn"),
    signPickerVariantTray: document.getElementById("signPickerVariantTray"),
    signPickerSummaryText: document.getElementById("signPickerSummaryText"),
    signPickerDoneBtn: document.getElementById("signPickerDoneBtn"),
    signLogoSeg: document.getElementById("signLogoSeg"),
    signTitleFieldGroup: document.getElementById("signTitleFieldGroup"),
    signTitleInput: document.getElementById("signTitleInput"),
    signSubtitleFieldGroup: document.getElementById("signSubtitleFieldGroup"),
    signSubtitleInput: document.getElementById("signSubtitleInput"),
    signHeroBadgeFieldGroup: document.getElementById("signHeroBadgeFieldGroup"),
    signHeroBadgeInput: document.getElementById("signHeroBadgeInput"),
    signRowsHeading: document.getElementById("signRowsHeading"),
    signAddRowBtn: document.getElementById("signAddRowBtn"),
    signRowsList: document.getElementById("signRowsList"),
    signOptionsGroup: document.getElementById("signOptionsGroup"),
    signShowQrLabel: document.getElementById("signShowQrLabel"),
    signShowQrCheck: document.getElementById("signShowQrCheck"),
    signFooterFieldGroup: document.getElementById("signFooterFieldGroup"),
    signFooterInput: document.getElementById("signFooterInput"),
    signsPrevPageBtn: document.getElementById("signsPrevPageBtn"),
    signsPageIndicator: document.getElementById("signsPageIndicator"),
    signsNextPageBtn: document.getElementById("signsNextPageBtn"),
    signsPaperStage: document.getElementById("signsPaperStage"),
  };

  /* ========================================================================
     Helpers, Fast Indexes & Persistence
     ======================================================================== */

  function playSound(kind) {
    if (window.CannonSound && typeof window.CannonSound.play === "function") {
      window.CannonSound.play(kind);
    }
  }

  function normalizeText(str) {
    return (str || "")
      .toString()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();
  }

  function getCategoryLabel(catId) {
    const found = (CATALOG.categories || []).find((c) => c.id === catId);
    return found ? found.label : "Catálogo";
  }

  function rebuildCatalogIndex() {
    PRODUCT_MAP = new Map();
    SKU_MAP = new Map();
    for (const p of CATALOG.products || []) {
      PRODUCT_MAP.set(p.id, p);
      const catLabel = getCategoryLabel(p.category);
      const variantChunks = [];
      for (const v of p.variants || []) {
        const skuUpper = String(v.sku || "").trim().toUpperCase();
        if (skuUpper) {
          SKU_MAP.set(skuUpper, { product: p, variant: v });
          const compactSku = skuUpper.replace(/[^A-Z0-9]/g, "");
          if (compactSku && compactSku !== skuUpper) {
            SKU_MAP.set(compactSku, { product: p, variant: v });
          }
        }
        variantChunks.push(`${v.sku || ""} ${v.color || ""} ${v.size || ""}`);
      }
      p._searchText = normalizeText(`${p.name} ${p.brand || ""} ${catLabel} ${variantChunks.join(" ")}`);
    }
  }

  function canTalkToBackend() {
    if (state.offline) return false;
    return Boolean(window.CannonSync && window.CannonSync.getApiBase() !== null);
  }

  function hasSyncChannel() {
    if (state.offline || !window.CannonSync) return false;
    return window.CannonSync.getApiBase() !== null || window.CannonSync.hasNativeBridge();
  }

  function isVariantOutOfStock(variant) {
    if (!variant || !variant.sku) return false;
    return Boolean(state.outOfStock[String(variant.sku).toUpperCase()]);
  }

  function getProductAvailability(product) {
    const variants = product.variants || [];
    const total = variants.length;
    let outCount = 0;
    for (const v of variants) {
      if (isVariantOutOfStock(v)) outCount += 1;
    }
    return {
      total,
      outCount,
      allOut: total > 0 && outCount === total,
      someOut: outCount > 0 && outCount < total,
    };
  }

  function setVariantAvailability(sku, outFlag) {
    const key = String(sku || "").trim().toUpperCase();
    if (!key) return;
    if (outFlag) {
      state.outOfStock[key] = true;
    } else {
      delete state.outOfStock[key];
    }
    writeJson(STORAGE_KEYS.outOfStock, state.outOfStock);
  }

  function readJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function writeJson(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch {
      showToast("Espacio local lleno para guardar cambios");
    }
  }

  function formatClp(amount) {
    const n = Math.max(0, Math.round(Number(amount) || 0));
    return "$" + n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  }

  function floorClp10(amount) {
    const n = Math.round(Number(amount) || 0);
    return n > 0 ? Math.floor(n / 10) * 10 : 0;
  }

  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function getProductById(productId) {
    return PRODUCT_MAP.get(productId) || null;
  }

  function findProductAndVariantBySku(skuRaw) {
    const raw = (skuRaw || "").trim().toUpperCase();
    if (!raw) return null;
    return SKU_MAP.get(raw) || SKU_MAP.get(raw.replace(/[^A-Z0-9]/g, "")) || null;
  }

  function getEffectiveStoreOffer(product) {
    if (Object.prototype.hasOwnProperty.call(state.storeOfferOverrides, product.id)) {
      return state.storeOfferOverrides[product.id];
    }
    return product.defaultStoreOffer || null;
  }

  function countCustomStoreOffers() {
    let n = 0;
    for (const p of CATALOG.products || []) {
      const off = getEffectiveStoreOffer(p);
      if (off && (off.price > 0 || (off.variantPrices && Object.keys(off.variantPrices).length))) {
        n += 1;
      }
    }
    return n;
  }

  function resolvePhotoUrl(rawUrl) {
    if (!rawUrl) return rawUrl;
    if (window.CannonSync && typeof window.CannonSync.resolveAssetUrl === "function") {
      return window.CannonSync.resolveAssetUrl(rawUrl);
    }
    return rawUrl;
  }

  function getProductPhoto(product, variant) {
    if (state.customPhotos[product.id]) {
      return resolvePhotoUrl(state.customPhotos[product.id]);
    }
    return (variant && variant.image) || product.image || null;
  }

  /* ========================================================================
     Smart Pricing Engine (Navidad Store Priority > Web Sync > Normal PVP)
     ======================================================================== */

  function getVariantBasePricing(product, variant) {
    const pvp = variant.pvp || variant.promoPrice || variant.webPrice || 0;
    const marketPrice =
      state.priceSource === "web"
        ? variant.webPrice || variant.promoPrice || pvp
        : variant.promoPrice || variant.webPrice || pvp;

    const storeOffer = getEffectiveStoreOffer(product);
    let storePrice = 0;
    if (storeOffer) {
      if (storeOffer.variantPrices && storeOffer.variantPrices[variant.sku]) {
        storePrice = storeOffer.variantPrices[variant.sku];
      } else if (storeOffer.price > 0) {
        storePrice = storeOffer.price;
      }
    }

    const activeUnit = storePrice > 0 ? storePrice : marketPrice;
    const pctOff = pvp > activeUnit ? Math.round((1 - activeUnit / pvp) * 100) : 0;

    return {
      pvp,
      marketPrice,
      activeUnit,
      pctOff,
      isStoreOffer: storePrice > 0,
      storeNote: storeOffer ? storeOffer.note || "Oferta exclusiva de tienda" : "",
      hasPack: Boolean(variant.packTiers && variant.packTiers.length > 1),
    };
  }

  function computeLinePricing(product, variant, qty) {
    const base = getVariantBasePricing(product, variant);
    const safeQty = Math.max(1, qty || 1);
    const fullPvpTotal = base.pvp * safeQty;

    if (base.isStoreOffer) {
      const total = base.activeUnit * safeQty;
      return {
        ...base,
        qty: safeQty,
        total,
        unitEffective: base.activeUnit,
        savings: Math.max(0, fullPvpTotal - total),
        appliedPackLabel: null,
      };
    }

    if (variant.packTiers && variant.packTiers.length && safeQty >= 2) {
      const exactTier = variant.packTiers.find((t) => t.qty === safeQty);
      if (exactTier) {
        return {
          ...base,
          qty: safeQty,
          total: exactTier.total,
          unitEffective: exactTier.unit,
          exactPackMatch: true,
          savings: Math.max(0, fullPvpTotal - exactTier.total),
          appliedPackLabel: `${exactTier.label} aplicado`,
        };
      }
      const sorted = [...variant.packTiers].sort((a, b) => b.qty - a.qty);
      let rem = safeQty;
      let total = 0;
      const used = [];
      for (const t of sorted) {
        while (rem >= t.qty) {
          total += t.total;
          rem -= t.qty;
          if (t.qty > 1) used.push(t.label);
        }
      }
      if (rem > 0) {
        total += rem * base.activeUnit;
      }
      const appliedPackLabel = used.length
        ? used.length === 1
          ? rem > 0
            ? `${used[0]} + ${rem} u. normal`
            : `${used[0]} aplicado`
          : `Packs ${used.join(" + ")} aplicados`
        : null;
      const cleanTotal = floorClp10(total);
      return {
        ...base,
        qty: safeQty,
        total: cleanTotal,
        unitEffective: Math.round(cleanTotal / safeQty),
        exactPackMatch: false,
        savings: Math.max(0, fullPvpTotal - cleanTotal),
        appliedPackLabel,
      };
    }

    const total = base.activeUnit * safeQty;
    return {
      ...base,
      qty: safeQty,
      total,
      unitEffective: base.activeUnit,
      savings: Math.max(0, fullPvpTotal - total),
      appliedPackLabel: null,
    };
  }

  function getCardSummary(product) {
    const avail = getProductAvailability(product);
    let bestVariant = product.variants.find((v) => !isVariantOutOfStock(v)) || product.variants[0];
    let bestPricing = getVariantBasePricing(product, bestVariant);
    let maxActivePrice = bestPricing.activeUnit;
    let anyStoreOffer = bestPricing.isStoreOffer;
    let anyPromo = bestPricing.pctOff > 0;
    const anyPack = Boolean(product.hasPacks);

    const sizesSet = new Set();
    const seenColors = new Set();
    const colors = [];

    for (const v of product.variants) {
      sizesSet.add(v.size);
      if (!seenColors.has(v.color)) {
        seenColors.add(v.color);
        colors.push({ color: v.color, hex: v.hex });
      }
      const pr = getVariantBasePricing(product, v);
      if (pr.isStoreOffer) anyStoreOffer = true;
      if (pr.pctOff > 0) anyPromo = true;
      if (pr.activeUnit > maxActivePrice) maxActivePrice = pr.activeUnit;
      const vOut = isVariantOutOfStock(v);
      const bestOut = isVariantOutOfStock(bestVariant);
      if (
        pr.activeUnit > 0 &&
        ((bestOut && !vOut) || (!vOut === !bestOut && pr.activeUnit < bestPricing.activeUnit))
      ) {
        bestVariant = v;
        bestPricing = pr;
      }
    }

    const hasPriceRange = maxActivePrice > bestPricing.activeUnit && product.variants.length > 1;
    const sizeText = sizesSet.size > 1 ? `${sizesSet.size} medidas` : bestVariant.size;
    const threadMatch = product.name.match(/\b(144|180|200|300|400|500|1000)\s*H(?:ilos)?\b/i);
    const threadPart = threadMatch ? `${threadMatch[1]} hilos · ` : "";
    let specLine = `${threadPart}${sizeText}`;
    if (avail.allOut) {
      specLine = "Agotado en tienda";
    } else if (anyPack && state.cardSize === "normal") {
      specLine = `${threadPart}${sizeText} · Packs ahorro`;
    } else if (colors.length > 1) {
      specLine = `${threadPart}${sizeText} · ${colors.length} colores`;
    }

    let badge = null;
    if (anyStoreOffer) {
      badge = {
        text: bestPricing.pctOff >= 5 ? `Tienda -${bestPricing.pctOff}%` : "Oferta Tienda",
        cls: "is-store",
      };
    } else if (anyPack) {
      badge = { text: "Packs ahorro", cls: "is-pack" };
    } else if (bestPricing.pctOff >= 5) {
      badge = { text: `-${bestPricing.pctOff}%`, cls: "is-promo" };
    }

    return {
      bestVariant,
      bestPricing,
      allOut: avail.allOut,
      someOut: avail.someOut,
      hasPriceRange,
      specLine,
      anyStoreOffer,
      anyPromo,
      anyPack,
      colors,
      badge,
    };
  }

  /* ========================================================================
     Top-Layer Native <dialog> Open/Close Helpers
     ======================================================================== */

  function openDialog(dialog, focusEl) {
    if (!dialog) return;
    delete dialog.dataset.closing;
    if (!dialog.open) {
      dialog.showModal();
    }
    if (focusEl && typeof focusEl.focus === "function") {
      requestAnimationFrame(() => focusEl.focus({ preventScroll: true }));
    }
  }

  function closeDialog(dialog) {
    if (!dialog || !dialog.open || dialog.dataset.closing === "1") return;
    if (dialog === els.scannerDialog) {
      stopScannerCamera();
    }
    if (prefersReducedMotion()) {
      dialog.close();
      return;
    }
    dialog.dataset.closing = "1";
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      delete dialog.dataset.closing;
      if (dialog.open) dialog.close();
    };
    const timer = setTimeout(finish, 260);
    dialog.addEventListener(
      "transitionend",
      (e) => {
        if (e.target === dialog) {
          clearTimeout(timer);
          finish();
        }
      },
      { once: true }
    );
  }

  function setupBackdropClose(dialog) {
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) {
        closeDialog(dialog);
      }
    });
    dialog.addEventListener("cancel", (e) => {
      e.preventDefault();
      closeDialog(dialog);
    });
  }

  /* ========================================================================
     Theme, Card Size, Price Source & Status Controls
     ======================================================================== */

  function isEffectiveDark(pref) {
    if (pref === "dark") return true;
    if (pref === "light") return false;
    return Boolean(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
  }

  function applyTheme(pref) {
    state.theme = pref;
    localStorage.setItem(STORAGE_KEYS.theme, pref);
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) {
      meta.content = pref === "dark" ? "dark" : pref === "light" ? "light" : "light dark";
    }
    document.documentElement.dataset.themePref = pref;

    els.themeSegBtns.forEach((btn) => {
      const active = btn.dataset.themeVal === pref;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-checked", String(active));
    });

    if (window.CannonSync && typeof window.CannonSync.notifyNativeTheme === "function") {
      window.CannonSync.notifyNativeTheme(isEffectiveDark(pref));
    }
  }

  function applyCardSize(size) {
    const valid = CARD_SIZES.includes(size) ? size : "normal";
    state.cardSize = valid;
    try {
      localStorage.setItem(STORAGE_KEYS.cardSize, valid);
    } catch {}
    if (els.productGrid) {
      els.productGrid.dataset.cardSize = valid;
    }
    els.cardSizeSegBtns.forEach((btn) => {
      const active = btn.dataset.cardSize === valid;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-checked", String(active));
    });
    if (els.cardSizeToggleBtn) {
      els.cardSizeToggleBtn.dataset.activeSize = valid;
      const lbl = `Tamaño de tarjetas: ${CARD_SIZE_LABELS[valid]}`;
      els.cardSizeToggleBtn.title = lbl;
      els.cardSizeToggleBtn.setAttribute("aria-label", lbl);
    }
  }

  function applyPriceSource(src) {
    const valid = src === "web" ? "web" : "store";
    state.priceSource = valid;
    try {
      localStorage.setItem(STORAGE_KEYS.priceSource, valid);
    } catch {}
    els.priceSourceSegBtns.forEach((btn) => {
      const active = btn.dataset.priceSource === valid;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-checked", String(active));
    });
  }

  function applyOfflineState() {
    const syncMode = window.CannonSync ? window.CannonSync.getMode() : "local";
    const pendingCount =
      window.CannonSync && typeof window.CannonSync.getPendingCount === "function"
        ? window.CannonSync.getPendingCount()
        : 0;
    const pendingSuffix = pendingCount
      ? ` · ${pendingCount} cambio${pendingCount === 1 ? "" : "s"} pendiente${pendingCount === 1 ? "" : "s"}`
      : "";

    els.statusPillBtn.classList.toggle("is-offline", state.offline);
    if (state.offline) {
      els.statusText.textContent = "Florida Center · Modo local sin conexión";
    } else if (state.backendOnline) {
      els.statusText.textContent = `Florida Center · Servidor compartido${pendingSuffix}`;
    } else if (syncMode === "native") {
      els.statusText.textContent = "Florida Center · Navidad Local (APK)";
    } else if (syncMode === "server") {
      els.statusText.textContent = `Florida Center · Modo local (sin red)${pendingSuffix}`;
    } else {
      els.statusText.textContent = "Florida Center · Navidad vigente";
    }
    els.offlineSwitch.setAttribute("aria-checked", String(state.offline));
    if (els.soundSwitch && window.CannonSound) {
      els.soundSwitch.setAttribute("aria-checked", String(window.CannonSound.isEnabled()));
    }
    if (els.serverUrlInput && window.CannonSync && document.activeElement !== els.serverUrlInput) {
      els.serverUrlInput.value = window.CannonSync.getServerUrl();
    }
    if (els.syncWebBtn && els.syncStatusText) {
      const canSync = hasSyncChannel();
      els.syncWebBtn.disabled = state.offline || !canSync || state.syncing;
      if (state.syncing) {
        els.syncStatusText.textContent = "Consultando cannonhome.cl/graphql...";
      } else if (state.offline) {
        els.syncStatusText.textContent = "Conecta el modo online para consultar precios y fotos web";
      } else if (syncMode === "native") {
        els.syncStatusText.textContent = state.lastSyncAt
          ? `Directo con cannonhome.cl (${state.lastSyncAt.slice(0, 16).replace("T", " ")})`
          : "Listo para actualizar directo desde la tablet (sin servidor)";
      } else if (!canSync) {
        els.syncStatusText.textContent = "Usa el APK Android o configura un servidor para sincronizar";
      } else if (state.lastSyncAt) {
        els.syncStatusText.textContent = `Conectado al servidor compartido (${state.lastSyncAt.slice(0, 16).replace("T", " ")})${pendingSuffix}`;
      } else {
        els.syncStatusText.textContent = `Conectado al servidor compartido (listo para sincronizar)${pendingSuffix}`;
      }
    }
  }

  function applyFrameMode(frame) {
    state.frame = frame;
    els.appViewport.dataset.frame = frame;
    els.appShell.classList.toggle("is-portrait", frame === "portrait");
    els.frameSegBtns.forEach((btn) => {
      const active = btn.dataset.frameVal === frame;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-checked", String(active));
    });
    requestAnimationFrame(positionCategoryIndicator);
  }

  /* ========================================================================
     Category Pills & Sliding Capsule Indicator
     ======================================================================== */

  function renderCategoryPills() {
    Array.from(els.categoryScroll.querySelectorAll('.cat-pill:not([data-category="all"])')).forEach((n) => n.remove());
    for (const cat of CATALOG.categories || []) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cat-pill";
      btn.dataset.category = cat.id;
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", "false");
      btn.textContent = cat.label;
      els.categoryScroll.appendChild(btn);
    }

    if (!els.categoryScroll.dataset.boundClick) {
      els.categoryScroll.dataset.boundClick = "1";
      els.categoryScroll.addEventListener("click", (e) => {
        const btn = e.target.closest(".cat-pill[data-category]");
        if (!btn) return;
        playSound("tap");
        state.category = btn.dataset.category;
        syncCategoryButtons();
        renderGrid();
        btn.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", inline: "center", block: "nearest" });
      });

      if ("ResizeObserver" in window) {
        new ResizeObserver(() => positionCategoryIndicator()).observe(els.categoryScroll);
      }
      window.addEventListener("resize", positionCategoryIndicator);
    }
  }

  function syncCategoryButtons() {
    const pills = Array.from(els.categoryScroll.querySelectorAll(".cat-pill"));
    pills.forEach((btn) => {
      const active = btn.dataset.category === state.category;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    requestAnimationFrame(positionCategoryIndicator);
  }

  function positionCategoryIndicator() {
    const activePill = els.categoryScroll.querySelector(".cat-pill.is-active");
    const isPortrait = state.frame === "portrait" || window.innerWidth < 900;
    if (!activePill || els.categoryBar.hidden || isPortrait) {
      els.categoryIndicator.style.opacity = "0";
      return;
    }
    els.categoryIndicator.style.opacity = "1";
    els.categoryIndicator.style.width = `${activePill.offsetWidth}px`;
    els.categoryIndicator.style.transform = `translateX(${activePill.offsetLeft}px)`;
  }

  /* ========================================================================
     Catalog Filtering & High-FPS Chunked Grid Rendering
     ======================================================================== */

  function getFilteredProducts() {
    const q = normalizeText(state.search);
    const terms = q ? q.split(/\s+/).filter(Boolean) : [];

    return (CATALOG.products || []).filter((p) => {
      if (state.category !== "all" && p.category !== state.category) return false;

      if (state.storeOffersOnly) {
        const off = getEffectiveStoreOffer(p);
        const hasStore = Boolean(off && (off.price > 0 || (off.variantPrices && Object.keys(off.variantPrices).length)));
        if (!hasStore) return false;
      }

      if (terms.length) {
        const haystack = p._searchText || "";
        return terms.every((t) => haystack.includes(t));
      }

      return true;
    });
  }

  function createProductCard(p, globalIdx, animIdx) {
    const sum = getCardSummary(p);
    const photoUrl = getProductPhoto(p, null) || getProductPhoto(p, sum.bestVariant);
    const pr = sum.bestPricing;

    const card = document.createElement("button");
    card.type = "button";
    card.className = `product-card ${sum.allOut ? "is-all-out" : ""}`;
    card.dataset.productId = p.id;
    card.style.animationDelay = animIdx >= 0 ? `${Math.min(animIdx * 16, 160)}ms` : "0ms";

    const media = document.createElement("div");
    media.className = "card-media";

    if (sum.badge) {
      const badge = document.createElement("span");
      badge.className = `card-badge ${sum.badge.cls}`;
      badge.textContent = sum.badge.text;
      media.appendChild(badge);
    }

    if (photoUrl) {
      const img = document.createElement("img");
      img.className = "card-img";
      img.src = photoUrl;
      img.alt = p.name;
      img.width = 400;
      img.height = 400;
      img.loading = globalIdx < 12 ? "eager" : "lazy";
      img.decoding = "async";
      media.appendChild(img);
    } else {
      const miss = document.createElement("div");
      miss.className = "card-missing-photo";
      miss.innerHTML = `
        <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true">
          <rect x="3" y="5" width="18" height="14" rx="3" fill="none" stroke="currentColor" stroke-width="1.8" />
          <circle cx="9" cy="10" r="1.5" fill="currentColor" />
          <path d="m4 17 4.6-4.4a1.5 1.5 0 0 1 2.1 0L14 16l2.4-2.2a1.5 1.5 0 0 1 2.1 0L21 16.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
        </svg>
        <span>Sin foto · Agregar</span>
      `;
      media.appendChild(miss);
    }

    const body = document.createElement("div");
    body.className = "card-body";

    const title = document.createElement("h3");
    title.className = "card-title";
    title.textContent = p.name;
    body.appendChild(title);

    const specEl = document.createElement("span");
    specEl.className = `card-spec-line ${
      sum.allOut ? "is-out-of-stock" : sum.anyPack ? "is-pack-highlight" : ""
    }`;
    specEl.textContent = sum.specLine;
    body.appendChild(specEl);

    if (sum.colors.length > 1) {
      const swRow = document.createElement("div");
      swRow.className = "card-swatches";
      swRow.setAttribute("aria-label", `${sum.colors.length} colores`);
      sum.colors.slice(0, 5).forEach((c) => {
        const dot = document.createElement("span");
        dot.className = "card-swatch-dot";
        dot.style.backgroundColor = c.hex;
        dot.title = c.color;
        swRow.appendChild(dot);
      });
      if (sum.colors.length > 5) {
        const more = document.createElement("span");
        more.className = "card-swatch-more";
        more.textContent = `+${sum.colors.length - 5}`;
        swRow.appendChild(more);
      }
      body.appendChild(swRow);
    }

    const priceRow = document.createElement("div");
    priceRow.className = "card-price-row";

    if (sum.hasPriceRange) {
      const prefix = document.createElement("span");
      prefix.className = "card-price-prefix";
      prefix.textContent = "Desde";
      priceRow.appendChild(prefix);
    }

    const priceEl = document.createElement("span");
    priceEl.className = `card-price ${pr.pctOff > 0 ? "is-discounted" : ""}`;
    priceEl.textContent = formatClp(pr.activeUnit);
    priceRow.appendChild(priceEl);

    if (pr.pctOff > 0 && pr.pvp > pr.activeUnit) {
      const pvpEl = document.createElement("span");
      pvpEl.className = "card-pvp";
      pvpEl.textContent = formatClp(pr.pvp);
      priceRow.appendChild(pvpEl);
    }

    body.appendChild(priceRow);
    card.append(media, body);
    return card;
  }

  function renderNextGridBatch() {
    if (gridState.rendered >= gridState.items.length) {
      if (els.gridLoadMoreSentinel) els.gridLoadMoreSentinel.hidden = true;
      return;
    }
    const isInitial = gridState.rendered === 0;
    const end = Math.min(gridState.items.length, gridState.rendered + GRID_PAGE_SIZE);
    const frag = document.createDocumentFragment();
    for (let i = gridState.rendered; i < end; i++) {
      frag.appendChild(createProductCard(gridState.items[i], i, isInitial ? i - gridState.rendered : -1));
    }
    els.productGrid.appendChild(frag);
    gridState.rendered = end;

    if (els.gridLoadMoreSentinel) {
      const hasMore = gridState.rendered < gridState.items.length;
      els.gridLoadMoreSentinel.hidden = !hasMore;
      els.gridLoadMoreSentinel.textContent = hasMore
        ? `Mostrando ${gridState.rendered} de ${gridState.items.length} productos...`
        : "";
    }
  }

  function renderGrid() {
    const customOfferCount = countCustomStoreOffers();
    if (els.storeOffersFilterBtn) {
      if (customOfferCount === 0 && state.storeOffersOnly) {
        state.storeOffersOnly = false;
      }
      els.storeOffersFilterBtn.hidden = customOfferCount === 0;
      els.storeOffersFilterBtn.textContent = `Ofertas tienda (${customOfferCount})`;
      els.storeOffersFilterBtn.setAttribute("aria-pressed", String(state.storeOffersOnly));
    }

    const list = getFilteredProducts();
    els.productGrid.innerHTML = "";
    gridState.items = list;
    gridState.rendered = 0;

    const isFiltering =
      Boolean(state.search.trim()) ||
      state.category !== "all" ||
      state.storeOffersOnly;

    els.resetFiltersBtn.hidden = !isFiltering;
    els.resultCount.textContent = `${list.length} ${list.length === 1 ? "producto" : "productos"}`;

    if (els.gridScrollRegion) {
      els.gridScrollRegion.scrollTop = 0;
    }

    if (list.length === 0) {
      els.emptyState.hidden = false;
      if (els.gridLoadMoreSentinel) els.gridLoadMoreSentinel.hidden = true;
      return;
    }
    els.emptyState.hidden = true;
    renderNextGridBatch();
  }

  function setupGridObserver() {
    if (!els.gridLoadMoreSentinel || !els.gridScrollRegion) return;
    if ("IntersectionObserver" in window) {
      gridObserver = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting) && gridState.rendered < gridState.items.length) {
            renderNextGridBatch();
          }
        },
        { root: els.gridScrollRegion, rootMargin: "700px" }
      );
      gridObserver.observe(els.gridLoadMoreSentinel);
    }
    els.gridScrollRegion.addEventListener("scroll", () => {
      if (gridState.rendered >= gridState.items.length) return;
      const el = els.gridScrollRegion;
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 600) {
        renderNextGridBatch();
      }
    });
  }

  /* ========================================================================
     Product Detail Modal + View Transitions + Rolling Odometer
     ======================================================================== */

  function openProductDetail(productId, targetSku = null, sourceCardEl = null) {
    const product = getProductById(productId);
    if (!product) return;
    playSound("open");

    const preferredVariant =
      (targetSku && product.variants.find((v) => v.sku === targetSku)) ||
      getCardSummary(product).bestVariant ||
      product.variants[0];

    state.detail = {
      productId: product.id,
      sku: preferredVariant.sku,
      qty: 1,
      imgIndex: 0,
      lastPriceStr: "",
    };

    setAccordionOpen(false);
    if (els.detailAdminDetails) els.detailAdminDetails.open = false;
    hydrateDetailModal();

    const sourceImg = sourceCardEl ? sourceCardEl.querySelector(".card-img") : null;
    const canVT =
      typeof document.startViewTransition === "function" &&
      !prefersReducedMotion() &&
      sourceImg &&
      getProductPhoto(product, preferredVariant);

    if (canVT) {
      sourceImg.style.viewTransitionName = "product-hero";
      const transition = document.startViewTransition(() => {
        sourceImg.style.viewTransitionName = "";
        els.detailMainImg.style.viewTransitionName = "product-hero";
        openDialog(els.productDialog, els.detailTitle);
      });
      transition.finished.finally(() => {
        sourceImg.style.viewTransitionName = "";
        els.detailMainImg.style.viewTransitionName = "";
      });
    } else {
      openDialog(els.productDialog, els.detailTitle);
    }
  }

  function renderOdometerPrice(targetEl, formattedStr, animate) {
    if (!animate || prefersReducedMotion() || state.detail.lastPriceStr === formattedStr) {
      targetEl.textContent = formattedStr;
      state.detail.lastPriceStr = formattedStr;
      return;
    }

    targetEl.innerHTML = "";
    const chars = formattedStr.split("");
    chars.forEach((ch) => {
      if (/\d/.test(ch)) {
        const slot = document.createElement("span");
        slot.className = "odo-digit-slot";
        const reel = document.createElement("span");
        reel.className = "odo-digit-reel";
        for (let d = 0; d <= 9; d++) {
          const span = document.createElement("span");
          span.textContent = String(d);
          reel.appendChild(span);
        }
        const targetDigit = Number(ch);
        const startDigit = (targetDigit + 4) % 10;
        reel.style.transform = `translateY(-${startDigit * 10}%)`;
        slot.appendChild(reel);
        targetEl.appendChild(slot);
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            reel.style.transform = `translateY(-${targetDigit * 10}%)`;
          });
        });
      } else {
        const sep = document.createElement("span");
        sep.className = "odo-char";
        sep.textContent = ch;
        targetEl.appendChild(sep);
      }
    });
    state.detail.lastPriceStr = formattedStr;
  }

  function hydrateDetailModal() {
    const product = getProductById(state.detail.productId);
    if (!product) return;
    const variant = product.variants.find((v) => v.sku === state.detail.sku) || product.variants[0];
    const linePricing = computeLinePricing(product, variant, state.detail.qty);

    els.detailCategoryLabel.textContent = `${getCategoryLabel(product.category)} · ${product.brand}`;
    els.detailSkuText.textContent = variant.sku;
    els.detailTitle.textContent = product.name;

    // Photo & offline-safe gallery (local primary first + optional online extra angles)
    const customPhoto = resolvePhotoUrl(state.customPhotos[product.id]);
    const gallery = [];
    if (customPhoto) {
      gallery.push(customPhoto);
    } else {
      const localPrimary = variant.image || (variant.gallery && variant.gallery[0]) || product.image || null;
      if (localPrimary) gallery.push(localPrimary);
      if (!state.offline && Array.isArray(variant.extraGallery)) {
        for (const u of variant.extraGallery) {
          if (u && !gallery.includes(u)) gallery.push(u);
        }
      }
    }

    if (state.detail.imgIndex >= gallery.length) state.detail.imgIndex = 0;
    const activePhoto = gallery[state.detail.imgIndex] || null;

    if (activePhoto) {
      els.detailMainImg.src = activePhoto;
      els.detailMainImg.alt = `${product.name} ${variant.color}`;
      els.detailMainImg.hidden = false;
      els.detailMissingPhoto.hidden = true;
      els.editPhotoBtn.hidden = false;
      els.editPhotoBtnLabel.textContent = customPhoto ? "Cambiar foto local" : "Cambiar foto";
    } else {
      els.detailMainImg.hidden = true;
      els.detailMissingPhoto.hidden = false;
      els.editPhotoBtn.hidden = true;
    }

    if (linePricing.isStoreOffer) {
      els.detailPhotoBadge.textContent = "Oferta Tienda";
      els.detailPhotoBadge.className = "detail-photo-badge is-store";
      els.detailPhotoBadge.hidden = false;
    } else if (linePricing.appliedPackLabel) {
      els.detailPhotoBadge.textContent = linePricing.appliedPackLabel;
      els.detailPhotoBadge.className = "detail-photo-badge is-pack";
      els.detailPhotoBadge.hidden = false;
    } else if (linePricing.pctOff >= 5) {
      els.detailPhotoBadge.textContent = `-${linePricing.pctOff}%`;
      els.detailPhotoBadge.className = "detail-photo-badge";
      els.detailPhotoBadge.hidden = false;
    } else {
      els.detailPhotoBadge.hidden = true;
    }

    els.detailGalleryStrip.innerHTML = "";
    if (gallery.length > 1) {
      els.detailGalleryStrip.hidden = false;
      gallery.forEach((url, idx) => {
        const tBtn = document.createElement("button");
        tBtn.type = "button";
        tBtn.className = `gallery-thumb ${idx === state.detail.imgIndex ? "is-active" : ""}`;
        tBtn.setAttribute("aria-label", `Ver imagen ${idx + 1}`);
        const tImg = document.createElement("img");
        tImg.src = url;
        tImg.alt = "";
        tImg.onerror = () => tBtn.remove();
        tBtn.appendChild(tImg);
        tBtn.addEventListener("click", () => {
          playSound("tap");
          state.detail.imgIndex = idx;
          hydrateDetailModal();
        });
        els.detailGalleryStrip.appendChild(tBtn);
      });
    } else {
      els.detailGalleryStrip.hidden = true;
    }

    const displayPrice = state.detail.qty > 1 ? linePricing.total : linePricing.activeUnit;
    if (els.detailPriceContext) {
      if (state.detail.qty > 1) {
        els.detailPriceContext.textContent = linePricing.appliedPackLabel
          ? `Total ${linePricing.appliedPackLabel}`
          : `Total ${state.detail.qty} unidades`;
        els.detailPriceContext.hidden = false;
      } else {
        els.detailPriceContext.hidden = true;
      }
    }
    renderOdometerPrice(els.detailPriceOdometer, formatClp(displayPrice), Boolean(state.detail.lastPriceStr));

    const comparePvp = linePricing.pvp * (state.detail.qty > 1 ? state.detail.qty : 1);
    if (comparePvp > displayPrice) {
      els.detailPvpOld.textContent = `Normal ${formatClp(comparePvp)}`;
      els.detailPvpOld.hidden = false;
      const pctSaved = Math.round((1 - displayPrice / comparePvp) * 100);
      els.detailSavingsPill.textContent =
        state.detail.qty > 1
          ? `Ahorras ${formatClp(comparePvp - displayPrice)}`
          : `Ahorras ${pctSaved}%`;
      els.detailSavingsPill.hidden = false;
    } else {
      els.detailPvpOld.hidden = true;
      els.detailSavingsPill.hidden = true;
    }

    const isOut = isVariantOutOfStock(variant);
    const hasManyVariants = product.variants.length > 1;
    const meaningfulColor = variant.color && normalizeText(variant.color) !== "unico" ? variant.color : null;
    const variantMeta = [meaningfulColor, variant.size].filter(Boolean).join(" · ");
    els.detailStockRow.className = `availability-status ${isOut ? "is-empty" : ""}`;
    els.detailStockText.textContent = hasManyVariants && variantMeta
      ? `${isOut ? "Agotado" : "Disponible"} · ${variantMeta}`
      : isOut
      ? "Agotado en tienda"
      : "Disponible en tienda";
    if (els.detailMarkAvailBtn && els.detailMarkOutBtn) {
      els.detailMarkAvailBtn.setAttribute("aria-pressed", String(!isOut));
      els.detailMarkOutBtn.setAttribute("aria-pressed", String(isOut));
    }

    const sameSizeVariants = product.variants.filter((v) => v.size === variant.size);
    if (els.detailSizeAllOutBtn) {
      if (sameSizeVariants.length > 1) {
        const allSizeOut = sameSizeVariants.every((v) => isVariantOutOfStock(v));
        els.detailSizeAllOutBtn.hidden = false;
        els.detailSizeAllOutBtn.classList.toggle("is-restore", allSizeOut);
        els.detailSizeAllOutBtn.textContent = allSizeOut
          ? `Habilitar ${variant.size} en todos los colores`
          : `Marcar ${variant.size} agotado en todos los colores`;
      } else {
        els.detailSizeAllOutBtn.hidden = true;
      }
    }

    els.detailStoreOfferBtn.classList.toggle("has-offer", linePricing.isStoreOffer);
    els.detailStoreOfferBtnLabel.textContent = linePricing.isStoreOffer
      ? "Editar descuento especial de tienda"
      : "Descuento especial de tienda (Florida Center)";
    if (linePricing.isStoreOffer) {
      els.detailStoreOfferNote.textContent = linePricing.storeNote;
      els.detailStoreOfferNote.hidden = false;
    } else {
      els.detailStoreOfferNote.hidden = true;
    }

    if (variant.packTiers && variant.packTiers.length > 1 && !linePricing.isStoreOffer) {
      els.detailPackBlock.hidden = false;
      const singleUnitPromo = linePricing.activeUnit || variant.promoPrice || variant.pvp || 0;
      const extraSaved = state.detail.qty > 1 ? Math.max(0, singleUnitPromo * state.detail.qty - linePricing.total) : 0;
      els.detailPackSavingsNote.textContent =
        extraSaved > 0
          ? `Ahorras ${formatClp(extraSaved)} vs 1×`
          : "Ahorra más llevando 2×, 4× o 6×";
      els.detailPackGrid.innerHTML = "";
      variant.packTiers.forEach((tier) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `pack-tier-btn ${state.detail.qty === tier.qty ? "is-active" : ""}`;
        const subLine =
          tier.qty === 1 && variant.pvp > tier.total
            ? `Normal ${formatClp(variant.pvp)}`
            : `${formatClp(tier.unit)} c/u`;
        btn.innerHTML = `
          <span class="pack-tier-title">${tier.label}</span>
          <span class="pack-tier-total">${formatClp(tier.total)}</span>
          <span class="pack-tier-unit">${subLine}</span>
        `;
        btn.addEventListener("click", () => {
          playSound("pack");
          state.detail.qty = tier.qty;
          hydrateDetailModal();
        });
        els.detailPackGrid.appendChild(btn);
      });
    } else {
      els.detailPackBlock.hidden = true;
    }

    const uniqueColors = [];
    const seenCol = new Set();
    for (const v of product.variants) {
      if (!seenCol.has(v.color)) {
        seenCol.add(v.color);
        uniqueColors.push(v);
      }
    }

    if (uniqueColors.length > 1) {
      els.detailColorBlock.hidden = false;
      els.detailColorName.textContent = variant.color;
      els.detailColorRow.innerHTML = "";
      uniqueColors.forEach((cv) => {
        const colorVariantsAll = product.variants.filter((v) => v.color === cv.color);
        const colorAllOut = colorVariantsAll.length > 0 && colorVariantsAll.every((v) => isVariantOutOfStock(v));
        const sw = document.createElement("button");
        sw.type = "button";
        sw.className = `swatch-btn ${cv.color === variant.color ? "is-active" : ""} ${colorAllOut ? "is-color-out" : ""}`;
        sw.setAttribute("aria-label", `Color ${cv.color}${colorAllOut ? " (Agotado)" : ""}`);
        sw.title = colorAllOut ? `${cv.color} (Agotado)` : cv.color;
        const fill = document.createElement("span");
        fill.className = "swatch-fill";
        fill.style.backgroundColor = cv.hex;
        sw.appendChild(fill);
        sw.addEventListener("click", () => {
          playSound("tap");
          const matching =
            product.variants.find((item) => item.color === cv.color && item.size === variant.size) ||
            product.variants.find((item) => item.color === cv.color);
          if (matching) {
            state.detail.sku = matching.sku;
            state.detail.imgIndex = 0;
            hydrateDetailModal();
          }
        });
        els.detailColorRow.appendChild(sw);
      });
    } else {
      els.detailColorBlock.hidden = true;
    }

    const colorVariants = product.variants.filter((v) => v.color === variant.color);
    els.detailSizeRow.innerHTML = "";
    if (colorVariants.length <= 1) {
      els.detailSizeRow.hidden = true;
      els.detailSingleSizePill.hidden = false;
      els.detailSingleSizePill.textContent = variant.size;
      els.detailSizeHeaderLabel.textContent = "Presentación";
    } else {
      els.detailSizeRow.hidden = false;
      els.detailSingleSizePill.hidden = true;
      els.detailSizeHeaderLabel.textContent = "Medida / Tamaño";
      colorVariants.forEach((sv) => {
        const svPricing = getVariantBasePricing(product, sv);
        const svOut = isVariantOutOfStock(sv);
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = `size-chip ${sv.sku === variant.sku ? "is-active" : ""} ${svOut ? "is-out-of-stock" : ""}`;

        const lbl = document.createElement("span");
        lbl.className = "size-chip-label";
        lbl.textContent = sv.size;
        chip.appendChild(lbl);

        const prSpan = document.createElement("span");
        prSpan.className = "size-chip-price";
        prSpan.textContent = svOut ? "Agotado" : formatClp(svPricing.activeUnit);
        chip.appendChild(prSpan);

        chip.addEventListener("click", () => {
          playSound("tap");
          state.detail.sku = sv.sku;
          state.detail.imgIndex = 0;
          hydrateDetailModal();
        });
        els.detailSizeRow.appendChild(chip);
      });
    }

    els.detailQtyValue.textContent = String(state.detail.qty);
    els.addToCartBtn.classList.toggle("is-out-warning", isOut);
    const isMobileTight = window.innerWidth <= 480;
    if (isOut) {
      els.addToCartLabel.textContent = isMobileTight
        ? state.detail.qty > 1
          ? `Cotizar (${state.detail.qty}) ${formatClp(linePricing.total)}`
          : `Cotizar igual ${formatClp(linePricing.activeUnit)}`
        : state.detail.qty > 1
        ? `Agotado · Cotizar igual (${state.detail.qty}) · ${formatClp(linePricing.total)}`
        : `Agotado · Cotizar igual · ${formatClp(linePricing.activeUnit)}`;
    } else {
      els.addToCartLabel.textContent = isMobileTight
        ? state.detail.qty > 1
          ? `Agregar (${state.detail.qty}) ${formatClp(linePricing.total)}`
          : `Agregar ${formatClp(linePricing.activeUnit)}`
        : state.detail.qty > 1
        ? `Agregar al carrito (${state.detail.qty}) · ${formatClp(linePricing.total)}`
        : `Agregar al carrito · ${formatClp(linePricing.activeUnit)}`;
    }

    const desc = product.description || {};
    els.detailDescSummary.textContent = desc.summary || "";
    els.detailDescHighlights.innerHTML = "";
    if (desc.highlights && desc.highlights.length) {
      els.detailDescHighlights.hidden = false;
      desc.highlights.forEach((h) => {
        const li = document.createElement("li");
        const colonIdx = h.indexOf(":");
        if (colonIdx > 1 && colonIdx < 36) {
          const strong = document.createElement("strong");
          strong.textContent = h.slice(0, colonIdx + 1) + " ";
          li.append(strong, document.createTextNode(h.slice(colonIdx + 1).trim()));
        } else {
          li.textContent = h;
        }
        els.detailDescHighlights.appendChild(li);
      });
    } else {
      els.detailDescHighlights.hidden = true;
    }

    els.detailDescSpecs.innerHTML = "";
    if (desc.specs && desc.specs.length) {
      desc.specs.forEach((sp) => {
        const row = document.createElement("div");
        row.className = "desc-spec-row";
        const lbl = document.createElement("span");
        lbl.className = "desc-spec-label";
        lbl.textContent = sp.label;
        const val = document.createElement("span");
        val.className = "desc-spec-val";
        val.textContent = sp.value;
        row.append(lbl, val);
        els.detailDescSpecs.appendChild(row);
      });
    }
  }

  function setAccordionOpen(isOpen) {
    els.detailMoreTrigger.setAttribute("aria-expanded", String(isOpen));
    els.detailMorePanel.classList.toggle("is-open", isOpen);
    if (isOpen) {
      setTimeout(() => {
        const infoCol = els.detailMoreTrigger.closest(".detail-info-col");
        const card = els.detailMoreTrigger.closest(".accordion-card");
        if (!infoCol || !card) return;
        const stickyH = infoCol.querySelector(".detail-sticky-header")?.getBoundingClientRect().height || 0;
        const delta = card.getBoundingClientRect().top - infoCol.getBoundingClientRect().top - stickyH - 12;
        infoCol.scrollBy({
          top: delta,
          behavior: prefersReducedMotion() ? "auto" : "smooth",
        });
      }, 220);
    }
  }

  /* ========================================================================
     Cart & Modo Cliente
     ======================================================================== */

  function addToCart(productId, sku, qty) {
    playSound("add");
    const existing = state.cart.find((item) => item.sku === sku);
    if (existing) {
      existing.qty += qty;
    } else {
      state.cart.push({ productId, sku, qty });
    }
    writeJson(STORAGE_KEYS.cart, state.cart);
    syncCartBadges(true);
    animateFlyToCart(els.addToCartBtn);
    closeDialog(els.productDialog);
    showToast("Agregado al carrito", "Ver carrito", () => openCartDrawer());
  }

  function updateCartQty(sku, delta) {
    const idx = state.cart.findIndex((item) => item.sku === sku);
    if (idx === -1) return;
    const prevSnapshot = JSON.parse(JSON.stringify(state.cart));
    state.cart[idx].qty += delta;
    let removedName = null;
    if (state.cart[idx].qty <= 0) {
      const p = getProductById(state.cart[idx].productId);
      removedName = p ? p.name : "Producto";
      state.cart.splice(idx, 1);
    }
    playSound(removedName ? "remove" : "tap");
    writeJson(STORAGE_KEYS.cart, state.cart);
    syncCartBadges(false);
    renderCartDrawer();
    if (removedName) {
      showToast(`Quitado: ${removedName}`, "Deshacer", () => {
        playSound("add");
        state.cart = prevSnapshot;
        writeJson(STORAGE_KEYS.cart, state.cart);
        syncCartBadges(true);
        renderCartDrawer();
      });
    }
  }

  let clearConfirmTimer = null;
  function handleSafeClearCart() {
    if (!state.cart.length) return;
    if (els.clearCartBtn.dataset.confirm !== "1") {
      playSound("tap");
      els.clearCartBtn.dataset.confirm = "1";
      els.clearCartBtn.textContent = "¿Confirmar vaciado?";
      clearTimeout(clearConfirmTimer);
      clearConfirmTimer = setTimeout(() => {
        els.clearCartBtn.dataset.confirm = "0";
        els.clearCartBtn.textContent = "Vaciar carrito";
      }, 3500);
      return;
    }
    clearTimeout(clearConfirmTimer);
    playSound("remove");
    els.clearCartBtn.dataset.confirm = "0";
    els.clearCartBtn.textContent = "Vaciar carrito";
    const backup = JSON.parse(JSON.stringify(state.cart));
    state.cart = [];
    writeJson(STORAGE_KEYS.cart, state.cart);
    syncCartBadges(false);
    renderCartDrawer();
    showToast("Carrito vaciado", "Deshacer", () => {
      playSound("add");
      state.cart = backup;
      writeJson(STORAGE_KEYS.cart, state.cart);
      syncCartBadges(true);
      renderCartDrawer();
    });
  }

  function computeCartSummary() {
    let totalCount = 0;
    let totalPvp = 0;
    let totalFinal = 0;
    const lines = [];

    for (const item of state.cart) {
      const product = getProductById(item.productId);
      if (!product) continue;
      const variant = product.variants.find((v) => v.sku === item.sku) || product.variants[0];
      const pricing = computeLinePricing(product, variant, item.qty);
      totalCount += item.qty;
      totalPvp += pricing.pvp * item.qty;
      totalFinal += pricing.total;
      lines.push({
        product,
        variant,
        qty: item.qty,
        pricing,
        photo: getProductPhoto(product, variant),
      });
    }

    return {
      totalCount,
      totalPvp,
      totalFinal,
      totalSavings: Math.max(0, totalPvp - totalFinal),
      lines,
    };
  }

  function syncCartBadges(pop = false) {
    const summary = computeCartSummary();
    els.navCartBadge.textContent = String(summary.totalCount);
    els.navCartBadge.hidden = summary.totalCount === 0;
    if (pop && summary.totalCount > 0 && !prefersReducedMotion()) {
      els.navCartBadge.classList.remove("is-popping");
      void els.navCartBadge.offsetWidth;
      els.navCartBadge.classList.add("is-popping");
    }

    if (summary.totalCount > 0) {
      els.navCartTotal.textContent = formatClp(summary.totalFinal);
      els.navCartTotal.hidden = false;
    } else {
      els.navCartTotal.hidden = true;
    }
  }

  function openCartDrawer() {
    renderCartDrawer();
    openDialog(els.cartDialog, els.cartDialogTitle);
  }

  function renderCartDrawer() {
    const sum = computeCartSummary();
    els.cartItemsList.innerHTML = "";

    if (!sum.lines.length) {
      els.cartEmptyState.hidden = false;
      els.cartFooter.hidden = true;
      els.clearCartBtn.hidden = true;
      els.cartSubtitle.textContent = "Listo para cotizar en sala";
      return;
    }

    els.cartEmptyState.hidden = true;
    els.cartFooter.hidden = false;
    els.clearCartBtn.hidden = false;
    els.clearCartBtn.dataset.confirm = "0";
    els.clearCartBtn.textContent = "Vaciar carrito";
    els.cartSubtitle.textContent = `${sum.totalCount} ${sum.totalCount === 1 ? "unidad" : "unidades"} · ${sum.lines.length} ${sum.lines.length === 1 ? "producto" : "productos"}`;

    sum.lines.forEach(({ product, variant, qty, pricing, photo }) => {
      const card = document.createElement("div");
      card.className = "cart-item-card";

      const thumb = document.createElement("img");
      thumb.className = "cart-item-thumb";
      if (photo) {
        thumb.src = photo;
        thumb.alt = product.name;
      } else {
        thumb.alt = "Sin foto";
        thumb.src =
          "data:image/svg+xml;utf8," +
          encodeURIComponent(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="10" fill="#F3EDE6"/><path d="M18 44l10-10 7 7 6-6 9 9" stroke="#8C8076" stroke-width="2.5" fill="none"/></svg>'
          );
      }

      const main = document.createElement("div");
      main.className = "cart-item-main";

      const top = document.createElement("div");
      top.className = "cart-item-top";
      const info = document.createElement("div");
      const nameEl = document.createElement("h3");
      nameEl.className = "cart-item-name";
      nameEl.textContent = product.name;
      const metaEl = document.createElement("div");
      metaEl.className = "cart-item-meta";
      const cartColor = variant.color && normalizeText(variant.color) !== "unico" ? variant.color : null;
      metaEl.textContent = [cartColor, variant.size].filter(Boolean).join(" · ");
      info.append(nameEl, metaEl);

      const rmBtn = document.createElement("button");
      rmBtn.type = "button";
      rmBtn.className = "cart-remove-btn";
      rmBtn.setAttribute("aria-label", `Quitar ${product.name}`);
      rmBtn.title = "Quitar del carrito";
      rmBtn.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
      rmBtn.addEventListener("click", () => updateCartQty(variant.sku, -qty));

      top.append(info, rmBtn);
      main.appendChild(top);

      if (pricing.appliedPackLabel) {
        const packBadge = document.createElement("span");
        packBadge.className = "cart-item-pack-pill";
        packBadge.textContent = pricing.exactPackMatch
          ? `${formatClp(pricing.unitEffective)} c/u · ${pricing.appliedPackLabel}`
          : `${pricing.appliedPackLabel}`;
        main.appendChild(packBadge);
      } else if (pricing.isStoreOffer) {
        const storeBadge = document.createElement("span");
        storeBadge.className = "cart-item-pack-pill";
        storeBadge.textContent = "Oferta Tienda";
        main.appendChild(storeBadge);
      }

      const bottom = document.createElement("div");
      bottom.className = "cart-item-bottom";

      const stepper = document.createElement("div");
      stepper.className = "cart-mini-stepper";
      const minus = document.createElement("button");
      minus.type = "button";
      minus.className = "cart-mini-btn";
      minus.setAttribute("aria-label", "Restar 1");
      minus.textContent = "−";
      minus.addEventListener("click", () => updateCartQty(variant.sku, -1));

      const qVal = document.createElement("span");
      qVal.className = "tabular-nums";
      qVal.style.minWidth = "22px";
      qVal.style.textAlign = "center";
      qVal.style.fontWeight = "800";
      qVal.textContent = String(qty);

      const plus = document.createElement("button");
      plus.type = "button";
      plus.className = "cart-mini-btn";
      plus.setAttribute("aria-label", "Sumar 1");
      plus.textContent = "+";
      plus.addEventListener("click", () => updateCartQty(variant.sku, 1));

      stepper.append(minus, qVal, plus);

      const priceWrap = document.createElement("div");
      priceWrap.className = "cart-item-price-wrap";
      const lineNormal = pricing.pvp * qty;
      if (lineNormal > pricing.total) {
        const oldSpan = document.createElement("span");
        oldSpan.className = "cart-item-old";
        oldSpan.textContent = formatClp(lineNormal);
        priceWrap.appendChild(oldSpan);
      }
      const lineTotal = document.createElement("span");
      lineTotal.className = "cart-item-price";
      lineTotal.textContent = formatClp(pricing.total);
      priceWrap.appendChild(lineTotal);

      bottom.append(stepper, priceWrap);
      main.appendChild(bottom);

      card.append(thumb, main);
      els.cartItemsList.appendChild(card);
    });

    els.cartSubtotalPvp.textContent = formatClp(sum.totalPvp);
    els.cartSavingsLine.hidden = sum.totalSavings <= 0;
    els.cartTotalSavings.textContent = `-${formatClp(sum.totalSavings)}`;
    els.cartTotalFinal.textContent = formatClp(sum.totalFinal);
  }

  function openClientMode() {
    playSound("open");
    const sum = computeCartSummary();
    els.clientQuoteList.innerHTML = "";

    sum.lines.forEach(({ product, variant, qty, pricing, photo }) => {
      const row = document.createElement("div");
      row.className = "client-quote-row";

      const left = document.createElement("div");
      left.className = "client-quote-left";

      if (photo) {
        const img = document.createElement("img");
        img.className = "client-quote-img";
        img.src = photo;
        img.alt = product.name;
        left.appendChild(img);
      }

      const txt = document.createElement("div");
      const title = document.createElement("h3");
      title.className = "client-quote-name";
      title.textContent = `${qty}× ${product.name}`;
      const meta = document.createElement("div");
      meta.className = "client-quote-meta";
      const unitInfo = qty > 1 ? `${formatClp(pricing.unitEffective)} c/u` : null;
      meta.textContent = [variant.color, variant.size, unitInfo, pricing.appliedPackLabel].filter(Boolean).join(" · ");
      txt.append(title, meta);
      left.appendChild(txt);

      const priceWrap = document.createElement("div");
      priceWrap.className = "client-quote-pricing";
      const lineNormal = pricing.pvp * qty;
      if (lineNormal > pricing.total) {
        const old = document.createElement("span");
        old.className = "client-quote-old";
        old.textContent = formatClp(lineNormal);
        priceWrap.appendChild(old);
      }
      const price = document.createElement("span");
      price.className = "client-quote-price";
      price.textContent = formatClp(pricing.total);
      priceWrap.appendChild(price);

      row.append(left, priceWrap);
      els.clientQuoteList.appendChild(row);
    });

    els.clientNormalTotal.textContent = formatClp(sum.totalPvp);
    if (sum.totalSavings > 0) {
      els.clientSavingsBanner.textContent = `Ahorro total hoy: ${formatClp(sum.totalSavings)}`;
      els.clientSavingsBanner.hidden = false;
    } else {
      els.clientSavingsBanner.hidden = true;
    }
    els.clientTotalValue.textContent = formatClp(sum.totalFinal);

    openDialog(els.clientModeDialog, els.clientModeTitle);
  }

  function openPdfExportDialog() {
    const sum = computeCartSummary();
    if (!sum.lines.length) {
      playSound("remove");
      showToast("Agrega al menos un producto al carrito antes de exportar");
      return;
    }
    playSound("tap");
    const dt =
      window.CannonPdf && typeof window.CannonPdf.formatDateParts === "function"
        ? window.CannonPdf.formatDateParts(new Date())
        : { dateDisplay: new Date().toLocaleDateString("es-CL"), timeDisplay: "" };

    if (els.pdfExportSubtitle) {
      els.pdfExportSubtitle.textContent = `Local Florida Center · ${dt.dateDisplay}${dt.timeDisplay ? " · " + dt.timeDisplay : ""}`;
    }
    if (els.pdfSummaryMeta) {
      els.pdfSummaryMeta.textContent = `Florida Center · ${dt.dateDisplay} · ${sum.totalCount} ${sum.totalCount === 1 ? "unidad" : "unidades"}`;
    }
    if (els.pdfSummaryOriginal) els.pdfSummaryOriginal.textContent = formatClp(sum.totalPvp);
    if (els.pdfSummaryDiscount) els.pdfSummaryDiscount.textContent = `-${formatClp(sum.totalSavings)}`;
    if (els.pdfSummaryTotal) els.pdfSummaryTotal.textContent = formatClp(sum.totalFinal);

    try {
      if (els.pdfSellerNameInput) {
        els.pdfSellerNameInput.value = localStorage.getItem(STORAGE_KEYS.sellerName) || "";
      }
      if (els.pdfSellerPhoneInput) {
        els.pdfSellerPhoneInput.value = localStorage.getItem(STORAGE_KEYS.sellerPhone) || "";
      }
    } catch {}

    openDialog(els.pdfExportDialog, els.pdfExportTitle);
  }

  async function executePdfExport(shareAfterSave) {
    if (!window.CannonPdf || typeof window.CannonPdf.exportQuote !== "function") {
      showToast("Módulo PDF no disponible");
      return;
    }
    const sum = computeCartSummary();
    if (!sum.lines.length) {
      showToast("El carrito está vacío");
      return;
    }
    const sellerName = (els.pdfSellerNameInput ? els.pdfSellerNameInput.value : "").trim();
    const sellerPhone = (els.pdfSellerPhoneInput ? els.pdfSellerPhoneInput.value : "").trim();
    try {
      localStorage.setItem(STORAGE_KEYS.sellerName, sellerName);
      localStorage.setItem(STORAGE_KEYS.sellerPhone, sellerPhone);
    } catch {}

    try {
      const res = await window.CannonPdf.exportQuote(sum, {
        sellerName,
        sellerPhone,
        share: shareAfterSave,
      });
      playSound("save");
      closeDialog(els.pdfExportDialog);
      if (res.native) {
        showToast(
          res.savedToDownloads
            ? `PDF guardado en Descargas/Cannon Home (${res.filename})`
            : `Cotización PDF lista (${res.filename})`
        );
      } else {
        showToast(`Cotización PDF descargada: ${res.filename}`);
      }
    } catch (err) {
      playSound("remove");
      showToast(err && err.message ? err.message : "No se pudo exportar el PDF");
    }
  }

  /* ========================================================================
     Manual Photo Uploader
     ======================================================================== */

  function openPhotoUploader(productId) {
    const product = getProductById(productId);
    if (!product) return;
    playSound("tap");
    state.photoTargetProductId = productId;
    state.pendingPhotoUrl = resolvePhotoUrl(state.customPhotos[productId]) || null;
    state.pendingPhotoFile = null;

    els.photoProductSubtitle.textContent = product.name;
    els.photoUrlInput.value =
      state.pendingPhotoUrl && state.pendingPhotoUrl.startsWith("http") ? state.pendingPhotoUrl : "";
    els.resetPhotoBtn.hidden = !state.customPhotos[productId];
    updatePhotoPreview(state.pendingPhotoUrl);
    openDialog(els.photoDialog, els.photoDialogTitle);
  }

  function updatePhotoPreview(src) {
    if (src) {
      els.photoPreviewImg.src = src;
      els.photoPreviewImg.hidden = false;
      els.photoDropPrompt.hidden = true;
    } else {
      els.photoPreviewImg.hidden = true;
      els.photoDropPrompt.hidden = false;
    }
  }

  function compressImageFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = reject;
      reader.onload = () => {
        const img = new Image();
        img.onerror = reject;
        img.onload = () => {
          const maxDim = 900;
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          ctx.fillStyle = "#FFFFFF";
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL("image/jpeg", 0.84));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  /* ========================================================================
     Store-Exclusive Offer Editor
     ======================================================================== */

  function openStoreOfferEditor(productId = null) {
    const initialId = productId || (CATALOG.products[0] && CATALOG.products[0].id);
    if (!initialId) return;
    state.offerTargetProductId = initialId;
    const p = getProductById(initialId);

    if (els.offerProductSubtitle) {
      els.offerProductSubtitle.textContent = p
        ? p.name
        : "Aplica un precio especial solo en Mall Florida Center";
    }

    els.offerProductSelectGroup.hidden = Boolean(productId);
    if (!productId) {
      els.offerProductSelect.innerHTML = "";
      CATALOG.products.slice(0, 200).forEach((prod) => {
        const opt = document.createElement("option");
        opt.value = prod.id;
        opt.textContent = prod.name;
        els.offerProductSelect.appendChild(opt);
      });
      els.offerProductSelect.value = initialId;
    }

    syncStoreOfferForm();
    openDialog(els.storeOfferDialog, els.storeOfferTitle);
  }

  function syncStoreOfferForm() {
    const product = getProductById(state.offerTargetProductId);
    if (!product) return;
    const variant =
      (state.detail.productId === product.id &&
        product.variants.find((v) => v.sku === state.detail.sku)) ||
      getCardSummary(product).bestVariant ||
      product.variants[0];

    const pvp = variant.pvp || variant.promoPrice || 0;
    els.offerRefPrice.textContent = formatClp(pvp);

    const existing = getEffectiveStoreOffer(product);
    const activePrice =
      existing && ((existing.variantPrices && existing.variantPrices[variant.sku]) || existing.price);

    els.offerPriceInput.value = activePrice ? String(activePrice) : "";
    els.offerNoteInput.value = existing ? existing.note || "" : "Oferta exclusiva mesón";
    els.deleteStoreOfferBtn.hidden = !existing;
    els.quickPctBtns.forEach((b) => b.classList.remove("is-active"));
  }

  /* ========================================================================
     Live Camera Barcode Scanner (BarcodeDetector + Bundled ZXing Fallback)
     ======================================================================== */

  function stopScannerCamera() {
    scannerState.session += 1;
    if (scannerState.timer) {
      clearTimeout(scannerState.timer);
      scannerState.timer = null;
    }
    if (scannerState.stream) {
      try {
        scannerState.stream.getTracks().forEach((t) => {
          try {
            t.stop();
          } catch {}
        });
      } catch {}
      scannerState.stream = null;
    }
    scannerState.track = null;
    scannerState.torchOn = false;
    scannerState.paused = false;
    if (els.scannerVideo) {
      try {
        els.scannerVideo.pause();
        els.scannerVideo.srcObject = null;
      } catch {}
    }
    if (els.scannerTorchBtn) {
      els.scannerTorchBtn.hidden = true;
      els.scannerTorchBtn.setAttribute("aria-pressed", "false");
    }
  }

  async function initBarcodeDecoder() {
    if ("BarcodeDetector" in window) {
      try {
        if (!scannerState.detector) {
          scannerState.detector = new window.BarcodeDetector({
            formats: ["code_128", "code_39", "ean_13", "ean_8", "upc_a", "upc_e", "itf", "qr_code"],
          });
        }
        return "native";
      } catch {}
    }
    if (window.ZXing && window.ZXing.BrowserMultiFormatReader) {
      try {
        if (!scannerState.zxingReader) {
          scannerState.zxingReader = new window.ZXing.BrowserMultiFormatReader();
        }
        return "zxing";
      } catch {}
    }
    return null;
  }

  function scheduleNextScanTick(sessionId, mode) {
    if (scannerState.session !== sessionId || !els.scannerDialog.open) return;
    scannerState.timer = setTimeout(() => runScanFrame(sessionId, mode), 210);
  }

  async function runScanFrame(sessionId, mode) {
    if (scannerState.session !== sessionId || !els.scannerDialog.open || scannerState.paused) return;
    const video = els.scannerVideo;
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      scheduleNextScanTick(sessionId, mode);
      return;
    }

    let decodedRaw = "";
    try {
      if (mode === "native" && scannerState.detector) {
        const hits = await scannerState.detector.detect(video);
        if (hits && hits.length && hits[0].rawValue) {
          decodedRaw = String(hits[0].rawValue).trim();
        }
      } else if (mode === "zxing" && scannerState.zxingReader) {
        if (!scannerState.canvas) {
          scannerState.canvas = document.createElement("canvas");
        }
        const scale = Math.min(1, 720 / video.videoWidth);
        const w = Math.max(160, Math.round(video.videoWidth * scale));
        const h = Math.max(120, Math.round(video.videoHeight * scale));
        scannerState.canvas.width = w;
        scannerState.canvas.height = h;
        const ctx = scannerState.canvas.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(video, 0, 0, w, h);
        const res = await scannerState.zxingReader.decodeFromCanvas(scannerState.canvas);
        if (res && typeof res.getText === "function") {
          decodedRaw = String(res.getText()).trim();
        }
      }
    } catch {
      // No barcode in this frame
    }

    if (scannerState.session !== sessionId || !els.scannerDialog.open) return;

    if (decodedRaw) {
      const match = findProductAndVariantBySku(decodedRaw);
      if (match) {
        triggerScanLookup(decodedRaw);
        return;
      }
      scannerState.paused = true;
      playSound("remove");
      els.scannerSkuInput.value = decodedRaw;
      els.scannerFeedback.textContent = `Leído: ${decodedRaw} · No está en catálogo`;
      setTimeout(() => {
        if (scannerState.session !== sessionId || !els.scannerDialog.open) return;
        scannerState.paused = false;
        els.scannerFeedback.textContent = "Apunta al código de barras de la etiqueta";
        scheduleNextScanTick(sessionId, mode);
      }, 1600);
      return;
    }

    scheduleNextScanTick(sessionId, mode);
  }

  async function startScannerCamera() {
    stopScannerCamera();
    const sessionId = scannerState.session;
    els.scannerViewfinder.classList.remove("is-locked");
    els.scannerRetryBtn.hidden = true;
    els.scannerFeedback.textContent = "Iniciando cámara...";

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
      els.scannerFeedback.textContent = "Cámara no disponible · Ingresa el código abajo";
      els.scannerRetryBtn.hidden = false;
      return;
    }

    let stream = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
    } catch {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      } catch {
        if (scannerState.session !== sessionId) return;
        els.scannerFeedback.textContent = "Permiso de cámara requerido · Ingresa el código abajo";
        els.scannerRetryBtn.hidden = false;
        return;
      }
    }

    if (scannerState.session !== sessionId || !els.scannerDialog.open) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    scannerState.stream = stream;
    scannerState.track = stream.getVideoTracks()[0] || null;
    els.scannerVideo.srcObject = stream;
    try {
      await els.scannerVideo.play();
    } catch {}

    if (scannerState.track && typeof scannerState.track.getCapabilities === "function") {
      try {
        const caps = scannerState.track.getCapabilities();
        if (caps && caps.torch && els.scannerTorchBtn) {
          els.scannerTorchBtn.hidden = false;
          els.scannerTorchBtn.setAttribute("aria-pressed", "false");
        }
      } catch {}
    }

    const mode = await initBarcodeDecoder();
    if (scannerState.session !== sessionId || !els.scannerDialog.open) return;

    if (!mode) {
      els.scannerFeedback.textContent = "Cámara activa · Escribe el SKU si no auto-detecta";
      return;
    }
    els.scannerFeedback.textContent = "Apunta al código de barras de la etiqueta";
    scheduleNextScanTick(sessionId, mode);
  }

  function openScanner() {
    els.scannerSkuInput.value = "";
    openDialog(els.scannerDialog, els.scannerTitle);
    startScannerCamera();
  }

  function triggerScanLookup(skuRaw) {
    const match = findProductAndVariantBySku(skuRaw);
    if (!match) {
      playSound("remove");
      showToast(`No se encontró el código ${skuRaw}`);
      return;
    }
    playSound("scan");
    stopScannerCamera();
    if (els.settingsDialog.open) closeDialog(els.settingsDialog);
    if (els.scannerDialog.open) {
      els.scannerViewfinder.classList.add("is-locked");
      els.scannerFeedback.textContent = `Lectura confirmada: ${match.variant.sku}`;
      const delay = prefersReducedMotion() ? 60 : 380;
      setTimeout(() => {
        closeDialog(els.scannerDialog);
        openProductDetail(match.product.id, match.variant.sku, null);
      }, delay);
    } else {
      openProductDetail(match.product.id, match.variant.sku, null);
    }
  }

  /* ========================================================================
     Visual Micro-interactions & Toasts
     ======================================================================== */

  function animateFlyToCart(originEl) {
    if (!originEl || prefersReducedMotion()) return;
    const fromRect = originEl.getBoundingClientRect();
    const targetEl = els.navCartBtn;
    const toRect = targetEl.getBoundingClientRect();

    const dot = document.createElement("span");
    dot.className = "fly-dot";
    dot.style.left = `${fromRect.left + fromRect.width / 2 - 8}px`;
    dot.style.top = `${fromRect.top + fromRect.height / 2 - 8}px`;
    document.body.appendChild(dot);

    const dx = toRect.left + toRect.width / 2 - (fromRect.left + fromRect.width / 2);
    const dy = toRect.top + toRect.height / 2 - (fromRect.top + fromRect.height / 2);

    const anim = dot.animate(
      [
        { transform: "translate(0, 0) scale(1)", opacity: 1 },
        { transform: `translate(${dx * 0.5}px, ${dy - 40}px) scale(1.15)`, opacity: 0.95 },
        { transform: `translate(${dx}px, ${dy}px) scale(0.45)`, opacity: 0.2 },
      ],
      { duration: 420, easing: "cubic-bezier(0.2, 0, 0, 1)" }
    );
    anim.onfinish = () => dot.remove();
  }

  function showToast(message, actionLabel = null, onAction = null) {
    els.toastStack.innerHTML = "";
    const pill = document.createElement("div");
    pill.className = "toast-pill";
    const span = document.createElement("span");
    span.textContent = message;
    pill.appendChild(span);

    if (actionLabel && typeof onAction === "function") {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "toast-action-btn";
      btn.textContent = actionLabel;
      btn.addEventListener("click", () => {
        pill.remove();
        onAction();
      });
      pill.appendChild(btn);
    }

    els.toastStack.appendChild(pill);
    setTimeout(() => {
      if (pill.isConnected) pill.remove();
    }, 4200);
  }

  function refreshSettingsStats() {
    const prodCount = (CATALOG.products || []).length;
    const skuCount = SKU_MAP.size;
    const customPhotosCount = Object.keys(state.customPhotos).length;
    const customOffersCount = countCustomStoreOffers();
    const outCount = Object.keys(state.outOfStock).length;
    els.settingsLocalStats.textContent = `${prodCount} líneas · ${skuCount} códigos · Cambios propios: ${customPhotosCount} fotos, ${customOffersCount} ofertas, ${outCount} agotadas`;
  }

  /* ========================================================================
     Offline-First Sync Helpers (Native File Cache + Direct GraphQL OR Server)
     ======================================================================== */

  function applyCatalogPayload(data) {
    if (!data || !Array.isArray(data.products) || !data.products.length) return;
    CATALOG = {
      meta: { ...(data.meta || CATALOG.meta || {}), catalogBuildId: BUNDLED_BUILD_ID },
      categories: Array.isArray(data.categories) && data.categories.length ? data.categories : CATALOG.categories,
      products: data.products,
    };
    rebuildCatalogIndex();
    if (window.CannonSync && typeof window.CannonSync.saveCatalogCache === "function") {
      window.CannonSync.saveCatalogCache(CATALOG);
    }

    if (data.storeOffers && typeof data.storeOffers === "object") {
      state.storeOfferOverrides = { ...data.storeOffers };
      writeJson(STORAGE_KEYS.storeOffers, state.storeOfferOverrides);
    }
    if (data.customPhotos && typeof data.customPhotos === "object") {
      state.customPhotos = { ...data.customPhotos };
      writeJson(STORAGE_KEYS.photos, state.customPhotos);
    }
    if (data.outOfStock && typeof data.outOfStock === "object") {
      state.outOfStock = { ...data.outOfStock };
      writeJson(STORAGE_KEYS.outOfStock, state.outOfStock);
    }
    if (data.lastSyncAt) {
      state.lastSyncAt = data.lastSyncAt;
      try {
        localStorage.setItem(STORAGE_KEYS.lastSyncAt, data.lastSyncAt);
      } catch {}
    }

    renderCategoryPills();
    syncCategoryButtons();
    syncCartBadges(false);
    renderGrid();
    refreshSettingsStats();
    applyOfflineState();
  }

  async function bootstrapFromBackend(forceFull) {
    if (!canTalkToBackend() || !window.CannonSync) {
      state.backendOnline = false;
      applyOfflineState();
      return;
    }
    if (state.refreshingBackend) return;
    state.refreshingBackend = true;
    try {
      if (typeof window.CannonSync.flushPendingMutations === "function") {
        await window.CannonSync.flushPendingMutations();
      }
      const data = await window.CannonSync.fetchCatalog({
        etag: forceFull ? null : state.catalogEtag,
      });
      if (!data) throw new Error("No server");
      if (data.etag) state.catalogEtag = data.etag;
      state.backendOnline = true;
      if (!data.notModified) {
        applyCatalogPayload(data);
      } else {
        applyOfflineState();
      }
    } catch {
      state.backendOnline = false;
      applyOfflineState();
    } finally {
      state.refreshingBackend = false;
    }
  }

  async function syncWebCatalog() {
    if (state.offline || state.syncing || !hasSyncChannel() || !window.CannonSync) return;
    playSound("tap");
    state.syncing = true;
    applyOfflineState();
    try {
      const result = await window.CannonSync.syncCannonWeb(CATALOG, (done, total) => {
        if (els.syncStatusText) {
          els.syncStatusText.textContent = `Sincronizando cannonhome.cl (${done} / ${total})...`;
        }
      });
      if (result.directNative) {
        if (!CATALOG.meta) CATALOG.meta = {};
        CATALOG.meta.catalogBuildId = BUNDLED_BUILD_ID;
        rebuildCatalogIndex();
        window.CannonSync.saveCatalogCache(CATALOG);
        state.lastSyncAt = result.updated_at || new Date().toISOString();
        try {
          localStorage.setItem(STORAGE_KEYS.lastSyncAt, state.lastSyncAt);
        } catch {}
        renderGrid();
        if (els.productDialog.open) hydrateDetailModal();
      } else {
        await bootstrapFromBackend(true);
      }
      playSound("save");
      showToast(`Web actualizada: ${result.skus_updated || 0} variantes`);
    } catch {
      playSound("remove");
      showToast("No se pudo conectar con cannonhome.cl; sigue usando caché local");
    } finally {
      state.syncing = false;
      applyOfflineState();
    }
  }

  async function syncStoreOfferToBackend(productId, offerObj) {
    if (!canTalkToBackend() || !productId || !window.CannonSync) return;
    await window.CannonSync.saveStoreOffer(productId, offerObj);
  }

  async function syncPhotoToBackend(productId, fileObj, urlStr) {
    if (!productId || !window.CannonSync) return null;
    if (state.offline && !window.CannonSync.hasNativeBridge()) return null;
    return await window.CannonSync.savePhoto(productId, fileObj, urlStr);
  }

  async function syncAvailabilityToBackend(sku, isOut) {
    if (!canTalkToBackend() || !window.CannonSync) return;
    await window.CannonSync.saveAvailability(sku, isOut);
  }

  async function syncSizeAvailabilityToBackend(productId, size, isOut) {
    if (!canTalkToBackend() || !window.CannonSync) return;
    await window.CannonSync.saveSizeAvailability(productId, size, isOut);
  }

    /* ======================================================================
       Carteles de Precios Studio (US Letter 2-per-sheet & Full-page PDF)
       ====================================================================== */

    const SIGN_TEMPLATES = {
      half: [
        {
          id: "list",
          label: "Lista de medidas",
          desc: "Hasta 8 precios + QR",
          icon: `<svg viewBox="0 0 24 24" width="18" height="18"><path d="M5 7h14M5 11.5h14M5 16h9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><rect x="16" y="14.5" width="3.5" height="3.5" rx="0.6" fill="currentColor"/></svg>`,
        },
        {
          id: "highlight",
          label: "Destacado único",
          desc: "Título grande + precio",
          icon: `<svg viewBox="0 0 24 24" width="18" height="18"><line x1="5" y1="7" x2="19" y2="7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><line x1="5" y1="13" x2="19" y2="13" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M7 10h10M8 17.5h8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`,
        },
        {
          id: "pack",
          label: "Packs (2× / 4×)",
          desc: "Hasta 2 productos",
          icon: `<svg viewBox="0 0 24 24" width="18" height="18"><rect x="4" y="5" width="7" height="6" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.8"/><rect x="13" y="5" width="7" height="6" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M5 15.5h14M5 19h10" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
        },
      ],
      full: [
        {
          id: "full_pct_table",
          label: "Gran % Dcto + Tabla",
          desc: "% Dcto gigante + medidas",
          icon: `<svg viewBox="0 0 24 24" width="18" height="18"><circle cx="9" cy="8.5" r="2" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="15" cy="13.5" r="2" fill="none" stroke="currentColor" stroke-width="1.8"/><line x1="15.5" y1="6.5" x2="8.5" y2="15.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M5 19h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
        },
        {
          id: "full_single",
          label: "Oferta única grande",
          desc: "Precio gigante",
          icon: `<svg viewBox="0 0 24 24" width="18" height="18"><path d="M6 6.5h12M8 10h8M6 15.5h12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><line x1="5" y1="19.5" x2="19" y2="19.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
        },
      ],
    };

    function resolveSignProductPhoto(product, variant) {
      if (!product) return "";
      return (
        resolvePhotoUrl(state.customPhotos[product.id]) ||
        (variant && variant.image) ||
        product.image ||
        ""
      );
    }

    function signApi() {
      return window.CannonSignPdf || {
        formatClp: (v) => formatClp(v),
        formatClpCompact: (v) => formatClp(v),
        formatShortSize: (s) => String(s || ""),
        formatShortSignLabel: (p, v) => (p ? p.name : "") + (v && v.size ? " / " + v.size : ""),
        dedupeProductVariantsBySize: (p, fn) => (p.variants || []).map((v) => ({ variant: v, pricing: fn(p, v) })),
        paginateSigns: (items) => (items || []).map((s) => ({ type: "half_pair", top: s, bottom: null })),
      };
    }

    function escapeHtml(value) {
      return String(value == null ? "" : value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    }

    function makeSignId() {
      return "sign_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6);
    }

    function createBlankSign(mode, template) {
      const m = mode === "full" ? "full" : "half";
      const tpl = template || (m === "full" ? "full_pct_table" : "list");
      return {
        id: makeSignId(),
        mode: m,
        template: tpl,
        logo: "navidad",
        title: m === "full" ? "Producto destacado" : "Oferta destacada",
        brandSubtitle: "Cannon Home",
        heroBadge: tpl === "full_pct_table" ? "50% Dcto" : "",
        showQr: true,
        footerText: "CONFIRMAR PRECIOS EN CAJA",
        rows:
          tpl === "pack"
            ? []
            : [{ label: "Medida 2.0", beforeText: "$ 79.990", afterText: "$ 49.990" }],
        packGroups:
          tpl === "pack"
            ? [{ title: "Almohada Cannon 50 × 70", tiers: [{ qtyLabel: "2 ×", priceText: "$ 24.990" }] }]
            : null,
      };
    }

    function buildRowsFromProductVariants(product, maxRows) {
      const api = signApi();
      const deduped = api.dedupeProductVariantsBySize(product, getVariantBasePricing);
      return deduped.slice(0, maxRows || 8).map(({ variant, pricing }) => ({
        productId: product.id,
        sku: variant.sku || "",
        photoUrl: resolveSignProductPhoto(product, variant),
        sizeLabel: api.formatShortSize(variant.size) || variant.size || "",
        label: api.formatShortSignLabel(product, variant),
        beforeText: pricing && pricing.pvp > pricing.activeUnit ? api.formatClp(pricing.pvp) : "",
        afterText: api.formatClp(pricing ? pricing.activeUnit : 0),
        pctOff: pricing ? pricing.pctOff : 0,
      }));
    }

    function createStarterSignFromCatalog() {
      const products = CATALOG.products || [];
      const candidate =
        products.find((p) => (p.variants || []).length >= 3 && normalizeText(p.name).includes("quilt")) ||
        products.find((p) => (p.variants || []).length >= 3) ||
        products[0];
      if (!candidate) return createBlankSign("half", "list");
      const s = createBlankSign("half", "list");
      s.title = candidate.name || "Producto Cannon";
      s.brandSubtitle = candidate.brand || "Cannon Home";
      s.rows = buildRowsFromProductVariants(candidate, 4);
      return s;
    }

    function initSignsState() {
      if (!Array.isArray(state.signs.items) || state.signs.items.length === 0) {
        state.signs.items = [createStarterSignFromCatalog()];
        persistSigns();
      }
      if (!state.signs.activeId || !state.signs.items.some((s) => s.id === state.signs.activeId)) {
        state.signs.activeId = state.signs.items[0].id;
      }
    }

    function persistSigns() {
      writeJson(STORAGE_KEYS.printSigns, state.signs.items);
      syncSignsNavBadge();
    }

    function syncSignsNavBadge() {
      if (!els.signsNavBadge) return;
      const count = state.signs.items.length;
      els.signsNavBadge.hidden = count === 0;
      els.signsNavBadge.textContent = String(count);
    }

    function getActiveSign() {
      return state.signs.items.find((s) => s.id === state.signs.activeId) || state.signs.items[0] || null;
    }

    function setActiveView(viewName) {
      const next = viewName === "signs" ? "signs" : "catalog";
      state.activeView = next;
      if (els.catalogWorkspace) els.catalogWorkspace.hidden = next !== "catalog";
      if (els.signsWorkspace) els.signsWorkspace.hidden = next !== "signs";
      els.navTabs.forEach((tab) => {
        const isOn = tab.dataset.view === next;
        tab.classList.toggle("is-active", isOn);
        tab.setAttribute("aria-selected", isOn ? "true" : "false");
      });
      if (next === "signs") {
        renderSignsStudio();
      } else {
        setTimeout(syncCategoryButtons, 40);
      }
    }

    function focusPreviewPageForSign(signId) {
      const pages = signApi().paginateSigns(state.signs.items);
      const idx = pages.findIndex(
        (pg) => (pg.top && pg.top.id === signId) || (pg.bottom && pg.bottom.id === signId)
      );
      if (idx >= 0) {
        state.signs.previewPage = idx;
      } else if (state.signs.previewPage >= pages.length) {
        state.signs.previewPage = Math.max(0, pages.length - 1);
      }
    }

    function applyProductToSign(sign, product, specificVariant, options) {
      if (!sign || !product) return;
      const opts = options || {};
      const api = signApi();
      const firstVariant = specificVariant || (product.variants || [])[0];
      const pricing = firstVariant ? getVariantBasePricing(product, firstVariant) : null;

      if (sign.template === "pack") {
        const pv = (product.variants || []).find((v) => Array.isArray(v.packTiers) && v.packTiers.length) || firstVariant;
        const tiers =
          pv && Array.isArray(pv.packTiers) && pv.packTiers.length
            ? pv.packTiers.slice(0, 4).map((t) => ({
                qtyLabel: `${t.qty} ×`,
                priceText: api.formatClp(t.packTotal),
              }))
            : [
                { qtyLabel: "1 ×", priceText: api.formatClp(pricing ? pricing.activeUnit : 0) },
                { qtyLabel: "2 ×", priceText: api.formatClp((pricing ? pricing.activeUnit : 0) * 2) },
              ];
        const shortName = api.formatShortSignLabel(product, pv);
        const photoUrl = resolveSignProductPhoto(product, pv);
        const grpObj = {
          productId: product.id,
          sku: pv ? pv.sku || "" : "",
          photoUrl,
          title: shortName,
          tiers,
        };
        if (!Array.isArray(sign.packGroups)) sign.packGroups = [];
        if (opts.appendGroup && sign.packGroups.length < 2) {
          sign.packGroups.push(grpObj);
        } else {
          sign.packGroups = [grpObj];
        }
        sign.title = shortName;
      } else if (sign.template === "highlight" || sign.template === "full_single") {
        sign.title = api.formatShortSignLabel(product, firstVariant);
        sign.brandSubtitle = product.brand || "Cannon Home";
        const bef = pricing && pricing.pvp > pricing.activeUnit ? api.formatClp(pricing.pvp) : "";
        const aft = api.formatClp(pricing ? pricing.activeUnit : 0);
        sign.rows = [
          {
            productId: product.id,
            sku: firstVariant ? firstVariant.sku || "" : "",
            photoUrl: resolveSignProductPhoto(product, firstVariant),
            sizeLabel: firstVariant ? api.formatShortSize(firstVariant.size) || firstVariant.size || "" : "",
            label: sign.title,
            beforeText: bef,
            afterText: aft,
          },
        ];
      } else if (sign.template === "full_pct_table") {
        sign.title = product.name || "Producto Cannon Home";
        sign.brandSubtitle = product.brand || "Cannon Home";
        const built = specificVariant
          ? [
              {
                productId: product.id,
                sku: specificVariant.sku || "",
                photoUrl: resolveSignProductPhoto(product, specificVariant),
                sizeLabel: api.formatShortSize(specificVariant.size) || specificVariant.size || "",
                label: api.formatShortSignLabel(product, specificVariant),
                beforeText: pricing && pricing.pvp > pricing.activeUnit ? api.formatClp(pricing.pvp) : "",
                afterText: api.formatClp(pricing ? pricing.activeUnit : 0),
                pctOff: pricing ? pricing.pctOff : 0,
              },
            ]
          : buildRowsFromProductVariants(product, 6);
        const pctValues = built.map((r) => r.pctOff || 0).filter((v) => v > 0);
        const maxPct = pctValues.length ? Math.max(...pctValues) : 0;
        const minPct = pctValues.length ? Math.min(...pctValues) : 0;
        sign.heroBadge =
          maxPct > 0
            ? minPct < maxPct
              ? `Hasta ${maxPct}% Dcto`
              : `${maxPct}% Dcto`
            : sign.heroBadge || "50% Dcto";
        sign.rows = built;
      } else {
        // half list
        if (opts.replace || !Array.isArray(sign.rows)) {
          sign.rows = [];
        }
        const toAdd = specificVariant
          ? [
              {
                productId: product.id,
                sku: specificVariant.sku || "",
                photoUrl: resolveSignProductPhoto(product, specificVariant),
                sizeLabel: api.formatShortSize(specificVariant.size) || specificVariant.size || "",
                label: api.formatShortSignLabel(product, specificVariant),
                beforeText: pricing && pricing.pvp > pricing.activeUnit ? api.formatClp(pricing.pvp) : "",
                afterText: api.formatClp(pricing ? pricing.activeUnit : 0),
              },
            ]
          : buildRowsFromProductVariants(product, 8 - sign.rows.length);
        sign.rows = sign.rows.concat(toAdd).slice(0, 8);
      }
      persistSigns();
      renderSignsStudio();
    }

    function sendProductToSignsStudio(product, variant) {
      const hasPacks = (product.variants || []).some((v) => Array.isArray(v.packTiers) && v.packTiers.length);
      const uniqueSizes = signApi().dedupeProductVariantsBySize(product, getVariantBasePricing);
      const tpl = hasPacks ? "pack" : uniqueSizes.length >= 2 ? "list" : "highlight";
      const newSign = createBlankSign("half", tpl);
      newSign.rows = [];
      state.signs.items.push(newSign);
      state.signs.activeId = newSign.id;
      applyProductToSign(newSign, product, tpl === "highlight" ? variant : null, { replace: true });
      focusPreviewPageForSign(newSign.id);
      setActiveView("signs");
      showToast("Producto enviado a Carteles");
    }

    function renderSignsTabs() {
      if (!els.signsTabStrip) return;
      const pages = signApi().paginateSigns(state.signs.items);
      const slotLookup = new Map();
      pages.forEach((pg, pIdx) => {
        if (pg.type === "full") {
          slotLookup.set(pg.sign.id, `H${pIdx + 1} · Entera`);
        } else {
          if (pg.top) slotLookup.set(pg.top.id, `H${pIdx + 1} · Arriba`);
          if (pg.bottom) slotLookup.set(pg.bottom.id, `H${pIdx + 1} · Abajo`);
        }
      });

      if (els.signsSheetSummary) {
        const pgCount = Math.max(1, pages.length);
        const signCount = state.signs.items.length;
        els.signsSheetSummary.textContent = `${pgCount} ${pgCount === 1 ? "hoja" : "hojas"} · ${signCount} ${signCount === 1 ? "cartel" : "carteles"}`;
      }

      els.signsTabStrip.innerHTML = "";
      state.signs.items.forEach((s, idx) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `sign-queue-tab ${s.id === state.signs.activeId ? "is-active" : ""}`;
        btn.setAttribute("role", "tab");
        btn.setAttribute("aria-selected", s.id === state.signs.activeId ? "true" : "false");
        const slot = slotLookup.get(s.id) || `Cartel ${idx + 1}`;
        const label = document.createElement("span");
        label.textContent = `#${idx + 1}`;
        const tag = document.createElement("span");
        tag.className = "sign-queue-slot-tag";
        tag.textContent = slot;
        btn.appendChild(label);
        btn.appendChild(tag);
        btn.addEventListener("click", () => {
          playSound("tap");
          state.signs.activeId = s.id;
          focusPreviewPageForSign(s.id);
          renderSignsStudio();
        });
        els.signsTabStrip.appendChild(btn);
      });
    }

    function renderSignTemplates(sign) {
      if (!els.signModeSeg || !els.signTemplateGrid || !sign) return;
      const modeBtns = els.signModeSeg.querySelectorAll("[data-sign-mode]");
      modeBtns.forEach((b) => {
        const on = b.dataset.signMode === sign.mode;
        b.classList.toggle("is-active", on);
        b.setAttribute("aria-checked", on ? "true" : "false");
      });

      const list = SIGN_TEMPLATES[sign.mode] || SIGN_TEMPLATES.half;
      els.signTemplateGrid.innerHTML = "";
      list.forEach((tpl) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `sign-tpl-card ${sign.template === tpl.id ? "is-active" : ""}`;
        btn.innerHTML = `<span class="sign-tpl-icon" aria-hidden="true">${tpl.icon || ""}</span><span class="sign-tpl-text"><span class="sign-tpl-name">${escapeHtml(tpl.label)}</span><span class="sign-tpl-desc">${escapeHtml(tpl.desc)}</span></span>`;
        btn.addEventListener("click", () => {
          playSound("tap");
          sign.template = tpl.id;
          if (tpl.id === "pack" && (!Array.isArray(sign.packGroups) || !sign.packGroups.length)) {
            sign.packGroups = [
              { title: sign.title || "Almohada Cannon 50 × 70", tiers: [{ qtyLabel: "2 ×", priceText: "$ 24.990" }] },
            ];
          }
          if (tpl.id === "full_pct_table" && !sign.heroBadge) {
            sign.heroBadge = "50% Dcto";
          }
          if (!Array.isArray(sign.rows) || !sign.rows.length) {
            sign.rows = [{ label: "Producto Cannon / 2.0", beforeText: "$ 79.990", afterText: "$ 49.990" }];
          }
          persistSigns();
          renderSignsStudio();
        });
        els.signTemplateGrid.appendChild(btn);
      });
    }

    function renderSignVisualItems(sign) {
      if (!els.signVisualItemsList || !sign) return;
      const tpl = sign.template || "list";
      els.signVisualItemsList.innerHTML = "";

      if (tpl === "pack") {
        const groups = Array.isArray(sign.packGroups) ? sign.packGroups : [];
        if (els.signClearItemsBtn) els.signClearItemsBtn.hidden = groups.length === 0;
        if (!groups.length) {
          els.signVisualItemsList.innerHTML = `<div class="sign-visual-empty">Toca <strong>Elegir productos con foto</strong> para agregar packs 2× / 4×.</div>`;
          return;
        }
        groups.forEach((grp, idx) => {
          const matchedProd = grp.productId ? getProductById(grp.productId) : null;
          const imgUrl = grp.photoUrl || (matchedProd ? resolveSignProductPhoto(matchedProd, null) : "");
          const tiersSummary = (grp.tiers || []).map((t) => `${t.qtyLabel} ${t.priceText}`).join(" · ");
          const card = document.createElement("div");
          card.className = "sign-visual-item-card";
          card.innerHTML = `
            <div class="sign-visual-thumb">
              ${
                imgUrl
                  ? `<img src="${escapeHtml(imgUrl)}" alt="" loading="lazy" />`
                  : `<span class="sign-visual-thumb-fallback" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22"><rect x="3" y="5" width="18" height="14" rx="3" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="9" cy="10" r="1.6" fill="currentColor"/><path d="m4 17 4.6-4.4a1.5 1.5 0 0 1 2.1 0L14 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></span>`
              }
            </div>
            <div class="sign-visual-meta">
              <div class="sign-visual-name">${escapeHtml(grp.title || "Producto Pack")}</div>
              <div class="sign-visual-prices"><span class="sign-visual-after">${escapeHtml(tiersSummary)}</span></div>
            </div>`;
          const rmBtn = document.createElement("button");
          rmBtn.type = "button";
          rmBtn.className = "icon-btn-sm danger-icon-btn";
          rmBtn.setAttribute("aria-label", "Quitar producto pack");
          rmBtn.innerHTML = `<svg viewBox="0 0 24 24" width="15" height="15"><path d="M18 6 6 18M6 6l12 12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`;
          rmBtn.addEventListener("click", () => {
            playSound("remove");
            sign.packGroups.splice(idx, 1);
            persistSigns();
            renderSignsStudio();
          });
          card.appendChild(rmBtn);
          els.signVisualItemsList.appendChild(card);
        });
        return;
      }

      const rows = Array.isArray(sign.rows) ? sign.rows : [];
      if (els.signClearItemsBtn) els.signClearItemsBtn.hidden = rows.length === 0;
      if (!rows.length) {
        els.signVisualItemsList.innerHTML = `<div class="sign-visual-empty">Aún no hay productos elegidos. Toca el botón rojo arriba para escoger con foto.</div>`;
        return;
      }

      rows.forEach((row, rIdx) => {
        const matchedProd = row.productId ? getProductById(row.productId) : null;
        const imgUrl = row.photoUrl || (matchedProd ? resolveSignProductPhoto(matchedProd, null) : "");
        const card = document.createElement("div");
        card.className = "sign-visual-item-card";
        card.innerHTML = `
          <div class="sign-visual-thumb">
            ${
              imgUrl
                ? `<img src="${escapeHtml(imgUrl)}" alt="" loading="lazy" />`
                : `<span class="sign-visual-thumb-fallback" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22"><rect x="3" y="5" width="18" height="14" rx="3" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="9" cy="10" r="1.6" fill="currentColor"/><path d="m4 17 4.6-4.4a1.5 1.5 0 0 1 2.1 0L14 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></span>`
            }
          </div>
          <div class="sign-visual-meta">
            <div class="sign-visual-name">${escapeHtml(row.label || sign.title || "Producto")}</div>
            <div class="sign-visual-prices">
              ${row.beforeText ? `<span class="sign-visual-before">${escapeHtml(row.beforeText)}</span>` : ""}
              <span class="sign-visual-after">${escapeHtml(row.afterText || "")}</span>
            </div>
          </div>`;
        const rmBtn = document.createElement("button");
        rmBtn.type = "button";
        rmBtn.className = "icon-btn-sm danger-icon-btn";
        rmBtn.setAttribute("aria-label", "Quitar línea del cartel");
        rmBtn.innerHTML = `<svg viewBox="0 0 24 24" width="15" height="15"><path d="M18 6 6 18M6 6l12 12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`;
        rmBtn.addEventListener("click", () => {
          playSound("remove");
          sign.rows.splice(rIdx, 1);
          persistSigns();
          renderSignsStudio();
        });
        card.appendChild(rmBtn);
        els.signVisualItemsList.appendChild(card);
      });
    }

    function openSignPickerModal() {
      if (!els.signPickerDialog) return;
      state.signs.pickerLimit = 36;
      renderSignPickerCategories();
      renderSignPickerModalBody();
      updateSignPickerSummary();
      openDialog(els.signPickerDialog, els.signPickerModalSearch || els.signPickerTitle);
    }

    function getActiveSignPickedProductIds(sign) {
      const ids = new Set();
      const skus = new Set();
      if (!sign) return { ids, skus };
      (sign.rows || []).forEach((r) => {
        if (r.productId) ids.add(r.productId);
        if (r.sku) skus.add(String(r.sku).toUpperCase());
      });
      (sign.packGroups || []).forEach((g) => {
        if (g.productId) ids.add(g.productId);
        if (g.sku) skus.add(String(g.sku).toUpperCase());
      });
      return { ids, skus };
    }

    function renderSignPickerCategories() {
      if (!els.signPickerCatScroll) return;
      const cats = [{ id: "all", label: "Todas" }].concat(CATALOG.categories || []);
      els.signPickerCatScroll.innerHTML = "";
      cats.forEach((c) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `cat-pill ${state.signs.pickerCategory === c.id ? "is-active" : ""}`;
        btn.textContent = c.label;
        btn.setAttribute("role", "tab");
        btn.setAttribute("aria-selected", state.signs.pickerCategory === c.id ? "true" : "false");
        btn.addEventListener("click", () => {
          playSound("tap");
          state.signs.pickerCategory = c.id;
          state.signs.pickerLimit = 36;
          renderSignPickerCategories();
          renderSignPickerModalBody();
        });
        els.signPickerCatScroll.appendChild(btn);
      });
    }

    function renderSignPickerModalBody() {
      if (!els.signPickerGrid) return;
      const activeSign = getActiveSign();
      const idx = state.signs.items.findIndex((s) => activeSign && s.id === activeSign.id) + 1;
      const tplMeta = activeSign
        ? (SIGN_TEMPLATES[activeSign.mode] || []).find((t) => t.id === activeSign.template)
        : null;
      if (els.signPickerContextBadge && activeSign) {
        els.signPickerContextBadge.textContent = `Cartel #${idx} · ${tplMeta ? tplMeta.label : ""} · Toca un producto para agregarlo`;
      }

      const q = normalizeText(state.signs.search);
      if (els.signPickerModalClear) els.signPickerModalClear.hidden = !q;
      const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
      const cat = state.signs.pickerCategory || "all";

      const matches = (CATALOG.products || []).filter((p) => {
        if (cat !== "all" && p.category !== cat) return false;
        if (tokens.length && !tokens.every((tk) => (p._searchText || "").includes(tk))) return false;
        return true;
      });

      const slice = matches.slice(0, state.signs.pickerLimit || 36);
      if (els.signPickerLoadMoreBtn) {
        els.signPickerLoadMoreBtn.hidden = matches.length <= slice.length;
        els.signPickerLoadMoreBtn.textContent = `Mostrar más (${matches.length - slice.length} restantes)`;
      }

      const { ids: pickedIds } = getActiveSignPickedProductIds(activeSign);
      els.signPickerGrid.innerHTML = "";

      if (!slice.length) {
        els.signPickerGrid.innerHTML = `<div class="sign-visual-empty">No encontramos productos con esa búsqueda.</div>`;
        return;
      }

      slice.forEach((product) => {
        const sum = getCardSummary(product);
        const imgUrl = resolveSignProductPhoto(product, sum.bestVariant);
        const isPicked = pickedIds.has(product.id);
        const isExpanded = state.signs.pickerExpandedProductId === product.id;

        const card = document.createElement("button");
        card.type = "button";
        card.className = `sign-picker-card ${isPicked ? "is-picked" : ""} ${isExpanded ? "is-expanded" : ""}`;
        card.innerHTML = `
          <div class="sign-picker-card-media">
            ${
              imgUrl
                ? `<img src="${escapeHtml(imgUrl)}" alt="" loading="lazy" />`
                : `<span class="sign-visual-thumb-fallback" aria-hidden="true"><svg viewBox="0 0 24 24" width="28" height="28"><rect x="3" y="5" width="18" height="14" rx="3" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="9" cy="10" r="1.6" fill="currentColor"/><path d="m4 17 4.6-4.4a1.5 1.5 0 0 1 2.1 0L14 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></span>`
            }
            ${isPicked ? `<span class="sign-picker-picked-badge">✓ En cartel</span>` : ""}
          </div>
          <div class="sign-picker-card-body">
            <div class="sign-picker-card-title">${escapeHtml(product.name)}</div>
            <div class="sign-picker-card-sub">${escapeHtml(sum.specLine || product.brand || "Cannon")}</div>
            <div class="sign-picker-card-prices">
              <span class="sign-picker-card-now">${formatClp(sum.bestPricing.activeUnit)}</span>
              ${
                sum.bestPricing.pvp > sum.bestPricing.activeUnit
                  ? `<span class="sign-picker-card-old">${formatClp(sum.bestPricing.pvp)}</span>`
                  : ""
              }
            </div>
          </div>`;

        card.addEventListener("click", () => {
          const sign = getActiveSign();
          if (!sign) return;
          const variantsBySize = signApi().dedupeProductVariantsBySize(product, getVariantBasePricing);
          const singleStepAdd =
            variantsBySize.length <= 1 || sign.template === "pack";
          if (singleStepAdd) {
            playSound("add");
            applyProductToSign(sign, product, variantsBySize[0] ? variantsBySize[0].variant : null, {
              replace: sign.template === "highlight" || sign.template === "full_single",
              appendGroup: sign.template === "pack",
            });
            state.signs.pickerExpandedProductId = null;
            renderSignPickerVariantTray(null);
            renderSignPickerModalBody();
            updateSignPickerSummary();
          } else {
            playSound("tap");
            state.signs.pickerExpandedProductId = product.id;
            renderSignPickerModalBody();
            renderSignPickerVariantTray(product);
          }
        });

        els.signPickerGrid.appendChild(card);
      });

      const expandedProd = state.signs.pickerExpandedProductId
        ? getProductById(state.signs.pickerExpandedProductId)
        : null;
      renderSignPickerVariantTray(expandedProd);
    }

    function renderSignPickerVariantTray(product) {
      if (!els.signPickerVariantTray) return;
      if (!product) {
        els.signPickerVariantTray.hidden = true;
        els.signPickerVariantTray.innerHTML = "";
        return;
      }

      const sign = getActiveSign();
      const api = signApi();
      const variantsBySize = api.dedupeProductVariantsBySize(product, getVariantBasePricing);
      const { skus: pickedSkus } = getActiveSignPickedProductIds(sign);
      const imgUrl = resolveSignProductPhoto(product, variantsBySize[0] && variantsBySize[0].variant);
      const supportsAll = !sign || sign.template === "list" || sign.template === "full_pct_table";

      els.signPickerVariantTray.hidden = false;
      els.signPickerVariantTray.innerHTML = `
        <div class="sign-tray-head">
          <div class="sign-tray-product">
            ${imgUrl ? `<img src="${escapeHtml(imgUrl)}" alt="" class="sign-tray-thumb" />` : ""}
            <div>
              <div class="sign-tray-title">${escapeHtml(product.name)}</div>
              <div class="sign-tray-sub">Elige medidas o carga todas en el cartel</div>
            </div>
          </div>
          <button type="button" class="icon-btn-sm" id="closeSignTrayBtn" aria-label="Cerrar detalle rápido">
            <svg viewBox="0 0 24 24" width="15" height="15"><path d="M18 6 6 18M6 6l12 12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>
          </button>
        </div>
        <div class="sign-tray-chips" id="signTrayChips"></div>`;

      const closeTray = document.getElementById("closeSignTrayBtn");
      if (closeTray) {
        closeTray.addEventListener("click", () => {
          state.signs.pickerExpandedProductId = null;
          renderSignPickerModalBody();
        });
      }

      const chipsEl = document.getElementById("signTrayChips");
      if (!chipsEl) return;

      if (variantsBySize.length > 1 && supportsAll) {
        const allPicked = variantsBySize.every(({ variant }) =>
          pickedSkus.has(String(variant.sku || "").toUpperCase())
        );
        const allBtn = document.createElement("button");
        allBtn.type = "button";
        allBtn.className = `sign-pick-chip ${allPicked ? "is-picked" : "is-all"}`;
        allBtn.textContent = allPicked
          ? `✓ Todas agregadas (${variantsBySize.length})`
          : sign && sign.template === "list"
          ? `+ Todas las medidas (${variantsBySize.length})`
          : `+ Cargar tabla (${variantsBySize.length})`;
        allBtn.addEventListener("click", () => {
          playSound("add");
          const active = getActiveSign();
          if (!active) return;
          const replace = active.template !== "list" || (active.rows || []).length === 0;
          applyProductToSign(active, product, null, { replace });
          renderSignPickerModalBody();
          updateSignPickerSummary();
        });
        chipsEl.appendChild(allBtn);
      }

      variantsBySize.forEach(({ variant, pricing }) => {
        const skuUpper = String(variant.sku || "").toUpperCase();
        const isIn = pickedSkus.has(skuUpper);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `sign-pick-chip ${isIn ? "is-picked" : ""}`;
        const sz = api.formatShortSize(variant.size) || "Única";
        const priceTxt = pricing ? api.formatClpCompact(pricing.activeUnit) : "";
        btn.textContent = `${isIn ? "✓ " : "+ "}${sz} · ${priceTxt}`;
        btn.addEventListener("click", () => {
          playSound("add");
          const active = getActiveSign();
          if (!active) return;
          const replace = active.template === "highlight" || active.template === "full_single";
          applyProductToSign(active, product, variant, { replace });
          renderSignPickerModalBody();
          updateSignPickerSummary();
        });
        chipsEl.appendChild(btn);
      });
    }

    function updateSignPickerSummary() {
      if (!els.signPickerSummaryText) return;
      const sign = getActiveSign();
      if (!sign) return;
      const idx = state.signs.items.findIndex((s) => s.id === sign.id) + 1;
      if (sign.template === "pack") {
        const count = (sign.packGroups || []).length;
        els.signPickerSummaryText.textContent = `Cartel #${idx} · ${count}/2 productos pack`;
      } else {
        const max = sign.template === "full_pct_table" ? 6 : sign.template === "highlight" || sign.template === "full_single" ? 1 : 8;
        const count = (sign.rows || []).length;
        els.signPickerSummaryText.textContent = `Cartel #${idx} · ${count}/${max} ${max === 1 ? "precio" : "precios"} cargados`;
      }
    }

    function renderSignContentEditor(sign) {
      if (!sign) return;
      if (els.signLogoSeg) {
        els.signLogoSeg.querySelectorAll("[data-sign-logo]").forEach((b) => {
          const on = b.dataset.signLogo === (sign.logo || "navidad");
          b.classList.toggle("is-active", on);
          b.setAttribute("aria-checked", on ? "true" : "false");
        });
      }

      const tpl = sign.template || "list";
      const needsTitle = tpl === "highlight" || tpl === "full_pct_table" || tpl === "full_single";
      const needsSubtitle = tpl === "full_pct_table" || tpl === "full_single";
      const needsHeroBadge = tpl === "full_pct_table";
      const needsQrToggle = tpl === "list";
      const needsFooter = tpl === "list" || tpl === "full_pct_table" || tpl === "full_single";

      if (els.signTitleFieldGroup) els.signTitleFieldGroup.hidden = !needsTitle;
      if (els.signSubtitleFieldGroup) els.signSubtitleFieldGroup.hidden = !needsSubtitle;
      if (els.signHeroBadgeFieldGroup) els.signHeroBadgeFieldGroup.hidden = !needsHeroBadge;
      if (els.signShowQrLabel) els.signShowQrLabel.hidden = !needsQrToggle;
      if (els.signFooterFieldGroup) els.signFooterFieldGroup.hidden = !needsFooter;
      if (els.signOptionsGroup) els.signOptionsGroup.hidden = !needsQrToggle && !needsFooter;

      if (els.signTitleInput && document.activeElement !== els.signTitleInput) {
        els.signTitleInput.value = sign.title || "";
      }
      if (els.signSubtitleInput && document.activeElement !== els.signSubtitleInput) {
        els.signSubtitleInput.value = sign.brandSubtitle || "";
      }
      if (els.signHeroBadgeInput && document.activeElement !== els.signHeroBadgeInput) {
        els.signHeroBadgeInput.value = sign.heroBadge || "";
      }
      if (els.signShowQrCheck) {
        els.signShowQrCheck.checked = sign.showQr !== false;
      }
      if (els.signFooterInput && document.activeElement !== els.signFooterInput) {
        els.signFooterInput.value = sign.footerText || "CONFIRMAR PRECIOS EN CAJA";
      }

      renderSignRowsEditor(sign);
    }

    function renderSignRowsEditor(sign) {
      if (!els.signRowsList || !sign) return;
      const tpl = sign.template || "list";
      els.signRowsList.innerHTML = "";

      if (tpl === "highlight" || tpl === "full_single") {
        if (els.signRowsHeading) els.signRowsHeading.textContent = "Precios principales";
        if (els.signAddRowBtn) els.signAddRowBtn.hidden = true;
        if (!Array.isArray(sign.rows) || !sign.rows.length) {
          sign.rows = [{ label: sign.title || "", beforeText: "$ 19.990", afterText: "$ 9.995" }];
        }
        const r0 = sign.rows[0];
        const card = document.createElement("div");
        card.className = "sign-row-editor is-highlight-pair";

        const befWrap = document.createElement("div");
        befWrap.innerHTML = `<span class="sign-row-sub-label">${tpl === "full_single" ? "Precio Normal" : "ANTES"}</span>`;
        const befInp = document.createElement("input");
        befInp.type = "text";
        befInp.className = "sign-row-input is-price";
        befInp.placeholder = "$ 19.990 (opcional)";
        befInp.value = r0.beforeText || "";
        befInp.addEventListener("input", () => {
          r0.beforeText = befInp.value;
          persistSigns();
          renderSignPreview();
        });
        befWrap.appendChild(befInp);

        const aftWrap = document.createElement("div");
        aftWrap.innerHTML = `<span class="sign-row-sub-label">AHORA</span>`;
        const aftInp = document.createElement("input");
        aftInp.type = "text";
        aftInp.className = "sign-row-input is-price";
        aftInp.placeholder = "$ 9.995";
        aftInp.value = r0.afterText || "";
        aftInp.addEventListener("input", () => {
          r0.afterText = aftInp.value;
          persistSigns();
          renderSignPreview();
        });
        aftWrap.appendChild(aftInp);

        card.appendChild(befWrap);
        card.appendChild(aftWrap);
        els.signRowsList.appendChild(card);
        return;
      }

      if (tpl === "pack") {
        if (els.signRowsHeading) els.signRowsHeading.textContent = "Productos y escalas (máx 2 bloques)";
        if (els.signAddRowBtn) {
          els.signAddRowBtn.hidden = (sign.packGroups || []).length >= 2;
          els.signAddRowBtn.textContent = "+ Segundo producto";
        }
        if (!Array.isArray(sign.packGroups) || !sign.packGroups.length) {
          sign.packGroups = [{ title: "Producto Pack", tiers: [{ qtyLabel: "2   X", priceText: "$ 24.990" }] }];
        }
        sign.packGroups.forEach((grp, gIdx) => {
          const head = document.createElement("div");
          head.className = "sign-pack-group-head";
          const titleInp = document.createElement("input");
          titleInp.type = "text";
          titleInp.className = "sign-row-input";
          titleInp.value = grp.title || "";
          titleInp.placeholder = "Nombre y medida (ej: Almohada 50 x 70)";
          titleInp.addEventListener("input", () => {
            grp.title = titleInp.value;
            persistSigns();
            renderSignPreview();
          });
          head.appendChild(titleInp);

          const addTierBtn = document.createElement("button");
          addTierBtn.type = "button";
          addTierBtn.className = "btn-tonal-sm";
          addTierBtn.textContent = "+ Escala";
          addTierBtn.addEventListener("click", () => {
            playSound("tap");
            grp.tiers.push({ qtyLabel: "4   X", priceText: "$ 36.990" });
            persistSigns();
            renderSignsStudio();
          });
          head.appendChild(addTierBtn);

          if (sign.packGroups.length > 1) {
            const delGrpBtn = document.createElement("button");
            delGrpBtn.type = "button";
            delGrpBtn.className = "icon-btn-sm danger-icon-btn";
            delGrpBtn.setAttribute("aria-label", "Quitar producto");
            delGrpBtn.innerHTML = `<svg viewBox="0 0 24 24" width="15" height="15"><path d="M18 6 6 18M6 6l12 12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`;
            delGrpBtn.addEventListener("click", () => {
              playSound("remove");
              sign.packGroups.splice(gIdx, 1);
              persistSigns();
              renderSignsStudio();
            });
            head.appendChild(delGrpBtn);
          }
          els.signRowsList.appendChild(head);

          (grp.tiers || []).forEach((tier, tIdx) => {
            const row = document.createElement("div");
            row.className = "sign-row-editor is-pack-row";
            const qInp = document.createElement("input");
            qInp.type = "text";
            qInp.className = "sign-row-input";
            qInp.value = tier.qtyLabel || "";
            qInp.placeholder = "2   X";
            qInp.addEventListener("input", () => {
              tier.qtyLabel = qInp.value;
              persistSigns();
              renderSignPreview();
            });
            const pInp = document.createElement("input");
            pInp.type = "text";
            pInp.className = "sign-row-input is-price";
            pInp.value = tier.priceText || "";
            pInp.placeholder = "$ 24.990";
            pInp.addEventListener("input", () => {
              tier.priceText = pInp.value;
              persistSigns();
              renderSignPreview();
            });
            const delTier = document.createElement("button");
            delTier.type = "button";
            delTier.className = "icon-btn-sm danger-icon-btn";
            delTier.setAttribute("aria-label", "Eliminar escala");
            delTier.innerHTML = `<svg viewBox="0 0 24 24" width="15" height="15"><path d="M18 6 6 18M6 6l12 12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`;
            delTier.addEventListener("click", () => {
              playSound("remove");
              grp.tiers.splice(tIdx, 1);
              persistSigns();
              renderSignsStudio();
            });
            row.appendChild(qInp);
            row.appendChild(pInp);
            row.appendChild(delTier);
            els.signRowsList.appendChild(row);
          });
        });
        return;
      }

      // list or full_pct_table
      const maxRows = tpl === "full_pct_table" ? 6 : 8;
      if (els.signRowsHeading) els.signRowsHeading.textContent = `Filas de precios (${(sign.rows || []).length}/${maxRows})`;
      if (els.signAddRowBtn) {
        els.signAddRowBtn.hidden = (sign.rows || []).length >= maxRows;
        els.signAddRowBtn.textContent = "+ Fila manual";
      }

      (sign.rows || []).forEach((row, rIdx) => {
        const wrap = document.createElement("div");
        wrap.className = "sign-row-editor";

        const lblDiv = document.createElement("div");
        lblDiv.innerHTML = `<span class="sign-row-sub-label">Producto / Medida</span>`;
        const lblInp = document.createElement("input");
        lblInp.type = "text";
        lblInp.className = "sign-row-input";
        lblInp.value = row.label || "";
        lblInp.placeholder = "Ej: Quilt Aitana / 2.0";
        lblInp.addEventListener("input", () => {
          row.label = lblInp.value;
          persistSigns();
          renderSignPreview();
        });
        lblDiv.appendChild(lblInp);

        const befDiv = document.createElement("div");
        befDiv.innerHTML = `<span class="sign-row-sub-label">ANTES</span>`;
        const befInp = document.createElement("input");
        befInp.type = "text";
        befInp.className = "sign-row-input is-price";
        befInp.value = row.beforeText || "";
        befInp.placeholder = "$ 79.990";
        befInp.addEventListener("input", () => {
          row.beforeText = befInp.value;
          persistSigns();
          renderSignPreview();
        });
        befDiv.appendChild(befInp);

        const aftDiv = document.createElement("div");
        aftDiv.innerHTML = `<span class="sign-row-sub-label">AHORA</span>`;
        const aftInp = document.createElement("input");
        aftInp.type = "text";
        aftInp.className = "sign-row-input is-price";
        aftInp.value = row.afterText || "";
        aftInp.placeholder = "$ 55.993";
        aftInp.addEventListener("input", () => {
          row.afterText = aftInp.value;
          persistSigns();
          renderSignPreview();
        });
        aftDiv.appendChild(aftInp);

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "icon-btn-sm danger-icon-btn";
        delBtn.setAttribute("aria-label", "Eliminar fila");
        delBtn.innerHTML = `<svg viewBox="0 0 24 24" width="15" height="15"><path d="M18 6 6 18M6 6l12 12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`;
        delBtn.addEventListener("click", () => {
          playSound("remove");
          sign.rows.splice(rIdx, 1);
          persistSigns();
          renderSignsStudio();
        });

        wrap.appendChild(lblDiv);
        wrap.appendChild(befDiv);
        wrap.appendChild(aftDiv);
        wrap.appendChild(delBtn);
        els.signRowsList.appendChild(wrap);
      });
    }

    function buildSlotHtml(sign, isFull) {
      const logoSrc = sign.logo === "cannon_home" ? "/static/assets/print/logo-cannon-home.jpg" : "/static/assets/print/logo-navidad.jpg";
      const tpl = sign.template || "list";
      const activeCls = sign.id === state.signs.activeId ? "is-active-slot" : "";
      const slotCls = `sign-slot ${isFull ? "is-full" : "is-half"} ${activeCls}`;

      if (!isFull && tpl === "highlight") {
        const r0 = (sign.rows && sign.rows[0]) || {};
        return `
          <div class="${slotCls}" data-slot-sign-id="${escapeHtml(sign.id)}">
            <img src="${logoSrc}" alt="Logo Cannon" class="sp-logo-half" />
            <hr class="sp-teal-rule" />
            <div class="sp-hl-title">${escapeHtml(sign.title || "Producto Cannon Home")}</div>
            <hr class="sp-teal-rule" />
            <div class="sp-hl-prices">
              ${
                r0.beforeText
                  ? `<div class="sp-hl-col"><span class="sp-hl-lbl">ANTES</span><span class="sp-hl-val">${escapeHtml(r0.beforeText)}</span></div>`
                  : `<div></div>`
              }
              <div class="sp-hl-col"><span class="sp-hl-lbl is-bold">AHORA</span><span class="sp-hl-val is-bold">${escapeHtml(r0.afterText || "")}</span></div>
            </div>
            <div class="sp-footer-txt">${escapeHtml(sign.footerText || "CONFIRMAR PRECIOS EN CAJA")}</div>
          </div>`;
      }

      if (!isFull && tpl === "pack") {
        const groups = Array.isArray(sign.packGroups) && sign.packGroups.length
          ? sign.packGroups
          : [{ title: sign.title || "Producto Pack", tiers: [{ qtyLabel: "2 ×", priceText: "$ 24.990" }] }];
        const groupsHtml = groups
          .slice(0, 2)
          .map(
            (g) => `
            <div class="sp-pack-group">
              <div class="sp-pack-group-title">${escapeHtml(g.title || "")}</div>
              ${(g.tiers || [])
                .slice(0, 4)
                .map(
                  (t) => `<div class="sp-pack-tier-row"><span class="sp-pack-qty">${escapeHtml(t.qtyLabel || "")}</span><span class="sp-pack-price">${escapeHtml(t.priceText || "")}</span></div>`
                )
                .join("")}
            </div>`
          )
          .join("");
        return `
          <div class="${slotCls}" data-slot-sign-id="${escapeHtml(sign.id)}">
            <img src="${logoSrc}" alt="Logo Cannon" class="sp-logo-half" />
            <hr class="sp-teal-rule sp-pack-rule" />
            <div class="sp-pack-body">${groupsHtml}</div>
            <hr class="sp-teal-rule sp-pack-end-rule" />
            <div class="sp-footer-txt">${escapeHtml(sign.footerText || "CONFIRMAR PRECIOS EN CAJA")}</div>
          </div>`;
      }

      if (!isFull) {
        const rows = (sign.rows || []).slice(0, 8);
        const denseCls = rows.length >= 6 ? "is-dense" : "";
        return `
          <div class="${slotCls}" data-slot-sign-id="${escapeHtml(sign.id)}">
            <img src="${logoSrc}" alt="Logo Cannon" class="sp-logo-half" />
            <div class="sp-table-head"><span></span><span>ANTES</span><span>AHORA</span></div>
            <div class="sp-list-rows ${denseCls}">
              ${rows
                .map(
                  (r) => `<div class="sp-list-row"><span class="sp-lbl">${escapeHtml(r.label || "")}</span><span class="sp-bef">${escapeHtml(r.beforeText || "")}</span><span class="sp-aft">${escapeHtml(r.afterText || "")}</span></div>`
                )
                .join("")}
            </div>
            ${sign.showQr !== false ? `<img src="/static/assets/print/qr-banner.png" alt="Escanea el QR" class="sp-qr-banner" />` : ""}
            <div class="sp-footer-txt">${escapeHtml(sign.footerText || "CONFIRMAR PRECIOS EN CAJA")}</div>
          </div>`;
      }

      // Full-page templates
      if (tpl === "full_single") {
        const r0 = (sign.rows && sign.rows[0]) || {};
        return `
          <div class="${slotCls}" data-slot-sign-id="${escapeHtml(sign.id)}">
            <img src="${logoSrc}" alt="Logo Cannon" class="sp-logo-full" />
            <div class="sp-full-title">${escapeHtml(sign.title || "Producto Cannon Home")}</div>
            <div class="sp-full-sub">${escapeHtml(sign.brandSubtitle || "Cannon Home")}</div>
            <hr class="sp-teal-rule" />
            ${
              r0.beforeText
                ? `<div class="sp-full-normal-lbl">Normal</div><div class="sp-full-normal-val">${escapeHtml(r0.beforeText)}</div>`
                : ""
            }
            <div class="sp-full-ahora-lbl">Ahora</div>
            <div class="sp-full-ahora-val">${escapeHtml(r0.afterText || "")}</div>
            <hr class="sp-teal-rule" />
            <div class="sp-footer-txt">${escapeHtml(sign.footerText || "CONFIRMAR PRECIOS EN CAJA")}</div>
          </div>`;
      }

      // full_pct_table
      const heroRaw = String(sign.heroBadge || "").trim();
      const hastaMatch = heroRaw.match(/^(hasta\s+)?(\d{1,3})\s*%?/i);
      const heroHtml = hastaMatch
        ? `<div class="sp-full-pct-block">${hastaMatch[1] ? `<div class="sp-pct-hasta">HASTA</div>` : ""}<div class="sp-full-pct-hero"><span class="sp-pct-digits">${escapeHtml(hastaMatch[2])}</span><span class="sp-pct-right"><span class="sp-pct-sym">%</span><span class="sp-pct-word">Dcto</span></span></div></div>`
        : `<div class="sp-full-ahora-val">${escapeHtml(heroRaw)}</div>`;
      const rows = (sign.rows || []).slice(0, 6);
      return `
        <div class="${slotCls}" data-slot-sign-id="${escapeHtml(sign.id)}">
          <img src="${logoSrc}" alt="Logo Cannon" class="sp-logo-full" />
          <div class="sp-full-title">${escapeHtml(sign.title || "Producto Cannon Home")}</div>
          <div class="sp-full-sub">${escapeHtml(sign.brandSubtitle || "Cannon Home")}</div>
          <hr class="sp-teal-rule" />
          ${heroHtml}
          <div class="sp-table-head"><span></span><span>ANTES</span><span>AHORA</span></div>
          <div class="sp-list-rows">
            ${rows
              .map(
                (r) => `<div class="sp-list-row"><span class="sp-lbl">${escapeHtml(r.label || "")}</span><span class="sp-bef">${escapeHtml(r.beforeText || "")}</span><span class="sp-aft">${escapeHtml(r.afterText || "")}</span></div>`
              )
              .join("")}
          </div>
          <hr class="sp-teal-rule" />
          <div class="sp-footer-txt">${escapeHtml(sign.footerText || "CONFIRMAR PRECIOS EN CAJA")}</div>
        </div>`;
    }

    function renderSignPreview() {
      if (!els.signsPaperStage) return;
      const pages = signApi().paginateSigns(state.signs.items);
      if (!pages.length) {
        if (els.signsPageIndicator) els.signsPageIndicator.textContent = "Hoja 0 de 0";
        els.signsPaperStage.innerHTML = `<div class="sign-paper"><div class="sign-slot-empty"><button type="button" id="emptyCreateSignBtn" class="sign-empty-fill-btn">+ Crear primer cartel</button></div></div>`;
        const btn = document.getElementById("emptyCreateSignBtn");
        if (btn) {
          btn.addEventListener("click", () => {
            const s = createStarterSignFromCatalog();
            state.signs.items.push(s);
            state.signs.activeId = s.id;
            persistSigns();
            renderSignsStudio();
          });
        }
        return;
      }

      if (state.signs.previewPage >= pages.length) state.signs.previewPage = pages.length - 1;
      if (state.signs.previewPage < 0) state.signs.previewPage = 0;

      if (els.signsPageIndicator) {
        els.signsPageIndicator.textContent = `Hoja ${state.signs.previewPage + 1} de ${pages.length}`;
      }
      if (els.signsPrevPageBtn) els.signsPrevPageBtn.disabled = state.signs.previewPage <= 0;
      if (els.signsNextPageBtn) els.signsNextPageBtn.disabled = state.signs.previewPage >= pages.length - 1;

      const pg = pages[state.signs.previewPage];
      if (pg.type === "full") {
        els.signsPaperStage.innerHTML = `<div class="sign-paper">${buildSlotHtml(pg.sign, true)}</div>`;
      } else {
        const topHtml = pg.top ? buildSlotHtml(pg.top, false) : "";
        const bottomHtml = pg.bottom
          ? buildSlotHtml(pg.bottom, false)
          : `<div class="sign-slot-empty"><button type="button" id="fillBottomHalfBtn" class="sign-empty-fill-btn">+ Agregar 2° cartel en mitad inferior</button></div>`;
        els.signsPaperStage.innerHTML = `<div class="sign-paper">${topHtml}<div class="sign-cut-line" aria-hidden="true"></div>${bottomHtml}</div>`;
      }

      els.signsPaperStage.querySelectorAll("[data-slot-sign-id]").forEach((el) => {
        el.addEventListener("click", () => {
          const sid = el.dataset.slotSignId;
          if (sid && sid !== state.signs.activeId) {
            playSound("tap");
            state.signs.activeId = sid;
            renderSignsStudio();
          }
        });
      });

      const fillBtn = document.getElementById("fillBottomHalfBtn");
      if (fillBtn) {
        fillBtn.addEventListener("click", () => {
          playSound("add");
          const s = createBlankSign("half", "list");
          state.signs.items.push(s);
          state.signs.activeId = s.id;
          focusPreviewPageForSign(s.id);
          persistSigns();
          renderSignsStudio();
        });
      }
    }

    function renderSignsStudio() {
      initSignsState();
      syncSignsNavBadge();
      const active = getActiveSign();
      if (els.signsActiveBanner && active) {
        const idx = state.signs.items.findIndex((s) => s.id === active.id) + 1;
        const tplMeta = (SIGN_TEMPLATES[active.mode] || []).find((t) => t.id === active.template);
        const tplName = tplMeta ? tplMeta.label : active.template;
        let summaryDetail = active.title || "";
        if (active.template === "list" || active.template === "full_pct_table") {
          const cnt = (active.rows || []).length;
          summaryDetail = `${cnt} ${cnt === 1 ? "fila" : "filas"}`;
        } else if (active.template === "pack") {
          const gc = (active.packGroups || []).length;
          summaryDetail = `${gc} ${gc === 1 ? "producto" : "productos"}`;
        }
        els.signsActiveBanner.innerHTML = `<span class="signs-banner-tag">Editando #${idx}</span><span class="signs-banner-text">${escapeHtml(tplName)}${summaryDetail ? ` · ${escapeHtml(summaryDetail)}` : ""}</span>`;
      }
      renderSignsTabs();
      renderSignTemplates(active);
      renderSignVisualItems(active);
      renderSignContentEditor(active);
      renderSignPreview();
      if (els.signPickerDialog && els.signPickerDialog.open) {
        updateSignPickerSummary();
      }
    }

    function setSignsMobilePane(pane) {
      const next = pane === "preview" ? "preview" : "edit";
      state.signs.mobilePane = next;
      if (els.signsStudioGrid) {
        els.signsStudioGrid.dataset.mobilePane = next;
      }
      if (els.signsMobileViewSeg) {
        els.signsMobileViewSeg.querySelectorAll("[data-signs-mobile-pane]").forEach((b) => {
          const on = b.dataset.signsMobilePane === next;
          b.classList.toggle("is-active", on);
          b.setAttribute("aria-selected", on ? "true" : "false");
        });
      }
    }

    function wireSignsStudio() {
      if (!els.signsWorkspace) return;

      if (els.signsAddBtn) {
        els.signsAddBtn.addEventListener("click", () => {
          playSound("add");
          const active = getActiveSign();
          const nextMode = active ? active.mode : "half";
          const nextTpl = nextMode === "full" ? "full_pct_table" : "list";
          const created = createBlankSign(nextMode, nextTpl);
          state.signs.items.push(created);
          state.signs.activeId = created.id;
          focusPreviewPageForSign(created.id);
          persistSigns();
          renderSignsStudio();
        });
      }

      if (els.signsClearBtn) {
        els.signsClearBtn.addEventListener("click", () => {
          playSound("remove");
          const prev = state.signs.items.slice();
          state.signs.items = [createBlankSign("half", "list")];
          state.signs.activeId = state.signs.items[0].id;
          state.signs.previewPage = 0;
          persistSigns();
          renderSignsStudio();
          showToast("Carteles reiniciados", "Deshacer", () => {
            state.signs.items = prev;
            state.signs.activeId = prev[0] ? prev[0].id : null;
            persistSigns();
            renderSignsStudio();
          });
        });
      }

      if (els.signsExportPdfBtn) {
        els.signsExportPdfBtn.addEventListener("click", async () => {
          if (!window.CannonSignPdf) return;
          els.signsExportPdfBtn.disabled = true;
          try {
            const res = await window.CannonSignPdf.exportSignsPdf(state.signs.items, { shareAfterSave: true });
            if (res && res.ok) {
              playSound("save");
              const pgCount = signApi().paginateSigns(state.signs.items).length;
              showToast(`Carteles PDF listo (${pgCount} ${pgCount === 1 ? "hoja" : "hojas"})`);
            } else {
              showToast((res && res.error) || "No se pudo exportar el PDF");
            }
          } catch (err) {
            showToast(String(err && err.message ? err.message : err));
          } finally {
            els.signsExportPdfBtn.disabled = false;
          }
        });
      }

      if (els.signModeSeg) {
        els.signModeSeg.querySelectorAll("[data-sign-mode]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const active = getActiveSign();
            if (!active) return;
            const nextMode = btn.dataset.signMode === "full" ? "full" : "half";
            if (active.mode === nextMode) return;
            playSound("tap");
            active.mode = nextMode;
            active.template = nextMode === "full" ? "full_pct_table" : "list";
            if (nextMode === "full" && !active.heroBadge) active.heroBadge = "50% Dcto";
            focusPreviewPageForSign(active.id);
            persistSigns();
            renderSignsStudio();
          });
        });
      }

      if (els.signLogoSeg) {
        els.signLogoSeg.querySelectorAll("[data-sign-logo]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const active = getActiveSign();
            if (!active) return;
            playSound("tap");
            active.logo = btn.dataset.signLogo || "navidad";
            persistSigns();
            renderSignContentEditor(active);
            renderSignPreview();
          });
        });
      }

      if (els.signMovePrevBtn) {
        els.signMovePrevBtn.addEventListener("click", () => {
          const idx = state.signs.items.findIndex((s) => s.id === state.signs.activeId);
          if (idx <= 0) return;
          playSound("tap");
          const tmp = state.signs.items[idx - 1];
          state.signs.items[idx - 1] = state.signs.items[idx];
          state.signs.items[idx] = tmp;
          focusPreviewPageForSign(state.signs.activeId);
          persistSigns();
          renderSignsStudio();
        });
      }

      if (els.signMoveNextBtn) {
        els.signMoveNextBtn.addEventListener("click", () => {
          const idx = state.signs.items.findIndex((s) => s.id === state.signs.activeId);
          if (idx < 0 || idx >= state.signs.items.length - 1) return;
          playSound("tap");
          const tmp = state.signs.items[idx + 1];
          state.signs.items[idx + 1] = state.signs.items[idx];
          state.signs.items[idx] = tmp;
          focusPreviewPageForSign(state.signs.activeId);
          persistSigns();
          renderSignsStudio();
        });
      }

      if (els.signDuplicateBtn) {
        els.signDuplicateBtn.addEventListener("click", () => {
          const active = getActiveSign();
          if (!active) return;
          playSound("add");
          const copy = JSON.parse(JSON.stringify(active));
          copy.id = makeSignId();
          state.signs.items.push(copy);
          state.signs.activeId = copy.id;
          focusPreviewPageForSign(copy.id);
          persistSigns();
          renderSignsStudio();
        });
      }

      if (els.signDeleteBtn) {
        els.signDeleteBtn.addEventListener("click", () => {
          const idx = state.signs.items.findIndex((s) => s.id === state.signs.activeId);
          if (idx < 0) return;
          playSound("remove");
          if (state.signs.items.length <= 1) {
            state.signs.items = [createBlankSign("half", "list")];
            state.signs.activeId = state.signs.items[0].id;
          } else {
            state.signs.items.splice(idx, 1);
            const nextIdx = Math.min(idx, state.signs.items.length - 1);
            state.signs.activeId = state.signs.items[nextIdx].id;
          }
          focusPreviewPageForSign(state.signs.activeId);
          persistSigns();
          renderSignsStudio();
        });
      }

      if (els.openSignPickerModalBtn) {
        els.openSignPickerModalBtn.addEventListener("click", () => {
          playSound("open");
          openSignPickerModal();
        });
      }

      if (els.signClearItemsBtn) {
        els.signClearItemsBtn.addEventListener("click", () => {
          const active = getActiveSign();
          if (!active) return;
          playSound("remove");
          active.rows = [];
          active.packGroups = [];
          persistSigns();
          renderSignsStudio();
        });
      }

      if (els.closeSignPickerBtn) {
        els.closeSignPickerBtn.addEventListener("click", () => closeDialog(els.signPickerDialog));
      }
      if (els.signPickerDoneBtn) {
        els.signPickerDoneBtn.addEventListener("click", () => {
          playSound("save");
          closeDialog(els.signPickerDialog);
        });
      }
      if (els.signPickerModalSearch) {
        els.signPickerModalSearch.addEventListener("input", () => {
          state.signs.search = els.signPickerModalSearch.value;
          state.signs.pickerLimit = 36;
          renderSignPickerModalBody();
        });
      }
      if (els.signPickerModalClear) {
        els.signPickerModalClear.addEventListener("click", () => {
          state.signs.search = "";
          if (els.signPickerModalSearch) els.signPickerModalSearch.value = "";
          renderSignPickerModalBody();
        });
      }
      if (els.signPickerLoadMoreBtn) {
        els.signPickerLoadMoreBtn.addEventListener("click", () => {
          state.signs.pickerLimit = (state.signs.pickerLimit || 36) + 36;
          renderSignPickerModalBody();
        });
      }

      if (els.signTitleInput) {
        els.signTitleInput.addEventListener("input", () => {
          const active = getActiveSign();
          if (!active) return;
          active.title = els.signTitleInput.value;
          persistSigns();
          renderSignPreview();
        });
      }
      if (els.signSubtitleInput) {
        els.signSubtitleInput.addEventListener("input", () => {
          const active = getActiveSign();
          if (!active) return;
          active.brandSubtitle = els.signSubtitleInput.value;
          persistSigns();
          renderSignPreview();
        });
      }
      if (els.signHeroBadgeInput) {
        els.signHeroBadgeInput.addEventListener("input", () => {
          const active = getActiveSign();
          if (!active) return;
          active.heroBadge = els.signHeroBadgeInput.value;
          persistSigns();
          renderSignPreview();
        });
      }
      if (els.signShowQrCheck) {
        els.signShowQrCheck.addEventListener("change", () => {
          const active = getActiveSign();
          if (!active) return;
          playSound("tap");
          active.showQr = els.signShowQrCheck.checked;
          persistSigns();
          renderSignPreview();
        });
      }
      if (els.signFooterInput) {
        els.signFooterInput.addEventListener("input", () => {
          const active = getActiveSign();
          if (!active) return;
          active.footerText = els.signFooterInput.value;
          persistSigns();
          renderSignPreview();
        });
      }

      if (els.signAddRowBtn) {
        els.signAddRowBtn.addEventListener("click", () => {
          const active = getActiveSign();
          if (!active) return;
          playSound("tap");
          if (active.template === "pack") {
            if (!Array.isArray(active.packGroups)) active.packGroups = [];
            if (active.packGroups.length < 2) {
              active.packGroups.push({
                title: "Producto Cannon Pack",
                tiers: [{ qtyLabel: "2   X", priceText: "$ 29.990" }],
              });
            }
          } else {
            if (!Array.isArray(active.rows)) active.rows = [];
            active.rows.push({ label: "Producto / Medida", beforeText: "$ 59.990", afterText: "$ 39.990" });
          }
          persistSigns();
          renderSignsStudio();
        });
      }

      if (els.signsPrevPageBtn) {
        els.signsPrevPageBtn.addEventListener("click", () => {
          playSound("tap");
          state.signs.previewPage = Math.max(0, state.signs.previewPage - 1);
          renderSignPreview();
        });
      }
      if (els.signsNextPageBtn) {
        els.signsNextPageBtn.addEventListener("click", () => {
          playSound("tap");
          state.signs.previewPage += 1;
          renderSignPreview();
        });
      }

      if (els.signsMobileViewSeg) {
        els.signsMobileViewSeg.querySelectorAll("[data-signs-mobile-pane]").forEach((btn) => {
          btn.addEventListener("click", () => {
            playSound("tap");
            setSignsMobilePane(btn.dataset.signsMobilePane);
          });
        });
      }

      if (els.signTogglePreviewJumpBtn) {
        els.signTogglePreviewJumpBtn.addEventListener("click", () => {
          playSound("tap");
          setSignsMobilePane("preview");
        });
      }
    }


  /* ========================================================================
     Event Wiring & Boot
     ======================================================================== */

  function init() {
    rebuildCatalogIndex();
    applyTheme(state.theme);
    applyCardSize(state.cardSize);
    applyPriceSource(state.priceSource);
    applyOfflineState();
    renderCategoryPills();
    syncCategoryButtons();
    syncCartBadges(false);
    setupGridObserver();
    initSignsState();
    renderGrid();
    renderSignsStudio();

    if (window.matchMedia) {
      const mql = window.matchMedia("(prefers-color-scheme: dark)");
      if (typeof mql.addEventListener === "function") {
        mql.addEventListener("change", () => {
          if (state.theme === "system") applyTheme("system");
        });
      }
    }

    [
      els.productDialog,
      els.cartDialog,
      els.clientModeDialog,
      els.pdfExportDialog,
      els.photoDialog,
      els.storeOfferDialog,
      els.scannerDialog,
      els.settingsDialog,
      els.signPickerDialog,
    ].forEach(setupBackdropClose);

    if (els.scannerDialog) {
      els.scannerDialog.addEventListener("close", stopScannerCamera);
    }

    // Navigation Rail
    els.brandHomeBtn.addEventListener("click", () => {
      playSound("tap");
      setActiveView("catalog");
      state.search = "";
      state.category = "all";
      state.storeOffersOnly = false;
      els.searchInput.value = "";
      els.clearSearchBtn.hidden = true;
      syncCategoryButtons();
      renderGrid();
    });

    els.navTabs.forEach((tab) => {
      tab.addEventListener("click", () => {
        playSound("tap");
        const targetView = tab.dataset.view || "catalog";
        setActiveView(targetView);
        if (targetView === "catalog") {
          state.category = "all";
          syncCategoryButtons();
          renderGrid();
        }
      });
    });

    wireSignsStudio();

    els.navCartBtn.addEventListener("click", () => {
      playSound("tap");
      openCartDrawer();
    });

    els.openSettingsBtn.addEventListener("click", () => {
      playSound("tap");
      refreshSettingsStats();
      applyOfflineState();
      openDialog(els.settingsDialog, els.settingsTitle);
    });
    els.statusPillBtn.addEventListener("click", () => {
      playSound("tap");
      refreshSettingsStats();
      applyOfflineState();
      openDialog(els.settingsDialog, els.settingsTitle);
    });

    // Search (debounced 90ms for zero input jank across 3,399 SKUs)
    els.searchInput.addEventListener("input", () => {
      state.search = els.searchInput.value;
      els.clearSearchBtn.hidden = !state.search.trim();
      clearTimeout(searchTimer);
      searchTimer = setTimeout(renderGrid, 90);
    });

    const resetAllFilters = () => {
      clearTimeout(searchTimer);
      state.search = "";
      state.category = "all";
      state.storeOffersOnly = false;
      els.searchInput.value = "";
      els.clearSearchBtn.hidden = true;
      syncCategoryButtons();
      renderGrid();
    };

    els.clearSearchBtn.addEventListener("click", () => {
      clearTimeout(searchTimer);
      state.search = "";
      els.searchInput.value = "";
      els.clearSearchBtn.hidden = true;
      renderGrid();
      els.searchInput.focus();
    });
    els.resetFiltersBtn.addEventListener("click", resetAllFilters);
    els.emptyResetBtn.addEventListener("click", resetAllFilters);

    if (els.storeOffersFilterBtn) {
      els.storeOffersFilterBtn.addEventListener("click", () => {
        playSound("tap");
        state.storeOffersOnly = !state.storeOffersOnly;
        renderGrid();
      });
    }

    if (els.cardSizeToggleBtn) {
      els.cardSizeToggleBtn.addEventListener("click", () => {
        playSound("tap");
        const idx = CARD_SIZES.indexOf(state.cardSize);
        const next = CARD_SIZES[(idx + 1) % CARD_SIZES.length];
        applyCardSize(next);
        showToast(
          next === "compact"
            ? "Tarjetas compactas · ves más productos"
            : next === "medium"
            ? "Tarjetas tamaño mediano"
            : "Tarjetas tamaño normal"
        );
      });
    }

    // Product Grid click
    els.productGrid.addEventListener("click", (e) => {
      const card = e.target.closest(".product-card[data-product-id]");
      if (!card) return;
      openProductDetail(card.dataset.productId, null, card);
    });

    // Product Detail interactions
    els.closeDetailBtn.addEventListener("click", () => {
      playSound("tap");
      closeDialog(els.productDialog);
    });
    els.detailSkuChip.addEventListener("click", () => {
      playSound("tap");
      const sku = els.detailSkuText.textContent;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(sku).catch(() => {});
      }
      showToast(`Código ${sku} copiado`);
    });

    els.detailQtyMinus.addEventListener("click", () => {
      if (state.detail.qty > 1) {
        playSound("tap");
        state.detail.qty -= 1;
        hydrateDetailModal();
      }
    });
    els.detailQtyPlus.addEventListener("click", () => {
      playSound("tap");
      state.detail.qty += 1;
      hydrateDetailModal();
    });
    els.addToCartBtn.addEventListener("click", () => {
      addToCart(state.detail.productId, state.detail.sku, state.detail.qty);
    });
    if (els.addToSignBtn) {
      els.addToSignBtn.addEventListener("click", () => {
        const product = getProductById(state.detail.productId);
        if (!product) return;
        playSound("add");
        const variant = (product.variants || []).find((v) => v.sku === state.detail.sku) || (product.variants || [])[0];
        closeDialog(els.productDialog);
        sendProductToSignsStudio(product, variant);
      });
    }

    els.detailMoreTrigger.addEventListener("click", () => {
      playSound("tap");
      const expanded = els.detailMoreTrigger.getAttribute("aria-expanded") === "true";
      setAccordionOpen(!expanded);
    });

    els.editPhotoBtn.addEventListener("click", () => openPhotoUploader(state.detail.productId));
    els.detailMissingUploadBtn.addEventListener("click", () => openPhotoUploader(state.detail.productId));
    els.detailStoreOfferBtn.addEventListener("click", () => openStoreOfferEditor(state.detail.productId));

    // Manual Disponible / Agotado toggles
    if (els.detailMarkAvailBtn && els.detailMarkOutBtn) {
      const handleAvailSet = async (outFlag) => {
        if (!state.detail.sku) return;
        playSound(outFlag ? "remove" : "save");
        setVariantAvailability(state.detail.sku, outFlag);
        hydrateDetailModal();
        renderGrid();
        refreshSettingsStats();
        showToast(outFlag ? "Marcado como agotado" : "Marcado disponible en tienda");
        await syncAvailabilityToBackend(state.detail.sku, outFlag);
      };
      els.detailMarkAvailBtn.addEventListener("click", () => handleAvailSet(false));
      els.detailMarkOutBtn.addEventListener("click", () => handleAvailSet(true));
    }
    if (els.detailSizeAllOutBtn) {
      els.detailSizeAllOutBtn.addEventListener("click", async () => {
        const product = getProductById(state.detail.productId);
        const variant = product && product.variants.find((v) => v.sku === state.detail.sku);
        if (!product || !variant) return;
        const targets = product.variants.filter((v) => v.size === variant.size);
        const allCurrentlyOut = targets.every((v) => isVariantOutOfStock(v));
        const nextOut = !allCurrentlyOut;
        playSound(nextOut ? "remove" : "save");
        targets.forEach((v) => setVariantAvailability(v.sku, nextOut));
        hydrateDetailModal();
        renderGrid();
        refreshSettingsStats();
        showToast(
          nextOut
            ? `${variant.size} marcado agotado en todos los colores`
            : `${variant.size} habilitado en todos los colores`
        );
        await syncSizeAvailabilityToBackend(product.id, variant.size, nextOut);
      });
    }

    // Cart, Client mode & PDF Export
    els.closeCartBtn.addEventListener("click", () => closeDialog(els.cartDialog));
    els.clearCartBtn.addEventListener("click", handleSafeClearCart);
    els.openClientModeBtn.addEventListener("click", openClientMode);
    if (els.openPdfExportBtn) {
      els.openPdfExportBtn.addEventListener("click", openPdfExportDialog);
    }
    if (els.clientExportPdfBtn) {
      els.clientExportPdfBtn.addEventListener("click", openPdfExportDialog);
    }
    els.closeClientModeBtn.addEventListener("click", () => closeDialog(els.clientModeDialog));
    if (els.closePdfExportBtn) {
      els.closePdfExportBtn.addEventListener("click", () => closeDialog(els.pdfExportDialog));
    }
    if (els.cancelPdfExportBtn) {
      els.cancelPdfExportBtn.addEventListener("click", () => closeDialog(els.pdfExportDialog));
    }
    if (els.pdfClearSellerBtn) {
      els.pdfClearSellerBtn.addEventListener("click", () => {
        playSound("tap");
        if (els.pdfSellerNameInput) els.pdfSellerNameInput.value = "";
        if (els.pdfSellerPhoneInput) els.pdfSellerPhoneInput.value = "";
        try {
          localStorage.removeItem(STORAGE_KEYS.sellerName);
          localStorage.removeItem(STORAGE_KEYS.sellerPhone);
        } catch {}
      });
    }
    if (els.pdfSaveOnlyBtn) {
      els.pdfSaveOnlyBtn.addEventListener("click", () => executePdfExport(false));
    }
    if (els.pdfShareBtn) {
      els.pdfShareBtn.addEventListener("click", () => executePdfExport(true));
    }

    // Photo Uploader
    els.closePhotoBtn.addEventListener("click", () => closeDialog(els.photoDialog));
    els.cancelPhotoBtn.addEventListener("click", () => closeDialog(els.photoDialog));
    els.photoFileInput.addEventListener("change", async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        state.pendingPhotoFile = file;
        const compressed = await compressImageFile(file);
        state.pendingPhotoUrl = compressed;
        els.photoUrlInput.value = "";
        updatePhotoPreview(compressed);
      } catch {
        showToast("No se pudo procesar esa imagen");
      }
    });
    els.photoUrlInput.addEventListener("input", () => {
      const val = els.photoUrlInput.value.trim();
      state.pendingPhotoFile = null;
      state.pendingPhotoUrl = val || null;
      updatePhotoPreview(state.pendingPhotoUrl);
    });
    els.savePhotoBtn.addEventListener("click", async () => {
      if (!state.photoTargetProductId || !state.pendingPhotoUrl) {
        showToast("Elige una imagen o pega un enlace primero");
        return;
      }
      const pid = state.photoTargetProductId;
      const localUrl = state.pendingPhotoUrl;
      const rawFile = state.pendingPhotoFile;
      playSound("save");
      state.customPhotos[pid] = localUrl;
      writeJson(STORAGE_KEYS.photos, state.customPhotos);
      closeDialog(els.photoDialog);
      renderGrid();
      if (els.productDialog.open && state.detail.productId === pid) {
        state.detail.imgIndex = 0;
        hydrateDetailModal();
      }
      showToast("Foto guardada");
      const remoteUrl = await syncPhotoToBackend(pid, rawFile, localUrl);
      if (remoteUrl) {
        state.customPhotos[pid] = remoteUrl;
        writeJson(STORAGE_KEYS.photos, state.customPhotos);
        renderGrid();
        if (els.productDialog.open && state.detail.productId === pid) {
          state.detail.imgIndex = 0;
          hydrateDetailModal();
        }
      }
      applyOfflineState();
    });
    els.resetPhotoBtn.addEventListener("click", async () => {
      if (!state.photoTargetProductId) return;
      const pid = state.photoTargetProductId;
      playSound("remove");
      delete state.customPhotos[pid];
      writeJson(STORAGE_KEYS.photos, state.customPhotos);
      closeDialog(els.photoDialog);
      renderGrid();
      if (els.productDialog.open && state.detail.productId === pid) {
        state.detail.imgIndex = 0;
        hydrateDetailModal();
      }
      showToast("Foto original restaurada");
      await syncPhotoToBackend(pid, null, null);
    });

    // Store Offer Editor
    els.closeStoreOfferBtn.addEventListener("click", () => closeDialog(els.storeOfferDialog));
    els.cancelStoreOfferBtn.addEventListener("click", () => closeDialog(els.storeOfferDialog));
    els.offerProductSelect.addEventListener("change", () => {
      state.offerTargetProductId = els.offerProductSelect.value;
      syncStoreOfferForm();
    });
    els.quickPctBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const pct = Number(btn.dataset.pct || 0);
        const p = getProductById(state.offerTargetProductId);
        if (!p) return;
        const v =
          (state.detail.productId === p.id && p.variants.find((x) => x.sku === state.detail.sku)) ||
          getCardSummary(p).bestVariant ||
          p.variants[0];
        const pvp = v.pvp || v.promoPrice || 0;
        const computed = Math.max(990, floorClp10(pvp * (1 - pct / 100)));
        els.offerPriceInput.value = String(computed);
        els.quickPctBtns.forEach((b) => b.classList.toggle("is-active", b === btn));
      });
    });
    els.saveStoreOfferBtn.addEventListener("click", async () => {
      const pid = state.offerTargetProductId;
      const customPrice = Math.round(Number(els.offerPriceInput.value) || 0);
      if (!pid || customPrice <= 0) {
        showToast("Ingresa un precio válido para la oferta");
        return;
      }
      playSound("save");
      const note = els.offerNoteInput.value.trim() || "Oferta exclusiva tienda";
      const offerObj = { price: customPrice, note };
      state.storeOfferOverrides[pid] = offerObj;
      writeJson(STORAGE_KEYS.storeOffers, state.storeOfferOverrides);
      closeDialog(els.storeOfferDialog);
      renderGrid();
      syncCartBadges(false);
      if (els.productDialog.open && state.detail.productId === pid) {
        hydrateDetailModal();
      }
      showToast("Oferta de tienda guardada");
      await syncStoreOfferToBackend(pid, offerObj);
    });
    els.deleteStoreOfferBtn.addEventListener("click", async () => {
      const pid = state.offerTargetProductId;
      if (!pid) return;
      playSound("remove");
      state.storeOfferOverrides[pid] = null;
      writeJson(STORAGE_KEYS.storeOffers, state.storeOfferOverrides);
      closeDialog(els.storeOfferDialog);
      renderGrid();
      syncCartBadges(false);
      if (els.productDialog.open && state.detail.productId === pid) {
        hydrateDetailModal();
      }
      showToast("Oferta de tienda quitada");
      await syncStoreOfferToBackend(pid, null);
    });

    // Scanner
    els.openScannerBtn.addEventListener("click", () => {
      playSound("tap");
      openScanner();
    });
    els.closeScannerBtn.addEventListener("click", () => closeDialog(els.scannerDialog));
    if (els.scannerRetryBtn) {
      els.scannerRetryBtn.addEventListener("click", () => {
        playSound("tap");
        startScannerCamera();
      });
    }
    if (els.scannerTorchBtn) {
      els.scannerTorchBtn.addEventListener("click", async () => {
        if (!scannerState.track) return;
        const nextTorch = !scannerState.torchOn;
        try {
          await scannerState.track.applyConstraints({ advanced: [{ torch: nextTorch }] });
          scannerState.torchOn = nextTorch;
          els.scannerTorchBtn.setAttribute("aria-pressed", String(nextTorch));
          playSound("tap");
        } catch {
          showToast("Linterna no compatible en este lente");
        }
      });
    }
    els.demoScanBtns.forEach((btn) => {
      btn.addEventListener("click", () => triggerScanLookup(btn.dataset.scanSku));
    });
    els.scannerManualForm.addEventListener("submit", (e) => {
      e.preventDefault();
      if (els.scannerSkuInput.value.trim()) {
        triggerScanLookup(els.scannerSkuInput.value);
      }
    });

    // Settings
    els.closeSettingsBtn.addEventListener("click", () => closeDialog(els.settingsDialog));
    els.offlineSwitch.addEventListener("click", () => {
      playSound("tap");
      state.offline = !state.offline;
      writeJson(STORAGE_KEYS.offline, state.offline);
      applyOfflineState();
      showToast(state.offline ? "Modo sin internet activado" : "Conexión restaurada");
      if (!state.offline) bootstrapFromBackend();
    });
    if (els.soundSwitch && window.CannonSound) {
      els.soundSwitch.addEventListener("click", () => {
        const next = !window.CannonSound.isEnabled();
        window.CannonSound.setEnabled(next);
        applyOfflineState();
        showToast(next ? "Sonidos táctiles activados" : "Sonidos desactivados");
      });
    }
    if (els.syncWebBtn) {
      els.syncWebBtn.addEventListener("click", syncWebCatalog);
    }
    els.priceSourceSegBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        playSound("tap");
        applyPriceSource(btn.dataset.priceSource);
        renderGrid();
        syncCartBadges(false);
        if (els.productDialog.open) hydrateDetailModal();
      });
    });
    els.cardSizeSegBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        playSound("tap");
        applyCardSize(btn.dataset.cardSize);
      });
    });
    if (els.saveServerUrlBtn && els.serverUrlInput && window.CannonSync) {
      els.saveServerUrlBtn.addEventListener("click", () => {
        playSound("save");
        const cleanUrl = window.CannonSync.setServerUrl(els.serverUrlInput.value);
        els.serverUrlInput.value = cleanUrl;
        state.catalogEtag = null;
        applyOfflineState();
        showToast(cleanUrl ? "Servidor compartido guardado" : "Modo autónomo local activado");
        bootstrapFromBackend(true);
      });
    }
    els.themeSegBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        playSound("tap");
        applyTheme(btn.dataset.themeVal);
      });
    });
    els.frameSegBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        playSound("tap");
        applyFrameMode(btn.dataset.frameVal);
      });
    });
    els.resetDemoDataBtn.addEventListener("click", () => {
      playSound("remove");
      state.customPhotos = {};
      state.storeOfferOverrides = {};
      state.outOfStock = {};
      state.cart = [];
      state.storeOffersOnly = false;
      localStorage.removeItem(STORAGE_KEYS.photos);
      localStorage.removeItem(STORAGE_KEYS.storeOffers);
      localStorage.removeItem(STORAGE_KEYS.outOfStock);
      localStorage.removeItem(STORAGE_KEYS.cart);
      if (window.CannonSync && typeof window.CannonSync.clearCatalogCache === "function") {
        window.CannonSync.clearCatalogCache();
      }
      if (window.CANNON_CATALOG) {
        CATALOG = window.CANNON_CATALOG;
        rebuildCatalogIndex();
      }
      syncCartBadges(false);
      renderGrid();
      refreshSettingsStats();
      showToast("Datos locales restablecidos");
    });

    window.__cannonHandleBack = () => {
      const openDialogs = [
        els.signPickerDialog,
        els.pdfExportDialog,
        els.photoDialog,
        els.storeOfferDialog,
        els.scannerDialog,
        els.settingsDialog,
        els.clientModeDialog,
        els.cartDialog,
        els.productDialog,
      ];
      for (const dlg of openDialogs) {
        if (dlg && dlg.open) {
          closeDialog(dlg);
          return true;
        }
      }
      if (state.activeView === "signs") {
        setActiveView("catalog");
        return true;
      }
      return false;
    };
    window.addEventListener("online", () => {
      if (!state.offline && canTalkToBackend()) bootstrapFromBackend();
    });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && !state.offline && navigator.onLine && canTalkToBackend()) {
        bootstrapFromBackend();
      }
    });
    setInterval(() => {
      if (!document.hidden && !state.offline && navigator.onLine && canTalkToBackend()) {
        bootstrapFromBackend();
      }
    }, 90000);
    window.CannonReloadCatalog = () => bootstrapFromBackend(true);
    bootstrapFromBackend();
  }

  init();
})();
