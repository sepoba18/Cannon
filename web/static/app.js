(function () {
  "use strict";

  const STORAGE_KEYS = {
    theme: "cannon-theme",
    textScale: "cannon-text-scale",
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
    lastWebSyncAt: "cannon-last-web-sync-at",
    lastWebSyncStatus: "cannon-last-web-sync-status",
    lastWebSyncError: "cannon-last-web-sync-error",
    lastWebSyncCount: "cannon-last-web-sync-count",
    storeStockUpdatedAt: "cannon-store-stock-updated-at",
  };

  const GRID_PAGE_SIZE = 36;
  const CARD_SIZES = ["normal", "medium", "compact"];
  const CARD_SIZE_LABELS = {
    normal: "Grande",
    medium: "Media",
    compact: "Compacta",
  };

  function getTenantRuntime() {
    return window.TenantRuntime || null;
  }

  function getTenantCfg() {
    const rt = getTenantRuntime();
    return rt && typeof rt.get === "function" ? rt.get() : null;
  }

  function getTenantBranding() {
    const cfg = getTenantCfg();
    return (cfg && cfg.branding) || {};
  }

  function getTenantSigns() {
    const cfg = getTenantCfg();
    return (cfg && cfg.signs) || {};
  }

  function isExternalWebEnabled() {
    const rt = getTenantRuntime();
    return rt && typeof rt.isExternalWebEnabled === "function" ? rt.isExternalWebEnabled() : true;
  }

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
    zoomOn: false,
    zoomMin: 1,
    zoomTarget: 1,
    detector: null,
    nativeChecked: false,
    wasmReady: false,
    wasmInitPromise: null,
    canvas: null,
    timer: null,
    paused: false,
    session: 0,
    tickCount: 0,
    lastUnknownCode: "",
    lastUnknownAt: 0,
    unknownStreak: 0,
  };

  const state = {
    category: "all",
    inStockOnly: false,
    storeOffersOnly: false,
    search: "",
    sortBy: "default",
    priceSource: localStorage.getItem(STORAGE_KEYS.priceSource) || "store", // 'store' (Navidad) | 'web'
    cardSize: CARD_SIZES.includes(localStorage.getItem(STORAGE_KEYS.cardSize))
      ? localStorage.getItem(STORAGE_KEYS.cardSize)
      : "normal",
    textScale: localStorage.getItem(STORAGE_KEYS.textScale) === "large" ? "large" : "normal",
    offline: readJson(STORAGE_KEYS.offline, false),
    backendOnline: false,
    catalogEtag: null,
    refreshingBackend: false,
    lastSyncAt: localStorage.getItem(STORAGE_KEYS.lastSyncAt) || null,
    lastWebSyncAt: localStorage.getItem(STORAGE_KEYS.lastWebSyncAt) || null,
    lastWebSyncStatus: localStorage.getItem(STORAGE_KEYS.lastWebSyncStatus) || "idle",
    lastWebSyncError: localStorage.getItem(STORAGE_KEYS.lastWebSyncError) || "",
    lastWebSyncCount: Number(localStorage.getItem(STORAGE_KEYS.lastWebSyncCount) || 0),
    storeStockUpdatedAt: localStorage.getItem(STORAGE_KEYS.storeStockUpdatedAt) || "",
    syncing: false,
    theme: localStorage.getItem(STORAGE_KEYS.theme) || "light",
    frame: "full", // 'full' | 'landscape' | 'portrait'
    customPhotos: readJson(STORAGE_KEYS.photos, {}),
    storeOfferOverrides: readJson(STORAGE_KEYS.storeOffers, {}),
    outOfStock: readInitialOutOfStock(),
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
      visualEditMode: false,
      selectedEl: "title",
      selectedSubpart: "all",
      separateLabelMode: false,
      packSubpart: "price",
      customHeaders: readJson("cannon-custom-headers", []),
      customHeadersLoaded: false,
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
    mobileSettingsBtn: document.getElementById("mobileSettingsBtn"),
    signsMobileSettingsBtn: document.getElementById("signsMobileSettingsBtn"),
    webPriceModeBanner: document.getElementById("webPriceModeBanner"),
    restoreNavidadPricesBtn: document.getElementById("restoreNavidadPricesBtn"),
    catalogWorkspace: document.getElementById("catalogWorkspace"),
    signsWorkspace: document.getElementById("signsWorkspace"),
    statusPillBtn: document.getElementById("statusPillBtn"),
    statusText: document.getElementById("statusText"),
    statusSyncSpinIcon: document.getElementById("statusSyncSpinIcon"),
    desktopSyncCard: document.getElementById("desktopSyncCard"),
    pcSyncDot: document.getElementById("pcSyncDot"),
    pcSyncTitle: document.getElementById("pcSyncTitle"),
    pcSyncSub: document.getElementById("pcSyncSub"),
    pcThemeToggleBtn: document.getElementById("pcThemeToggleBtn"),
    pcThemeIconMoon: document.getElementById("pcThemeIconMoon"),
    pcThemeIconSun: document.getElementById("pcThemeIconSun"),
    pcThemeToggleLabel: document.getElementById("pcThemeToggleLabel"),
    searchInput: document.getElementById("searchInput"),
    clearSearchBtn: document.getElementById("clearSearchBtn"),
    openScannerBtn: document.getElementById("openScannerBtn"),
    categoryBar: document.getElementById("categoryBar"),
    categoryScroll: document.getElementById("categoryScroll"),
    categoryIndicator: document.getElementById("categoryIndicator"),
    inStockOnlyFilterBtn: document.getElementById("inStockOnlyFilterBtn"),
    storeOffersFilterBtn: document.getElementById("storeOffersFilterBtn"),
    cardSizeToggleBtn: document.getElementById("cardSizeToggleBtn"),
    cardSizeLabel: document.getElementById("cardSizeLabel"),
    catalogSortSelect: document.getElementById("catalogSortSelect"),
    resultCount: document.getElementById("resultCount"),
    resetFiltersBtn: document.getElementById("resetFiltersBtn"),
    gridScrollRegion: document.getElementById("gridScrollRegion"),
    productGrid: document.getElementById("productGrid"),
    gridLoadMoreSentinel: document.getElementById("gridLoadMoreSentinel"),
    emptyState: document.getElementById("emptyState"),
    emptyResetBtn: document.getElementById("emptyResetBtn"),

    // Detail dialog
    productDialog: document.getElementById("productDialog"),
    detailLayout: document.querySelector("#productDialog .detail-layout"),
    detailInfoCol: document.getElementById("detailInfoCol"),
    detailScrollBody: document.getElementById("detailScrollBody"),
    closeDetailBtn: document.getElementById("closeDetailBtn"),
    detailMainImg: document.getElementById("detailMainImg"),
    detailMissingPhoto: document.getElementById("detailMissingPhoto"),
    detailMissingUploadBtn: document.getElementById("detailMissingUploadBtn"),
    detailPhotoBadge: document.getElementById("detailPhotoBadge"),
    editPhotoBtn: document.getElementById("editPhotoBtn"),
    editPhotoBtnLabel: document.getElementById("editPhotoBtnLabel"),
    detailGalleryStrip: document.getElementById("detailGalleryStrip"),
    detailQuickSpecs: document.getElementById("detailQuickSpecs"),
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
    detailWebCheckCard: document.getElementById("detailWebCheckCard"),
    detailWebCheckSub: document.getElementById("detailWebCheckSub"),
    detailWebCheckBtn: document.getElementById("detailWebCheckBtn"),
    detailWebCheckResult: document.getElementById("detailWebCheckResult"),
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
    cartClearBar: document.getElementById("cartClearBar"),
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
    scannerReticle: document.querySelector("#scannerViewfinder .scanner-reticle"),
    scannerVideo: document.getElementById("scannerVideo"),
    scannerZoomBtn: document.getElementById("scannerZoomBtn"),
    scannerZoomLabel: document.getElementById("scannerZoomLabel"),
    scannerTorchBtn: document.getElementById("scannerTorchBtn"),
    scannerFeedback: document.getElementById("scannerFeedback"),
    scannerManualError: document.getElementById("scannerManualError"),
    scannerWebLookupBox: document.getElementById("scannerWebLookupBox"),
    scannerWebLookupBtn: document.getElementById("scannerWebLookupBtn"),
    scannerWebLookupResult: document.getElementById("scannerWebLookupResult"),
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
    textScaleSegBtns: Array.from(document.querySelectorAll(".seg3-btn[data-text-scale]")),
    serverUrlInput: document.getElementById("serverUrlInput"),
    multiDeviceDetails: document.getElementById("multiDeviceDetails"),
    advancedToolsDetails: document.getElementById("advancedToolsDetails"),
    saveServerUrlBtn: document.getElementById("saveServerUrlBtn"),
    themeSegBtns: Array.from(document.querySelectorAll(".seg3-btn[data-theme-val]")),
    frameSegBtns: Array.from(document.querySelectorAll(".seg3-btn[data-frame-val]")),
    settingsLocalStats: document.getElementById("settingsLocalStats"),
    resetDemoDataBtn: document.getElementById("resetDemoDataBtn"),

    toastStack: document.getElementById("toastStack"),

    // Print Signs Studio (Carteles)
    signsSheetSummary: document.getElementById("signsSheetSummary"),
    signsSyncChip: document.getElementById("signsSyncChip"),
    signsActiveBanner: document.getElementById("signsActiveBanner"),
    signsClearBtn: document.getElementById("signsClearBtn"),
    signsMobileAddBtn: document.getElementById("signsMobileAddBtn"),
    signsExportPdfBtn: document.getElementById("signsExportPdfBtn"),
    signsPrintBtn: document.getElementById("signsPrintBtn"),
    signsEditorCol: document.querySelector("#signsWorkspace .signs-editor-col"),
    signsEditorScroll: document.getElementById("signsEditorScroll"),
    signsTabStrip: document.getElementById("signsTabStrip"),
    signsPagesCount: document.getElementById("signsPagesCount"),
    signsSidebarSheets: document.getElementById("signsSidebarSheets"),
    signsSidebarAddBtn: document.getElementById("signsSidebarAddBtn"),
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
    signAdvCloseBtn: document.getElementById("signAdvCloseBtn"),
    signAdvPreviewBtn: document.getElementById("signAdvPreviewBtn"),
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
    signCustomHeaderPanel: document.getElementById("signCustomHeaderPanel"),
    signHeaderFileInput: document.getElementById("signHeaderFileInput"),
    signCustomHeaderGallery: document.getElementById("signCustomHeaderGallery"),
    signTextHeaderPanel: document.getElementById("signTextHeaderPanel"),
    signHeaderLine1Input: document.getElementById("signHeaderLine1Input"),
    signHeaderLine2Input: document.getElementById("signHeaderLine2Input"),
    signLaunchVisualEditBtn: document.getElementById("signLaunchVisualEditBtn"),
    signsVisualEditBtn: document.getElementById("signsVisualEditBtn"),
    signsDesignToolbar: document.getElementById("signsDesignToolbar"),
    signElSelect: document.getElementById("signElSelect"),
    signFontSelect: document.getElementById("signFontSelect"),
    signElSubparts: document.getElementById("signElSubparts"),
    signSizeGroup: document.getElementById("signSizeGroup"),
    signSizeLabel: document.getElementById("signSizeLabel"),
    signSizeMinusBtn: document.getElementById("signSizeMinusBtn"),
    signSizeInput: document.getElementById("signSizeInput"),
    signSizePlusBtn: document.getElementById("signSizePlusBtn"),
    signSizePreset: document.getElementById("signSizePreset"),
    signBoldBtn: document.getElementById("signBoldBtn"),
    signCurrToggleBtn: document.getElementById("signCurrToggleBtn"),
    signCurrencyPanel: document.getElementById("signCurrencyPanel"),
    signCurrModeSeg: document.getElementById("signCurrModeSeg"),
    signCurrMinusBtn: document.getElementById("signCurrMinusBtn"),
    signCurrScaleInput: document.getElementById("signCurrScaleInput"),
    signCurrPlusBtn: document.getElementById("signCurrPlusBtn"),
    signCurrBoldBtn: document.getElementById("signCurrBoldBtn"),
    signCenterXBtn: document.getElementById("signCenterXBtn"),
    signResetElBtn: document.getElementById("signResetElBtn"),
    signResetAllStyleBtn: document.getElementById("signResetAllStyleBtn"),
    signTitleFieldGroup: document.getElementById("signTitleFieldGroup"),
    signTitleInput: document.getElementById("signTitleInput"),
    signSubtitleFieldGroup: document.getElementById("signSubtitleFieldGroup"),
    signSubtitleInput: document.getElementById("signSubtitleInput"),
    signHeroBadgeFieldGroup: document.getElementById("signHeroBadgeFieldGroup"),
    signHeroBadgeInput: document.getElementById("signHeroBadgeInput"),
    signRowsHeading: document.getElementById("signRowsHeading"),
    signAddRowBtn: document.getElementById("signAddRowBtn"),
    signBulkPctBar: document.getElementById("signBulkPctBar"),
    signBulkPctInput: document.getElementById("signBulkPctInput"),
    signBulkPctApplyBtn: document.getElementById("signBulkPctApplyBtn"),
    signBulkPctResetBtn: document.getElementById("signBulkPctResetBtn"),
    signRowsList: document.getElementById("signRowsList"),
    signOptionsGroup: document.getElementById("signOptionsGroup"),
    signShowQrLabel: document.getElementById("signShowQrLabel"),
    signShowQrCheck: document.getElementById("signShowQrCheck"),
    signFooterFieldGroup: document.getElementById("signFooterFieldGroup"),
    signFooterInput: document.getElementById("signFooterInput"),
    signsPrevPageBtn: document.getElementById("signsPrevPageBtn"),
    signsPageIndicator: document.getElementById("signsPageIndicator"),
    signsNextPageBtn: document.getElementById("signsNextPageBtn"),
    signsExpandPreviewBtn: document.getElementById("signsExpandPreviewBtn"),
    signsPreviewExportBtn: document.getElementById("signsPreviewExportBtn"),
    signsPreviewPrintBtn: document.getElementById("signsPreviewPrintBtn"),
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
          const noZeroSku = (compactSku || skuUpper).replace(/^0+/, "");
          if (noZeroSku && !SKU_MAP.has(noZeroSku)) {
            SKU_MAP.set(noZeroSku, { product: p, variant: v });
          }
        }
        variantChunks.push(`${v.sku || ""} ${v.color || ""} ${v.size || ""}`);
      }
      p._nameAndCatText = normalizeText(`${p.name} ${catLabel}`);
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

  function getVariantStoreStock(variant) {
    if (!variant || variant.storeStock === null || variant.storeStock === undefined) return null;
    const n = Number(variant.storeStock);
    if (!Number.isFinite(n)) return null;
    return Math.max(0, Math.round(n));
  }

  function formatShortStockDate(isoStr) {
    const m = String(isoStr || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}-${m[2]}` : "";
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

  function buildDefaultOutOfStockMap(catalogObj) {
    const out = {};
    for (const p of (catalogObj && catalogObj.products) || []) {
      for (const v of p.variants || []) {
        if (v && v.isOutOfStock && v.sku) {
          out[String(v.sku).trim().toUpperCase()] = true;
        }
      }
    }
    return out;
  }

  function readInitialOutOfStock() {
    try {
      if (localStorage.getItem(STORAGE_KEYS.outOfStock) !== null) {
        return readJson(STORAGE_KEYS.outOfStock, {});
      }
    } catch {}
    return buildDefaultOutOfStockMap(CATALOG);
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
    const compact = raw.replace(/[^A-Z0-9]/g, "");
    const noZeroRaw = raw.replace(/^0+/, "");
    const noZeroCompact = compact.replace(/^0+/, "");
    return (
      SKU_MAP.get(raw) ||
      (compact ? SKU_MAP.get(compact) : null) ||
      (noZeroRaw ? SKU_MAP.get(noZeroRaw) : null) ||
      (noZeroCompact ? SKU_MAP.get(noZeroCompact) : null) ||
      null
    );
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
    return resolvePhotoUrl((variant && variant.image) || product.image || null);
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
    let totalStoreStock = 0;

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
      if (!vOut) {
        const sQty = getVariantStoreStock(v);
        if (sQty && sQty > 0) totalStoreStock += sQty;
      }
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
    if (!avail.allOut && totalStoreStock > 0) {
      specLine = `${specLine} · ~${totalStoreStock} u.`;
    }

    let badge = null;
    if (anyStoreOffer) {
      badge = {
        text: bestPricing.pctOff >= 5 ? `Tienda -${bestPricing.pctOff}%` : "Tienda",
        cls: "is-store",
      };
    } else if (bestPricing.pctOff >= 5) {
      badge = { text: `-${bestPricing.pctOff}%`, cls: "is-promo" };
    } else if (anyPack) {
      badge = { text: "Packs", cls: "is-pack" };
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

    const effectiveDark = isEffectiveDark(pref);
    if (window.CannonSync && typeof window.CannonSync.notifyNativeTheme === "function") {
      window.CannonSync.notifyNativeTheme(effectiveDark);
    }
    if (els.pcThemeIconMoon) els.pcThemeIconMoon.toggleAttribute("hidden", effectiveDark);
    if (els.pcThemeIconSun) els.pcThemeIconSun.toggleAttribute("hidden", !effectiveDark);
    if (els.pcThemeToggleLabel) {
      els.pcThemeToggleLabel.textContent = effectiveDark ? "Modo claro" : "Modo oscuro";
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
    if (els.cardSizeLabel) {
      const label = CARD_SIZE_LABELS[valid] || "Grande";
      els.cardSizeLabel.textContent = window.innerWidth <= 440 ? label : `Vista: ${label}`;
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
    if (els.webPriceModeBanner) {
      els.webPriceModeBanner.hidden = valid !== "web";
    }
  }

  function applyTextScale(scale) {
    const valid = scale === "large" ? "large" : "normal";
    state.textScale = valid;
    try {
      localStorage.setItem(STORAGE_KEYS.textScale, valid);
    } catch {}
    document.documentElement.dataset.textScale = valid;
    if (els.textScaleSegBtns) {
      els.textScaleSegBtns.forEach((btn) => {
        const active = btn.dataset.textScale === valid;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-checked", String(active));
      });
    }
  }

  function formatLastSyncHuman(isoStr) {
    if (!isoStr) return "";
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return "";
    const diffMs = Date.now() - d.getTime();
    if (diffMs >= 0 && diffMs < 60000) return "ahora";
    if (diffMs >= 0 && diffMs < 3600000) {
      const mins = Math.max(1, Math.round(diffMs / 60000));
      return `hace ${mins} min`;
    }
    const now = new Date();
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    if (sameDay) return `${hh}:${mm}`;
    const dd = String(d.getDate()).padStart(2, "0");
    const mo = String(d.getMonth() + 1).padStart(2, "0");
    return `${dd}/${mo} ${hh}:${mm}`;
  }

  function formatCatalogBaseDate() {
    const raw = (CATALOG.meta && (CATALOG.meta.navidadDate || CATALOG.meta.generatedAt)) || "";
    const d = raw ? new Date(raw) : null;
    if (d && !Number.isNaN(d.getTime())) {
      const months = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
      return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
    }
    return "17 dic 2026";
  }

  function formatPricesUpdatedHuman(isoStr, mode) {
    if (!isoStr) return "";
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return "";
    const diffMs = Date.now() - d.getTime();
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    if (diffMs >= 0 && diffMs < 120000) {
      return mode === "short" ? "Recién" : "recién";
    }
    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startYesterday = new Date(startToday.getTime() - 86400000);
    const startTarget = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    if (startTarget.getTime() === startToday.getTime()) {
      return mode === "short" ? `hoy ${hh}:${mm}` : `hoy a las ${hh}:${mm}`;
    }
    if (startTarget.getTime() === startYesterday.getTime()) {
      return mode === "short" ? `ayer ${hh}:${mm}` : `ayer a las ${hh}:${mm}`;
    }
    const dd = String(d.getDate()).padStart(2, "0");
    const mo = String(d.getMonth() + 1).padStart(2, "0");
    return mode === "short" ? `${dd}/${mo} ${hh}:${mm}` : `el ${dd}/${mo} a las ${hh}:${mm}`;
  }

  function isWebSyncStale(isoStr, statusStr) {
    if (statusStr === "error") return true;
    if (!isoStr) return false;
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return false;
    return Date.now() - d.getTime() > 36 * 3600 * 1000;
  }

  function applyOfflineState() {
    const syncMode = window.CannonSync ? window.CannonSync.getMode() : "local";
    const pendingCount =
      window.CannonSync && typeof window.CannonSync.getPendingCount === "function"
        ? window.CannonSync.getPendingCount()
        : 0;
    const isSyncing = Boolean(state.refreshingBackend || state.syncing);
    const refSyncIso = state.lastWebSyncAt || state.lastSyncAt;
    const syncWhen = formatPricesUpdatedHuman(refSyncIso, "full");
    const syncShort = formatPricesUpdatedHuman(refSyncIso, "short");
    const isSyncWarn = !state.offline && !isSyncing && state.backendOnline && isWebSyncStale(refSyncIso, state.lastWebSyncStatus);
    const baseDate = formatCatalogBaseDate();
    const campaignTag = state.priceSource === "web" ? "Web Cannon" : "Navidad";
    const pendingSuffix = pendingCount
      ? ` · ${pendingCount} ${pendingCount === 1 ? "cambio pendiente" : "cambios pendientes"}`
      : "";
    const isOfflineState = state.offline || (!state.backendOnline && syncMode === "server");
    const isLocalMode = !isOfflineState && !isSyncing && !state.backendOnline;

    els.statusPillBtn.classList.toggle("is-offline", isOfflineState);
    els.statusPillBtn.classList.toggle("is-local", isLocalMode);
    els.statusPillBtn.classList.toggle("is-syncing", isSyncing);
    els.statusPillBtn.classList.toggle("is-warning", isSyncWarn);

    let shortPillText = `${campaignTag} · ${baseDate}`;
    let pcTitle = `${campaignTag} · En tienda`;
    let pcSub = `${baseDate} · Listo sin internet`;

    if (state.offline) {
      shortPillText = `Sin internet · ${syncShort ? `Precios ${syncShort}` : baseDate}${pendingSuffix}`;
      pcTitle = "Sin conexión a internet";
      pcSub = syncWhen ? `Precios actualizados ${syncWhen}${pendingSuffix}` : `Lista ${campaignTag}: ${baseDate}${pendingSuffix}`;
    } else if (isSyncing) {
      shortPillText = state.syncing ? "Actualizando precios..." : "Revisando cambios...";
      pcTitle = state.syncing ? "Actualizando precios..." : "Revisando cambios...";
      pcSub = state.syncing ? "Consultando cannonhome.cl" : "Poniendo al día el equipo";
    } else if (state.backendOnline) {
      if (state.lastWebSyncStatus === "error") {
        shortPillText = syncShort ? `Precios ${syncShort} · revisar` : `Revisar actualización`;
        pcTitle = "No se pudo actualizar la web";
        pcSub = syncWhen ? `Última vez: ${syncWhen}` : "Toca para reintentar";
      } else {
        shortPillText = syncShort ? `Precios ${syncShort}${pendingSuffix}` : `${campaignTag} · Al día${pendingSuffix}`;
        pcTitle = pendingCount ? `${pendingCount} cambios por subir` : `Precios al día · ${campaignTag}`;
        pcSub = syncWhen ? `Actualizados ${syncWhen}` : `Se revisan solos cada mañana`;
      }
    } else if (syncMode === "native") {
      shortPillText = syncShort ? `Precios ${syncShort}` : `${campaignTag} · ${baseDate}`;
      pcTitle = `${campaignTag} · Listo en tablet`;
      pcSub = syncWhen ? `Actualizados ${syncWhen}` : `${baseDate} · Listo sin internet`;
    } else if (syncMode === "server") {
      shortPillText = syncShort ? `Precios ${syncShort}${pendingSuffix}` : `${campaignTag} · ${baseDate}${pendingSuffix}`;
      pcTitle = "Reconectando...";
      pcSub = syncWhen ? `Actualizados ${syncWhen}${pendingSuffix}` : `Lista en equipo · ${baseDate}`;
    }

    els.statusText.textContent = shortPillText;
    if (els.signsSyncChip) {
      els.signsSyncChip.classList.toggle("is-warning", isSyncWarn);
      els.signsSyncChip.textContent = state.offline
        ? `Sin internet · ${syncShort || baseDate}`
        : syncWhen
        ? `Precios actualizados ${syncWhen}`
        : `${campaignTag} · ${baseDate}`;
    }
    if (els.desktopSyncCard) {
      els.desktopSyncCard.classList.toggle("is-syncing", isSyncing);
      els.desktopSyncCard.classList.toggle("is-local", isLocalMode);
      els.desktopSyncCard.classList.toggle("is-offline", isOfflineState);
      els.desktopSyncCard.classList.toggle("is-warning", isSyncWarn);
      if (els.pcSyncTitle) els.pcSyncTitle.textContent = pcTitle;
      if (els.pcSyncSub) els.pcSyncSub.textContent = pcSub;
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
      els.syncWebBtn.disabled = state.offline || state.syncing;
      if (state.syncing) {
        els.syncWebBtn.textContent = "Actualizando...";
        els.syncStatusText.textContent = "Revisando precios en cannonhome.cl (tarda ~15 segundos)...";
      } else if (state.offline) {
        els.syncWebBtn.textContent = "Actualizar precios";
        els.syncStatusText.textContent = syncWhen
          ? `Sin internet · Precios actualizados ${syncWhen}`
          : `Sin internet · Lista base: ${campaignTag} ${baseDate}`;
      } else if (syncMode === "native") {
        els.syncWebBtn.textContent = "Actualizar precios";
        els.syncStatusText.textContent = syncWhen
          ? `Precios actualizados ${syncWhen}`
          : `Lista base ${campaignTag} (${baseDate}) · Listo para actualizar`;
      } else if (!canSync) {
        els.syncWebBtn.textContent = "Actualizar precios";
        els.syncStatusText.textContent = `Precios de tienda (${campaignTag} · ${baseDate}) · Listo sin internet`;
      } else if (state.lastWebSyncStatus === "error") {
        els.syncWebBtn.textContent = "Reintentar";
        els.syncStatusText.textContent = syncWhen
          ? `No se pudo revisar hoy · Última vez: ${syncWhen}`
          : "No se pudo conectar con cannonhome.cl · Intenta nuevamente";
      } else {
        els.syncWebBtn.textContent = "Actualizar precios";
        els.syncStatusText.textContent = syncWhen
          ? `Precios actualizados ${syncWhen} · Se revisan solos cada mañana (08:30)${pendingSuffix}`
          : `Conectado · Se revisan solos cada mañana (08:30)${pendingSuffix}`;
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

    const filtered = (CATALOG.products || []).filter((p) => {
      if (state.category !== "all" && p.category !== state.category) return false;

      if (state.inStockOnly && getProductAvailability(p).allOut) return false;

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

    const nameMatchTier = (p) => {
      if (!terms.length) return 0;
      return terms.every((t) => (p._nameAndCatText || "").includes(t)) ? 0 : 1;
    };

    if ((state.sortBy && state.sortBy !== "default") || terms.length) {
      filtered.sort((a, b) => {
        if (terms.length) {
          const ta = nameMatchTier(a);
          const tb = nameMatchTier(b);
          if (ta !== tb) return ta - tb;
        }
        if (state.sortBy && state.sortBy !== "default") {
          const pa = getCardSummary(a).bestPricing;
          const pb = getCardSummary(b).bestPricing;
          if (state.sortBy === "price_asc") return pa.activeUnit - pb.activeUnit;
          if (state.sortBy === "price_desc") return pb.activeUnit - pa.activeUnit;
          if (state.sortBy === "discount_desc") return pb.pctOff - pa.pctOff || pa.activeUnit - pb.activeUnit;
        }
        return 0;
      });
    }

    return filtered;
  }

  function createProductCard(p, globalIdx, animIdx) {
    const sum = getCardSummary(p);
    const photoUrl = getProductPhoto(p, null) || getProductPhoto(p, sum.bestVariant);
    const pr = sum.bestPricing;

    const card = document.createElement("article");
    card.className = `product-card ${sum.allOut ? "is-all-out" : ""}`;
    card.dataset.productId = p.id;
    card.tabIndex = 0;
    card.setAttribute("role", "button");
    card.setAttribute("aria-label", `${p.name} · ${formatClp(pr.activeUnit)}`);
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

    const quickRow = document.createElement("div");
    quickRow.className = "card-quick-actions";
    const quickSignBtn = document.createElement("button");
    quickSignBtn.type = "button";
    quickSignBtn.className = "card-quick-btn";
    quickSignBtn.dataset.quickAction = "sign";
    quickSignBtn.title = "Crear cartel de precio";
    quickSignBtn.textContent = "Cartel";
    const quickCartBtn = document.createElement("button");
    quickCartBtn.type = "button";
    quickCartBtn.className = "card-quick-btn is-primary-quick";
    quickCartBtn.dataset.quickAction = "cart";
    quickCartBtn.title = "Agregar rápido al carrito";
    quickCartBtn.textContent = "+ Carrito";
    quickRow.append(quickSignBtn, quickCartBtn);
    media.appendChild(quickRow);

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

    if (sum.badge) {
      const inlineBadge = document.createElement("span");
      inlineBadge.className = `card-inline-badge ${sum.badge.cls}`;
      inlineBadge.textContent = sum.badge.text;
      priceRow.appendChild(inlineBadge);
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
      state.inStockOnly ||
      state.storeOffersOnly ||
      (state.sortBy && state.sortBy !== "default");

    if (els.inStockOnlyFilterBtn) {
      els.inStockOnlyFilterBtn.setAttribute("aria-pressed", String(state.inStockOnly));
    }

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

    const resetDetailScroll = () => {
      if (els.detailLayout) els.detailLayout.scrollTop = 0;
      if (els.detailInfoCol) els.detailInfoCol.scrollTop = 0;
      if (els.detailScrollBody) els.detailScrollBody.scrollTop = 0;
    };

    if (canVT) {
      sourceImg.style.viewTransitionName = "product-hero";
      const transition = document.startViewTransition(() => {
        sourceImg.style.viewTransitionName = "";
        els.detailMainImg.style.viewTransitionName = "product-hero";
        openDialog(els.productDialog, els.detailTitle);
        resetDetailScroll();
      });
      transition.finished.finally(() => {
        sourceImg.style.viewTransitionName = "";
        els.detailMainImg.style.viewTransitionName = "";
        resetDetailScroll();
      });
    } else {
      openDialog(els.productDialog, els.detailTitle);
      resetDetailScroll();
      requestAnimationFrame(resetDetailScroll);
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
      const localPrimary = resolvePhotoUrl(variant.image || (variant.gallery && variant.gallery[0]) || product.image || null);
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
      els.detailPvpOld.innerHTML = `Normal <s class="price-strike">${escapeHtml(formatClp(comparePvp))}</s>`;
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
    if (isOut) {
      els.detailStockRow.className = "availability-status is-empty";
      els.detailStockText.textContent = hasManyVariants && variantMeta
        ? `Agotado · ${variantMeta}`
        : "Agotado en tienda";
    } else {
      const storeQty = getVariantStoreStock(variant);
      if (storeQty !== null && storeQty > 0) {
        const isLow = storeQty <= 2;
        const dateTag = formatShortStockDate(state.storeStockUpdatedAt);
        const refPart = `~${storeQty} u. ref.${dateTag ? ` (${dateTag})` : ""}`;
        els.detailStockRow.className = `availability-status ${isLow ? "is-low" : ""}`;
        els.detailStockText.textContent = hasManyVariants && variantMeta
          ? `${isLow ? "Últimas u." : "Disponible"} · ${refPart} · ${variantMeta}`
          : `${isLow ? "Últimas unidades" : "Disponible"} · ${refPart}`;
      } else {
        els.detailStockRow.className = "availability-status";
        els.detailStockText.textContent = hasManyVariants && variantMeta
          ? `Disponible · ${variantMeta}`
          : "Disponible en tienda";
      }
    }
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
      const lowestPackUnit = Math.min(...variant.packTiers.map((t) => Number(t.unit || singleUnitPromo)));
      const maxSavePerUnit = Math.max(0, Math.round(singleUnitPromo - lowestPackUnit));
      els.detailPackSavingsNote.textContent =
        extraSaved > 0
          ? `Ahorras ${formatClp(extraSaved)} vs 1×`
          : maxSavePerUnit > 0
          ? `Ahorra hasta ${formatClp(maxSavePerUnit)} c/u en pack`
          : "Opciones por pack";
      els.detailPackGrid.innerHTML = "";
      variant.packTiers.forEach((tier) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `pack-tier-btn ${state.detail.qty === tier.qty ? "is-active" : ""}`;
        const subLine =
          tier.qty === 1 && variant.pvp > tier.total
            ? `Normal <s class="price-strike">${escapeHtml(formatClp(variant.pvp))}</s>`
            : `${escapeHtml(formatClp(tier.unit))} c/u`;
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

    function resolveDynamicSpecValue(label, rawVal, curVariant) {
      const k = normalizeText(label);
      if (k === "medida" || k === "medidas" || k === "tamano" || k === "tamanos" || k === "dimension" || k === "dimensiones") {
        const sz = String((curVariant && curVariant.size) || "").trim();
        if (sz && normalizeText(sz) !== "unico" && normalizeText(sz) !== "estandar") {
          return sz;
        }
      }
      if (k === "color") {
        const col = String((curVariant && curVariant.color) || "").trim();
        if (col && normalizeText(col) !== "unico") {
          return col;
        }
      }
      return rawVal;
    }

    els.detailQtyValue.textContent = String(state.detail.qty);
    els.addToCartBtn.classList.toggle("is-out-warning", isOut);
    const rootFontPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const isMobileTight = window.innerWidth <= 520 || rootFontPx >= 18;
    if (isOut) {
      els.addToCartLabel.textContent =
        state.detail.qty > 1
          ? `Cotizar (${state.detail.qty}) · ${formatClp(linePricing.total)}`
          : `Cotizar igual · ${formatClp(linePricing.activeUnit)}`;
    } else {
      els.addToCartLabel.textContent = isMobileTight
        ? state.detail.qty > 1
          ? `Agregar (${state.detail.qty}) · ${formatClp(linePricing.total)}`
          : `Agregar · ${formatClp(linePricing.activeUnit)}`
        : state.detail.qty > 1
        ? `Agregar al carrito (${state.detail.qty}) · ${formatClp(linePricing.total)}`
        : `Agregar al carrito · ${formatClp(linePricing.activeUnit)}`;
    }

    const BED_SHEET_FIT = {
      "1 plaza": { mattress: "90 × 190 o 200 cm", pillowcases: "1 funda de 52 × 76 cm" },
      "1.5 plazas": { mattress: "105 × 190 o 200 cm", pillowcases: "1 funda de 52 × 76 cm" },
      "2 plazas": { mattress: "150 × 190 o 200 cm", pillowcases: "2 fundas de 52 × 76 cm" },
      king: { mattress: "180 × 200 cm", pillowcases: "2 fundas de 52 × 91 cm" },
      "super king": { mattress: "200 × 200 cm", pillowcases: "2 fundas de 52 × 91 cm" },
    };

    function normalizeBedSizeKey(rawSize) {
      const n = normalizeText(rawSize).replace(/½/g, ".5").replace(/,/g, ".").replace(/\s+/g, " ").trim();
      if (!n) return "";
      if (n === "1 plaza" || n === "1.0 plaza" || n === "1.0 plazas" || n === "1" || n === "1.0") return "1 plaza";
      if (n === "1.5 plazas" || n === "1.5" || n.startsWith("1.5 plaza")) return "1.5 plazas";
      if (n === "2 plazas" || n === "2.0 plaza" || n === "2.0 plazas" || n === "2" || n === "2.0") return "2 plazas";
      if (n === "2.5 plaza" || n === "2.5 plazas" || n === "2.5" || n === "king") return "king";
      if (n === "3 plazas" || n === "3.0 plaza" || n === "3.0 plazas" || n === "3" || n === "3.0" || n === "super king" || n === "superking") return "super king";
      return n;
    }

    function isSingleSizeSheetSpec(label) {
      const k = normalizeText(label);
      return (
        k === "sabana superior" ||
        k === "sabana encimera" ||
        k === "sabana bajera" ||
        k === "fundas de almohada" ||
        k === "funda de almohada"
      );
    }

    function adaptSummaryForVariant(summaryText, curSpecs, curVariant, bedFit) {
      let out = String(summaryText || "").trim();
      if (!out) return "";
      const vSize = String((curVariant && curVariant.size) || "").trim();
      if (vSize && /^\d{2,3}\s*[x×]\s*\d{2,3}\s*cm$/i.test(vSize)) {
        out = out.replace(/\b\d{2,3}\s*[x×]\s*\d{2,3}\s*cm\b/gi, vSize);
      }
      if (bedFit && vSize) {
        out = out.replace(/\b(1[.,]5\s*plazas?|1\s*plaza|2\s*plazas?|s[uú]per\s*king|king)\b/gi, vSize);
        out = out.replace(/\b\d+\s+fundas?\s+de\s+almohada\s+de\s+\d+\s*[×x]\s*\d+\s*cm/gi, `${bedFit.pillowcases} de almohada`);
      }
      const fundaSpec = (curSpecs || []).find((s) => s && normalizeText(s.label) === "funda" && /\d{3,4}\s*hilos/i.test(s.value || ""));
      if (fundaSpec) {
        const fm = String(fundaSpec.value).match(/(\d{3,4})\s*hilos/i);
        const sm = out.match(/cubierta\s+de\s+(\d{3,4})\s*hilos/i);
        if (fm && sm && fm[1] !== sm[1]) {
          out = out.replace(new RegExp(`cubierta\\s+de\\s+${sm[1]}\\s*hilos`, "i"), `cubierta de ${fm[1]} hilos`);
        }
      }
      return out;
    }

    const desc = product.description || {};
    const rawSpecs = Array.isArray(desc.specs) ? desc.specs.filter((sp) => sp && sp.label && sp.value) : [];
    const variantSizeKey = normalizeBedSizeKey(variant && variant.size);
    const bedFit = variantSizeKey ? BED_SHEET_FIT[variantSizeKey] || null : null;
    const isSingleSizeSheetProduct = rawSpecs.some((sp) => isSingleSizeSheetSpec(sp.label));
    const isMultiSizeSpecTable = rawSpecs.some((sp) => Boolean(BED_SHEET_FIT[normalizeBedSizeKey(sp.label)]));

    let resolvedSpecs = [];
    if (isSingleSizeSheetProduct && bedFit && variant && variant.size) {
      const otherSpecs = rawSpecs
        .filter((sp) => !isSingleSizeSheetSpec(sp.label) && normalizeText(sp.label) !== "medida")
        .map((sp) => ({
          label: sp.label,
          value: resolveDynamicSpecValue(sp.label, sp.value, variant),
          isActive: false,
        }));
      resolvedSpecs = [
        { label: "Medida", value: variant.size, isActive: true },
        { label: "Para colchón", value: bedFit.mattress, isActive: false },
        { label: "Fundas de almohada", value: bedFit.pillowcases, isActive: false },
        ...otherSpecs,
      ];
    } else if (rawSpecs.length) {
      resolvedSpecs = rawSpecs.map((sp) => {
        const rowSizeKey = normalizeBedSizeKey(sp.label);
        const matchesActive = isMultiSizeSpecTable && variantSizeKey && rowSizeKey === variantSizeKey;
        return {
          label: sp.label,
          value: resolveDynamicSpecValue(sp.label, sp.value, variant),
          isActive: matchesActive,
        };
      });
    }

    if (els.detailQuickSpecs) {
      const quickItems = [];
      if (isMultiSizeSpecTable && resolvedSpecs.length) {
        const activeRow = resolvedSpecs.find((sp) => sp.isActive);
        if (activeRow) quickItems.push({ k: activeRow.label, v: activeRow.value });
        for (const sp of resolvedSpecs) {
          if (quickItems.length >= 3) break;
          if (!sp.isActive && normalizeText(sp.label) !== "plaza") {
            quickItems.push({ k: sp.label, v: sp.value });
          }
        }
      } else if (resolvedSpecs.length) {
        for (const sp of resolvedSpecs.slice(0, 3)) {
          quickItems.push({ k: sp.label, v: sp.value });
        }
      } else if (Array.isArray(desc.highlights) && desc.highlights.length) {
        for (const h of desc.highlights.slice(0, 3)) {
          const ci = h.indexOf(":");
          if (ci > 1 && ci < 28) {
            const kLbl = h.slice(0, ci).trim();
            quickItems.push({ k: kLbl, v: resolveDynamicSpecValue(kLbl, h.slice(ci + 1).trim(), variant) });
          }
        }
      }
      if (!quickItems.length) {
        if (product.brand) quickItems.push({ k: "Marca", v: product.brand });
        if (variant.size) quickItems.push({ k: "Medida actual", v: variant.size });
        if (variant.sku) quickItems.push({ k: "Código", v: variant.sku });
      }
      if (quickItems.length) {
        els.detailQuickSpecs.innerHTML =
          `<div class="detail-quick-specs-title">Ficha rápida</div>` +
          quickItems
            .slice(0, 3)
            .map(
              (it) =>
                `<div class="detail-quick-specs-row"><strong>${escapeHtml(it.k)}:</strong><span>${escapeHtml(it.v)}</span></div>`
            )
            .join("");
        els.detailQuickSpecs.hidden = false;
      } else {
        els.detailQuickSpecs.hidden = true;
      }
    }
    els.detailDescSummary.textContent = adaptSummaryForVariant(desc.summary || "", resolvedSpecs, variant, bedFit);
    els.detailDescHighlights.innerHTML = "";
    if (desc.highlights && desc.highlights.length) {
      els.detailDescHighlights.hidden = false;
      desc.highlights.forEach((h) => {
        const li = document.createElement("li");
        const colonIdx = h.indexOf(":");
        if (colonIdx > 1 && colonIdx < 36) {
          const lblText = h.slice(0, colonIdx).trim();
          const strong = document.createElement("strong");
          strong.textContent = lblText + ": ";
          const dynVal = resolveDynamicSpecValue(lblText, h.slice(colonIdx + 1).trim(), variant);
          li.append(strong, document.createTextNode(dynVal));
        } else {
          li.textContent = h;
        }
        els.detailDescHighlights.appendChild(li);
      });
    } else {
      els.detailDescHighlights.hidden = true;
    }

    els.detailDescSpecs.innerHTML = "";
    if (resolvedSpecs.length) {
      resolvedSpecs.forEach((sp) => {
        const row = document.createElement("div");
        row.className = `desc-spec-row ${sp.isActive ? "is-active-spec" : ""}`;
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

    renderDetailWebCheck(product, variant, linePricing);
  }

  /* ========================================================================
     Live Web Lookup (cannonhome.cl) inside Detail Modal & Scanner
     ======================================================================== */

  const webCheckCache = new Map();
  let detailWebCheckSeq = 0;
  let scannerWebLookupSku = "";

  function isSafeWebUrl(url) {
    return typeof url === "string" && /^https?:\/\//i.test(url.trim());
  }

  function formatCheckedTime(ts) {
    try {
      const d = new Date(ts || Date.now());
      return d.toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit" });
    } catch {
      return "";
    }
  }

  function renderWebCheckResultHtml(entry, compareStorePrice, fallbackQuery, activeSkuUpper) {
    if (!entry) return "";
    if (entry.status === "loading") {
      return `<div class="web-check-match-meta">Consultando precio y stock en vivo en cannonhome.cl...</div>`;
    }
    if (entry.status === "error") {
      return `<div class="web-check-error">${escapeHtml(entry.errorMsg || "No se pudo consultar cannonhome.cl.")}</div>`;
    }
    if (entry.status === "empty" || !entry.item) {
      const searchUrl = `https://cannonhome.cl/catalogsearch/result/?q=${encodeURIComponent(fallbackQuery || "")}`;
      return (
        `<div class="web-check-match-meta">No encontrado en cannonhome.cl con «${escapeHtml(fallbackQuery || "")}».</div>` +
        `<a class="web-check-link" href="${escapeHtml(searchUrl)}" target="_blank" rel="noopener noreferrer">Buscar manualmente en cannonhome.cl ↗</a>`
      );
    }

    const item = entry.item;
    const webOffer = Math.round(Number(item.precio_oferta) || Number(item.precio_normal) || 0);
    const webNormal = Math.round(Number(item.precio_normal) || 0);
    const webPct = Math.round(Number(item.descuento) || 0);
    const inStock = Boolean(item.stock);
    const stockCls = inStock ? "is-in-stock" : "is-out-stock";
    const stockTxt = inStock ? "Disponible en web" : "Agotado en web";

    let priceRow = `<div class="web-check-price-row"><span class="web-check-price">${escapeHtml(formatClp(webOffer))}</span>`;
    if (webNormal > webOffer && webOffer > 0) {
      priceRow += `<span class="web-check-old">${escapeHtml(formatClp(webNormal))}</span>`;
    }
    if (webPct > 0 && webNormal > webOffer) {
      priceRow += `<span class="web-check-pct">-${webPct}%</span>`;
    }
    priceRow += `<span class="web-check-stock ${stockCls}">${stockTxt}</span></div>`;

    let diffHtml = "";
    const storeUnit = Math.round(Number(compareStorePrice) || 0);
    if (storeUnit > 0 && webOffer > 0) {
      const diff = storeUnit - webOffer;
      if (Math.abs(diff) < 10) {
        diffHtml = `<div class="web-check-diff is-equal">Mismo precio que en tienda</div>`;
      } else if (diff > 0) {
        diffHtml = `<div class="web-check-diff is-cheaper-web">Web ${escapeHtml(formatClp(diff))} más barato que tienda</div>`;
      } else {
        diffHtml = `<div class="web-check-diff is-cheaper-store">Tienda ${escapeHtml(formatClp(Math.abs(diff)))} más barato que web</div>`;
      }
    }

    const itemSkuUpper = String(item.sku || "").trim().toUpperCase();
    const isExact = item.encontrado_por === "sku" || (activeSkuUpper && itemSkuUpper === activeSkuUpper);
    const matchLabel = isExact ? "Coincidencia exacta" : "Por nombre";
    const metaParts = [item.nombre || "", itemSkuUpper ? `SKU ${itemSkuUpper}` : "", matchLabel].filter(Boolean);
    const metaHtml = `<div class="web-check-match-meta">${escapeHtml(metaParts.join(" · "))}</div>`;

    const linkHtml = isSafeWebUrl(item.url)
      ? `<a class="web-check-link" href="${escapeHtml(item.url.trim())}" target="_blank" rel="noopener noreferrer">Ver en cannonhome.cl ↗</a>`
      : "";

    return priceRow + diffHtml + metaHtml + linkHtml;
  }

  function renderDetailWebCheck(product, variant, linePricing) {
    if (!els.detailWebCheckCard || !els.detailWebCheckBtn || !els.detailWebCheckResult) return;
    if (!product || !variant) {
      els.detailWebCheckCard.hidden = true;
      return;
    }
    els.detailWebCheckCard.hidden = false;
    const skuKey = String(variant.sku || "").trim().toUpperCase();
    const entry = skuKey ? webCheckCache.get(skuKey) : null;
    const storeUnit = linePricing ? linePricing.activeUnit : 0;

    if (!entry) {
      els.detailWebCheckBtn.disabled = false;
      els.detailWebCheckBtn.textContent = "Consultar web";
      if (els.detailWebCheckSub) {
        els.detailWebCheckSub.textContent = "Precio y disponibilidad web en vivo";
      }
      els.detailWebCheckResult.hidden = true;
      els.detailWebCheckResult.innerHTML = "";
      return;
    }

    if (entry.status === "loading") {
      els.detailWebCheckBtn.disabled = true;
      els.detailWebCheckBtn.textContent = "Consultando...";
      if (els.detailWebCheckSub) {
        els.detailWebCheckSub.textContent = `Buscando ${skuKey || product.name}...`;
      }
      els.detailWebCheckResult.hidden = false;
      els.detailWebCheckResult.innerHTML = renderWebCheckResultHtml(entry, storeUnit, skuKey || product.name, skuKey);
      return;
    }

    els.detailWebCheckBtn.disabled = false;
    els.detailWebCheckBtn.textContent = entry.status === "error" ? "Reintentar" : "Actualizar";
    if (els.detailWebCheckSub) {
      const timeStr = formatCheckedTime(entry.checkedAt);
      els.detailWebCheckSub.textContent =
        entry.status === "ok" && timeStr
          ? `Revisado hoy a las ${timeStr}`
          : entry.status === "empty"
          ? "Sin coincidencia directa en web"
          : "Precio y disponibilidad web en vivo";
    }
    els.detailWebCheckResult.hidden = false;
    els.detailWebCheckResult.innerHTML = renderWebCheckResultHtml(entry, storeUnit, skuKey || product.name, skuKey);
  }

  async function runDetailWebCheck() {
    if (!isExternalWebEnabled()) return;
    const product = getProductById(state.detail.productId);
    if (!product) return;
    const variant =
      product.variants.find((v) => v.sku === state.detail.sku) || product.variants[0];
    if (!variant) return;
    const skuKey = String(variant.sku || "").trim().toUpperCase();
    const linePricing = computeLinePricing(product, variant, state.detail.qty);

    if (state.offline || !window.CannonSync || typeof window.CannonSync.queryCannonWebLive !== "function") {
      webCheckCache.set(skuKey, {
        status: "error",
        errorMsg: "Modo sin conexión activo. Desactívalo en Ajustes para consultar cannonhome.cl.",
        checkedAt: Date.now(),
      });
      renderDetailWebCheck(product, variant, linePricing);
      return;
    }

    const reqSeq = (detailWebCheckSeq += 1);
    webCheckCache.set(skuKey, { status: "loading", checkedAt: Date.now() });
    renderDetailWebCheck(product, variant, linePricing);

    try {
      const data = await window.CannonSync.queryCannonWebLive({
        sku: variant.sku,
        nombre: product.name,
        plaza: variant.size,
        forzar: true,
      });
      const item = data && Array.isArray(data.resultados) && data.resultados.length ? data.resultados[0] : null;
      if (item && Number(item.precio_oferta) > 0) {
        variant.webPrice = Math.round(Number(item.precio_oferta));
      }
      webCheckCache.set(skuKey, {
        status: item ? "ok" : "empty",
        item,
        checkedAt: Date.now(),
      });
    } catch (err) {
      webCheckCache.set(skuKey, {
        status: "error",
        errorMsg: (err && err.message) || "No se pudo consultar cannonhome.cl.",
        checkedAt: Date.now(),
      });
    }

    if (reqSeq !== detailWebCheckSeq) return;
    const curProduct = getProductById(state.detail.productId);
    if (!curProduct) return;
    const curVariant = curProduct.variants.find((v) => v.sku === state.detail.sku);
    if (!curVariant || String(curVariant.sku || "").trim().toUpperCase() !== skuKey) return;
    renderDetailWebCheck(curProduct, curVariant, computeLinePricing(curProduct, curVariant, state.detail.qty));
  }

  function showScannerWebLookup(code) {
    const clean = String(code || "").trim();
    scannerWebLookupSku = clean;
    if (!els.scannerWebLookupBox || !els.scannerWebLookupBtn || !els.scannerWebLookupResult) return;
    if (!clean) {
      els.scannerWebLookupBox.hidden = true;
      els.scannerWebLookupResult.hidden = true;
      els.scannerWebLookupResult.innerHTML = "";
      return;
    }
    els.scannerWebLookupBox.hidden = false;
    els.scannerWebLookupBtn.disabled = false;
    els.scannerWebLookupBtn.textContent = `Consultar «${clean}» en cannonhome.cl`;
    els.scannerWebLookupResult.hidden = true;
    els.scannerWebLookupResult.innerHTML = "";
  }

  async function runScannerWebLookup() {
    if (!isExternalWebEnabled()) return;
    const code = String(scannerWebLookupSku || (els.scannerSkuInput && els.scannerSkuInput.value) || "").trim();
    if (!code || !els.scannerWebLookupBtn || !els.scannerWebLookupResult) return;
    scannerState.paused = true;
    els.scannerWebLookupBtn.disabled = true;
    els.scannerWebLookupBtn.textContent = "Consultando...";
    els.scannerWebLookupResult.hidden = false;
    els.scannerWebLookupResult.innerHTML = renderWebCheckResultHtml({ status: "loading" }, 0, code, code.toUpperCase());

    if (state.offline || !window.CannonSync || typeof window.CannonSync.queryCannonWebLive !== "function") {
      els.scannerWebLookupResult.innerHTML = renderWebCheckResultHtml(
        { status: "error", errorMsg: "Modo sin conexión activo. Desactívalo para consultar cannonhome.cl." },
        0,
        code,
        code.toUpperCase()
      );
      els.scannerWebLookupBtn.disabled = false;
      els.scannerWebLookupBtn.textContent = `Consultar «${code}» en cannonhome.cl`;
      return;
    }

    try {
      const data = await window.CannonSync.queryCannonWebLive({ sku: code, forzar: true });
      const item = data && Array.isArray(data.resultados) && data.resultados.length ? data.resultados[0] : null;
      els.scannerWebLookupResult.innerHTML = renderWebCheckResultHtml(
        { status: item ? "ok" : "empty", item, checkedAt: Date.now() },
        0,
        code,
        code.toUpperCase()
      );
      els.scannerWebLookupBtn.textContent = `Actualizar «${code}» en cannonhome.cl`;
    } catch (err) {
      els.scannerWebLookupResult.innerHTML = renderWebCheckResultHtml(
        { status: "error", errorMsg: (err && err.message) || "No se pudo consultar cannonhome.cl." },
        0,
        code,
        code.toUpperCase()
      );
      els.scannerWebLookupBtn.textContent = `Reintentar «${code}» en cannonhome.cl`;
    } finally {
      els.scannerWebLookupBtn.disabled = false;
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
    if (els.cartClearBar && els.cartClearBar.parentNode === els.cartItemsList) {
      els.cartClearBar.remove();
    }
    els.cartItemsList.innerHTML = "";

    if (!sum.lines.length) {
      els.cartEmptyState.hidden = false;
      els.cartFooter.hidden = true;
      if (els.cartClearBar) els.cartClearBar.hidden = true;
      els.clearCartBtn.hidden = true;
      els.cartSubtitle.textContent = "Listo para cotizar en sala";
      return;
    }

    els.cartEmptyState.hidden = true;
    els.cartFooter.hidden = false;
    if (els.cartClearBar) els.cartClearBar.hidden = false;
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

    if (sum.lines.length <= 2) {
      const moreCard = document.createElement("div");
      moreCard.className = "cart-continue-card";
      moreCard.innerHTML = `
        <div class="cart-continue-copy">
          <strong>¿Quieres cotizar otro producto?</strong>
          <span>Puedes seguir viendo el catálogo o escanear otro código.</span>
        </div>
        <div class="cart-continue-actions">
          <button type="button" class="btn-tonal-sm" data-cart-continue="catalog">+ Seguir agregando</button>
          <button type="button" class="btn-tonal-sm" data-cart-continue="scan">Escanear código</button>
        </div>`;
      const addMoreBtn = moreCard.querySelector('[data-cart-continue="catalog"]');
      if (addMoreBtn) {
        addMoreBtn.addEventListener("click", () => {
          playSound("tap");
          closeDialog(els.cartDialog);
        });
      }
      const scanMoreBtn = moreCard.querySelector('[data-cart-continue="scan"]');
      if (scanMoreBtn) {
        scanMoreBtn.addEventListener("click", () => {
          playSound("tap");
          closeDialog(els.cartDialog);
          openScanner();
        });
      }
      els.cartItemsList.appendChild(moreCard);
    }

    if (els.cartClearBar) {
      els.cartClearBar.hidden = false;
      els.cartItemsList.appendChild(els.cartClearBar);
    }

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

    const branchShort = getTenantBranding().branchShort || "Florida Center";
    if (els.pdfExportSubtitle) {
      els.pdfExportSubtitle.textContent = `Local ${branchShort} · ${dt.dateDisplay}${dt.timeDisplay ? " · " + dt.timeDisplay : ""}`;
    }
    if (els.pdfSummaryMeta) {
      els.pdfSummaryMeta.textContent = `${branchShort} · ${dt.dateDisplay} · ${sum.totalCount} ${sum.totalCount === 1 ? "unidad" : "unidades"}`;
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
      const branch = getTenantBranding().branch || "Mall Florida Center";
      els.offerProductSubtitle.textContent = p
        ? p.name
        : `Aplica un precio especial solo en ${branch}`;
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
     Live Camera Barcode Scanner (ZXing-C++ WASM + Native BarcodeDetector)
     ======================================================================== */

  const SCAN_FORMATS_ZXING = [
    "Code128",
    "Code39",
    "Code93",
    "EAN13",
    "EAN8",
    "UPCA",
    "UPCE",
    "ITF",
    "Codabar",
    "QRCode",
    "DataMatrix",
  ];

  const SCAN_FORMATS_NATIVE = [
    "code_128",
    "code_39",
    "code_93",
    "ean_13",
    "ean_8",
    "upc_a",
    "upc_e",
    "itf",
    "codabar",
    "qr_code",
    "data_matrix",
  ];

  function stopScannerCamera() {
    scannerState.session += 1;
    if (scannerState.timer) {
      clearTimeout(scannerState.timer);
      scannerState.timer = null;
    }
    if (scannerState.track && scannerState.torchOn) {
      try {
        scannerState.track.applyConstraints({ advanced: [{ torch: false }] }).catch(() => {});
      } catch {}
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
    scannerState.zoomOn = false;
    scannerState.zoomMin = 1;
    scannerState.zoomTarget = 1;
    scannerState.paused = false;
    scannerState.tickCount = 0;
    scannerState.lastUnknownCode = "";
    scannerState.lastUnknownAt = 0;
    scannerState.unknownStreak = 0;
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
    if (els.scannerZoomBtn) {
      els.scannerZoomBtn.hidden = true;
      els.scannerZoomBtn.setAttribute("aria-pressed", "false");
    }
    if (els.scannerZoomLabel) {
      els.scannerZoomLabel.textContent = "Zoom 1×";
    }
  }

  function ensureZxingWasm() {
    if (scannerState.wasmReady) return Promise.resolve(true);
    if (!window.ZXingWASM || typeof window.ZXingWASM.readBarcodes !== "function") {
      return Promise.resolve(false);
    }
    if (!scannerState.wasmInitPromise) {
      scannerState.wasmInitPromise = (async () => {
        try {
          if (typeof window.ZXingWASM.prepareZXingModule === "function") {
            await window.ZXingWASM.prepareZXingModule({
              overrides: {
                locateFile: (path, prefix) =>
                  path.endsWith(".wasm")
                    ? "/static/vendor/zxing/zxing_reader.wasm"
                    : prefix + path,
              },
              equalityFn: Object.is,
              fireImmediately: true,
            });
          } else if (typeof window.ZXingWASM.setZXingModuleOverrides === "function") {
            window.ZXingWASM.setZXingModuleOverrides({
              locateFile: (path, prefix) =>
                path.endsWith(".wasm")
                  ? "/static/vendor/zxing/zxing_reader.wasm"
                  : prefix + path,
            });
          }
          scannerState.wasmReady = true;
          return true;
        } catch {
          scannerState.wasmInitPromise = null;
          return false;
        }
      })();
    }
    return scannerState.wasmInitPromise;
  }

  async function ensureNativeDetector() {
    if (scannerState.nativeChecked) return scannerState.detector;
    scannerState.nativeChecked = true;
    if (!("BarcodeDetector" in window)) return null;
    try {
      let formats = SCAN_FORMATS_NATIVE;
      if (typeof window.BarcodeDetector.getSupportedFormats === "function") {
        const supported = await window.BarcodeDetector.getSupportedFormats();
        if (Array.isArray(supported) && supported.length) {
          const filtered = SCAN_FORMATS_NATIVE.filter((f) => supported.includes(f));
          if (filtered.length) formats = filtered;
        }
      }
      scannerState.detector = new window.BarcodeDetector({ formats });
    } catch {
      scannerState.detector = null;
    }
    return scannerState.detector;
  }

  function captureScanFrame(video, fullVisible) {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!vw || !vh) return null;

    const elW = video.clientWidth || vw;
    const elH = video.clientHeight || vh;

    // Exact mapping for CSS object-fit: cover
    const coverScale = Math.max(elW / vw, elH / vh);
    const dispW = vw * coverScale;
    const dispH = vh * coverScale;
    const offsetX = (dispW - elW) / 2;
    const offsetY = (dispH - elH) / 2;

    let sx = Math.max(0, offsetX / coverScale);
    let sy = Math.max(0, offsetY / coverScale);
    let sw = Math.min(vw - sx, elW / coverScale);
    let sh = Math.min(vh - sy, elH / coverScale);

    if (!fullVisible && els.scannerReticle) {
      const vRect = video.getBoundingClientRect();
      const rRect = els.scannerReticle.getBoundingClientRect();
      if (vRect.width > 0 && vRect.height > 0 && rRect.width > 0 && rRect.height > 0) {
        const padX = rRect.width * 0.18;
        const padY = rRect.height * 0.35;
        const rx = Math.max(0, rRect.left - vRect.left - padX);
        const ry = Math.max(0, rRect.top - vRect.top - padY);
        const rr = Math.min(vRect.width, rRect.right - vRect.left + padX);
        const rb = Math.min(vRect.height, rRect.bottom - vRect.top + padY);

        const mappedX = (rx + offsetX) / coverScale;
        const mappedY = (ry + offsetY) / coverScale;
        const mappedW = (rr - rx) / coverScale;
        const mappedH = (rb - ry) / coverScale;

        if (mappedW >= 40 && mappedH >= 30) {
          sx = Math.max(0, Math.min(vw - 1, mappedX));
          sy = Math.max(0, Math.min(vh - 1, mappedY));
          sw = Math.max(1, Math.min(vw - sx, mappedW));
          sh = Math.max(1, Math.min(vh - sy, mappedH));
        }
      }
    }

    const maxSide = fullVisible ? 1080 : 1280;
    const longest = Math.max(sw, sh);
    const outScale = longest > maxSide ? maxSide / longest : 1;
    const dw = Math.max(1, Math.round(sw * outScale));
    const dh = Math.max(1, Math.round(sh * outScale));

    if (!scannerState.canvas) {
      scannerState.canvas = document.createElement("canvas");
    }
    const canvas = scannerState.canvas;
    if (canvas.width !== dw || canvas.height !== dh) {
      canvas.width = dw;
      canvas.height = dh;
    }
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, dw, dh);
    return { canvas, ctx, width: dw, height: dh };
  }

  function scheduleNextScanTick(sessionId, engines, delayMs) {
    if (scannerState.session !== sessionId || !els.scannerDialog.open) return;
    const wait = typeof delayMs === "number" ? delayMs : 90;
    scannerState.timer = setTimeout(() => runScanFrame(sessionId, engines), wait);
  }

  async function runScanFrame(sessionId, engines) {
    if (scannerState.session !== sessionId || !els.scannerDialog.open || scannerState.paused) return;
    const video = els.scannerVideo;
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      scheduleNextScanTick(sessionId, engines, 120);
      return;
    }

    const t0 = performance.now();
    const fullVisible = scannerState.tickCount % 4 === 3;
    scannerState.tickCount += 1;

    let decodedRaw = "";
    try {
      const frame = captureScanFrame(video, fullVisible);
      if (frame) {
        // Fast path: native BarcodeDetector (Android Chrome)
        if (engines.native && scannerState.detector) {
          try {
            const hits = await scannerState.detector.detect(frame.canvas);
            if (hits && hits.length && hits[0].rawValue) {
              decodedRaw = String(hits[0].rawValue).trim();
            }
          } catch {}
        }

        // High-accuracy path: ZXing-C++ WASM (iOS Safari + Android 1D fallback)
        if (!decodedRaw && engines.wasm && window.ZXingWASM) {
          const imgData = frame.ctx.getImageData(0, 0, frame.width, frame.height);
          const results = await window.ZXingWASM.readBarcodes(imgData, {
            formats: SCAN_FORMATS_ZXING,
            tryHarder: true,
            tryRotate: true,
            tryInvert: true,
            tryDownscale: true,
            minLineCount: 1,
            maxNumberOfSymbols: 1,
          });
          if (results && results.length && results[0].isValid !== false && results[0].text) {
            decodedRaw = String(results[0].text).trim();
          }
        }
      }
    } catch {
      // No barcode in this frame
    }

    if (scannerState.session !== sessionId || !els.scannerDialog.open) return;

    if (decodedRaw.length >= 3) {
      const match = findProductAndVariantBySku(decodedRaw);
      if (match) {
        try {
          if (navigator.vibrate) navigator.vibrate(45);
        } catch {}
        triggerScanLookup(decodedRaw);
        return;
      }

      // Require 2 consecutive matching reads before alerting unknown code
      const now = Date.now();
      if (decodedRaw === scannerState.lastUnknownCode && now - scannerState.lastUnknownAt < 1600) {
        scannerState.unknownStreak += 1;
      } else {
        scannerState.lastUnknownCode = decodedRaw;
        scannerState.unknownStreak = 1;
      }
      scannerState.lastUnknownAt = now;

      if (scannerState.unknownStreak >= 2) {
        scannerState.paused = true;
        scannerState.unknownStreak = 0;
        scannerState.lastUnknownCode = "";
        playSound("remove");
        try {
          if (navigator.vibrate) navigator.vibrate([30, 40, 30]);
        } catch {}
        els.scannerSkuInput.value = decodedRaw;
        els.scannerFeedback.textContent = `Leído: ${decodedRaw} · No está en catálogo`;
        showScannerWebLookup(decodedRaw);
        setTimeout(() => {
          if (scannerState.session !== sessionId || !els.scannerDialog.open) return;
          scannerState.paused = false;
          els.scannerFeedback.textContent = "Centra el código de barras en el recuadro";
          scheduleNextScanTick(sessionId, engines, 90);
        }, 1400);
        return;
      }
      els.scannerFeedback.textContent = `Verificando ${decodedRaw}...`;
    } else if (scannerState.lastUnknownCode && Date.now() - scannerState.lastUnknownAt > 1600) {
      scannerState.lastUnknownCode = "";
      scannerState.unknownStreak = 0;
      els.scannerFeedback.textContent = "Centra el código de barras en el recuadro";
    }

    const elapsed = performance.now() - t0;
    const delay = elapsed > 120 ? 110 : 70;
    scheduleNextScanTick(sessionId, engines, delay);
  }

  async function obtainScannerStream() {
    // No strict min: constraints so iOS Safari portrait never throws OverconstrainedError
    const attempts = [
      { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
      { facingMode: { ideal: "environment" } },
      true,
    ];
    let lastErr = null;
    for (const video of attempts) {
      try {
        return await navigator.mediaDevices.getUserMedia({ video, audio: false });
      } catch (err) {
        lastErr = err;
        const name = (err && err.name) || "";
        if (
          name === "NotAllowedError" ||
          name === "PermissionDeniedError" ||
          name === "NotFoundError" ||
          name === "DevicesNotFoundError"
        ) {
          throw err;
        }
      }
    }
    throw lastErr || new Error("No camera stream");
  }

  async function configureScannerTrack(track) {
    if (!track) return;
    let caps = {};
    try {
      if (typeof track.getCapabilities === "function") {
        caps = track.getCapabilities() || {};
      }
    } catch {
      caps = {};
    }

    if (Array.isArray(caps.focusMode) && caps.focusMode.includes("continuous")) {
      try {
        track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }).catch(() => {});
      } catch {}
    }

    if (caps.torch && els.scannerTorchBtn) {
      els.scannerTorchBtn.hidden = false;
      els.scannerTorchBtn.setAttribute("aria-pressed", "false");
    }

    if (caps.zoom && typeof caps.zoom.max === "number") {
      const zMin = Math.max(typeof caps.zoom.min === "number" ? caps.zoom.min : 1, 1);
      if (caps.zoom.max > zMin + 0.25 && els.scannerZoomBtn) {
        scannerState.zoomMin = zMin;
        scannerState.zoomTarget = Math.min(caps.zoom.max, Math.max(1.8, zMin + 0.6));
        scannerState.zoomOn = false;
        els.scannerZoomBtn.hidden = false;
        els.scannerZoomBtn.setAttribute("aria-pressed", "false");
        if (els.scannerZoomLabel) {
          els.scannerZoomLabel.textContent = "Zoom 1×";
        }
      }
    }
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

    // Pre-warm WASM and native detector in parallel with camera startup
    const wasmPromise = ensureZxingWasm();
    const nativePromise = ensureNativeDetector();

    let stream = null;
    try {
      stream = await obtainScannerStream();
    } catch {
      if (scannerState.session !== sessionId) return;
      els.scannerFeedback.textContent = "Cámara sin permiso · Activa el permiso en la app o navegador, o escribe el código abajo.";
      els.scannerRetryBtn.hidden = false;
      if (els.scannerSkuInput) els.scannerSkuInput.focus({ preventScroll: true });
      return;
    }

    if (scannerState.session !== sessionId || !els.scannerDialog.open) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    scannerState.stream = stream;
    scannerState.track = stream.getVideoTracks()[0] || null;
    els.scannerVideo.setAttribute("playsinline", "true");
    els.scannerVideo.playsInline = true;
    els.scannerVideo.muted = true;
    els.scannerVideo.autoplay = true;
    els.scannerVideo.srcObject = stream;
    try {
      await els.scannerVideo.play();
    } catch {}

    await configureScannerTrack(scannerState.track);
    const [wasmOk, nativeDetector] = await Promise.all([wasmPromise, nativePromise]);
    if (scannerState.session !== sessionId || !els.scannerDialog.open) return;

    const engines = { wasm: Boolean(wasmOk), native: Boolean(nativeDetector) };
    if (!engines.wasm && !engines.native) {
      els.scannerFeedback.textContent = "Cámara activa · Motor no disponible, escribe el SKU abajo";
      return;
    }
    els.scannerFeedback.textContent = "Centra el código de barras en el recuadro";
    scheduleNextScanTick(sessionId, engines, 80);
  }

  function clearScannerInlineError() {
    if (els.scannerManualError) {
      els.scannerManualError.hidden = true;
      els.scannerManualError.textContent = "";
    }
    if (els.scannerSkuInput) {
      els.scannerSkuInput.classList.remove("is-error");
    }
    showScannerWebLookup("");
  }

  function openScanner() {
    els.scannerSkuInput.value = "";
    clearScannerInlineError();
    openDialog(els.scannerDialog, els.scannerTitle);
    startScannerCamera();
  }

  function triggerScanLookup(skuRaw) {
    const cleanRaw = String(skuRaw || "").trim();
    const match = findProductAndVariantBySku(cleanRaw);
    if (!match) {
      playSound("remove");
      if (els.scannerDialog && els.scannerDialog.open && els.scannerManualError) {
        els.scannerManualError.textContent = `No encontramos el código «${cleanRaw}» en el catálogo. Revisa los dígitos o busca el producto por nombre.`;
        els.scannerManualError.hidden = false;
        if (els.scannerSkuInput) {
          els.scannerSkuInput.classList.add("is-error");
          els.scannerSkuInput.focus({ preventScroll: true });
        }
        els.scannerFeedback.textContent = "Código no encontrado en catálogo";
        showScannerWebLookup(cleanRaw);
      } else {
        showToast(`No se encontró el código ${cleanRaw}`);
      }
      return;
    }
    clearScannerInlineError();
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
    const stack = els.toastStack;
    if (!stack) return;
    stack.innerHTML = "";
    const pill = document.createElement("div");
    pill.className = "toast-pill";
    const span = document.createElement("span");
    span.textContent = message;
    pill.appendChild(span);

    const dismissStackIfEmpty = () => {
      if (!stack.children.length && typeof stack.hidePopover === "function") {
        try {
          if (stack.matches(":popover-open")) stack.hidePopover();
        } catch {}
      }
    };

    if (actionLabel && typeof onAction === "function") {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "toast-action-btn";
      btn.textContent = actionLabel;
      btn.addEventListener("click", () => {
        pill.remove();
        dismissStackIfEmpty();
        onAction();
      });
      pill.appendChild(btn);
    }

    stack.appendChild(pill);
    if (typeof stack.showPopover === "function") {
      try {
        if (stack.matches(":popover-open")) stack.hidePopover();
        stack.showPopover();
      } catch {}
    }
    setTimeout(() => {
      if (pill.isConnected) {
        pill.remove();
        dismissStackIfEmpty();
      }
    }, 4200);
  }

  function refreshSettingsStats() {
    const prodCount = (CATALOG.products || []).length;
    const skuCount = SKU_MAP.size;
    const customPhotosCount = Object.keys(state.customPhotos).length;
    const customOffersCount = countCustomStoreOffers();
    const outCount = Object.keys(state.outOfStock).length;
    const availCount = Math.max(0, skuCount - outCount);
    const stockDate = formatShortStockDate(state.storeStockUpdatedAt);
    const stockDatePart = stockDate ? ` · stock al ${stockDate}` : "";
    els.settingsLocalStats.textContent = `${prodCount} líneas · ${skuCount} códigos · ${availCount} disp. / ${outCount} agotadas${stockDatePart} · Cambios: ${customPhotosCount} fotos, ${customOffersCount} ofertas`;
  }

  /* ========================================================================
     Offline-First Sync Helpers (Native File Cache + Direct GraphQL OR Server)
     ======================================================================== */

  function applyPendingOverlay(serverTsMap) {
    if (!window.CannonSync || typeof window.CannonSync.getPendingMutations !== "function") return;
    const queue = window.CannonSync.getPendingMutations();
    if (!queue.length) return;
    const tsMap = serverTsMap && typeof serverTsMap === "object" ? serverTsMap : {};

    for (const item of queue) {
      if (!item || !item.kind || !item.payload) continue;
      const clientTs = item.payload.clientUpdatedAt || item.queuedAt || "";
      const serverTs = tsMap[item.key] || "";
      if (serverTs && clientTs && new Date(clientTs) < new Date(serverTs)) {
        continue;
      }
      if (item.kind === "storeOffer" && item.payload.productId) {
        if (item.payload.offerObj && item.payload.offerObj.price > 0) {
          state.storeOfferOverrides[item.payload.productId] = item.payload.offerObj;
        } else {
          state.storeOfferOverrides[item.payload.productId] = null;
        }
      } else if (item.kind === "photo" && item.payload.productId) {
        if (item.payload.urlOrNull) {
          state.customPhotos[item.payload.productId] = item.payload.urlOrNull;
        } else {
          delete state.customPhotos[item.payload.productId];
        }
      } else if (item.kind === "availability" && item.payload.sku) {
        const skuUp = String(item.payload.sku).trim().toUpperCase();
        if (item.payload.isOutOfStock) state.outOfStock[skuUp] = true;
        else delete state.outOfStock[skuUp];
      } else if (item.kind === "sizeAvail" && item.payload.productId && item.payload.size) {
        const prod = getProductById(item.payload.productId);
        const normSz = String(item.payload.size).trim().toLowerCase();
        if (prod) {
          for (const v of prod.variants || []) {
            if (String(v.size || "").trim().toLowerCase() === normSz) {
              const skuUp = String(v.sku || "").trim().toUpperCase();
              if (item.payload.isOutOfStock) state.outOfStock[skuUp] = true;
              else delete state.outOfStock[skuUp];
            }
          }
        }
      }
    }
  }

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
    }
    if (data.customPhotos && typeof data.customPhotos === "object") {
      state.customPhotos = { ...data.customPhotos };
    }
    if (data.outOfStock && typeof data.outOfStock === "object") {
      state.outOfStock = { ...data.outOfStock };
    }

    applyPendingOverlay(data.entityTimestamps);

    writeJson(STORAGE_KEYS.storeOffers, state.storeOfferOverrides);
    writeJson(STORAGE_KEYS.photos, state.customPhotos);
    writeJson(STORAGE_KEYS.outOfStock, state.outOfStock);

    state.lastSyncAt = data.lastSyncAt || data.serverTime || new Date().toISOString();
    if (Object.prototype.hasOwnProperty.call(data, "lastWebSyncAt")) {
      state.lastWebSyncAt = data.lastWebSyncAt || state.lastSyncAt;
    }
    if (Object.prototype.hasOwnProperty.call(data, "lastWebSyncStatus")) {
      state.lastWebSyncStatus = data.lastWebSyncStatus || "idle";
    }
    if (Object.prototype.hasOwnProperty.call(data, "lastWebSyncError")) {
      state.lastWebSyncError = data.lastWebSyncError || "";
    }
    if (Object.prototype.hasOwnProperty.call(data, "lastWebSyncCount")) {
      state.lastWebSyncCount = Number(data.lastWebSyncCount || 0);
    }
    state.storeStockUpdatedAt =
      data.storeStockUpdatedAt || (data.meta && data.meta.storeStockUpdatedAt) || "";
    try {
      localStorage.setItem(STORAGE_KEYS.lastSyncAt, state.lastSyncAt);
      if (state.lastWebSyncAt) localStorage.setItem(STORAGE_KEYS.lastWebSyncAt, state.lastWebSyncAt);
      localStorage.setItem(STORAGE_KEYS.lastWebSyncStatus, state.lastWebSyncStatus);
      localStorage.setItem(STORAGE_KEYS.lastWebSyncError, state.lastWebSyncError);
      localStorage.setItem(STORAGE_KEYS.lastWebSyncCount, String(state.lastWebSyncCount));
      localStorage.setItem(STORAGE_KEYS.storeStockUpdatedAt, state.storeStockUpdatedAt);
    } catch {}

    renderCategoryPills();
    syncCategoryButtons();
    syncCartBadges(false);
    renderGrid();
    refreshSettingsStats();
    applyOfflineState();
  }

  let autoFlushTimer = null;
  function scheduleAutoFlush() {
    clearTimeout(autoFlushTimer);
    if (!canTalkToBackend() || (typeof navigator !== "undefined" && !navigator.onLine)) return;
    autoFlushTimer = setTimeout(() => {
      if (canTalkToBackend() && (!window.CannonSync || window.CannonSync.getPendingCount() > 0)) {
        bootstrapFromBackend(false);
      }
    }, 1200);
  }

  async function bootstrapFromBackend(forceFull) {
    if (!canTalkToBackend() || !window.CannonSync) {
      state.backendOnline = false;
      applyOfflineState();
      return false;
    }
    if (state.refreshingBackend) return false;
    state.refreshingBackend = true;
    applyOfflineState();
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
        if (!state.lastWebSyncAt && !state.lastSyncAt) {
          state.lastSyncAt = new Date().toISOString();
          try {
            localStorage.setItem(STORAGE_KEYS.lastSyncAt, state.lastSyncAt);
          } catch {}
        }
        applyOfflineState();
      }
      return true;
    } catch {
      state.backendOnline = false;
      applyOfflineState();
      return false;
    } finally {
      state.refreshingBackend = false;
      applyOfflineState();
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
          els.syncStatusText.textContent = `Actualizando precios (${done} / ${total})...`;
        }
      });
      if (result.directNative) {
        if (!CATALOG.meta) CATALOG.meta = {};
        CATALOG.meta.catalogBuildId = BUNDLED_BUILD_ID;
        rebuildCatalogIndex();
        window.CannonSync.saveCatalogCache(CATALOG);
        state.lastSyncAt = result.updated_at || new Date().toISOString();
        state.lastWebSyncAt = state.lastSyncAt;
        state.lastWebSyncStatus = "ok";
        state.lastWebSyncError = "";
        state.lastWebSyncCount = Number(result.skus_updated || 0);
        try {
          localStorage.setItem(STORAGE_KEYS.lastSyncAt, state.lastSyncAt);
          localStorage.setItem(STORAGE_KEYS.lastWebSyncAt, state.lastWebSyncAt);
          localStorage.setItem(STORAGE_KEYS.lastWebSyncStatus, "ok");
          localStorage.setItem(STORAGE_KEYS.lastWebSyncError, "");
          localStorage.setItem(STORAGE_KEYS.lastWebSyncCount, String(state.lastWebSyncCount));
        } catch {}
        renderGrid();
        if (els.productDialog.open) hydrateDetailModal();
      } else {
        if (result.updated_at) {
          state.lastWebSyncAt = result.updated_at;
          state.lastSyncAt = result.updated_at;
        }
        state.lastWebSyncStatus = result.status || "ok";
        state.lastWebSyncError = result.error || "";
        state.lastWebSyncCount = Number(result.skus_updated || 0);
        try {
          if (state.lastWebSyncAt) {
            localStorage.setItem(STORAGE_KEYS.lastWebSyncAt, state.lastWebSyncAt);
            localStorage.setItem(STORAGE_KEYS.lastSyncAt, state.lastSyncAt);
          }
          localStorage.setItem(STORAGE_KEYS.lastWebSyncStatus, state.lastWebSyncStatus);
          localStorage.setItem(STORAGE_KEYS.lastWebSyncError, state.lastWebSyncError);
          localStorage.setItem(STORAGE_KEYS.lastWebSyncCount, String(state.lastWebSyncCount));
        } catch {}
        await bootstrapFromBackend(true);
      }
      playSound("save");
      if (result.already_running) {
        showToast("Ya se está actualizando en este momento");
      } else {
        const fotosTxt = result.photos_added ? ` · ${result.photos_added} fotos nuevas` : "";
        showToast(`Precios al día: ${result.skus_updated || 0} productos revisados${fotosTxt}`);
      }
    } catch {
      state.lastWebSyncStatus = "error";
      try {
        localStorage.setItem(STORAGE_KEYS.lastWebSyncStatus, "error");
      } catch {}
      playSound("remove");
      showToast("No se pudo conectar con cannonhome.cl; siguen los últimos precios guardados");
    } finally {
      state.syncing = false;
      applyOfflineState();
    }
  }

  async function syncStoreOfferToBackend(productId, offerObj) {
    if (!canTalkToBackend() || !productId || !window.CannonSync) return;
    await window.CannonSync.saveStoreOffer(productId, offerObj);
    state.lastSyncAt = new Date().toISOString();
    applyOfflineState();
    scheduleAutoFlush();
  }

  async function syncPhotoToBackend(productId, fileObj, urlStr) {
    if (!productId || !window.CannonSync) return null;
    if (state.offline && !window.CannonSync.hasNativeBridge()) return null;
    const res = await window.CannonSync.savePhoto(productId, fileObj, urlStr);
    state.lastSyncAt = new Date().toISOString();
    applyOfflineState();
    scheduleAutoFlush();
    return res;
  }

  async function syncAvailabilityToBackend(sku, isOut) {
    if (!canTalkToBackend() || !window.CannonSync) return;
    await window.CannonSync.saveAvailability(sku, isOut);
    state.lastSyncAt = new Date().toISOString();
    applyOfflineState();
    scheduleAutoFlush();
  }

  async function syncSizeAvailabilityToBackend(productId, size, isOut) {
    if (!canTalkToBackend() || !window.CannonSync) return;
    await window.CannonSync.saveSizeAvailability(productId, size, isOut);
    state.lastSyncAt = new Date().toISOString();
    applyOfflineState();
    scheduleAutoFlush();
  }

    /* ======================================================================
       Carteles de Precios Studio (US Letter 2-per-sheet & Full-page PDF)
       ====================================================================== */

    const SIGN_TEMPLATES = {
      half: [
        {
          id: "list",
          label: "Lista medidas",
          desc: "Hasta 8 precios + QR",
          icon: `<svg viewBox="0 0 24 24" width="18" height="18"><path d="M5 7h14M5 11.5h14M5 16h9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><rect x="16" y="14.5" width="3.5" height="3.5" rx="0.6" fill="currentColor"/></svg>`,
        },
        {
          id: "highlight",
          label: "Destacado",
          desc: "Título grande + precio",
          icon: `<svg viewBox="0 0 24 24" width="18" height="18"><line x1="5" y1="7" x2="19" y2="7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><line x1="5" y1="13" x2="19" y2="13" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M7 10h10M8 17.5h8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`,
        },
        {
          id: "pack",
          label: "Packs 2× / 4×",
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
        customHeaderUrl: "",
        headerLine1: getTenantSigns().defaultHeaderLine1 || "ESTA NAVIDAD",
        headerLine2: getTenantSigns().defaultHeaderLine2 || "REGALA CANNON",
        style: {
          fontFamily: "montserrat",
          currencyMode: "space",
          currencyBold: null,
          currencyScale: 100,
          elements: {},
        },
        title: "",
        brandSubtitle: getTenantSigns().defaultBrandSubtitle || getTenantBranding().name || "Cannon Home",
        heroBadge: "",
        showQr: true,
        footerText: getTenantSigns().footerNote || "CONFIRMAR PRECIOS EN CAJA",
        rows: [],
        packGroups: [],
      };
    }

    function parseClpDigits(txt) {
      return Number(String(txt || "").replace(/[^\d]/g, "")) || 0;
    }

    function computeSignHeroBadge(rows, fallback) {
      const pcts = (rows || [])
        .map((r) => {
          if (r && r.pctOff > 0) return Math.round(Number(r.pctOff));
          const bef = parseClpDigits(r && r.beforeText);
          const aft = parseClpDigits(r && r.afterText);
          if (bef > aft && bef > 0 && aft > 0) {
            return Math.round((1 - aft / bef) * 100);
          }
          return 0;
        })
        .filter((n) => n > 0);
      if (!pcts.length) return fallback || "";
      const maxPct = Math.max(...pcts);
      const minPct = Math.min(...pcts);
      return minPct < maxPct ? `Hasta ${maxPct}% Dcto` : `${maxPct}% Dcto`;
    }

    function deriveSignTitleAndBrand(sign) {
      if (!sign) return;
      const cur = String(sign.title || "").trim();
      if (cur && cur !== "Producto Cannon Home") return;
      if (sign.template === "pack") {
        const g0 = (sign.packGroups || [])[0];
        if (g0 && g0.title) {
          sign.title = g0.title;
          return;
        }
      }
      const r0 = (sign.rows || [])[0];
      if (!r0) return;
      const prod = r0.productId ? getProductById(r0.productId) : null;
      if (prod) {
        sign.title = prod.name || sign.title;
        sign.brandSubtitle = prod.brand || sign.brandSubtitle || "Cannon Home";
      } else if (r0.label) {
        sign.title = String(r0.label).replace(/\s*\/\s*[^/]+$/, "").trim();
      }
    }

    function isDummyPackGroup(g) {
      return Boolean(g && !g.productId && String(g.title || "").trim() === "Producto Pack");
    }

    function buildRowsFromProductVariants(product, maxRows, options) {
      const api = signApi();
      const deduped = api.dedupeProductVariantsBySize(product, getVariantBasePricing, {
        isOutOfStockFn: isVariantOutOfStock,
        ...(options || {}),
      });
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
        loadCustomSignHeaders();
        renderSignsStudio();
      } else {
        setTimeout(syncCategoryButtons, 40);
      }
    }

    function focusPreviewPageForSign(signId) {
      const pages = signApi().paginateSigns(state.signs.items);
      const idx = pages.findIndex(
        (pg) =>
          (pg.sign && pg.sign.id === signId) ||
          (pg.top && pg.top.id === signId) ||
          (pg.bottom && pg.bottom.id === signId)
      );
      if (idx >= 0) {
        state.signs.previewPage = idx;
      } else if (state.signs.previewPage >= pages.length) {
        state.signs.previewPage = Math.max(0, pages.length - 1);
      }
    }

    function scrollSignsEditorToTop() {
      if (els.signsEditorScroll) els.signsEditorScroll.scrollTop = 0;
      if (els.signsEditorCol) els.signsEditorCol.scrollTop = 0;
      if (els.signsWorkspace && window.innerWidth <= 767) {
        els.signsWorkspace.scrollTop = 0;
      }
    }

    function addNewBlankSign() {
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
      scrollSignsEditorToTop();
    }

    function applyProductToSign(sign, product, specificVariant, options) {
      if (!sign || !product) return;
      const opts = options || {};
      const api = signApi();
      const firstVariant = specificVariant || (product.variants || [])[0];
      const pricing = firstVariant ? getVariantBasePricing(product, firstVariant) : null;

      if (sign.template === "pack") {
        const pv =
          specificVariant && Array.isArray(specificVariant.packTiers) && specificVariant.packTiers.length
            ? specificVariant
            : (product.variants || []).find((v) => Array.isArray(v.packTiers) && v.packTiers.length) || firstVariant;
        const pvPricing = pv ? getVariantBasePricing(product, pv) : pricing;
        const tiers =
          pv && Array.isArray(pv.packTiers) && pv.packTiers.length
            ? pv.packTiers.slice(0, 4).map((t) => {
                const tierTotal =
                  t.total != null
                    ? t.total
                    : t.packTotal != null
                    ? t.packTotal
                    : pvPricing
                    ? pvPricing.activeUnit * (t.qty || 1)
                    : 0;
                return {
                  qtyLabel: `${t.qty} ×`,
                  priceText: api.formatClp(tierTotal),
                };
              })
            : [
                { qtyLabel: "1 ×", priceText: api.formatClp(pvPricing ? pvPricing.activeUnit : 0) },
                { qtyLabel: "2 ×", priceText: api.formatClp((pvPricing ? pvPricing.activeUnit : 0) * 2) },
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
        sign.packGroups = (Array.isArray(sign.packGroups) ? sign.packGroups : []).filter((g) => !isDummyPackGroup(g));
        const existingIdx = sign.packGroups.findIndex((g) => g.productId && g.productId === grpObj.productId);
        if (existingIdx >= 0) {
          sign.packGroups[existingIdx] = grpObj;
        } else if (opts.appendGroup && sign.packGroups.length < 2) {
          sign.packGroups.push(grpObj);
        } else if (opts.appendGroup && sign.packGroups.length >= 2) {
          sign.packGroups[1] = grpObj;
          showToast("Máximo 2 bloques en Packs · se actualizó el 2° bloque");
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
            pctOff: pricing ? pricing.pctOff : 0,
          },
        ];
      } else if (sign.template === "full_pct_table") {
        const incoming = specificVariant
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
          : buildRowsFromProductVariants(product, 6, opts);
        if (opts.replace || !Array.isArray(sign.rows) || !sign.rows.length) {
          sign.title = product.name || "Producto Cannon Home";
          sign.brandSubtitle = product.brand || "Cannon Home";
          sign._heroBadgeManual = false;
          sign.rows = incoming.slice(0, 6);
        } else {
          const existingSkus = new Set((sign.rows || []).map((r) => String(r.sku || "").toUpperCase()).filter(Boolean));
          const uniqueIncoming = incoming.filter((r) => {
            const k = String(r.sku || "").toUpperCase();
            return !k || !existingSkus.has(k);
          });
          if (sign.rows.length >= 6 && uniqueIncoming.length) {
            showToast("Máximo 6 filas en Hoja entera");
          }
          sign.rows = sign.rows.concat(uniqueIncoming).slice(0, 6);
          deriveSignTitleAndBrand(sign);
        }
        if (!sign._heroBadgeManual) {
          sign.heroBadge = computeSignHeroBadge(sign.rows, sign.heroBadge || "50% Dcto");
        }
      } else {
        // half list
        const wasEmpty = !Array.isArray(sign.rows) || !sign.rows.length;
        if (opts.replace || !Array.isArray(sign.rows)) {
          sign.rows = [];
        }
        const incoming = specificVariant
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
          : buildRowsFromProductVariants(product, 8 - sign.rows.length, opts);
        const existingSkus = new Set((sign.rows || []).map((r) => String(r.sku || "").toUpperCase()).filter(Boolean));
        const uniqueIncoming = opts.replace
          ? incoming
          : incoming.filter((r) => {
              const k = String(r.sku || "").toUpperCase();
              return !k || !existingSkus.has(k);
            });
        if (!opts.replace && sign.rows.length >= 8 && uniqueIncoming.length) {
          showToast("Máximo 8 filas en este cartel");
        }
        sign.rows = sign.rows.concat(uniqueIncoming).slice(0, 8);
        if (opts.replace || wasEmpty || !String(sign.title || "").trim()) {
          sign.title = product.name || sign.title;
          sign.brandSubtitle = product.brand || sign.brandSubtitle || "Cannon Home";
          sign._heroBadgeManual = false;
        }
      }
      persistSigns();
      renderSignsStudio();
    }

    function sendProductToSignsStudio(product, variant) {
      const hasPacks = (product.variants || []).some((v) => Array.isArray(v.packTiers) && v.packTiers.length);
      const dedupeOpts = {
        preferredColor: variant && variant.color,
        isOutOfStockFn: isVariantOutOfStock,
        skipOutOfStock: true,
      };
      const uniqueSizes = signApi().dedupeProductVariantsBySize(product, getVariantBasePricing, dedupeOpts);
      const tpl = hasPacks ? "pack" : uniqueSizes.length >= 2 ? "list" : "highlight";
      const newSign = createBlankSign("half", tpl);
      newSign.rows = [];
      state.signs.items.push(newSign);
      state.signs.activeId = newSign.id;
      applyProductToSign(newSign, product, tpl === "highlight" || tpl === "pack" ? variant : null, {
        replace: true,
        ...dedupeOpts,
      });
      focusPreviewPageForSign(newSign.id);
      setActiveView("signs");
      showToast("Producto enviado a Carteles");
    }

    function cleanMoneyDisplay(v) {
      return String(v || "").replace(/\$\s+/g, "$");
    }

    function summarizeSignForMiniCard(sign) {
      if (!sign) return { title: "Cartel nuevo", price: "Sin productos", photo: "" };
      let photo = "";
      let price = "Sin productos";
      let title = sign.title || "";
      if (sign.template === "pack") {
        const g0 = (sign.packGroups || [])[0];
        if (g0) {
          title = title || g0.title || "Pack tienda";
          photo = g0.photoUrl || "";
          const t0 = (g0.tiers || [])[0];
          if (t0) price = cleanMoneyDisplay(`${t0.qtyLabel || ""} ${t0.priceText || ""}`.trim());
        }
      } else {
        const rows = Array.isArray(sign.rows) ? sign.rows : [];
        const r0 = rows[0];
        if (r0) {
          photo = r0.photoUrl || "";
          title = title || r0.label || "Producto Cannon";
          if (sign.template === "full_pct_table" && sign.heroBadge) {
            price = sign.heroBadge;
          } else if (rows.length > 1) {
            price = `${cleanMoneyDisplay(r0.afterText || "")} · +${rows.length - 1}`;
          } else {
            price = cleanMoneyDisplay(r0.afterText || "") || "Sin productos";
          }
        }
      }
      if (!title) title = "Cartel nuevo";
      return { title, price, photo };
    }

    function buildMiniSlotButton(sign, posLabel, isFullSlot) {
      const meta = summarizeSignForMiniCard(sign);
      const isActive = sign.id === state.signs.activeId;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `mini-slot-btn ${isFullSlot ? "is-full-slot" : ""} ${isActive ? "is-active" : ""}`;
      btn.setAttribute("aria-pressed", isActive ? "true" : "false");
      btn.innerHTML = `
        <span class="mini-slot-thumb">
          ${
            meta.photo
              ? `<img src="${escapeHtml(meta.photo)}" alt="" loading="lazy" />`
              : `<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 10h8M8 14h5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`
          }
        </span>
        <span class="mini-slot-info">
          <span class="mini-slot-pos">${escapeHtml(posLabel)}</span>
          <span class="mini-slot-title">${escapeHtml(meta.title)}</span>
          <span class="mini-slot-price">${escapeHtml(meta.price)}</span>
        </span>`;
      btn.addEventListener("click", () => {
        playSound("tap");
        state.signs.activeId = sign.id;
        focusPreviewPageForSign(sign.id);
        renderSignsStudio();
        scrollSignsEditorToTop();
      });
      return btn;
    }

    function buildMiniSheetCardElement(pg, pIdx) {
      const card = document.createElement("div");
      const hasActive =
        pg.type === "full"
          ? pg.sign.id === state.signs.activeId
          : (pg.top && pg.top.id === state.signs.activeId) ||
            (pg.bottom && pg.bottom.id === state.signs.activeId);
      card.className = `mini-sheet-card ${hasActive ? "has-active" : ""}`;
      card.setAttribute("role", "listitem");

      const head = document.createElement("div");
      head.className = "mini-sheet-head";
      head.innerHTML = `<span class="mini-sheet-num">Hoja ${pIdx + 1}</span><span class="mini-sheet-type">${pg.type === "full" ? "Entera" : "2 por hoja"}</span>`;
      card.appendChild(head);

      const paper = document.createElement("div");
      paper.className = "mini-sheet-paper";

      if (pg.type === "full") {
        paper.appendChild(buildMiniSlotButton(pg.sign, "Hoja entera", true));
      } else {
        if (pg.top) paper.appendChild(buildMiniSlotButton(pg.top, "Arriba", false));
        const cut = document.createElement("div");
        cut.className = "mini-sheet-cut";
        cut.setAttribute("aria-hidden", "true");
        paper.appendChild(cut);
        if (pg.bottom) {
          paper.appendChild(buildMiniSlotButton(pg.bottom, "Abajo", false));
        } else {
          const add2nd = document.createElement("button");
          add2nd.type = "button";
          add2nd.className = "mini-slot-add";
          add2nd.innerHTML = `<span>+ Agregar 2º cartel</span>`;
          add2nd.addEventListener("click", () => {
            playSound("add");
            const created = createBlankSign("half", "list");
            const topIdx = state.signs.items.findIndex((x) => pg.top && x.id === pg.top.id);
            if (topIdx >= 0) state.signs.items.splice(topIdx + 1, 0, created);
            else state.signs.items.push(created);
            state.signs.activeId = created.id;
            focusPreviewPageForSign(created.id);
            persistSigns();
            renderSignsStudio();
            scrollSignsEditorToTop();
          });
          paper.appendChild(add2nd);
        }
      }

      card.appendChild(paper);
      return card;
    }

    function renderSignsTabs() {
      const pages = signApi().paginateSigns(state.signs.items);
      const pgCount = Math.max(1, pages.length);
      const signCount = state.signs.items.length;

      if (els.signsSheetSummary) {
        els.signsSheetSummary.textContent = `${pgCount} ${pgCount === 1 ? "hoja" : "hojas"} · ${signCount} ${signCount === 1 ? "cartel" : "carteles"}`;
      }
      if (els.signsPagesCount) {
        els.signsPagesCount.textContent = `${pgCount} ${pgCount === 1 ? "hoja" : "hojas"}`;
      }

      if (els.signsTabStrip) {
        els.signsTabStrip.innerHTML = "";
        pages.forEach((pg, pIdx) => {
          els.signsTabStrip.appendChild(buildMiniSheetCardElement(pg, pIdx));
        });
        const newCard = document.createElement("button");
        newCard.type = "button";
        newCard.className = "mini-sheet-new-card";
        newCard.innerHTML = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg><span>Nuevo cartel</span>`;
        newCard.addEventListener("click", addNewBlankSign);
        els.signsTabStrip.appendChild(newCard);
      }

      if (els.signsSidebarSheets) {
        els.signsSidebarSheets.innerHTML = "";
        pages.forEach((pg, pIdx) => {
          els.signsSidebarSheets.appendChild(buildMiniSheetCardElement(pg, pIdx));
        });
      }
    }

    function convertPackGroupsToRows(sign) {
      if (!sign || !Array.isArray(sign.packGroups) || !sign.packGroups.length) return;
      if (Array.isArray(sign.rows) && sign.rows.length) return;
      const api = signApi();
      const converted = [];
      sign.packGroups.forEach((grp) => {
        const prod = grp && grp.productId ? getProductById(grp.productId) : null;
        const match = grp && grp.sku ? findProductAndVariantBySku(grp.sku) : null;
        const variant = (match && match.variant) || (prod && prod.variants && prod.variants[0]) || null;
        const pr = prod && variant ? getVariantBasePricing(prod, variant) : null;
        const fallbackPrice = (grp.tiers && grp.tiers[0] && grp.tiers[0].priceText) || "";
        converted.push({
          productId: (grp && grp.productId) || "",
          sku: (variant && variant.sku) || (grp && grp.sku) || "",
          photoUrl: (grp && grp.photoUrl) || (prod ? resolveSignProductPhoto(prod, variant) : ""),
          sizeLabel: variant ? api.formatShortSize(variant.size) || variant.size || "" : "",
          label: (grp && grp.title) || (prod ? api.formatShortSignLabel(prod, variant) : "Producto Cannon"),
          beforeText: pr && pr.pvp > pr.activeUnit ? api.formatClp(pr.pvp) : "",
          afterText: pr ? api.formatClp(pr.activeUnit) : fallbackPrice,
          pctOff: pr ? pr.pctOff : 0,
        });
      });
      if (converted.length) {
        sign.rows = converted;
        deriveSignTitleAndBrand(sign);
      }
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
          const prevTpl = sign.template;
          sign.template = tpl.id;
          if (prevTpl === "pack" && tpl.id !== "pack") {
            convertPackGroupsToRows(sign);
          }
          deriveSignTitleAndBrand(sign);
          if (tpl.id === "full_pct_table" && !sign._heroBadgeManual) {
            sign.heroBadge = sign.rows && sign.rows.length ? computeSignHeroBadge(sign.rows, "") : "";
          }
          if (tpl.id === "pack" && (!sign.packGroups || !sign.packGroups.length)) {
            const firstRow = sign.rows && sign.rows[0];
            const firstRowProd = firstRow && firstRow.productId ? getProductById(firstRow.productId) : null;
            const firstMatch = firstRow && firstRow.sku ? findProductAndVariantBySku(firstRow.sku) : null;
            if (firstRowProd) {
              applyProductToSign(sign, firstRowProd, firstMatch ? firstMatch.variant : null, { replace: true });
              return;
            }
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
          els.signVisualItemsList.innerHTML = `<div class="sign-visual-empty">Toca <strong>Agregar productos</strong> para añadir packs 2× / 4×.</div>`;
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
        els.signVisualItemsList.innerHTML = `<div class="sign-visual-empty">Aún no hay productos elegidos. Toca <strong>Agregar productos</strong> arriba para añadirlos al cartel.</div>`;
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
              <span class="sign-picker-card-now">${sum.hasPriceRange ? `<span class="card-from">Desde </span>` : ""}${formatClp(sum.bestPricing.activeUnit)}</span>
              ${
                sum.bestPricing.pvp > sum.bestPricing.activeUnit
                  ? `<span class="sign-picker-card-old">${formatClp(sum.bestPricing.pvp)}</span>`
                  : ""
              }
              ${isPicked ? `<span class="sign-picker-picked-inline">✓ En cartel</span>` : ""}
            </div>
          </div>`;

        card.addEventListener("click", () => {
          const sign = getActiveSign();
          if (!sign) return;
          const variantsBySize = signApi().dedupeProductVariantsBySize(product, getVariantBasePricing, {
            isOutOfStockFn: isVariantOutOfStock,
          });
          const singleStepAdd = variantsBySize.length <= 1;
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
      const variantsBySize = api.dedupeProductVariantsBySize(product, getVariantBasePricing, {
        isOutOfStockFn: isVariantOutOfStock,
      });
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
          <button type="button" class="btn-quiet-sm sign-tray-hide-btn" id="closeSignTrayBtn" aria-label="Ocultar opciones">
            <span>Ocultar</span>
            <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>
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
          const replace = (active.rows || []).length === 0;
          applyProductToSign(active, product, null, {
            replace,
          });
          renderSignPickerModalBody();
          updateSignPickerSummary();
        });
        chipsEl.appendChild(allBtn);
      }

      variantsBySize.forEach(({ variant, pricing }) => {
        const skuUpper = String(variant.sku || "").toUpperCase();
        const isIn = pickedSkus.has(skuUpper);
        const isOut = isVariantOutOfStock(variant);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `sign-pick-chip ${isIn ? "is-picked" : ""}`;
        const sz = api.formatShortSize(variant.size) || "Única";
        const priceTxt = pricing ? api.formatClpCompact(pricing.activeUnit) : "";
        btn.textContent = `${isIn ? "✓ " : "+ "}${sz} · ${priceTxt}${isOut ? " · Agotado" : ""}`;
        btn.addEventListener("click", () => {
          const active = getActiveSign();
          if (!active) return;
          if (isIn && (active.template === "list" || active.template === "full_pct_table")) {
            playSound("remove");
            active.rows = (active.rows || []).filter((r) => String(r.sku || "").toUpperCase() !== skuUpper);
            if (active.template === "full_pct_table" && !active._heroBadgeManual) {
              active.heroBadge = active.rows.length ? computeSignHeroBadge(active.rows, "") : "";
            }
            persistSigns();
            renderSignsStudio();
            renderSignPickerModalBody();
            updateSignPickerSummary();
            return;
          }
          playSound("add");
          const replace = active.template === "highlight" || active.template === "full_single";
          applyProductToSign(active, product, variant, {
            replace,
            appendGroup: active.template === "pack",
          });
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

    function ensureSignStyle(sign) {
      const api = signApi();
      if (!sign.style || typeof sign.style !== "object") {
        sign.style = { fontFamily: "montserrat", currencyMode: "space", currencyBold: null, currencyScale: 100, elements: {} };
      }
      if (!sign.style.elements || typeof sign.style.elements !== "object") {
        sign.style.elements = {};
      }
      if (api.normalizeStyle) {
        const norm = api.normalizeStyle(sign);
        sign.style.fontFamily = norm.fontFamily;
        sign.style.currencyMode = norm.currencyMode;
        sign.style.currencyBold = norm.currencyBold;
        sign.style.currencyScale = norm.currencyScale;
      }
      return sign.style;
    }

    function ensureElStyle(sign, elKey) {
      const st = ensureSignStyle(sign);
      if (!st.elements[elKey] || typeof st.elements[elKey] !== "object") {
        st.elements[elKey] = { x: 0, y: 0 };
      }
      return st.elements[elKey];
    }

    function ptToCqw(pt) {
      return ((Number(pt) || 0) / 612 * 100).toFixed(3) + "cqw";
    }

    function getFontCssForFamily(fam) {
      const api = signApi();
      const fams = api.FONT_FAMILIES || [];
      const found = fams.find((f) => f.id === fam);
      return found ? found.css : '"Montserrat", sans-serif';
    }

    function getEditableElementsForSign(sign) {
      if (!sign) return [];
      const tpl = sign.template || "list";
      const list = [{ id: "header", label: sign.logo === "custom_text" ? "Encabezado (texto)" : "Logo / Encabezado" }];
      if (tpl === "highlight") {
        list.push(
          { id: "title", label: "Título producto" },
          { id: "priceBefore", label: "Precio ANTES" },
          { id: "priceAfter", label: "Precio AHORA" }
        );
      } else if (tpl === "pack") {
        list.push({ id: "packBody", label: "Bloques y precios Pack" });
      } else if (tpl === "full_single") {
        list.push(
          { id: "title", label: "Título producto" },
          { id: "subtitle", label: "Marca / Subtítulo" },
          { id: "priceBefore", label: "Precio Normal" },
          { id: "priceAfter", label: "Precio Ahora grande" }
        );
      } else if (tpl === "full_pct_table") {
        list.push(
          { id: "title", label: "Título producto" },
          { id: "subtitle", label: "Marca / Subtítulo" },
          { id: "hero", label: "Porcentaje % Dcto" },
          { id: "tableHead", label: "Encabezados ANTES/AHORA" },
          { id: "rows", label: "Lista de precios" }
        );
      } else {
        list.push(
          { id: "tableHead", label: "Encabezados ANTES/AHORA" },
          { id: "rows", label: "Lista de precios" }
        );
        if (sign.showQr !== false) list.push({ id: "qr", label: "Banner QR" });
      }
      list.push({ id: "footer", label: "Pie de cartel" });
      return list;
    }

    function renderPriceHtml(raw, style, isBold) {
      const api = signApi();
      const parts = api.formatPriceParts
        ? api.formatPriceParts(raw, style)
        : { hasDollar: false, symbol: "", gap: "", numberText: String(raw || ""), fullText: String(raw || "") };
      if (!parts.fullText) return "";
      if (!parts.hasDollar) return escapeHtml(parts.numberText);
      const scalePct = (style && style.currencyScale ? style.currencyScale : 100) / 100;
      const currBold = style && typeof style.currencyBold === "boolean" ? style.currencyBold : Boolean(isBold);
      const liftStyle = scalePct < 0.9 ? "vertical-align:0.12em;" : "";
      const currCss = `font-size:${(scalePct * 100).toFixed(0)}%;font-weight:${currBold ? 700 : 400};${liftStyle}`;
      const gapHtml = parts.gap ? " " : "";
      return `<span class="sp-curr" style="${currCss}">$</span>${gapHtml}${escapeHtml(parts.numberText)}`;
    }

    async function loadCustomSignHeaders(force) {
      if (!canTalkToBackend() || (state.signs.customHeadersLoaded && !force)) return;
      try {
        const res = await fetch("/api/sign-headers", { credentials: "same-origin" });
        if (!res.ok) return;
        const data = await res.json();
        if (Array.isArray(data.headers)) {
          state.signs.customHeaders = data.headers;
          state.signs.customHeadersLoaded = true;
          writeJson("cannon-custom-headers", data.headers);
          const active = getActiveSign();
          if (active && els.signCustomHeaderGallery) renderCustomHeaderGallery(active);
        }
      } catch {
        // Keep local cache fallback
      }
    }

    function renderCustomHeaderGallery(sign) {
      if (!els.signCustomHeaderGallery) return;
      const list = Array.isArray(state.signs.customHeaders) ? state.signs.customHeaders : [];
      els.signCustomHeaderGallery.innerHTML = "";
      if (!list.length) {
        els.signCustomHeaderGallery.innerHTML = `<div class="sign-hdr-empty">Sube un logo o banner PNG/JPG/WebP. Quedará guardado para reutilizar en futuras promociones.</div>`;
        return;
      }
      list.forEach((hdr) => {
        const isOn = sign.logo === "custom_image" && sign.customHeaderUrl === hdr.url;
        const chip = document.createElement("div");
        chip.className = `sign-hdr-chip ${isOn ? "is-active" : ""}`;
        const pickBtn = document.createElement("button");
        pickBtn.type = "button";
        pickBtn.className = "sign-hdr-pick";
        pickBtn.title = hdr.name || "Encabezado";
        pickBtn.innerHTML = `<img src="${escapeHtml(hdr.url)}" alt="${escapeHtml(hdr.name || "")}" /><span>${escapeHtml(hdr.name || "Imagen")}</span>`;
        pickBtn.addEventListener("click", () => {
          playSound("tap");
          sign.logo = "custom_image";
          sign.customHeaderUrl = hdr.url;
          persistSigns();
          renderCustomHeaderGallery(sign);
          renderSignPreview();
          renderDesignToolbar();
        });
        chip.appendChild(pickBtn);

        if (hdr.id && !String(hdr.id).startsWith("local_")) {
          const delBtn = document.createElement("button");
          delBtn.type = "button";
          delBtn.className = "sign-hdr-del";
          delBtn.setAttribute("aria-label", `Eliminar ${hdr.name || "imagen"}`);
          delBtn.textContent = "×";
          delBtn.addEventListener("click", async (evt) => {
            evt.stopPropagation();
            if (delBtn.dataset.confirm !== "1") {
              delBtn.dataset.confirm = "1";
              delBtn.textContent = "?";
              setTimeout(() => {
                if (delBtn.isConnected) {
                  delBtn.dataset.confirm = "0";
                  delBtn.textContent = "×";
                }
              }, 3500);
              return;
            }
            playSound("remove");
            try {
              const r = await fetch(`/api/sign-headers/${encodeURIComponent(hdr.id)}`, {
                method: "DELETE",
                credentials: "same-origin",
              });
              if (r.ok) {
                state.signs.customHeaders = state.signs.customHeaders.filter((x) => x.id !== hdr.id);
                writeJson("cannon-custom-headers", state.signs.customHeaders);
                if (sign.customHeaderUrl === hdr.url) {
                  sign.logo = "navidad";
                  sign.customHeaderUrl = "";
                  persistSigns();
                }
                renderSignContentEditor(sign);
                renderSignPreview();
              }
            } catch {
              showToast("No se pudo eliminar la imagen en el servidor");
            }
          });
          chip.appendChild(delBtn);
        }
        els.signCustomHeaderGallery.appendChild(chip);
      });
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
      if (els.signCustomHeaderPanel) {
        const isCustomImg = sign.logo === "custom_image";
        els.signCustomHeaderPanel.hidden = !isCustomImg;
        if (isCustomImg) renderCustomHeaderGallery(sign);
      }
      if (els.signTextHeaderPanel) {
        els.signTextHeaderPanel.hidden = sign.logo !== "custom_text";
      }
      if (els.signHeaderLine1Input && document.activeElement !== els.signHeaderLine1Input) {
        els.signHeaderLine1Input.value = sign.headerLine1 || "";
      }
      if (els.signHeaderLine2Input && document.activeElement !== els.signHeaderLine2Input) {
        els.signHeaderLine2Input.value = sign.headerLine2 || "";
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

    function calcCannonDiscountPrice(basePrice, pct) {
      const rt = getTenantRuntime();
      if (rt && typeof rt.calculateOfferPrice === "function") {
        return rt.calculateOfferPrice(basePrice, pct);
      }
      const p = Number(basePrice) || 0;
      const d = Math.max(0, Math.min(99, Number(pct) || 0));
      if (p <= 0 || d <= 0) return Math.max(0, Math.round(p));
      const raw = p * (1 - d / 100);
      return Math.max(0, Math.round(raw / 100) * 100 - 10);
    }

    function syncSignBulkPctBar(sign) {
      if (!els.signBulkPctBar || !sign) return;
      const rows = Array.isArray(sign.rows) ? sign.rows : [];
      const show = sign.template !== "pack" && rows.length > 0;
      els.signBulkPctBar.hidden = !show;
      if (els.signBulkPctResetBtn) {
        const hasSavedOrig = rows.some((r) => r && r._origSaved);
        els.signBulkPctResetBtn.hidden = !hasSavedOrig;
      }
      if (els.signBulkPctInput && document.activeElement !== els.signBulkPctInput && sign._lastBulkPct != null) {
        els.signBulkPctInput.value = String(sign._lastBulkPct);
      }
    }

    function renderSignRowsEditor(sign) {
      if (!els.signRowsList || !sign) return;
      const tpl = sign.template || "list";
      els.signRowsList.innerHTML = "";
      syncSignBulkPctBar(sign);

      if (tpl === "highlight" || tpl === "full_single") {
        if (els.signRowsHeading) els.signRowsHeading.textContent = "Precios principales";
        if (els.signAddRowBtn) els.signAddRowBtn.hidden = true;
        const hasRow = Array.isArray(sign.rows) && sign.rows.length > 0;
        const r0 = hasRow ? sign.rows[0] : { label: sign.title || "", beforeText: "", afterText: "" };
        const ensureCommitRow = () => {
          if (!Array.isArray(sign.rows) || !sign.rows.length) {
            sign.rows = [r0];
          }
        };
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
          ensureCommitRow();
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
          ensureCommitRow();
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
        const cleanGroups = (Array.isArray(sign.packGroups) ? sign.packGroups : []).filter((g) => !isDummyPackGroup(g));
        sign.packGroups = cleanGroups;
        if (els.signRowsHeading) els.signRowsHeading.textContent = "Productos y escalas (máx 2 bloques)";
        if (els.signAddRowBtn) {
          els.signAddRowBtn.hidden = cleanGroups.length >= 2;
          els.signAddRowBtn.textContent = cleanGroups.length ? "+ Segundo producto" : "+ Bloque manual";
        }
        if (!cleanGroups.length) {
          els.signRowsList.innerHTML = `<div class="sign-visual-empty">Aún no hay packs cargados. Toca <strong>Agregar productos</strong> arriba o <strong>+ Bloque manual</strong>.</div>`;
          return;
        }
        cleanGroups.forEach((grp, gIdx) => {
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

    function elTransformCss(elSt) {
      const dx = elSt && elSt.x ? elSt.x : 0;
      const dy = elSt && elSt.y ? elSt.y : 0;
      if (!dx && !dy) return "";
      return `transform:translate(${ptToCqw(dx)}, ${ptToCqw(dy)});`;
    }

    function elEditAttrs(elKey, isActiveSlot) {
      if (!isActiveSlot) return "";
      const isSelected = state.signs.visualEditMode && state.signs.selectedEl === elKey;
      const cls = isSelected ? " is-el-selected" : "";
      return ` data-sign-el="${elKey}" data-sel-cls="${cls}"`;
    }

    function resizeHandleHtml(elKey, isActiveSlot) {
      if (!isActiveSlot || !state.signs.visualEditMode || state.signs.selectedEl !== elKey) return "";
      return `<span class="se-resize-handle" data-resize-el="${elKey}" title="Arrastra para cambiar tamaño"></span>`;
    }

    function buildHeaderHtml(sign, isFull, style, defs, isActiveSlot) {
      const eh = (style.elements && style.elements.header) || {};
      const selCls = isActiveSlot && state.signs.visualEditMode && state.signs.selectedEl === "header" ? " is-el-selected" : "";
      const tCss = elTransformCss(eh);

      if (sign.logo === "custom_text") {
        const l1 = String(sign.headerLine1 || getTenantSigns().defaultHeaderLine1 || "ESTA NAVIDAD").trim();
        const l2 = String(sign.headerLine2 || getTenantSigns().defaultHeaderLine2 || "REGALA CANNON").trim();
        const l2Sz = Number(eh.size) || defs.header.size;
        const l1Sz = Math.max(9, Math.round(l2Sz * 0.78 * 10) / 10);
        const l2Bold = typeof eh.bold === "boolean" ? eh.bold : true;
        return `
          <div class="sp-header-text ${isFull ? "is-full" : "is-half"} sp-editable${selCls}" data-sign-el="header" style="${tCss}">
            ${l1 ? `<span class="sp-ht-l1" style="font-size:${ptToCqw(l1Sz)};">${escapeHtml(l1)}</span>` : ""}
            ${l2 ? `<span class="sp-ht-l2" style="font-size:${ptToCqw(l2Sz)};font-weight:${l2Bold ? 700 : 400};">${escapeHtml(l2)}</span>` : ""}
            ${resizeHandleHtml("header", isActiveSlot)}
          </div>`;
      }

      let logoSrc = sign.logo === "cannon_home" ? "/static/assets/print/logo-cannon-home.jpg" : "/static/assets/print/logo-navidad.jpg";
      if (sign.logo === "custom_image" && sign.customHeaderUrl) {
        logoSrc = sign.customHeaderUrl;
      }
      const wPt = Number(eh.size) || defs.header.size;
      const maxHStyle = eh.size ? "max-height:none;" : `max-height:${ptToCqw(isFull ? 86 : 56)};`;
      return `
        <div class="sp-header-wrap ${isFull ? "is-full" : "is-half"} sp-editable${selCls}" data-sign-el="header" style="${tCss}">
          <img src="${escapeHtml(logoSrc)}" alt="Encabezado" class="${isFull ? "sp-logo-full" : "sp-logo-half"}" style="width:${ptToCqw(wPt)};${maxHStyle}" draggable="false" />
          ${resizeHandleHtml("header", isActiveSlot)}
        </div>`;
    }

    function buildSlotHtml(sign, isFull) {
      const api = signApi();
      const style = api.normalizeStyle ? api.normalizeStyle(sign) : ensureSignStyle(sign);
      const defs = api.getLayoutDefaults ? api.getLayoutDefaults(sign) : null;
      const fontCss = getFontCssForFamily(style.fontFamily);
      const tpl = sign.template || "list";
      const isActiveSlot = sign.id === state.signs.activeId;
      const activeCls = isActiveSlot ? "is-active-slot" : "";
      const editCls = isActiveSlot && state.signs.visualEditMode ? "is-visual-edit" : "";
      const slotCls = `sign-slot ${isFull ? "is-full" : "is-half"} ${activeCls} ${editCls}`;
      const selOf = (k) => (isActiveSlot && state.signs.visualEditMode && state.signs.selectedEl === k ? " is-el-selected" : "");
      const stOf = (k) => (style.elements && style.elements[k]) || {};

      const headerHtml = buildHeaderHtml(sign, isFull, style, defs, isActiveSlot);
      const eFoot = stOf("footer");
      const footSz = Number(eFoot.size) || defs.footer.size;
      const footBold = typeof eFoot.bold === "boolean" ? eFoot.bold : defs.footer.bold;
      const footerHtml = `<div class="sp-footer-txt sp-editable${selOf("footer")}" data-sign-el="footer" style="font-size:${ptToCqw(footSz)};font-weight:${footBold ? 700 : 400};${elTransformCss(eFoot)}">${escapeHtml(sign.footerText || "CONFIRMAR PRECIOS EN CAJA")}${resizeHandleHtml("footer", isActiveSlot)}</div>`;

      const hasContent =
        tpl === "pack"
          ? Array.isArray(sign.packGroups) && sign.packGroups.length > 0
          : tpl === "full_pct_table"
          ? Array.isArray(sign.rows) && sign.rows.length > 0
          : (Array.isArray(sign.rows) && sign.rows.length > 0) || Boolean(String(sign.title || "").trim());

      if (!hasContent) {
        return `
          <div class="${slotCls}" data-slot-sign-id="${escapeHtml(sign.id)}" style="font-family:${fontCss};">
            ${headerHtml}
            <div class="sign-slot-unfilled">
              <strong>Cartel listo para llenar</strong>
              <span>Toca «Agregar productos» para elegir del catálogo</span>
            </div>
            ${footerHtml}
          </div>`;
      }

      const derivedSlotTitle =
        String(sign.title || "").trim() ||
        (sign.rows && sign.rows[0] && sign.rows[0].label
          ? String(sign.rows[0].label).replace(/\s*\/\s*[^/]+$/, "").trim()
          : "") ||
        "Producto Cannon Home";

      if (!isFull && tpl === "highlight") {
        const r0 = (sign.rows && sign.rows[0]) || {};
        const eTitle = stOf("title");
        const titleSz = Number(eTitle.size) || defs.title.size;
        const titleBold = typeof eTitle.bold === "boolean" ? eTitle.bold : defs.title.bold;
        const eBef = stOf("priceBefore");
        const befSz = Number(eBef.size) || defs.priceBefore.size;
        const befBold = typeof eBef.bold === "boolean" ? eBef.bold : defs.priceBefore.bold;
        const eAft = stOf("priceAfter");
        const aftSz = Number(eAft.size) || defs.priceAfter.size;
        const aftBold = typeof eAft.bold === "boolean" ? eAft.bold : defs.priceAfter.bold;
        return `
          <div class="${slotCls}" data-slot-sign-id="${escapeHtml(sign.id)}" style="font-family:${fontCss};">
            ${headerHtml}
            <hr class="sp-teal-rule" />
            <div class="sp-hl-title sp-editable${selOf("title")}" data-sign-el="title" style="font-size:${ptToCqw(titleSz)};font-weight:${titleBold ? 700 : 400};${elTransformCss(eTitle)}">${escapeHtml(derivedSlotTitle)}${resizeHandleHtml("title", isActiveSlot)}</div>
            <hr class="sp-teal-rule" />
            <div class="sp-hl-prices">
              ${
                r0.beforeText
                  ? `<div class="sp-hl-col sp-editable${selOf("priceBefore")}" data-sign-el="priceBefore" style="${elTransformCss(eBef)}"><span class="sp-hl-lbl">ANTES</span><span class="sp-hl-val" style="font-size:${ptToCqw(befSz)};font-weight:${befBold ? 700 : 400};">${renderPriceHtml(r0.beforeText, style, befBold)}</span>${resizeHandleHtml("priceBefore", isActiveSlot)}</div>`
                  : `<div></div>`
              }
              <div class="sp-hl-col sp-editable${selOf("priceAfter")}" data-sign-el="priceAfter" style="${elTransformCss(eAft)}"><span class="sp-hl-lbl is-bold">AHORA</span><span class="sp-hl-val is-bold" style="font-size:${ptToCqw(aftSz)};font-weight:${aftBold ? 700 : 400};">${renderPriceHtml(r0.afterText || "", style, aftBold)}</span>${resizeHandleHtml("priceAfter", isActiveSlot)}</div>
            </div>
            ${footerHtml}
          </div>`;
      }

      if (!isFull && tpl === "pack") {
        const ePack = stOf("packBody");
        const pTitleSz = Number(ePack.titleSize) || defs.packBody.titleSize;
        const pRowSz = Number(ePack.size) || defs.packBody.size;
        const pTitleBold = typeof ePack.titleBold === "boolean" ? ePack.titleBold : defs.packBody.titleBold;
        const pQtyBold = typeof ePack.qtyBold === "boolean" ? ePack.qtyBold : defs.packBody.qtyBold;
        const pPriceBold = typeof ePack.priceBold === "boolean" ? ePack.priceBold : defs.packBody.priceBold;
        const groups = Array.isArray(sign.packGroups) && sign.packGroups.length ? sign.packGroups : [];
        const groupsHtml = groups
          .slice(0, 2)
          .map(
            (g) => `
            <div class="sp-pack-group">
              <div class="sp-pack-group-title" style="font-size:${ptToCqw(pTitleSz)};font-weight:${pTitleBold ? 700 : 400};">${escapeHtml(g.title || "")}</div>
              ${(g.tiers || [])
                .slice(0, 4)
                .map(
                  (t) => `<div class="sp-pack-tier-row"><span class="sp-pack-qty" style="font-size:${ptToCqw(pRowSz)};font-weight:${pQtyBold ? 700 : 400};">${escapeHtml(t.qtyLabel || "")}</span><span class="sp-pack-price" style="font-size:${ptToCqw(pRowSz)};font-weight:${pPriceBold ? 700 : 400};">${renderPriceHtml(t.priceText || "", style, pPriceBold)}</span></div>`
                )
                .join("")}
            </div>`
          )
          .join("");
        return `
          <div class="${slotCls}" data-slot-sign-id="${escapeHtml(sign.id)}" style="font-family:${fontCss};">
            ${headerHtml}
            <hr class="sp-teal-rule sp-pack-rule" />
            <div class="sp-pack-body sp-editable${selOf("packBody")}" data-sign-el="packBody" style="${elTransformCss(ePack)}">${groupsHtml}${resizeHandleHtml("packBody", isActiveSlot)}</div>
            <hr class="sp-teal-rule sp-pack-end-rule" />
            ${footerHtml}
          </div>`;
      }

      if (!isFull) {
        const rows = (sign.rows || []).slice(0, 8);
        const denseCls = rows.length >= 6 ? "is-dense" : "";
        const eTh = stOf("tableHead");
        const thSz = Number(eTh.size) || defs.tableHead.size;
        const thBold = typeof eTh.bold === "boolean" ? eTh.bold : true;
        const eRows = stOf("rows");
        const baseRowSz = Number(eRows.size) || defs.rows.size;
        const lblSz = Number(eRows.labelSize) || baseRowSz;
        const befSz = Number(eRows.beforeSize) || baseRowSz;
        const aftSz = Number(eRows.afterSize) || baseRowSz;
        const lblBold = typeof eRows.labelBold === "boolean" ? eRows.labelBold : defs.rows.labelBold;
        const befBold = typeof eRows.beforeBold === "boolean" ? eRows.beforeBold : defs.rows.beforeBold;
        const aftBold = typeof eRows.afterBold === "boolean" ? eRows.afterBold : defs.rows.afterBold;
        const eQr = stOf("qr");
        const qrW = Number(eQr.size) || defs.qr.size;
        return `
          <div class="${slotCls}" data-slot-sign-id="${escapeHtml(sign.id)}" style="font-family:${fontCss};">
            ${headerHtml}
            <div class="sp-table-head sp-editable${selOf("tableHead")}" data-sign-el="tableHead" style="font-size:${ptToCqw(thSz)};${elTransformCss(eTh)}"><span></span><span>ANTES</span><span style="font-weight:${thBold ? 700 : 400};">AHORA</span>${resizeHandleHtml("tableHead", isActiveSlot)}</div>
            <div class="sp-list-rows ${denseCls} sp-editable${selOf("rows")}" data-sign-el="rows" style="${elTransformCss(eRows)}">
              ${rows
                .map(
                  (r) => `<div class="sp-list-row"><span class="sp-lbl" style="font-size:${ptToCqw(lblSz)};font-weight:${lblBold ? 700 : 400};">${escapeHtml(r.label || "")}</span><span class="sp-bef" style="font-size:${ptToCqw(befSz)};font-weight:${befBold ? 700 : 400};">${renderPriceHtml(r.beforeText || "", style, befBold)}</span><span class="sp-aft" style="font-size:${ptToCqw(aftSz)};font-weight:${aftBold ? 700 : 400};">${renderPriceHtml(r.afterText || "", style, aftBold)}</span></div>`
                )
                .join("")}
              ${resizeHandleHtml("rows", isActiveSlot)}
            </div>
            ${
              sign.showQr !== false
                ? `<div class="sp-qr-wrap sp-editable${selOf("qr")}" data-sign-el="qr" style="${elTransformCss(eQr)}"><img src="/static/assets/print/qr-banner.png" alt="Escanea el QR" class="sp-qr-banner" style="width:${ptToCqw(qrW)};" draggable="false" />${resizeHandleHtml("qr", isActiveSlot)}</div>`
                : ""
            }
            ${footerHtml}
          </div>`;
      }

      // Full-page templates
      const eTitle = stOf("title");
      const titleSz = Number(eTitle.size) || defs.title.size;
      const titleBold = typeof eTitle.bold === "boolean" ? eTitle.bold : defs.title.bold;
      const eSub = stOf("subtitle");
      const subSz = Number(eSub.size) || defs.subtitle.size;
      const subBold = typeof eSub.bold === "boolean" ? eSub.bold : defs.subtitle.bold;

      if (tpl === "full_single") {
        const r0 = (sign.rows && sign.rows[0]) || {};
        const eBef = stOf("priceBefore");
        const befSz = Number(eBef.size) || defs.priceBefore.size;
        const befBold = typeof eBef.bold === "boolean" ? eBef.bold : defs.priceBefore.bold;
        const eAft = stOf("priceAfter");
        const aftSz = Number(eAft.size) || defs.priceAfter.size;
        const aftBold = typeof eAft.bold === "boolean" ? eAft.bold : defs.priceAfter.bold;
        return `
          <div class="${slotCls}" data-slot-sign-id="${escapeHtml(sign.id)}" style="font-family:${fontCss};">
            ${headerHtml}
            <div class="sp-full-title sp-editable${selOf("title")}" data-sign-el="title" style="font-size:${ptToCqw(titleSz)};font-weight:${titleBold ? 700 : 400};${elTransformCss(eTitle)}">${escapeHtml(derivedSlotTitle)}${resizeHandleHtml("title", isActiveSlot)}</div>
            <div class="sp-full-sub sp-editable${selOf("subtitle")}" data-sign-el="subtitle" style="font-size:${ptToCqw(subSz)};font-weight:${subBold ? 700 : 400};${elTransformCss(eSub)}">${escapeHtml(sign.brandSubtitle || "Cannon Home")}${resizeHandleHtml("subtitle", isActiveSlot)}</div>
            <hr class="sp-teal-rule" />
            ${
              r0.beforeText
                ? `<div class="sp-editable${selOf("priceBefore")}" data-sign-el="priceBefore" style="text-align:center;${elTransformCss(eBef)}"><div class="sp-full-normal-lbl" style="font-size:${ptToCqw(Math.min(34, befSz))};">Normal</div><div class="sp-full-normal-val" style="font-size:${ptToCqw(befSz)};font-weight:${befBold ? 700 : 400};">${renderPriceHtml(r0.beforeText, style, befBold)}</div>${resizeHandleHtml("priceBefore", isActiveSlot)}</div>`
                : ""
            }
            <div class="sp-editable${selOf("priceAfter")}" data-sign-el="priceAfter" style="text-align:center;${elTransformCss(eAft)}">
              <div class="sp-full-ahora-lbl">Ahora</div>
              <div class="sp-full-ahora-val" style="font-size:${ptToCqw(aftSz)};font-weight:${aftBold ? 700 : 400};">${renderPriceHtml(r0.afterText || "", style, aftBold)}</div>
              ${resizeHandleHtml("priceAfter", isActiveSlot)}
            </div>
            <hr class="sp-teal-rule" />
            ${footerHtml}
          </div>`;
      }

      // full_pct_table
      const eHero = stOf("hero");
      const heroSz = Number(eHero.size) || defs.hero.size;
      const heroBold = typeof eHero.bold === "boolean" ? eHero.bold : defs.hero.bold;
      const heroScale = heroSz / 132;
      const heroRaw = String(sign.heroBadge || "").trim();
      const hastaMatch = heroRaw.match(/^(hasta\s+)?(\d{1,3})\s*%?/i);
      const heroHtml = hastaMatch
        ? `<div class="sp-full-pct-block sp-editable${selOf("hero")}" data-sign-el="hero" style="${elTransformCss(eHero)}">${hastaMatch[1] ? `<div class="sp-pct-hasta" style="font-size:${ptToCqw(Math.max(11, 18 * heroScale))};">HASTA</div>` : ""}<div class="sp-full-pct-hero"><span class="sp-pct-digits" style="font-size:${ptToCqw(heroSz)};font-weight:${heroBold ? 700 : 400};">${escapeHtml(hastaMatch[2])}</span><span class="sp-pct-right"><span class="sp-pct-sym" style="font-size:${ptToCqw(Math.max(16, 72 * heroScale))};font-weight:${heroBold ? 700 : 400};">%</span><span class="sp-pct-word" style="font-size:${ptToCqw(Math.max(12, 34 * heroScale))};">Dcto</span></span></div>${resizeHandleHtml("hero", isActiveSlot)}</div>`
        : `<div class="sp-full-ahora-val sp-editable${selOf("hero")}" data-sign-el="hero" style="font-size:${ptToCqw(Number(eHero.size) || 58)};font-weight:${heroBold ? 700 : 400};${elTransformCss(eHero)}">${escapeHtml(heroRaw)}${resizeHandleHtml("hero", isActiveSlot)}</div>`;
      const rows = (sign.rows || []).slice(0, 6);
      const eTh = stOf("tableHead");
      const thSz = Number(eTh.size) || defs.tableHead.size;
      const thBold = typeof eTh.bold === "boolean" ? eTh.bold : true;
      const eRows = stOf("rows");
      const baseRowSz = Number(eRows.size) || defs.rows.size;
      const lblSz = Number(eRows.labelSize) || baseRowSz;
      const befSz = Number(eRows.beforeSize) || baseRowSz;
      const aftSz = Number(eRows.afterSize) || baseRowSz;
      const lblBold = typeof eRows.labelBold === "boolean" ? eRows.labelBold : defs.rows.labelBold;
      const befBold = typeof eRows.beforeBold === "boolean" ? eRows.beforeBold : defs.rows.beforeBold;
      const aftBold = typeof eRows.afterBold === "boolean" ? eRows.afterBold : defs.rows.afterBold;
      return `
        <div class="${slotCls}" data-slot-sign-id="${escapeHtml(sign.id)}" style="font-family:${fontCss};">
          ${headerHtml}
          <div class="sp-full-title sp-editable${selOf("title")}" data-sign-el="title" style="font-size:${ptToCqw(titleSz)};font-weight:${titleBold ? 700 : 400};${elTransformCss(eTitle)}">${escapeHtml(derivedSlotTitle)}${resizeHandleHtml("title", isActiveSlot)}</div>
          <div class="sp-full-sub sp-editable${selOf("subtitle")}" data-sign-el="subtitle" style="font-size:${ptToCqw(subSz)};font-weight:${subBold ? 700 : 400};${elTransformCss(eSub)}">${escapeHtml(sign.brandSubtitle || "Cannon Home")}${resizeHandleHtml("subtitle", isActiveSlot)}</div>
          <hr class="sp-teal-rule" />
          ${heroHtml}
          <div class="sp-table-head sp-editable${selOf("tableHead")}" data-sign-el="tableHead" style="font-size:${ptToCqw(thSz)};${elTransformCss(eTh)}"><span></span><span>ANTES</span><span style="font-weight:${thBold ? 700 : 400};">AHORA</span>${resizeHandleHtml("tableHead", isActiveSlot)}</div>
          <div class="sp-list-rows sp-editable${selOf("rows")}" data-sign-el="rows" style="${elTransformCss(eRows)}">
            ${rows
              .map(
                (r) => `<div class="sp-list-row"><span class="sp-lbl" style="font-size:${ptToCqw(lblSz)};font-weight:${lblBold ? 700 : 400};">${escapeHtml(r.label || "")}</span><span class="sp-bef" style="font-size:${ptToCqw(befSz)};font-weight:${befBold ? 700 : 400};">${renderPriceHtml(r.beforeText || "", style, befBold)}</span><span class="sp-aft" style="font-size:${ptToCqw(aftSz)};font-weight:${aftBold ? 700 : 400};">${renderPriceHtml(r.afterText || "", style, aftBold)}</span></div>`
              )
              .join("")}
            ${resizeHandleHtml("rows", isActiveSlot)}
          </div>
          <hr class="sp-teal-rule" />
          ${footerHtml}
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
      const snapGuide = `<div class="sign-snap-guide-x" id="signSnapGuideX" hidden></div>`;
      if (pg.type === "full") {
        els.signsPaperStage.innerHTML = `<div class="sign-paper">${snapGuide}${buildSlotHtml(pg.sign, true)}</div>`;
      } else {
        const topHtml = pg.top ? buildSlotHtml(pg.top, false) : "";
        const bottomHtml = pg.bottom
          ? buildSlotHtml(pg.bottom, false)
          : `<div class="sign-slot-empty"><button type="button" id="fillBottomHalfBtn" class="sign-empty-fill-btn">+ Agregar 2° cartel en mitad inferior</button></div>`;
        els.signsPaperStage.innerHTML = `<div class="sign-paper">${snapGuide}${topHtml}<div class="sign-cut-line" aria-hidden="true"></div>${bottomHtml}</div>`;
      }

      els.signsPaperStage.querySelectorAll("[data-slot-sign-id]").forEach((el) => {
        el.addEventListener("click", () => {
          const sid = el.dataset.slotSignId;
          if (sid && sid !== state.signs.activeId) {
            playSound("tap");
            state.signs.activeId = sid;
            renderSignsStudio();
            scrollSignsEditorToTop();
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
          scrollSignsEditorToTop();
        });
      }

      renderDesignToolbar();
    }

    function getActiveElementMetrics(sign, elKey) {
      const api = signApi();
      const style = api.normalizeStyle ? api.normalizeStyle(sign) : ensureSignStyle(sign);
      const defs = api.getLayoutDefaults ? api.getLayoutDefaults(sign) : {};
      const el = (style.elements && style.elements[elKey]) || {};
      const d = defs[elKey] || {};

      if (elKey === "rows") {
        const sub = state.signs.separateLabelMode && state.signs.selectedSubpart === "label" ? "label" : "all";
        const baseSz = Number(el.size) || d.size || 16;
        if (sub === "label") {
          return {
            size: Number(el.labelSize) || baseSz,
            bold: typeof el.labelBold === "boolean" ? el.labelBold : Boolean(d.labelBold),
            isImage: false,
            min: 9, max: 40, step: 1,
            label: "Solo nombre (pt)",
          };
        }
        return {
          size: baseSz,
          bold: typeof el.afterBold === "boolean" ? el.afterBold : Boolean(d.afterBold),
          isImage: false,
          min: 10, max: 44, step: 1,
          label: "Toda la fila (pt)",
        };
      }

      if (elKey === "packBody") {
        const sub = state.signs.packSubpart || "price";
        if (sub === "title") {
          return {
            size: Number(el.titleSize) || d.titleSize || 18,
            bold: typeof el.titleBold === "boolean" ? el.titleBold : Boolean(d.titleBold),
            isImage: false,
            min: 8, max: 44, step: 1,
            label: "Título pack (pt)",
          };
        }
        if (sub === "qty") {
          return {
            size: Number(el.size) || d.size || 20,
            bold: typeof el.qtyBold === "boolean" ? el.qtyBold : Boolean(d.qtyBold),
            isImage: false,
            min: 8, max: 48, step: 1,
            label: "Cantidad 2× (pt)",
          };
        }
        return {
          size: Number(el.size) || d.size || 20,
          bold: typeof el.priceBold === "boolean" ? el.priceBold : Boolean(d.priceBold),
          isImage: false,
          min: 8, max: 48, step: 1,
          label: "Precio pack (pt)",
        };
      }

      const isImage = Boolean(d.isImage);
      return {
        size: Number(el.size) || d.size || (isImage ? 168 : 16),
        bold: typeof el.bold === "boolean" ? el.bold : Boolean(d.bold),
        isImage,
        min: isImage ? 60 : 6,
        max: isImage ? 540 : 180,
        step: isImage ? 8 : 1,
        label: isImage ? "Ancho (pt)" : "Tamaño (pt)",
      };
    }

    function applyElementSize(sign, elKey, newVal) {
      const el = ensureElStyle(sign, elKey);
      const metrics = getActiveElementMetrics(sign, elKey);
      const clamped = Math.max(metrics.min, Math.min(metrics.max, Math.round(Number(newVal) || metrics.size)));
      if (elKey === "rows") {
        if (state.signs.separateLabelMode && state.signs.selectedSubpart === "label") {
          el.labelSize = clamped;
        } else {
          el.size = clamped;
          delete el.beforeSize;
          delete el.afterSize;
          if (!state.signs.separateLabelMode) {
            delete el.labelSize;
          }
        }
      } else if (elKey === "packBody") {
        const sub = state.signs.packSubpart || "price";
        if (sub === "title") el.titleSize = clamped;
        else el.size = clamped;
      } else {
        el.size = clamped;
      }
      return clamped;
    }

    function applyElementBold(sign, elKey, nextBold) {
      const el = ensureElStyle(sign, elKey);
      if (elKey === "rows") {
        if (state.signs.separateLabelMode && state.signs.selectedSubpart === "label") {
          el.labelBold = nextBold;
        } else {
          el.afterBold = nextBold;
        }
      } else if (elKey === "packBody") {
        const sub = state.signs.packSubpart || "price";
        if (sub === "title") el.titleBold = nextBold;
        else if (sub === "qty") el.qtyBold = nextBold;
        else el.priceBold = nextBold;
      } else {
        el.bold = nextBold;
      }
    }

    function setVisualEditMode(on) {
      state.signs.visualEditMode = Boolean(on);
      if (els.signsVisualEditBtn) {
        els.signsVisualEditBtn.classList.toggle("is-active", state.signs.visualEditMode);
        els.signsVisualEditBtn.setAttribute("aria-pressed", state.signs.visualEditMode ? "true" : "false");
      }
      if (els.signsDesignToolbar) {
        els.signsDesignToolbar.hidden = !state.signs.visualEditMode;
      }
      if (state.signs.visualEditMode && window.innerWidth <= 767) {
        setSignsMobilePane("preview");
      }
      renderSignPreview();
    }

    function renderDesignToolbar() {
      const on = Boolean(state.signs.visualEditMode);
      if (els.signsVisualEditBtn) {
        els.signsVisualEditBtn.classList.toggle("is-active", on);
        els.signsVisualEditBtn.setAttribute("aria-pressed", on ? "true" : "false");
      }
      if (els.signsDesignToolbar) els.signsDesignToolbar.hidden = !on;
      if (!on) return;

      const sign = getActiveSign();
      if (!sign) return;
      const style = ensureSignStyle(sign);
      const editableEls = getEditableElementsForSign(sign);
      if (!editableEls.some((x) => x.id === state.signs.selectedEl)) {
        state.signs.selectedEl = editableEls[0] ? editableEls[0].id : "header";
      }
      const elKey = state.signs.selectedEl;

      if (els.signElSelect) {
        els.signElSelect.innerHTML = editableEls
          .map((it) => `<option value="${it.id}" ${it.id === elKey ? "selected" : ""}>${escapeHtml(it.label)}</option>`)
          .join("");
      }

      if (els.signFontSelect) {
        els.signFontSelect.value = style.fontFamily || "montserrat";
      }

      if (els.signElSubparts) {
        if (elKey === "rows") {
          els.signElSubparts.hidden = false;
          const eRows = ensureElStyle(sign, "rows");
          const defsRows = (signApi().getLayoutDefaults ? signApi().getLayoutDefaults(sign) : {}).rows || {};
          const hasCustomLbl = eRows.labelSize != null;
          if (hasCustomLbl && !state.signs.separateLabelMode) {
            state.signs.separateLabelMode = true;
          }
          const sepOn = Boolean(state.signs.separateLabelMode);
          const sub = sepOn && state.signs.selectedSubpart === "label" ? "label" : "all";
          const lblBold = typeof eRows.labelBold === "boolean" ? eRows.labelBold : Boolean(defsRows.labelBold);
          const befBold = typeof eRows.beforeBold === "boolean" ? eRows.beforeBold : Boolean(defsRows.beforeBold);
          const aftBold = typeof eRows.afterBold === "boolean" ? eRows.afterBold : Boolean(defsRows.afterBold);

          els.signElSubparts.innerHTML =
            `<button type="button" class="sdt-sub-pill ${sepOn ? "is-active" : ""}" id="signToggleSepLblBtn" title="Mantener precios iguales y ajustar solo el nombre del producto">${sepOn ? "✓ Nombre aparte" : "Nombre aparte"}</button>` +
            (sepOn
              ? `<button type="button" class="sdt-sub-pill ${sub === "all" ? "is-active" : ""}" data-sub-part="all">Precios / Fila</button>` +
                `<button type="button" class="sdt-sub-pill ${sub === "label" ? "is-active" : ""}" data-sub-part="label">Solo nombre</button>`
              : "") +
            `<span class="sdt-sub-sep" aria-hidden="true"></span>` +
            `<button type="button" class="sdt-sub-pill sdt-bold-mini ${lblBold ? "is-active" : ""}" data-col-bold="labelBold" title="Negrita en nombre del producto"><strong>B</strong> Prod.</button>` +
            `<button type="button" class="sdt-sub-pill sdt-bold-mini ${befBold ? "is-active" : ""}" data-col-bold="beforeBold" title="Negrita en precio ANTES"><strong>B</strong> Antes</button>` +
            `<button type="button" class="sdt-sub-pill sdt-bold-mini ${aftBold ? "is-active" : ""}" data-col-bold="afterBold" title="Negrita en precio AHORA"><strong>B</strong> Ahora</button>`;

          const sepBtn = document.getElementById("signToggleSepLblBtn");
          if (sepBtn) {
            sepBtn.addEventListener("click", () => {
              playSound("tap");
              state.signs.separateLabelMode = !state.signs.separateLabelMode;
              if (!state.signs.separateLabelMode) {
                state.signs.selectedSubpart = "all";
                delete eRows.labelSize;
                persistSigns();
                renderSignPreview();
              } else {
                state.signs.selectedSubpart = "label";
                renderDesignToolbar();
              }
            });
          }
          els.signElSubparts.querySelectorAll("[data-sub-part]").forEach((b) => {
            b.addEventListener("click", () => {
              playSound("tap");
              state.signs.selectedSubpart = b.dataset.subPart;
              renderDesignToolbar();
            });
          });
          els.signElSubparts.querySelectorAll("[data-col-bold]").forEach((b) => {
            b.addEventListener("click", () => {
              playSound("tap");
              const key = b.dataset.colBold;
              const cur =
                typeof eRows[key] === "boolean"
                  ? eRows[key]
                  : Boolean(defsRows[key]);
              eRows[key] = !cur;
              persistSigns();
              renderSignPreview();
            });
          });
        } else if (elKey === "packBody") {
          els.signElSubparts.hidden = false;
          const sub = state.signs.packSubpart || "price";
          els.signElSubparts.innerHTML = [
            { id: "title", lbl: "Título" },
            { id: "qty", lbl: "Cant. (2×)" },
            { id: "price", lbl: "Precio" },
          ]
            .map(
              (p) => `<button type="button" class="sdt-sub-pill ${sub === p.id ? "is-active" : ""}" data-pack-part="${p.id}">${p.lbl}</button>`
            )
            .join("");
          els.signElSubparts.querySelectorAll("[data-pack-part]").forEach((b) => {
            b.addEventListener("click", () => {
              playSound("tap");
              state.signs.packSubpart = b.dataset.packPart;
              renderDesignToolbar();
            });
          });
        } else {
          els.signElSubparts.hidden = true;
          els.signElSubparts.innerHTML = "";
        }
      }

      const metrics = getActiveElementMetrics(sign, elKey);
      if (els.signSizeLabel) els.signSizeLabel.textContent = metrics.label;
      if (els.signSizeInput) {
        els.signSizeInput.min = String(metrics.min);
        els.signSizeInput.max = String(metrics.max);
        els.signSizeInput.step = String(metrics.step);
        if (document.activeElement !== els.signSizeInput) {
          els.signSizeInput.value = String(Math.round(metrics.size));
        }
      }
      if (els.signSizePreset) {
        const wordSizes = metrics.isImage
          ? [100, 128, 168, 200, 248, 300, 360, 440, 508]
          : (signApi().WORD_FONT_SIZES || [10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 44, 56, 72, 96, 132]);
        els.signSizePreset.innerHTML =
          `<option value="">…</option>` +
          wordSizes.map((sz) => `<option value="${sz}" ${Math.round(metrics.size) === sz ? "selected" : ""}>${sz}</option>`).join("");
      }
      if (els.signBoldBtn) {
        const hideBold = elKey === "qr" || elKey === "rows" || (elKey === "header" && sign.logo !== "custom_text");
        els.signBoldBtn.hidden = hideBold;
        els.signBoldBtn.classList.toggle("is-active", Boolean(metrics.bold));
        els.signBoldBtn.setAttribute("aria-pressed", metrics.bold ? "true" : "false");
      }

      if (els.signCurrModeSeg) {
        els.signCurrModeSeg.querySelectorAll("[data-curr-mode]").forEach((b) => {
          b.classList.toggle("is-active", b.dataset.currMode === (style.currencyMode || "space"));
        });
      }
      if (els.signCurrScaleInput && document.activeElement !== els.signCurrScaleInput) {
        els.signCurrScaleInput.value = String(style.currencyScale || 100);
      }
      if (els.signCurrBoldBtn) {
        const cb = style.currencyBold;
        els.signCurrBoldBtn.classList.toggle("is-active", cb === true);
        els.signCurrBoldBtn.setAttribute("aria-pressed", cb === true ? "true" : "false");
        els.signCurrBoldBtn.title =
          cb === null ? "Signo $: hereda negrita del precio" : cb ? "Signo $: siempre negrita" : "Signo $: normal";
      }
    }

    function renderSignsStudio() {
      initSignsState();
      syncSignsNavBadge();
      const active = getActiveSign();
      if (els.signsActiveBanner && active) {
        const activeIdx = state.signs.items.findIndex((s) => s.id === active.id);
        if (els.signMovePrevBtn) els.signMovePrevBtn.disabled = activeIdx <= 0;
        if (els.signMoveNextBtn) els.signMoveNextBtn.disabled = activeIdx < 0 || activeIdx >= state.signs.items.length - 1;
        const pages = signApi().paginateSigns(state.signs.items);
        let sheetLoc = "Hoja 1";
        pages.forEach((pg, pIdx) => {
          if (pg.type === "full" && pg.sign && pg.sign.id === active.id) {
            sheetLoc = `Hoja ${pIdx + 1} · Entera`;
          } else {
            if (pg.top && pg.top.id === active.id) sheetLoc = `Hoja ${pIdx + 1} · Mitad superior`;
            if (pg.bottom && pg.bottom.id === active.id) sheetLoc = `Hoja ${pIdx + 1} · Mitad inferior`;
          }
        });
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
        els.signsActiveBanner.innerHTML = `<span class="signs-banner-tag">${escapeHtml(sheetLoc)}</span><span class="signs-banner-text">${escapeHtml(tplName)}${summaryDetail ? ` · ${escapeHtml(summaryDetail)}` : ""}</span>`;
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
      if (next === "edit") scrollSignsEditorToTop();
    }

    function wireSignsStudio() {
      if (!els.signsWorkspace) return;

      if (els.signsSidebarAddBtn) {
        els.signsSidebarAddBtn.addEventListener("click", addNewBlankSign);
      }
      if (els.signsMobileAddBtn) {
        els.signsMobileAddBtn.addEventListener("click", addNewBlankSign);
      }

      if (els.signAdvancedDetails) {
        els.signAdvancedDetails.addEventListener("toggle", () => {
          if (els.signAdvancedDetails.open) {
            requestAnimationFrame(() => {
              els.signAdvancedDetails.scrollIntoView({
                behavior: prefersReducedMotion() ? "auto" : "smooth",
                block: "nearest",
              });
            });
          }
        });
      }

      let signsClearConfirmTimer = null;
      if (els.signsClearBtn) {
        const resetSignsClearConfirm = () => {
          clearTimeout(signsClearConfirmTimer);
          els.signsClearBtn.dataset.confirm = "0";
          els.signsClearBtn.textContent = "Limpiar";
          document.removeEventListener("click", onOutsideClearClick, true);
          document.removeEventListener("keydown", onClearEscKey);
        };
        const onOutsideClearClick = (evt) => {
          if (els.signsClearBtn && !els.signsClearBtn.contains(evt.target)) {
            resetSignsClearConfirm();
          }
        };
        const onClearEscKey = (evt) => {
          if (evt.key === "Escape") resetSignsClearConfirm();
        };
        els.signsClearBtn.addEventListener("click", () => {
          if (state.signs.items.length > 1 || (state.signs.items[0] && ((state.signs.items[0].rows || []).length || (state.signs.items[0].packGroups || []).length))) {
            if (els.signsClearBtn.dataset.confirm !== "1") {
              playSound("tap");
              els.signsClearBtn.dataset.confirm = "1";
              els.signsClearBtn.textContent = "¿Borrar todo?";
              showToast("Toca «¿Borrar todo?» otra vez para reiniciar, o fuera para cancelar");
              clearTimeout(signsClearConfirmTimer);
              signsClearConfirmTimer = setTimeout(resetSignsClearConfirm, 6500);
              setTimeout(() => {
                document.addEventListener("click", onOutsideClearClick, true);
                document.addEventListener("keydown", onClearEscKey);
              }, 0);
              return;
            }
          }
          resetSignsClearConfirm();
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

      if (els.signsPreviewExportBtn && els.signsExportPdfBtn) {
        els.signsPreviewExportBtn.addEventListener("click", () => {
          els.signsExportPdfBtn.click();
        });
      }

      if (els.signsPreviewPrintBtn && els.signsPrintBtn) {
        els.signsPreviewPrintBtn.addEventListener("click", () => {
          els.signsPrintBtn.click();
        });
      }

      if (els.signsPrintBtn) {
        els.signsPrintBtn.addEventListener("click", async () => {
          if (!window.CannonSignPdf || typeof window.CannonSignPdf.printSignsPdf !== "function") return;
          els.signsPrintBtn.disabled = true;
          if (els.signsPreviewPrintBtn) els.signsPreviewPrintBtn.disabled = true;
          try {
            const res = await window.CannonSignPdf.printSignsPdf(state.signs.items);
            if (res && res.ok) {
              playSound("save");
              if (res.savedToDownloads) {
                showToast("PDF descargado para imprimir");
              } else if (res.openedTab) {
                showToast("PDF abierto en una pestaña nueva para imprimir");
              } else {
                showToast("Abriendo ventana de impresión...");
              }
            } else {
              showToast((res && res.error) || "No se pudo preparar la impresión");
            }
          } catch (err) {
            showToast(String(err && err.message ? err.message : err));
          } finally {
            els.signsPrintBtn.disabled = false;
            if (els.signsPreviewPrintBtn) els.signsPreviewPrintBtn.disabled = false;
          }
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
            const prevTpl = active.template;
            active.mode = nextMode;
            active.template = nextMode === "full" ? "full_pct_table" : "list";
            if (prevTpl === "pack") {
              convertPackGroupsToRows(active);
            }
            deriveSignTitleAndBrand(active);
            if (nextMode === "full" && !active._heroBadgeManual) {
              active.heroBadge = active.rows && active.rows.length ? computeSignHeroBadge(active.rows, "") : "";
            }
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
            if (active.logo === "custom_image") {
              loadCustomSignHeaders();
              if (!active.customHeaderUrl && state.signs.customHeaders && state.signs.customHeaders[0]) {
                active.customHeaderUrl = state.signs.customHeaders[0].url;
              }
            }
            if (active.logo === "custom_text") {
              if (!active.headerLine1) active.headerLine1 = "OFERTA ESPECIAL";
              if (!active.headerLine2) active.headerLine2 = "CANNON HOME";
            }
            persistSigns();
            renderSignContentEditor(active);
            renderSignPreview();
          });
        });
      }

      if (els.signHeaderFileInput) {
        els.signHeaderFileInput.addEventListener("change", async (e) => {
          const file = e.target.files && e.target.files[0];
          e.target.value = "";
          if (!file) return;
          const active = getActiveSign();
          if (!active) return;
          if (file.size > 8 * 1024 * 1024) {
            showToast("La imagen no debe superar 8 MB");
            return;
          }
          const baseName = file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || "Logo campaña";
          try {
            if (canTalkToBackend()) {
              const fd = new FormData();
              fd.append("file", file);
              fd.append("name", baseName);
              const res = await fetch("/api/sign-headers", { method: "POST", credentials: "same-origin", body: fd });
              if (!res.ok) throw new Error(`HTTP ${res.status}`);
              const data = await res.json();
              if (data.header && data.header.url) {
                state.signs.customHeaders = [data.header].concat(
                  (state.signs.customHeaders || []).filter((x) => x.id !== data.header.id)
                );
                writeJson("cannon-custom-headers", state.signs.customHeaders);
                active.logo = "custom_image";
                active.customHeaderUrl = data.header.url;
                playSound("save");
                showToast("Encabezado guardado para todo el equipo");
                persistSigns();
                renderSignContentEditor(active);
                renderSignPreview();
                return;
              }
            }
          } catch {
            // Fallback to local DataURL
          }
          const reader = new FileReader();
          reader.onload = () => {
            const url = String(reader.result || "");
            if (!url) return;
            const localHdr = { id: "local_" + Date.now().toString(36), name: baseName, url };
            state.signs.customHeaders = [localHdr].concat(state.signs.customHeaders || []).slice(0, 8);
            writeJson("cannon-custom-headers", state.signs.customHeaders);
            active.logo = "custom_image";
            active.customHeaderUrl = url;
            playSound("save");
            showToast("Encabezado cargado localmente");
            persistSigns();
            renderSignContentEditor(active);
            renderSignPreview();
          };
          reader.readAsDataURL(file);
        });
      }

      if (els.signHeaderLine1Input) {
        els.signHeaderLine1Input.addEventListener("input", () => {
          const active = getActiveSign();
          if (!active) return;
          active.headerLine1 = els.signHeaderLine1Input.value;
          persistSigns();
          renderSignPreview();
        });
      }
      if (els.signHeaderLine2Input) {
        els.signHeaderLine2Input.addEventListener("input", () => {
          const active = getActiveSign();
          if (!active) return;
          active.headerLine2 = els.signHeaderLine2Input.value;
          persistSigns();
          renderSignPreview();
        });
      }

      // Visual Editor Toggle & Word-style Design Toolbar
      if (els.signsVisualEditBtn) {
        els.signsVisualEditBtn.addEventListener("click", () => {
          playSound("tap");
          setVisualEditMode(!state.signs.visualEditMode);
        });
      }
      if (els.signLaunchVisualEditBtn) {
        els.signLaunchVisualEditBtn.addEventListener("click", () => {
          playSound("tap");
          setVisualEditMode(true);
          if (els.signsDesignToolbar && window.innerWidth >= 768) {
            els.signsDesignToolbar.scrollIntoView({ behavior: "smooth", block: "nearest" });
          }
        });
      }
      if (els.signElSelect) {
        els.signElSelect.addEventListener("change", () => {
          playSound("tap");
          state.signs.selectedEl = els.signElSelect.value;
          renderSignPreview();
        });
      }
      if (els.signFontSelect) {
        els.signFontSelect.addEventListener("change", () => {
          const active = getActiveSign();
          if (!active) return;
          playSound("tap");
          ensureSignStyle(active).fontFamily = els.signFontSelect.value;
          persistSigns();
          renderSignPreview();
        });
      }
      if (els.signSizeMinusBtn) {
        els.signSizeMinusBtn.addEventListener("click", () => {
          const active = getActiveSign();
          if (!active) return;
          playSound("tap");
          const m = getActiveElementMetrics(active, state.signs.selectedEl);
          applyElementSize(active, state.signs.selectedEl, m.size - m.step);
          persistSigns();
          renderSignPreview();
        });
      }
      if (els.signSizePlusBtn) {
        els.signSizePlusBtn.addEventListener("click", () => {
          const active = getActiveSign();
          if (!active) return;
          playSound("tap");
          const m = getActiveElementMetrics(active, state.signs.selectedEl);
          applyElementSize(active, state.signs.selectedEl, m.size + m.step);
          persistSigns();
          renderSignPreview();
        });
      }
      if (els.signSizeInput) {
        els.signSizeInput.addEventListener("input", () => {
          const active = getActiveSign();
          if (!active) return;
          const v = Number(els.signSizeInput.value);
          if (!Number.isFinite(v) || v < 6) return;
          applyElementSize(active, state.signs.selectedEl, v);
          persistSigns();
          renderSignPreview();
        });
      }
      if (els.signSizePreset) {
        els.signSizePreset.addEventListener("change", () => {
          const active = getActiveSign();
          if (!active || !els.signSizePreset.value) return;
          playSound("tap");
          const val = applyElementSize(active, state.signs.selectedEl, Number(els.signSizePreset.value));
          if (els.signSizeInput) els.signSizeInput.value = String(val);
          persistSigns();
          renderSignPreview();
        });
      }
      if (els.signBoldBtn) {
        els.signBoldBtn.addEventListener("click", () => {
          const active = getActiveSign();
          if (!active) return;
          playSound("tap");
          const m = getActiveElementMetrics(active, state.signs.selectedEl);
          applyElementBold(active, state.signs.selectedEl, !m.bold);
          persistSigns();
          renderSignPreview();
        });
      }
      if (els.signCurrToggleBtn && els.signCurrencyPanel) {
        els.signCurrToggleBtn.addEventListener("click", () => {
          playSound("tap");
          const nextShow = els.signCurrencyPanel.hidden;
          els.signCurrencyPanel.hidden = !nextShow;
          els.signCurrToggleBtn.classList.toggle("is-active", nextShow);
          els.signCurrToggleBtn.setAttribute("aria-pressed", nextShow ? "true" : "false");
        });
      }
      if (els.signCurrModeSeg) {
        els.signCurrModeSeg.querySelectorAll("[data-curr-mode]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const active = getActiveSign();
            if (!active) return;
            playSound("tap");
            ensureSignStyle(active).currencyMode = btn.dataset.currMode;
            persistSigns();
            renderSignPreview();
          });
        });
      }
      if (els.signCurrMinusBtn) {
        els.signCurrMinusBtn.addEventListener("click", () => {
          const active = getActiveSign();
          if (!active) return;
          playSound("tap");
          const st = ensureSignStyle(active);
          st.currencyScale = Math.max(45, (st.currencyScale || 100) - 5);
          persistSigns();
          renderSignPreview();
        });
      }
      if (els.signCurrPlusBtn) {
        els.signCurrPlusBtn.addEventListener("click", () => {
          const active = getActiveSign();
          if (!active) return;
          playSound("tap");
          const st = ensureSignStyle(active);
          st.currencyScale = Math.min(130, (st.currencyScale || 100) + 5);
          persistSigns();
          renderSignPreview();
        });
      }
      if (els.signCurrScaleInput) {
        els.signCurrScaleInput.addEventListener("input", () => {
          const active = getActiveSign();
          if (!active) return;
          const v = Number(els.signCurrScaleInput.value);
          if (!Number.isFinite(v)) return;
          ensureSignStyle(active).currencyScale = Math.max(45, Math.min(130, Math.round(v)));
          persistSigns();
          renderSignPreview();
        });
      }
      if (els.signCurrBoldBtn) {
        els.signCurrBoldBtn.addEventListener("click", () => {
          const active = getActiveSign();
          if (!active) return;
          playSound("tap");
          const st = ensureSignStyle(active);
          st.currencyBold = st.currencyBold === null ? true : st.currencyBold === true ? false : null;
          persistSigns();
          renderSignPreview();
          showToast(
            st.currencyBold === null
              ? "Signo $: sigue la negrita del precio"
              : st.currencyBold
              ? "Signo $: siempre negrita"
              : "Signo $: sin negrita"
          );
        });
      }
      if (els.signsDesignToolbar) {
        els.signsDesignToolbar.querySelectorAll("[data-nudge]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const active = getActiveSign();
            if (!active) return;
            playSound("tap");
            const [dx, dy] = btn.dataset.nudge.split(",").map(Number);
            const elSt = ensureElStyle(active, state.signs.selectedEl);
            elSt.x = Math.round(((elSt.x || 0) + dx) * 10) / 10;
            elSt.y = Math.round(((elSt.y || 0) + dy) * 10) / 10;
            persistSigns();
            renderSignPreview();
          });
        });
      }
      if (els.signCenterXBtn) {
        els.signCenterXBtn.addEventListener("click", () => {
          const active = getActiveSign();
          if (!active) return;
          playSound("tap");
          ensureElStyle(active, state.signs.selectedEl).x = 0;
          persistSigns();
          renderSignPreview();
        });
      }
      if (els.signResetElBtn) {
        els.signResetElBtn.addEventListener("click", () => {
          const active = getActiveSign();
          if (!active) return;
          playSound("tap");
          const st = ensureSignStyle(active);
          delete st.elements[state.signs.selectedEl];
          persistSigns();
          renderSignPreview();
        });
      }
      if (els.signResetAllStyleBtn) {
        els.signResetAllStyleBtn.addEventListener("click", () => {
          const active = getActiveSign();
          if (!active) return;
          playSound("remove");
          active.style = { fontFamily: "montserrat", currencyMode: "space", currencyBold: null, currencyScale: 100, elements: {} };
          persistSigns();
          renderSignPreview();
          showToast("Diseño restablecido a Montserrat por defecto");
        });
      }

      // Direct Pointer Drag & Corner Resize on Preview Paper
      if (els.signsPaperStage) {
        let dragState = null;

        els.signsPaperStage.addEventListener("pointerdown", (e) => {
          if (!state.signs.visualEditMode) return;
          const active = getActiveSign();
          if (!active) return;
          const resizeHandle = e.target.closest("[data-resize-el]");
          const targetEl = e.target.closest(".sign-slot.is-active-slot [data-sign-el]");
          if (!resizeHandle && !targetEl) return;

          const elKey = resizeHandle ? resizeHandle.dataset.resizeEl : targetEl.dataset.signEl;
          const domTarget = resizeHandle ? resizeHandle.closest("[data-sign-el]") : targetEl;
          const paperEl = els.signsPaperStage.querySelector(".sign-paper");
          if (!domTarget || !paperEl) return;

          e.preventDefault();
          e.stopPropagation();

          const changedSel = state.signs.selectedEl !== elKey;
          state.signs.selectedEl = elKey;
          const paperRect = paperEl.getBoundingClientRect();
          const ptPerPx = 612 / Math.max(100, paperRect.width);
          const elSt = ensureElStyle(active, elKey);
          const metrics = getActiveElementMetrics(active, elKey);

          dragState = {
            mode: resizeHandle ? "resize" : "move",
            elKey,
            domTarget,
            startX: e.clientX,
            startY: e.clientY,
            origX: Number(elSt.x) || 0,
            origY: Number(elSt.y) || 0,
            origSize: metrics.size,
            isImage: metrics.isImage,
            ptPerPx,
            moved: false,
            pointerId: e.pointerId,
          };

          if (changedSel) {
            renderDesignToolbar();
            els.signsPaperStage.querySelectorAll(".is-el-selected").forEach((n) => n.classList.remove("is-el-selected"));
            domTarget.classList.add("is-el-selected");
          }

          try {
            els.signsPaperStage.setPointerCapture(e.pointerId);
          } catch {}
        });

        els.signsPaperStage.addEventListener("pointermove", (e) => {
          if (!dragState) return;
          const active = getActiveSign();
          if (!active) return;
          const dxPx = e.clientX - dragState.startX;
          const dyPx = e.clientY - dragState.startY;
          if (!dragState.moved && Math.hypot(dxPx, dyPx) < 3) return;
          dragState.moved = true;

          const elSt = ensureElStyle(active, dragState.elKey);
          const guide = document.getElementById("signSnapGuideX");

          if (dragState.mode === "move") {
            let nextX = dragState.origX + dxPx * dragState.ptPerPx;
            const nextY = Math.max(-240, Math.min(240, dragState.origY + dyPx * dragState.ptPerPx));
            if (Math.abs(nextX) < 5) {
              nextX = 0;
              if (guide) guide.hidden = false;
            } else if (guide) {
              guide.hidden = true;
            }
            nextX = Math.max(-220, Math.min(220, nextX));
            elSt.x = Math.round(nextX * 10) / 10;
            elSt.y = Math.round(nextY * 10) / 10;
            dragState.domTarget.style.transform = `translate(${ptToCqw(elSt.x)}, ${ptToCqw(elSt.y)})`;
          } else {
            const deltaPt = (dxPx + dyPx) * 0.5 * dragState.ptPerPx * (dragState.isImage ? 1.4 : 0.45);
            const applied = applyElementSize(active, dragState.elKey, dragState.origSize + deltaPt);
            if (els.signSizeInput) els.signSizeInput.value = String(applied);
            if (dragState.isImage) {
              const img = dragState.domTarget.querySelector("img");
              if (img) {
                img.style.width = ptToCqw(applied);
                img.style.maxHeight = "none";
              }
            } else if (dragState.elKey === "title" || dragState.elKey === "subtitle" || dragState.elKey === "footer") {
              dragState.domTarget.style.fontSize = ptToCqw(applied);
            } else if (dragState.elKey === "header") {
              const l2 = dragState.domTarget.querySelector(".sp-ht-l2");
              const l1 = dragState.domTarget.querySelector(".sp-ht-l1");
              if (l2) l2.style.fontSize = ptToCqw(applied);
              if (l1) l1.style.fontSize = ptToCqw(Math.max(9, applied * 0.78));
            } else if (dragState.elKey === "hero") {
              const sc = applied / 132;
              const dig = dragState.domTarget.querySelector(".sp-pct-digits");
              const sym = dragState.domTarget.querySelector(".sp-pct-sym");
              const wrd = dragState.domTarget.querySelector(".sp-pct-word");
              const hst = dragState.domTarget.querySelector(".sp-pct-hasta");
              if (dig) dig.style.fontSize = ptToCqw(applied);
              if (sym) sym.style.fontSize = ptToCqw(Math.max(16, 72 * sc));
              if (wrd) wrd.style.fontSize = ptToCqw(Math.max(12, 34 * sc));
              if (hst) hst.style.fontSize = ptToCqw(Math.max(11, 18 * sc));
            }
          }
        });

        const endDrag = () => {
          if (!dragState) return;
          const hadMoved = dragState.moved;
          const guide = document.getElementById("signSnapGuideX");
          if (guide) guide.hidden = true;
          try {
            els.signsPaperStage.releasePointerCapture(dragState.pointerId);
          } catch {}
          dragState = null;
          if (hadMoved) {
            persistSigns();
            renderSignPreview();
          } else {
            renderSignPreview();
          }
        };

        els.signsPaperStage.addEventListener("pointerup", endDrag);
        els.signsPaperStage.addEventListener("pointercancel", endDrag);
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
          active._heroBadgeManual = Boolean(String(els.signHeroBadgeInput.value || "").trim());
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

      if (els.signBulkPctApplyBtn && els.signBulkPctInput) {
        const applyBulkPct = () => {
          const active = getActiveSign();
          if (!active || active.template === "pack") return;
          const rows = Array.isArray(active.rows) ? active.rows : [];
          if (!rows.length) {
            showToast("Agrega al menos un producto al cartel primero");
            return;
          }
          const rawVal = String(els.signBulkPctInput.value || "").replace(",", ".").trim();
          const pct = Number(rawVal);
          if (rawVal === "" || !Number.isFinite(pct) || pct < 0 || pct >= 100) {
            showToast("Escribe un porcentaje entre 0 y 99");
            els.signBulkPctInput.focus();
            return;
          }
          const api = signApi();
          let updated = 0;
          rows.forEach((row) => {
            if (!row) return;
            if (!row._origSaved) {
              row._origBeforeText = row.beforeText || "";
              row._origAfterText = row.afterText || "";
              row._origPctOff = row.pctOff || 0;
              row._origSaved = true;
            }
            const base = parseClpDigits(row.beforeText || row._origBeforeText || row.afterText || row._origAfterText);
            if (base <= 0) return;
            if (pct === 0) {
              row.beforeText = "";
              row.afterText = api.formatClp(base);
              row.pctOff = 0;
            } else {
              row.beforeText = api.formatClp(base);
              row.afterText = api.formatClp(calcCannonDiscountPrice(base, pct));
              row.pctOff = Math.round(pct * 10) / 10;
            }
            updated += 1;
          });
          if (!updated) {
            showToast("No hay precios base para calcular el descuento");
            return;
          }
          active._lastBulkPct = pct;
          if (active.template === "full_pct_table" && !active._heroBadgeManual) {
            active.heroBadge = pct > 0 ? `${Math.round(pct)}% Dcto` : "";
          }
          playSound("save");
          persistSigns();
          renderSignsStudio();
          showToast(
            pct === 0
              ? `Precios dejados sin descuento (${updated} ${updated === 1 ? "fila" : "filas"})`
              : `Aplicado -${pct}% a ${updated} ${updated === 1 ? "medida" : "medidas"}`
          );
        };
        els.signBulkPctApplyBtn.addEventListener("click", applyBulkPct);
        els.signBulkPctInput.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            applyBulkPct();
          }
        });
      }

      if (els.signBulkPctResetBtn) {
        els.signBulkPctResetBtn.addEventListener("click", () => {
          const active = getActiveSign();
          if (!active || !Array.isArray(active.rows)) return;
          active.rows.forEach((row) => {
            if (!row || !row._origSaved) return;
            row.beforeText = row._origBeforeText || "";
            row.afterText = row._origAfterText || "";
            row.pctOff = row._origPctOff || 0;
            delete row._origBeforeText;
            delete row._origAfterText;
            delete row._origPctOff;
            delete row._origSaved;
          });
          delete active._lastBulkPct;
          if (els.signBulkPctInput) els.signBulkPctInput.value = "";
          if (active.template === "full_pct_table" && !active._heroBadgeManual) {
            active.heroBadge = computeSignHeroBadge(active.rows, "");
          }
          playSound("tap");
          persistSigns();
          renderSignsStudio();
          showToast("Precios restaurados al original");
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
                title: active.title || "Nuevo pack",
                tiers: [{ qtyLabel: "2 ×", priceText: "" }],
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

      if (els.signAdvCloseBtn) {
        els.signAdvCloseBtn.addEventListener("click", () => {
          playSound("tap");
          if (els.signAdvancedDetails) els.signAdvancedDetails.open = false;
          scrollSignsEditorToTop();
        });
      }

      if (els.signAdvPreviewBtn) {
        els.signAdvPreviewBtn.addEventListener("click", () => {
          playSound("tap");
          setSignsMobilePane("preview");
          if (els.signsWorkspace) els.signsWorkspace.scrollTop = 0;
        });
      }

      if (els.signsExpandPreviewBtn && els.signsStudioGrid) {
        els.signsExpandPreviewBtn.addEventListener("click", () => {
          playSound("tap");
          const zoomed = els.signsStudioGrid.classList.toggle("is-tabp-zoomed");
          els.signsExpandPreviewBtn.textContent = zoomed ? "Volver al editor" : "Ampliar vista";
        });
      }
    }


  /* ========================================================================
     Event Wiring & Boot
     ======================================================================== */

  function syncResponsivePlaceholders() {
    if (els.searchInput) {
      els.searchInput.placeholder =
        window.innerWidth <= 420
          ? "Buscar..."
          : window.innerWidth <= 600
          ? "Buscar producto o SKU..."
          : "Buscar producto, color, medida o código...";
    }
    if (els.cardSizeLabel) {
      const label = CARD_SIZE_LABELS[state.cardSize] || "Grande";
      els.cardSizeLabel.textContent = window.innerWidth <= 440 ? label : `Vista: ${label}`;
    }
  }

  function init() {
    const isNativeApk = Boolean(window.CannonSync && window.CannonSync.hasNativeBridge());
    document.body.classList.toggle("is-native-apk", isNativeApk);
    syncResponsivePlaceholders();
    let resizeHydrateTimer = null;
    window.addEventListener(
      "resize",
      () => {
        syncResponsivePlaceholders();
        if (els.productDialog && els.productDialog.open && state.detail.productId) {
          clearTimeout(resizeHydrateTimer);
          resizeHydrateTimer = setTimeout(() => {
            if (els.productDialog.open) hydrateDetailModal();
          }, 80);
        }
      },
      { passive: true }
    );
    rebuildCatalogIndex();
    applyTheme(state.theme);
    applyTextScale(state.textScale);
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
      state.inStockOnly = false;
      state.storeOffersOnly = false;
      els.searchInput.value = "";
      els.clearSearchBtn.hidden = true;
      syncCategoryButtons();
      renderGrid();
    });

    const triggerManualSyncNow = async () => {
      playSound("tap");
      if (state.offline) {
        showToast("Modo sin internet activado");
        return;
      }
      if (!canTalkToBackend()) {
        refreshSettingsStats();
        applyOfflineState();
        openDialog(els.settingsDialog, els.settingsTitle);
        return;
      }
      const ok = await bootstrapFromBackend(true);
      if (ok) {
        playSound("save");
        showToast("Sincronizado con el servidor");
      } else {
        showToast("Sin conexión al servidor · trabajando local");
      }
    };

    if (els.desktopSyncCard) {
      els.desktopSyncCard.addEventListener("click", triggerManualSyncNow);
    }
    if (els.pcThemeToggleBtn) {
      els.pcThemeToggleBtn.addEventListener("click", () => {
        playSound("tap");
        const nextTheme = isEffectiveDark(state.theme) ? "light" : "dark";
        applyTheme(nextTheme);
      });
    }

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

    const openSettingsSheet = () => {
      playSound("tap");
      refreshSettingsStats();
      applyOfflineState();
      openDialog(els.settingsDialog, els.settingsTitle);
    };
    els.openSettingsBtn.addEventListener("click", openSettingsSheet);
    if (els.mobileSettingsBtn) els.mobileSettingsBtn.addEventListener("click", openSettingsSheet);
    if (els.signsMobileSettingsBtn) els.signsMobileSettingsBtn.addEventListener("click", openSettingsSheet);
    if (els.restoreNavidadPricesBtn) {
      els.restoreNavidadPricesBtn.addEventListener("click", () => {
        playSound("save");
        applyPriceSource("store");
        renderGrid();
        syncCartBadges(false);
        if (els.productDialog.open) hydrateDetailModal();
        showToast("Mostrando precios oficiales Navidad de tienda");
      });
    }
    if (els.catalogSortSelect) {
      els.catalogSortSelect.addEventListener("change", () => {
        playSound("tap");
        state.sortBy = els.catalogSortSelect.value || "default";
        renderGrid();
      });
    }
    els.statusPillBtn.addEventListener("click", triggerManualSyncNow);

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
      state.inStockOnly = false;
      state.storeOffersOnly = false;
      state.sortBy = "default";
      els.searchInput.value = "";
      els.clearSearchBtn.hidden = true;
      if (els.catalogSortSelect) els.catalogSortSelect.value = "default";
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

    if (els.inStockOnlyFilterBtn) {
      els.inStockOnlyFilterBtn.addEventListener("click", () => {
        playSound("tap");
        state.inStockOnly = !state.inStockOnly;
        renderGrid();
      });
    }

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
            : "Tarjetas tamaño grande"
        );
      });
    }

    // Product Grid click + quick hover actions + keyboard activation
    els.productGrid.addEventListener("click", (e) => {
      const quickBtn = e.target.closest(".card-quick-btn[data-quick-action]");
      const card = e.target.closest(".product-card[data-product-id]");
      if (!card) return;
      const product = getProductById(card.dataset.productId);
      if (!product) return;

      if (quickBtn) {
        e.stopPropagation();
        const bestVariant = getCardSummary(product).bestVariant || (product.variants || [])[0];
        if (!bestVariant) return;
        if (quickBtn.dataset.quickAction === "cart") {
          animateFlyToCart(quickBtn);
          addToCart(product.id, bestVariant.sku, 1);
        } else if (quickBtn.dataset.quickAction === "sign") {
          playSound("add");
          sendProductToSignsStudio(product, bestVariant);
        }
        return;
      }

      openProductDetail(product.id, null, card);
    });

    els.productGrid.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const card = e.target.closest(".product-card[data-product-id]");
      if (!card || e.target.closest(".card-quick-btn")) return;
      e.preventDefault();
      openProductDetail(card.dataset.productId, null, card);
    });

    if (els.detailAdminDetails) {
      els.detailAdminDetails.addEventListener("toggle", () => {
        if (els.detailAdminDetails.open) {
          requestAnimationFrame(() => {
            els.detailAdminDetails.scrollIntoView({
              behavior: prefersReducedMotion() ? "auto" : "smooth",
              block: "nearest",
            });
          });
        }
      });
    }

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
    if (els.scannerZoomBtn) {
      els.scannerZoomBtn.addEventListener("click", async () => {
        if (!scannerState.track) return;
        const nextZoom = !scannerState.zoomOn;
        const target = nextZoom ? scannerState.zoomTarget : scannerState.zoomMin;
        try {
          await scannerState.track.applyConstraints({ advanced: [{ zoom: target }] });
          scannerState.zoomOn = nextZoom;
          els.scannerZoomBtn.setAttribute("aria-pressed", String(nextZoom));
          if (els.scannerZoomLabel) {
            els.scannerZoomLabel.textContent = nextZoom ? `Zoom ${target.toFixed(1)}×` : "Zoom 1×";
          }
          playSound("tap");
        } catch {
          showToast("Zoom no compatible en este lente");
        }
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
    if (els.scannerViewfinder) {
      els.scannerViewfinder.addEventListener("click", async (e) => {
        if (e.target && e.target.closest && e.target.closest("button")) return;
        if (els.scannerReticle) {
          els.scannerReticle.classList.remove("is-refocus");
          void els.scannerReticle.offsetWidth;
          els.scannerReticle.classList.add("is-refocus");
          setTimeout(() => {
            if (els.scannerReticle) els.scannerReticle.classList.remove("is-refocus");
          }, 260);
        }
        if (!scannerState.track || typeof scannerState.track.getCapabilities !== "function") return;
        try {
          const caps = scannerState.track.getCapabilities() || {};
          if (Array.isArray(caps.focusMode) && caps.focusMode.includes("continuous")) {
            await scannerState.track.applyConstraints({ advanced: [{ focusMode: "continuous" }] });
          }
        } catch {}
      });
    }
    els.demoScanBtns.forEach((btn) => {
      btn.addEventListener("click", () => triggerScanLookup(btn.dataset.scanSku));
    });
    if (els.scannerSkuInput) {
      els.scannerSkuInput.addEventListener("input", clearScannerInlineError);
      els.scannerSkuInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          if (els.scannerSkuInput.value.trim()) {
            triggerScanLookup(els.scannerSkuInput.value);
          }
        }
      });
    }
    if (els.detailWebCheckBtn) {
      els.detailWebCheckBtn.addEventListener("click", () => {
        playSound("tap");
        runDetailWebCheck();
      });
    }
    if (els.scannerWebLookupBtn) {
      els.scannerWebLookupBtn.addEventListener("click", () => {
        playSound("tap");
        runScannerWebLookup();
      });
    }
    els.scannerManualForm.addEventListener("submit", (e) => {
      e.preventDefault();
      if (els.scannerSkuInput.value.trim()) {
        triggerScanLookup(els.scannerSkuInput.value);
      }
    });

    if (els.advancedToolsDetails) {
      els.advancedToolsDetails.addEventListener("toggle", () => {
        if (els.advancedToolsDetails.open) {
          requestAnimationFrame(() => {
            els.advancedToolsDetails.scrollIntoView({
              behavior: prefersReducedMotion() ? "auto" : "smooth",
              block: "start",
            });
          });
        }
      });
    }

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
      els.syncWebBtn.addEventListener("click", () => {
        if (!hasSyncChannel()) {
          playSound("tap");
          showToast("Lista local al día · Sin servidor conectado en Configuración avanzada");
          return;
        }
        syncWebCatalog();
      });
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
    if (els.textScaleSegBtns) {
      els.textScaleSegBtns.forEach((btn) => {
        btn.addEventListener("click", () => {
          playSound("tap");
          applyTextScale(btn.dataset.textScale);
        });
      });
    }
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
    let resetConfirmTimer = null;
    els.resetDemoDataBtn.addEventListener("click", () => {
      if (els.resetDemoDataBtn.dataset.confirm !== "1") {
        playSound("tap");
        els.resetDemoDataBtn.dataset.confirm = "1";
        els.resetDemoDataBtn.textContent = "Toca de nuevo para confirmar";
        clearTimeout(resetConfirmTimer);
        resetConfirmTimer = setTimeout(() => {
          els.resetDemoDataBtn.dataset.confirm = "0";
          els.resetDemoDataBtn.textContent = "Restablecer cambios locales";
        }, 4200);
        return;
      }
      clearTimeout(resetConfirmTimer);
      els.resetDemoDataBtn.dataset.confirm = "0";
      els.resetDemoDataBtn.textContent = "Restablecer cambios locales";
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
      state.outOfStock = buildDefaultOutOfStockMap(CATALOG);
      syncCartBadges(false);
      renderGrid();
      refreshSettingsStats();
      showToast("Datos locales restablecidos");
    });

    window.__cannonHandleBack = () => {
      const openDialogs = [
        document.getElementById("cannonAdminDialog"),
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
      if (state.activeView === "signs" && els.signsStudioGrid && els.signsStudioGrid.classList.contains("is-tabp-zoomed")) {
        els.signsStudioGrid.classList.remove("is-tabp-zoomed");
        if (els.signsExpandPreviewBtn) els.signsExpandPreviewBtn.textContent = "Ampliar vista";
        return true;
      }
      if (state.activeView === "signs") {
        setActiveView("catalog");
        return true;
      }
      return false;
    };
    // Desktop Web Keyboard Shortcuts (/ Search, Ctrl+K, Alt+1/2/3, Ctrl+P in Carteles)
    document.addEventListener("keydown", (e) => {
      const tag = (document.activeElement && document.activeElement.tagName) || "";
      const isTyping = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

      if (e.key === "Escape") {
        if (window.__cannonHandleBack && document.querySelector("dialog[open]")) {
          e.preventDefault();
          window.__cannonHandleBack();
        } else if (els.signsStudioGrid && els.signsStudioGrid.classList.contains("is-tabp-zoomed")) {
          e.preventDefault();
          els.signsStudioGrid.classList.remove("is-tabp-zoomed");
          if (els.signsExpandPreviewBtn) els.signsExpandPreviewBtn.textContent = "Ampliar vista";
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (els.signPickerDialog && els.signPickerDialog.open && els.signPickerModalSearch) {
          els.signPickerModalSearch.focus();
          els.signPickerModalSearch.select();
        } else if (els.searchInput) {
          setActiveView("catalog");
          els.searchInput.focus();
          els.searchInput.select();
        }
        return;
      }

      if (e.key === "/" && !isTyping && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (els.signPickerDialog && els.signPickerDialog.open && els.signPickerModalSearch) {
          els.signPickerModalSearch.focus();
        } else if (els.searchInput) {
          setActiveView("catalog");
          els.searchInput.focus();
        }
        return;
      }

      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        if (e.key === "1") {
          e.preventDefault();
          setActiveView("catalog");
        } else if (e.key === "2") {
          e.preventDefault();
          setActiveView("signs");
        } else if (e.key === "3") {
          e.preventDefault();
          openCartDrawer();
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p" && state.activeView === "signs") {
        if (!document.querySelector("dialog[open]") && els.signsExportPdfBtn) {
          e.preventDefault();
          els.signsExportPdfBtn.click();
        }
      }
    });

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
    }, 30000);
    setInterval(() => {
      if (!document.hidden) applyOfflineState();
    }, 60000);
    window.CannonReloadCatalog = () => bootstrapFromBackend(true);
    bootstrapFromBackend();
  }

  init();
})();
