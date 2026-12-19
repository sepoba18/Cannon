/**
 * CannonSignPdf — Printable US Letter Price Sign Generator (2-per-sheet & Full-page).
 * Embeds real Montserrat TrueType fonts (Regular & Bold), supports Helvetica & Times,
 * per-element Word-style font sizes (pt), bold toggles, "$" currency styling,
 * X/Y offset positioning, custom uploaded header images (PNG/WebP/JPG -> white-bg JPEG),
 * and editable text campaign headers.
 */
(function (root) {
  "use strict";

  const PAGE_W = 612; // 8.5 in US Letter
  const PAGE_H = 792; // 11 in US Letter
  const MARGIN = 36; // Centers 540x720 frame cleanly on US Letter
  const SLIDE_W = PAGE_W - MARGIN * 2; // 540 pt
  const HALF_H = 360; // Half-sheet height inside 720 pt frame
  const CENTER_X = PAGE_W / 2; // 306 pt
  const TEAL = [29 / 255, 154 / 255, 120 / 255]; // #1D9A78
  const BLACK = [0, 0, 0];

  const WORD_FONT_SIZES = [
    8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 26, 28, 32, 36, 40, 44, 48, 56, 64, 72, 84, 96, 112, 132,
  ];

  const FONT_FAMILIES = [
    { id: "montserrat", label: "Montserrat", css: '"Montserrat", sans-serif' },
    { id: "helvetica", label: "Helvetica / Arial", css: 'Helvetica, Arial, sans-serif' },
    { id: "times", label: "Times (Clásica)", css: '"Times New Roman", Times, serif' },
  ];

  const WIN_ANSI_MAP = {
    0x20ac: 0x80,
    0x201a: 0x82,
    0x0192: 0x83,
    0x201e: 0x84,
    0x2026: 0x85,
    0x2020: 0x86,
    0x2021: 0x87,
    0x02c6: 0x88,
    0x2030: 0x89,
    0x0160: 0x8a,
    0x2039: 0x8b,
    0x0152: 0x8c,
    0x017d: 0x8e,
    0x2018: 0x91,
    0x2019: 0x92,
    0x201c: 0x93,
    0x201d: 0x94,
    0x2022: 0x95,
    0x2013: 0x96,
    0x2014: 0x97,
    0x02dc: 0x98,
    0x2122: 0x99,
    0x0161: 0x9a,
    0x203a: 0x9b,
    0x0153: 0x9c,
    0x017e: 0x9e,
    0x0178: 0x9f,
    0x00d7: 0xd7,
  };

  const WIN_ANSI_TO_UNICODE = {};
  Object.keys(WIN_ANSI_MAP).forEach((u) => {
    WIN_ANSI_TO_UNICODE[WIN_ANSI_MAP[u]] = Number(u);
  });

  // Fallback Helvetica / Times width approximations (em * 1000)
  const NARROW_CHARS = "iltfrjIJ.,:;!'|()[]{}/\\ ";
  const WIDE_CHARS = "MWQGOCDmw@#%&";

  function approxBuiltinWidth(str, fontSize, isBold, fontKey) {
    const s = String(str || "");
    const serifFactor = fontKey === "times" ? 0.93 : 1.0;
    let units = 0;
    for (let i = 0; i < s.length; i += 1) {
      const ch = s[i];
      if (ch === " ") units += 278;
      else if (NARROW_CHARS.indexOf(ch) !== -1) units += 320;
      else if (WIDE_CHARS.indexOf(ch) !== -1) units += isBold ? 790 : 750;
      else if (ch >= "A" && ch <= "Z") units += isBold ? 700 : 665;
      else if (ch >= "0" && ch <= "9") units += 556;
      else if (ch === "$") units += 556;
      else units += isBold ? 565 : 535;
    }
    return (units * serifFactor / 1000) * fontSize;
  }

  /* =========================================================================
     TrueType (TTF) Parser for Real Montserrat Embedding in PDF 1.4
     ========================================================================= */

  function parseTtfFont(bytes) {
    if (!bytes || bytes.length < 12) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const sfnt = view.getUint32(0, false);
    if (sfnt !== 0x00010000 && sfnt !== 0x74727565) return null;

    const numTables = view.getUint16(4, false);
    const tables = {};
    for (let i = 0; i < numTables; i += 1) {
      const base = 12 + i * 16;
      const tag = String.fromCharCode(
        bytes[base],
        bytes[base + 1],
        bytes[base + 2],
        bytes[base + 3]
      );
      tables[tag] = {
        offset: view.getUint32(base + 8, false),
        length: view.getUint32(base + 12, false),
      };
    }

    if (!tables.head || !tables.hhea || !tables.hmtx || !tables.cmap) return null;

    const headOff = tables.head.offset;
    const unitsPerEm = view.getUint16(headOff + 18, false) || 1000;
    const scale = 1000 / unitsPerEm;
    const bbox = [
      Math.round(view.getInt16(headOff + 36, false) * scale),
      Math.round(view.getInt16(headOff + 38, false) * scale),
      Math.round(view.getInt16(headOff + 40, false) * scale),
      Math.round(view.getInt16(headOff + 42, false) * scale),
    ];

    const hheaOff = tables.hhea.offset;
    const ascent = Math.round(view.getInt16(hheaOff + 4, false) * scale);
    const descent = Math.round(view.getInt16(hheaOff + 6, false) * scale);
    const numberOfHMetrics = view.getUint16(hheaOff + 34, false);

    const hmtxOff = tables.hmtx.offset;
    const advanceWidths = [];
    for (let i = 0; i < numberOfHMetrics; i += 1) {
      advanceWidths.push(view.getUint16(hmtxOff + i * 4, false));
    }

    let capHeight = Math.round(ascent * 0.72);
    if (tables["OS/2"] && tables["OS/2"].length >= 90) {
      const os2Cap = view.getInt16(tables["OS/2"].offset + 88, false);
      if (os2Cap > 0) capHeight = Math.round(os2Cap * scale);
    }

    let italicAngle = 0;
    if (tables.post && tables.post.length >= 8) {
      italicAngle = Math.round(view.getInt32(tables.post.offset + 4, false) / 65536);
    }

    // Parse cmap format 4 subtable (prefer platform 3 encoding 1, fallback platform 0)
    const cmapOff = tables.cmap.offset;
    const numSub = view.getUint16(cmapOff + 2, false);
    let subOff = 0;
    for (let i = 0; i < numSub; i += 1) {
      const rec = cmapOff + 4 + i * 8;
      const pid = view.getUint16(rec, false);
      const eid = view.getUint16(rec + 2, false);
      const rel = view.getUint32(rec + 4, false);
      const fmt = view.getUint16(cmapOff + rel, false);
      if (fmt === 4 && ((pid === 3 && eid === 1) || (pid === 0 && !subOff))) {
        subOff = cmapOff + rel;
        if (pid === 3 && eid === 1) break;
      }
    }

    const codeToGid = new Map();
    if (subOff) {
      const segCount = view.getUint16(subOff + 6, false) / 2;
      const endCodesOff = subOff + 14;
      const startCodesOff = endCodesOff + segCount * 2 + 2;
      const idDeltaOff = startCodesOff + segCount * 2;
      const idRangeOff = idDeltaOff + segCount * 2;
      for (let i = 0; i < segCount; i += 1) {
        const endCode = view.getUint16(endCodesOff + i * 2, false);
        const startCode = view.getUint16(startCodesOff + i * 2, false);
        const idDelta = view.getInt16(idDeltaOff + i * 2, false);
        const rangeOffset = view.getUint16(idRangeOff + i * 2, false);
        if (startCode === 0xffff) break;
        for (let cp = startCode; cp <= endCode; cp += 1) {
          let gid = 0;
          if (rangeOffset === 0) {
            gid = (cp + idDelta) & 0xffff;
          } else {
            const addr = idRangeOff + i * 2 + rangeOffset + (cp - startCode) * 2;
            if (addr + 1 < bytes.length) {
              const val = view.getUint16(addr, false);
              gid = val !== 0 ? (val + idDelta) & 0xffff : 0;
            }
          }
          if (gid > 0) codeToGid.set(cp, gid);
        }
      }
    }

    const getUnicodeWidth = (cp) => {
      const gid = codeToGid.get(cp);
      if (gid === undefined || gid === 0) return 500;
      const idx = Math.min(gid, advanceWidths.length - 1);
      return Math.round((advanceWidths[idx] || 500) * scale);
    };

    const widths = [];
    for (let code = 32; code <= 255; code += 1) {
      const cp = WIN_ANSI_TO_UNICODE[code] !== undefined ? WIN_ANSI_TO_UNICODE[code] : code;
      widths.push(getUnicodeWidth(cp));
    }

    return {
      bytes,
      bbox,
      ascent,
      descent,
      capHeight,
      italicAngle,
      widths,
      getUnicodeWidth,
    };
  }

  function measureTextWidth(str, fontSize, isBold, fontKey, ttfFonts) {
    const s = String(str || "");
    const fKey = fontKey || "montserrat";
    if (fKey === "montserrat" && ttfFonts) {
      const info = isBold ? ttfFonts.MontBold : ttfFonts.MontReg;
      if (info && info.getUnicodeWidth) {
        let total = 0;
        for (let i = 0; i < s.length; i += 1) {
          total += info.getUnicodeWidth(s.charCodeAt(i));
        }
        return (total / 1000) * fontSize;
      }
    }
    return approxBuiltinWidth(s, fontSize, isBold, fKey);
  }

  async function deflateBytes(rawBytes) {
    if (typeof CompressionStream === "undefined") {
      return { bytes: rawBytes, compressed: false };
    }
    try {
      const cs = new CompressionStream("deflate");
      const writer = cs.writable.getWriter();
      writer.write(rawBytes);
      writer.close();
      const reader = cs.readable.getReader();
      const chunks = [];
      let total = 0;
      while (true) {
        const res = await reader.read();
        if (res.done) break;
        chunks.push(res.value);
        total += res.value.length;
      }
      const out = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) {
        out.set(c, off);
        off += c.length;
      }
      return { bytes: out, compressed: true };
    } catch {
      return { bytes: rawBytes, compressed: false };
    }
  }

  /* =========================================================================
     Style Normalization, Defaults & Currency Formatting
     ========================================================================= */

  function normalizeFontFamily(fam) {
    const f = String(fam || "montserrat").toLowerCase();
    if (f === "helvetica" || f === "arial") return "helvetica";
    if (f === "times" || f === "serif") return "times";
    return "montserrat";
  }

  function normalizeStyle(sign) {
    const raw = (sign && sign.style) || {};
    const els = raw.elements && typeof raw.elements === "object" ? raw.elements : {};
    const cm = raw.currencyMode;
    return {
      fontFamily: normalizeFontFamily(raw.fontFamily),
      currencyMode: cm === "compact" || cm === "none" ? cm : "space",
      currencyBold: typeof raw.currencyBold === "boolean" ? raw.currencyBold : null,
      currencyScale: Math.max(45, Math.min(130, Number(raw.currencyScale) || 100)),
      elements: els,
    };
  }

  function getElStyle(style, key) {
    const e = (style && style.elements && style.elements[key]) || {};
    return {
      x: Number(e.x) || 0,
      y: Number(e.y) || 0,
      size: e.size != null && Number(e.size) > 0 ? Number(e.size) : null,
      bold: typeof e.bold === "boolean" ? e.bold : null,
      labelSize: e.labelSize != null && Number(e.labelSize) > 0 ? Number(e.labelSize) : null,
      labelBold: typeof e.labelBold === "boolean" ? e.labelBold : null,
      beforeSize: e.beforeSize != null && Number(e.beforeSize) > 0 ? Number(e.beforeSize) : null,
      beforeBold: typeof e.beforeBold === "boolean" ? e.beforeBold : null,
      afterSize: e.afterSize != null && Number(e.afterSize) > 0 ? Number(e.afterSize) : null,
      afterBold: typeof e.afterBold === "boolean" ? e.afterBold : null,
      titleSize: e.titleSize != null && Number(e.titleSize) > 0 ? Number(e.titleSize) : null,
      titleBold: typeof e.titleBold === "boolean" ? e.titleBold : null,
      qtyBold: typeof e.qtyBold === "boolean" ? e.qtyBold : null,
      priceBold: typeof e.priceBold === "boolean" ? e.priceBold : null,
    };
  }

  function getLayoutDefaults(sign) {
    const isFull =
      sign && (sign.mode === "full" || sign.template === "full_pct_table" || sign.template === "full_single");
    const tpl = (sign && sign.template) || (isFull ? "full_pct_table" : "list");
    const rows = (sign && Array.isArray(sign.rows) ? sign.rows : []);
    const count = Math.max(1, rows.length);
    const listSz = isFull
      ? count <= 4 ? 21 : 18
      : count <= 4 ? 16 : count <= 6 ? 14 : 13;
    const isTextHdr = sign && sign.logo === "custom_text";

    const packGroups = buildPackGroups(sign || {}).slice(0, 2);
    const packTotalItems = packGroups.reduce((acc, g) => acc + 1 + Math.min(4, g.tiers.length), 0);
    const packTitleSz = packTotalItems <= 6 ? 20.5 : packTotalItems > 7 ? 15.5 : 17.5;
    const packRowSz = packTotalItems <= 6 ? 22.5 : packTotalItems > 7 ? 16 : 18.5;

    return {
      header: {
        size: isTextHdr ? (isFull ? 24 : 18) : (isFull ? 248 : 168),
        bold: true,
        isImage: !isTextHdr,
      },
      title: {
        size: isFull ? 35 : 29,
        bold: false,
      },
      subtitle: {
        size: 22,
        bold: false,
      },
      hero: {
        size: 132,
        bold: true,
      },
      tableHead: {
        size: isFull ? 18 : 14.5,
        bold: true,
      },
      rows: {
        size: listSz,
        labelSize: listSz,
        labelBold: false,
        beforeSize: listSz,
        beforeBold: false,
        afterSize: listSz,
        afterBold: true,
      },
      priceBefore: {
        size: tpl === "full_single" ? 27 : 22,
        bold: false,
      },
      priceAfter: {
        size: tpl === "full_single" ? 82 : (rows[0] && rows[0].beforeText ? 44 : 52),
        bold: tpl !== "full_single",
      },
      packBody: {
        titleSize: packTitleSz,
        titleBold: false,
        size: packRowSz,
        qtyBold: false,
        priceBold: true,
      },
      qr: {
        size: 508,
        isImage: true,
      },
      footer: {
        size: isFull ? 14.5 : 13.5,
        bold: false,
      },
    };
  }

  function formatPriceParts(raw, style) {
    const s = String(raw == null ? "" : raw).trim();
    if (!s) return { hasDollar: false, symbol: "", gap: "", numberText: "", fullText: "" };
    const mode = (style && style.currencyMode) || "space";
    const m = s.match(/^(\$\s*)?([\d.,]+.*)$/);
    if (!m) return { hasDollar: false, symbol: "", gap: "", numberText: s, fullText: s };
    const hadDollar = Boolean(m[1]);
    const rest = String(m[2] || "").trim();
    // Only add/keep "$" if original had "$" or starts with formatted number with dots/digits
    const looksNumeric = /^\d{1,3}(\.\d{3})+$|^\d{3,}$/.test(rest.split(/\s/)[0] || "");
    if (!hadDollar && !looksNumeric) {
      return { hasDollar: false, symbol: "", gap: "", numberText: s, fullText: s };
    }
    if (mode === "none") {
      return { hasDollar: false, symbol: "", gap: "", numberText: rest, fullText: rest };
    }
    const gap = mode === "compact" ? "" : " ";
    return {
      hasDollar: true,
      symbol: "$",
      gap,
      numberText: rest,
      fullText: `$${gap}${rest}`,
    };
  }

  /* =========================================================================
     Helpers & Encoding
     ========================================================================= */

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function formatClp(amount) {
    const n = Math.max(0, Math.round(Number(amount) || 0));
    return "$ " + n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  }

  function formatClpCompact(amount) {
    const n = Math.max(0, Math.round(Number(amount) || 0));
    return "$" + n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  }

  function encodePdfText(str) {
    const s = String(str == null ? "" : str);
    let out = "";
    for (let i = 0; i < s.length; i += 1) {
      const code = s.charCodeAt(i);
      let b = 63;
      if (code >= 0x20 && code <= 0x7e) {
        if (code === 0x28 || code === 0x29 || code === 0x5c) {
          out += "\\" + s[i];
          continue;
        }
        out += s[i];
        continue;
      } else if (code >= 0xa0 && code <= 0xff) {
        b = code;
      } else if (WIN_ANSI_MAP[code] !== undefined) {
        b = WIN_ANSI_MAP[code];
      }
      out += "\\" + b.toString(8).padStart(3, "0");
    }
    return out;
  }

  function asciiBytes(str) {
    const arr = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i += 1) {
      arr[i] = str.charCodeAt(i) & 0xff;
    }
    return arr;
  }

  function parseJpegDimensions(bytes) {
    if (!bytes || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
      return null;
    }
    let i = 2;
    while (i + 8 < bytes.length) {
      if (bytes[i] !== 0xff) {
        i += 1;
        continue;
      }
      while (i < bytes.length && bytes[i] === 0xff) i += 1;
      if (i >= bytes.length) break;
      const marker = bytes[i];
      i += 1;
      if (marker === 0xd8 || marker === 0xd9) continue;
      if (i + 1 >= bytes.length) break;
      const segLen = (bytes[i] << 8) | bytes[i + 1];
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        if (i + 7 < bytes.length) {
          const height = (bytes[i + 3] << 8) | bytes[i + 4];
          const width = (bytes[i + 5] << 8) | bytes[i + 6];
          const components = bytes[i + 7];
          return { width, height, components, bytes };
        }
      }
      i += segLen;
    }
    return null;
  }

  function normalizeText(value) {
    return String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();
  }

  function formatShortSize(rawSize) {
    const s = String(rawSize || "").trim();
    if (!s) return "";
    const low = normalizeText(s).replace(/½/g, ".5").replace(/,/g, ".").replace(/\s+/g, " ").trim();
    if (low === "1 plaza" || low === "1.0 plaza" || low === "1.0 plazas" || low === "1 plazas" || low === "1" || low === "1.0") return "1.0";
    if (low === "1.5 plaza" || low === "1.5 plazas" || low === "1.5") return "1.5";
    if (low === "2 plaza" || low === "2 plazas" || low === "2.0 plaza" || low === "2.0 plazas" || low === "2" || low === "2.0") return "2.0";
    if (low === "2.5 plaza" || low === "2.5 plazas" || low === "2.5" || low === "king") return "2.5";
    if (low === "3 plaza" || low === "3 plazas" || low === "3.0 plaza" || low === "3.0 plazas" || low === "3" || low === "3.0" || low === "super king" || low === "superking") return "3.0";
    if (low === "estandar" || low === "unico") return "";
    return s
      .replace(/\s*plazas?\b/gi, "")
      .replace(/\b(\d),(\d)\b/g, "$1.$2")
      .trim();
  }

  function formatShortSignLabel(product, variant) {
    const baseName = String((product && product.name) || "Producto Cannon")
      .replace(/\bCannon Home\b/gi, "")
      .replace(/\bCannon\b/gi, "")
      .replace(/\bAmerican Family\b/gi, "AF")
      .replace(/\bElements\s*&\s*Co\b/gi, "EC")
      .replace(/\s{2,}/g, " ")
      .replace(/\s*\/\s*/g, " / ")
      .trim();
    const size = formatShortSize(variant && variant.size);
    const label = size ? `${baseName} / ${size}` : baseName;
    return label.length > 54 ? label.slice(0, 53).trim() + "…" : label;
  }

  function dedupeProductVariantsBySize(product, getPricingFn, options) {
    const opts = options || {};
    const preferredColorNorm = normalizeText(opts.preferredColor || "");
    const isOut = (v) => Boolean(typeof opts.isOutOfStockFn === "function" && opts.isOutOfStockFn(v));
    const variants = (product && Array.isArray(product.variants) ? product.variants : []).slice();
    const seen = new Map();
    for (const v of variants) {
      const sizeKey = normalizeText(formatShortSize(v.size) || v.size || v.sku || "default");
      const pricing = typeof getPricingFn === "function" ? getPricingFn(product, v) : null;
      const vColorMatch = preferredColorNorm ? normalizeText(v.color) === preferredColorNorm : false;
      const vOut = isOut(v);
      const existing = seen.get(sizeKey);
      if (!existing) {
        seen.set(sizeKey, { variant: v, pricing, colorMatch: vColorMatch, isOut: vOut });
      } else {
        const take =
          (vColorMatch && !existing.colorMatch) ||
          (vColorMatch === existing.colorMatch && !vOut && existing.isOut) ||
          (vColorMatch === existing.colorMatch &&
            vOut === existing.isOut &&
            pricing &&
            existing.pricing &&
            pricing.activeUnit < existing.pricing.activeUnit);
        if (take) {
          seen.set(sizeKey, { variant: v, pricing, colorMatch: vColorMatch, isOut: vOut });
        }
      }
    }
    let result = Array.from(seen.values()).map(({ variant, pricing }) => ({ variant, pricing }));
    if (opts.skipOutOfStock && typeof opts.isOutOfStockFn === "function") {
      const inStockOnly = result.filter((entry) => !isOut(entry.variant));
      if (inStockOnly.length) result = inStockOnly;
    }
    return result;
  }

  function wrapLines(text, maxWidth, fontSize, isBold, maxLines, fontKey, ttfFonts) {
    const words = String(text || "").trim().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const lines = [];
    let current = words[0];
    for (let i = 1; i < words.length; i += 1) {
      const candidate = current + " " + words[i];
      if (measureTextWidth(candidate, fontSize, isBold, fontKey, ttfFonts) <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = words[i];
        if (maxLines && lines.length >= maxLines - 1) {
          const rest = [current].concat(words.slice(i + 1)).join(" ");
          current = rest;
          break;
        }
      }
    }
    lines.push(current);
    return lines;
  }

  function fitTextForWidth(text, maxWidth, startSize, minSize, isBold, fontKey, ttfFonts) {
    let sz = startSize;
    let s = String(text || "").trim();
    while (sz > minSize && measureTextWidth(s, sz, isBold, fontKey, ttfFonts) > maxWidth) {
      sz -= 0.75;
    }
    if (measureTextWidth(s, sz, isBold, fontKey, ttfFonts) > maxWidth) {
      while (s.length > 4 && measureTextWidth(s + "…", sz, isBold, fontKey, ttfFonts) > maxWidth) {
        s = s.slice(0, -1);
      }
      s = s.trimEnd() + "…";
    }
    return { text: s, size: sz };
  }

  /* =========================================================================
     PDF Stream Helpers
     ========================================================================= */

  function createPageStreamHelpers(fontKey, fontRefs, ttfFonts) {
    const ops = [];
    const yPdf = (topY) => PAGE_H - topY;
    const fmt = (n) => Number(n).toFixed(2);

    function pickFontTag(isBold) {
      if (fontKey === "montserrat" && fontRefs.MontReg && fontRefs.MontBold) {
        return isBold ? "/FM2" : "/FM1";
      }
      if (fontKey === "times") {
        return isBold ? "/FT2" : "/FT1";
      }
      return isBold ? "/FH2" : "/FH1";
    }

    function setStrokeRgb(rgb, widthPt) {
      ops.push(`${fmt(rgb[0])} ${fmt(rgb[1])} ${fmt(rgb[2])} RG ${fmt(widthPt || 1)} w`);
    }

    function setFillRgb(rgb) {
      ops.push(`${fmt(rgb[0])} ${fmt(rgb[1])} ${fmt(rgb[2])} rg`);
    }

    function drawLine(x1, topY1, x2, topY2, rgb, widthPt) {
      setStrokeRgb(rgb || TEAL, widthPt || 1.0);
      ops.push(`${fmt(x1)} ${fmt(yPdf(topY1))} m ${fmt(x2)} ${fmt(yPdf(topY2))} l S`);
    }

    function drawTextLeft(x, topBaselineY, text, fontSize, isBold, rgb, charSpace) {
      const f = pickFontTag(isBold);
      setFillRgb(rgb || BLACK);
      const tcStart = charSpace ? `${fmt(charSpace)} Tc ` : "";
      const tcEnd = charSpace ? " 0 Tc" : "";
      ops.push(`BT ${f} ${fmt(fontSize)} Tf ${tcStart}1 0 0 1 ${fmt(x)} ${fmt(yPdf(topBaselineY))} Tm (${encodePdfText(text)}) Tj${tcEnd} ET`);
    }

    function drawTextCenter(centerX, topBaselineY, text, fontSize, isBold, rgb, charSpace) {
      const s = String(text || "");
      const w = measureTextWidth(s, fontSize, isBold, fontKey, ttfFonts) + (charSpace ? Math.max(0, s.length - 1) * charSpace : 0);
      drawTextLeft(centerX - w / 2, topBaselineY, s, fontSize, isBold, rgb, charSpace);
    }

    function drawTextRight(rightX, topBaselineY, text, fontSize, isBold, rgb) {
      const w = measureTextWidth(text, fontSize, isBold, fontKey, ttfFonts);
      drawTextLeft(rightX - w, topBaselineY, text, fontSize, isBold, rgb);
    }

    function drawPrice(anchorX, topBaselineY, rawText, fontSize, isBold, align, style, rgb) {
      const parts = formatPriceParts(rawText, style);
      if (!parts.fullText) return;
      if (!parts.hasDollar) {
        if (align === "right") drawTextRight(anchorX, topBaselineY, parts.numberText, fontSize, isBold, rgb);
        else if (align === "center") drawTextCenter(anchorX, topBaselineY, parts.numberText, fontSize, isBold, rgb);
        else drawTextLeft(anchorX, topBaselineY, parts.numberText, fontSize, isBold, rgb);
        return;
      }
      const currScale = (style && style.currencyScale ? style.currencyScale : 100) / 100;
      const currBold = style && typeof style.currencyBold === "boolean" ? style.currencyBold : isBold;
      const currSz = fontSize * currScale;
      const symW = measureTextWidth(parts.symbol, currSz, currBold, fontKey, ttfFonts);
      const gapW = parts.gap ? measureTextWidth(parts.gap, currSz, currBold, fontKey, ttfFonts) : 0;
      const numW = measureTextWidth(parts.numberText, fontSize, isBold, fontKey, ttfFonts);
      const totalW = symW + gapW + numW;

      let startX = anchorX;
      if (align === "right") startX = anchorX - totalW;
      else if (align === "center") startX = anchorX - totalW / 2;

      // Align baseline visually (slight lift when "$" is smaller so it sits balanced beside big digits)
      const currBaselineLift = currScale < 0.9 ? (fontSize - currSz) * 0.22 : 0;
      drawTextLeft(startX, topBaselineY - currBaselineLift, parts.symbol, currSz, currBold, rgb);
      drawTextLeft(startX + symW + gapW, topBaselineY, parts.numberText, fontSize, isBold, rgb);
    }

    function drawImage(imgName, x, topY, w, h) {
      if (!imgName) return;
      const bottomPdfY = PAGE_H - (topY + h);
      ops.push(`q ${fmt(w)} 0 0 ${fmt(h)} ${fmt(x)} ${fmt(bottomPdfY)} cm /${imgName} Do Q`);
    }

    return {
      drawLine,
      drawTextLeft,
      drawTextCenter,
      drawTextRight,
      drawPrice,
      drawImage,
      build: () => ops.join("\n"),
    };
  }

  /* =========================================================================
     Header Rendering (Navidad / Cannon Home / Custom Image / Editable Text)
     ========================================================================= */

  function customImgKey(url) {
    let h = 2166136261;
    const s = String(url || "");
    for (let i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return "ImCust" + (h >>> 0).toString(36);
  }

  function resolveHeaderImageKey(sign, assets) {
    if (!sign) return null;
    if (sign.logo === "custom_text") return null;
    if (sign.logo === "custom_image" && sign.customHeaderUrl) {
      const k = customImgKey(sign.customHeaderUrl);
      if (assets[k]) return k;
    }
    const baseKey = sign.logo === "cannon_home" ? "ImLogoCannon" : "ImLogoNavidad";
    return assets[baseKey] ? baseKey : null;
  }

  function drawSignHeader(h, sign, yBase, defaultTopOffset, defaultW, maxH, style, defaults, assets, imageDimsMap, ttfFonts) {
    const eh = getElStyle(style, "header");
    const cx = CENTER_X + eh.x;
    const topY = yBase + defaultTopOffset + eh.y;
    const fKey = style.fontFamily;

    if (sign.logo === "custom_text") {
      const l1 = String(sign.headerLine1 || "ESTA NAVIDAD").trim();
      const l2 = String(sign.headerLine2 || "REGALA CANNON").trim();
      const l2Sz = eh.size || defaults.header.size;
      const l1Sz = Math.max(9, Math.round(l2Sz * 0.78 * 10) / 10);
      const l2Bold = eh.bold !== null ? eh.bold : true;
      const gap = Math.max(l2Sz * 1.12, 16);
      if (l1 && l2) {
        h.drawTextCenter(cx, topY + l1Sz, l1, l1Sz, false, BLACK);
        h.drawTextCenter(cx, topY + l1Sz + gap, l2, l2Sz, l2Bold, BLACK);
      } else {
        const txt = l2 || l1;
        h.drawTextCenter(cx, topY + l2Sz + 4, txt, l2Sz, l2Bold, BLACK);
      }
      return;
    }

    const logoKey = resolveHeaderImageKey(sign, assets);
    if (logoKey && imageDimsMap[logoKey]) {
      const info = imageDimsMap[logoKey];
      const ratio = info.width > 0 ? info.height / info.width : 0.3;
      let w = eh.size || defaultW;
      let drawH = w * ratio;
      if (!eh.size && drawH > maxH) {
        drawH = maxH;
        w = drawH / ratio;
      }
      h.drawImage(logoKey, cx - w / 2, topY, w, drawH);
      return;
    }

    // Fallback text if image unavailable
    h.drawTextCenter(cx, topY + 20, "ESTA NAVIDAD", 17, false, BLACK);
    h.drawTextCenter(cx, topY + 40, "REGALA CANNON", 18, true, BLACK);
  }

  /* =========================================================================
     Template Renderers (1:1 coordinates with CSS preview cqw = pt / 612 * 100)
     ========================================================================= */

  function renderHalfList(h, sign, yBase, assets, imageDimsMap, ttfFonts) {
    const style = normalizeStyle(sign);
    const defs = getLayoutDefaults(sign);
    const fKey = style.fontFamily;

    drawSignHeader(h, sign, yBase, 18, 168, 56, style, defs, assets, imageDimsMap, ttfFonts);

    const rows = Array.isArray(sign.rows) ? sign.rows.slice(0, 8) : [];
    const rightBefore = 446;
    const rightAfter = 566;

    const eTh = getElStyle(style, "tableHead");
    const thSz = eTh.size || defs.tableHead.size;
    const thBold = eTh.bold !== null ? eTh.bold : true;
    h.drawTextRight(rightBefore + eTh.x, yBase + 100 + eTh.y, "ANTES", thSz, false, BLACK);
    h.drawTextRight(rightAfter + eTh.x, yBase + 100 + eTh.y, "AHORA", thSz, thBold, BLACK);

    const eRows = getElStyle(style, "rows");
    const count = Math.max(1, rows.length);
    const baseRowSz = eRows.size || defs.rows.size;
    const lblSz = eRows.labelSize || baseRowSz;
    const befSz = eRows.beforeSize || baseRowSz;
    const aftSz = eRows.afterSize || baseRowSz;
    const lblBold = eRows.labelBold !== null ? eRows.labelBold : (eRows.bold !== null ? eRows.bold : defs.rows.labelBold);
    const befBold = eRows.beforeBold !== null ? eRows.beforeBold : defs.rows.beforeBold;
    const aftBold = eRows.afterBold !== null ? eRows.afterBold : defs.rows.afterBold;

    const listTop = yBase + (count >= 7 ? 119 : 124) + eRows.y;
    const maxFontRow = Math.max(lblSz, befSz, aftSz);
    const rowGapBase = count <= 4 ? 24 : count <= 6 ? 19.5 : 15.8;
    const rowGap = Math.max(rowGapBase, maxFontRow * (count >= 7 ? 1.18 : 1.24));

    rows.forEach((row, idx) => {
      const ry = listTop + idx * rowGap;
      const fitted = fitTextForWidth(row.label || "", 294, lblSz, Math.min(11, lblSz), lblBold, fKey, ttfFonts);
      h.drawTextLeft(44 + eRows.x, ry, fitted.text, fitted.size, lblBold, BLACK);
      if (row.beforeText) {
        h.drawPrice(rightBefore + eRows.x, ry, row.beforeText, befSz, befBold, "right", style, BLACK);
      }
      if (row.afterText) {
        h.drawPrice(rightAfter + eRows.x, ry, row.afterText, aftSz, aftBold, "right", style, BLACK);
      }
    });

    if (sign.showQr !== false && assets.ImQrBanner) {
      const eQr = getElStyle(style, "qr");
      const qrInfo = imageDimsMap.ImQrBanner;
      const qrRatio = qrInfo && qrInfo.width > 0 ? qrInfo.height / qrInfo.width : 85.9 / 508;
      const qrW = eQr.size || 508;
      const qrH = qrW * qrRatio;
      const qrTop = yBase + (count >= 7 ? 246 : 242) + eQr.y;
      h.drawImage("ImQrBanner", CENTER_X + eQr.x - qrW / 2, qrTop, qrW, qrH);
    }

    const eFoot = getElStyle(style, "footer");
    const footSz = eFoot.size || defs.footer.size;
    const footBold = eFoot.bold !== null ? eFoot.bold : defs.footer.bold;
    const footer = sign.footerText || "CONFIRMAR PRECIOS EN CAJA";
    h.drawTextCenter(CENTER_X + eFoot.x, yBase + 345 + eFoot.y, footer, footSz, footBold, BLACK);
  }

  function renderHalfHighlight(h, sign, yBase, assets, imageDimsMap, ttfFonts) {
    const style = normalizeStyle(sign);
    const defs = getLayoutDefaults(sign);
    const fKey = style.fontFamily;

    drawSignHeader(h, sign, yBase, 20, 168, 56, style, defs, assets, imageDimsMap, ttfFonts);

    h.drawLine(86, yBase + 106, 526, yBase + 106, TEAL, 1.0);

    const eTitle = getElStyle(style, "title");
    const fallbackTitle =
      sign.rows && sign.rows[0] && sign.rows[0].label
        ? String(sign.rows[0].label).replace(/\s*\/\s*[^/]+$/, "").trim()
        : "";
    const rawTitle = String(sign.title || fallbackTitle || "Producto Cannon Home").trim();
    const titleBold = eTitle.bold !== null ? eTitle.bold : defs.title.bold;
    let titleSz = eTitle.size || 29;
    let lines = wrapLines(rawTitle, 446, titleSz, titleBold, 2, fKey, ttfFonts);
    if (!eTitle.size && lines.length > 1) {
      titleSz = 24;
      lines = wrapLines(rawTitle, 456, titleSz, titleBold, 2, fKey, ttfFonts);
    }
    if (lines.length === 1) {
      const fitted = eTitle.size
        ? { text: lines[0], size: titleSz }
        : fitTextForWidth(lines[0], 460, titleSz, 19, titleBold, fKey, ttfFonts);
      h.drawTextCenter(CENTER_X + eTitle.x, yBase + 156 + eTitle.y, fitted.text, fitted.size, titleBold, BLACK);
    } else {
      const lineStep = Math.round(titleSz * 1.18);
      const l0 = eTitle.size ? { text: lines[0], size: titleSz } : fitTextForWidth(lines[0], 460, titleSz, 17, titleBold, fKey, ttfFonts);
      const l1 = eTitle.size ? { text: lines[1], size: titleSz } : fitTextForWidth(lines[1], 460, titleSz, 17, titleBold, fKey, ttfFonts);
      h.drawTextCenter(CENTER_X + eTitle.x, yBase + 156 - lineStep / 2 + eTitle.y, l0.text, l0.size, titleBold, BLACK);
      h.drawTextCenter(CENTER_X + eTitle.x, yBase + 156 + lineStep / 2 + eTitle.y, l1.text, l1.size, titleBold, BLACK);
    }

    h.drawLine(86, yBase + 190, 526, yBase + 190, TEAL, 1.0);

    const row = (sign.rows && sign.rows[0]) || {};
    const beforeTxt = String(row.beforeText || sign.normalPriceText || "");
    const afterTxt = String(row.afterText || sign.finalPriceText || "");
    const eBef = getElStyle(style, "priceBefore");
    const eAft = getElStyle(style, "priceAfter");
    const befBold = eBef.bold !== null ? eBef.bold : defs.priceBefore.bold;
    const aftBold = eAft.bold !== null ? eAft.bold : defs.priceAfter.bold;

    if (beforeTxt) {
      const befSz = eBef.size || 22;
      const aftSz = eAft.size || fitTextForWidth(formatPriceParts(afterTxt, style).fullText, 265, 44, 28, aftBold, fKey, ttfFonts).size;
      h.drawTextCenter(162 + eBef.x, yBase + 228 + eBef.y, "ANTES", 18, false, BLACK);
      h.drawPrice(162 + eBef.x, yBase + 272 + eBef.y, beforeTxt, befSz, befBold, "center", style, BLACK);
      h.drawTextCenter(420 + eAft.x, yBase + 228 + eAft.y, "AHORA", 19, true, BLACK);
      h.drawPrice(420 + eAft.x, yBase + 284 + eAft.y, afterTxt, aftSz, aftBold, "center", style, BLACK);
    } else {
      const aftSz = eAft.size || fitTextForWidth(formatPriceParts(afterTxt, style).fullText, 470, 52, 32, aftBold, fKey, ttfFonts).size;
      h.drawTextCenter(CENTER_X + eAft.x, yBase + 228 + eAft.y, "AHORA", 20, true, BLACK);
      h.drawPrice(CENTER_X + eAft.x, yBase + 288 + eAft.y, afterTxt, aftSz, aftBold, "center", style, BLACK);
    }

    const eFoot = getElStyle(style, "footer");
    const footSz = eFoot.size || defs.footer.size;
    const footBold = eFoot.bold !== null ? eFoot.bold : defs.footer.bold;
    h.drawTextCenter(CENTER_X + eFoot.x, yBase + 344 + eFoot.y, sign.footerText || "CONFIRMAR PRECIOS EN CAJA", footSz, footBold, BLACK);
  }

  function renderHalfPack(h, sign, yBase, assets, imageDimsMap, ttfFonts) {
    const style = normalizeStyle(sign);
    const defs = getLayoutDefaults(sign);
    const fKey = style.fontFamily;

    drawSignHeader(h, sign, yBase, 16, 168, 52, style, defs, assets, imageDimsMap, ttfFonts);

    h.drawLine(68, yBase + 78, 544, yBase + 78, TEAL, 1.0);

    const ePack = getElStyle(style, "packBody");
    const groups = buildPackGroups(sign).slice(0, 2);
    const titleSz = ePack.titleSize || defs.packBody.titleSize;
    const rowSz = ePack.size || defs.packBody.size;
    const titleBold = ePack.titleBold !== null ? ePack.titleBold : (ePack.bold !== null ? ePack.bold : defs.packBody.titleBold);
    const qtyBold = ePack.qtyBold !== null ? ePack.qtyBold : defs.packBody.qtyBold;
    const priceBold = ePack.priceBold !== null ? ePack.priceBold : defs.packBody.priceBold;

    const totalItems = groups.reduce((acc, g) => acc + 1 + Math.min(4, g.tiers.length), 0);
    const tierGap = Math.max(rowSz * 1.28, totalItems <= 6 ? 31 : totalItems > 7 ? 22 : 25);
    const titleRowGap = Math.max(titleSz * 1.45, totalItems <= 6 ? 32 : 27);
    const groupHeights = groups.map((g) => titleRowGap + Math.min(4, g.tiers.length) * tierGap);
    const interGroupGap = groups.length > 1 ? 18 : 0;
    const blockH = groupHeights.reduce((a, b) => a + b, 0) + interGroupGap;
    const bandTop = yBase + 92;
    const bandAvail = 216;
    const startY = Math.max(yBase + 100, Math.round(bandTop + Math.max(0, (bandAvail - blockH) / 2))) + ePack.y;
    const stepGroup = groups.length <= 1 ? 0 : Math.min(118, Math.max(92, (bandAvail - 12) / groups.length));

    let cursorY = startY;
    groups.forEach((g, idx) => {
      if (idx > 0) {
        cursorY = Math.max(cursorY + 14, startY + idx * stepGroup);
      }
      const fittedTitle = fitTextForWidth(g.title, 476, titleSz, Math.min(11, titleSz), titleBold, fKey, ttfFonts);
      h.drawTextLeft(68 + ePack.x, cursorY, fittedTitle.text, fittedTitle.size, titleBold, BLACK);
      let rowY = cursorY + titleRowGap;
      g.tiers.slice(0, 4).forEach((tier) => {
        const cleanQty = String(tier.qtyLabel || "").replace(/\s+/g, " ").trim();
        h.drawTextLeft(76 + ePack.x, rowY, cleanQty, rowSz, qtyBold, BLACK);
        h.drawPrice(542 + ePack.x, rowY, tier.priceText, rowSz, priceBold, "right", style, BLACK);
        rowY += tierGap;
      });
      cursorY = rowY;
    });

    h.drawLine(68, yBase + 322, 544, yBase + 322, TEAL, 1.0);
    const eFoot = getElStyle(style, "footer");
    const footSz = eFoot.size || defs.footer.size;
    const footBold = eFoot.bold !== null ? eFoot.bold : defs.footer.bold;
    h.drawTextCenter(CENTER_X + eFoot.x, yBase + 344 + eFoot.y, sign.footerText || "CONFIRMAR PRECIOS EN CAJA", footSz, footBold, BLACK);
  }

  function buildPackGroups(sign) {
    if (Array.isArray(sign.packGroups) && sign.packGroups.length) {
      return sign.packGroups.map((g) => ({
        title: String(g.title || sign.title || "Producto Pack"),
        tiers: (g.tiers || []).map((t) => ({
          qtyLabel: String(t.qtyLabel || t.label || "2   X"),
          priceText: String(t.priceText || t.afterText || ""),
        })),
      }));
    }
    const rows = Array.isArray(sign.rows) ? sign.rows : [];
    const grouped = [];
    const byName = new Map();
    rows.forEach((r) => {
      const gTitle = String(r.groupTitle || sign.title || "Producto Pack");
      let entry = byName.get(gTitle);
      if (!entry) {
        entry = { title: gTitle, tiers: [] };
        byName.set(gTitle, entry);
        grouped.push(entry);
      }
      entry.tiers.push({
        qtyLabel: String(r.qtyLabel || r.label || "1   X"),
        priceText: String(r.afterText || r.priceText || ""),
      });
    });
    return grouped;
  }

  function renderFullHeader(h, sign, style, defs, assets, imageDimsMap, ttfFonts) {
    const fKey = style.fontFamily;
    drawSignHeader(h, sign, 0, 68, 248, 86, style, defs, assets, imageDimsMap, ttfFonts);

    const eTitle = getElStyle(style, "title");
    const fallbackTitle =
      sign.rows && sign.rows[0] && sign.rows[0].label
        ? String(sign.rows[0].label).replace(/\s*\/\s*[^/]+$/, "").trim()
        : "";
    const rawTitle = String(sign.title || fallbackTitle || "Producto Cannon Home").trim();
    const titleBold = eTitle.bold !== null ? eTitle.bold : defs.title.bold;
    let titleSz = eTitle.size || 35;
    let lines = wrapLines(rawTitle, 470, titleSz, titleBold, 2, fKey, ttfFonts);
    if (!eTitle.size && lines.length > 1) {
      titleSz = 31;
      lines = wrapLines(rawTitle, 480, titleSz, titleBold, 2, fKey, ttfFonts);
    }
    if (lines.length === 1) {
      const f = eTitle.size
        ? { text: lines[0], size: titleSz }
        : fitTextForWidth(lines[0], 485, titleSz, 22, titleBold, fKey, ttfFonts);
      h.drawTextCenter(CENTER_X + eTitle.x, 206 + eTitle.y, f.text, f.size, titleBold, BLACK);
    } else {
      const lineStep = Math.round(titleSz * 1.18);
      const l0 = eTitle.size ? { text: lines[0], size: titleSz } : fitTextForWidth(lines[0], 485, titleSz, 20, titleBold, fKey, ttfFonts);
      const l1 = eTitle.size ? { text: lines[1], size: titleSz } : fitTextForWidth(lines[1], 485, titleSz, 20, titleBold, fKey, ttfFonts);
      h.drawTextCenter(CENTER_X + eTitle.x, 206 - lineStep / 2 + eTitle.y, l0.text, l0.size, titleBold, BLACK);
      h.drawTextCenter(CENTER_X + eTitle.x, 206 + lineStep / 2 + eTitle.y, l1.text, l1.size, titleBold, BLACK);
    }

    const eSub = getElStyle(style, "subtitle");
    const sub = String(sign.brandSubtitle || "Cannon Home").trim();
    if (sub) {
      const subSz = eSub.size || defs.subtitle.size;
      const subBold = eSub.bold !== null ? eSub.bold : defs.subtitle.bold;
      const fs = eSub.size
        ? { text: sub, size: subSz }
        : fitTextForWidth(sub, 470, subSz, 16, subBold, fKey, ttfFonts);
      h.drawTextCenter(CENTER_X + eSub.x, 282 + eSub.y, fs.text, fs.size, subBold, BLACK);
    }
    h.drawLine(86, 318, 526, 318, TEAL, 1.0);
  }

  function renderFullPctTable(h, sign, assets, imageDimsMap, ttfFonts) {
    const style = normalizeStyle(sign);
    const defs = getLayoutDefaults(sign);
    const fKey = style.fontFamily;

    renderFullHeader(h, sign, style, defs, assets, imageDimsMap, ttfFonts);

    const eHero = getElStyle(style, "hero");
    const heroRaw = String(sign.heroBadge || "").trim();
    const heroBold = eHero.bold !== null ? eHero.bold : defs.hero.bold;
    const hastaMatch = heroRaw.match(/^(hasta\s+)?(\d{1,3})\s*%?/i);
    if (hastaMatch) {
      const hasHasta = Boolean(hastaMatch[1]);
      const numStr = hastaMatch[2];
      const numSz = eHero.size || 132;
      const scaleHero = numSz / 132;
      if (hasHasta) {
        h.drawTextCenter(CENTER_X + eHero.x, 344 + eHero.y, "HASTA", Math.max(11, 18 * scaleHero), true, BLACK);
      }
      const numCharSpace = numStr.length >= 2 ? 4.5 * scaleHero : 0;
      const numW = measureTextWidth(numStr, numSz, heroBold, fKey, ttfFonts) + Math.max(0, numStr.length - 1) * numCharSpace;
      const blockW = numW + 98 * scaleHero;
      const numX = CENTER_X + eHero.x - blockW / 2;
      const baseNumY = (hasHasta ? 470 : 464) + eHero.y;
      h.drawTextLeft(numX, baseNumY, numStr, numSz, heroBold, BLACK, numCharSpace);
      const rightColX = numX + numW + 14 * scaleHero;
      h.drawTextLeft(rightColX, baseNumY - 46 * scaleHero, "%", Math.max(16, 72 * scaleHero), heroBold, BLACK);
      h.drawTextLeft(rightColX + 4 * scaleHero, baseNumY, "Dcto", Math.max(12, 34 * scaleHero), false, BLACK);
    } else if (heroRaw) {
      const sz = eHero.size || fitTextForWidth(heroRaw, 480, 58, 28, heroBold, fKey, ttfFonts).size;
      h.drawTextCenter(CENTER_X + eHero.x, 446 + eHero.y, heroRaw, sz, heroBold, BLACK);
    }

    const rows = Array.isArray(sign.rows) ? sign.rows.slice(0, 6) : [];
    const rightBefore = 440;
    const rightAfter = 568;

    const eTh = getElStyle(style, "tableHead");
    const thSz = eTh.size || defs.tableHead.size;
    const thBold = eTh.bold !== null ? eTh.bold : true;
    h.drawTextRight(rightBefore + eTh.x, 518 + eTh.y, "ANTES", thSz, false, BLACK);
    h.drawTextRight(rightAfter + eTh.x, 518 + eTh.y, "AHORA", thSz, thBold, BLACK);

    const eRows = getElStyle(style, "rows");
    const count = Math.max(1, rows.length);
    const baseRowSz = eRows.size || defs.rows.size;
    const lblSz = eRows.labelSize || baseRowSz;
    const befSz = eRows.beforeSize || baseRowSz;
    const aftSz = eRows.afterSize || baseRowSz;
    const lblBold = eRows.labelBold !== null ? eRows.labelBold : (eRows.bold !== null ? eRows.bold : defs.rows.labelBold);
    const befBold = eRows.beforeBold !== null ? eRows.beforeBold : defs.rows.beforeBold;
    const aftBold = eRows.afterBold !== null ? eRows.afterBold : defs.rows.afterBold;
    const gapBase = count <= 4 ? 30 : 23;
    const gap = Math.max(gapBase, Math.max(lblSz, befSz, aftSz) * 1.24);

    rows.forEach((row, idx) => {
      const ry = 548 + eRows.y + idx * gap;
      const f = fitTextForWidth(row.label || "", 286, lblSz, Math.min(13, lblSz), lblBold, fKey, ttfFonts);
      h.drawTextLeft(42 + eRows.x, ry, f.text, f.size, lblBold, BLACK);
      if (row.beforeText) h.drawPrice(rightBefore + eRows.x, ry, row.beforeText, befSz, befBold, "right", style, BLACK);
      if (row.afterText) h.drawPrice(rightAfter + eRows.x, ry, row.afterText, aftSz, aftBold, "right", style, BLACK);
    });

    h.drawLine(86, 684, 526, 684, TEAL, 1.0);
    const eFoot = getElStyle(style, "footer");
    const footSz = eFoot.size || defs.footer.size;
    const footBold = eFoot.bold !== null ? eFoot.bold : defs.footer.bold;
    h.drawTextCenter(CENTER_X + eFoot.x, 728 + eFoot.y, sign.footerText || "CONFIRMAR PRECIOS EN CAJA", footSz, footBold, BLACK);
  }

  function renderFullSingle(h, sign, assets, imageDimsMap, ttfFonts) {
    const style = normalizeStyle(sign);
    const defs = getLayoutDefaults(sign);
    const fKey = style.fontFamily;

    renderFullHeader(h, sign, style, defs, assets, imageDimsMap, ttfFonts);

    const row = (sign.rows && sign.rows[0]) || {};
    const beforeTxt = String(row.beforeText || sign.normalPriceText || "").trim();
    const afterTxt = String(row.afterText || sign.finalPriceText || "").trim();
    const eBef = getElStyle(style, "priceBefore");
    const eAft = getElStyle(style, "priceAfter");
    const befBold = eBef.bold !== null ? eBef.bold : defs.priceBefore.bold;
    const aftBold = eAft.bold !== null ? eAft.bold : defs.priceAfter.bold;

    if (beforeTxt) {
      const befSz = eBef.size || 27;
      h.drawTextCenter(CENTER_X + eBef.x, 386 + eBef.y, "Normal", Math.min(34, befSz), false, BLACK);
      h.drawPrice(CENTER_X + eBef.x, 424 + eBef.y, beforeTxt, befSz, befBold, "center", style, BLACK);
    }

    h.drawTextCenter(CENTER_X + eAft.x, (beforeTxt ? 498 : 444) + eAft.y, "Ahora", 23, true, BLACK);

    const aftSz = eAft.size || fitTextForWidth(formatPriceParts(afterTxt, style).fullText, 510, 82, 48, aftBold, fKey, ttfFonts).size;
    h.drawPrice(CENTER_X + eAft.x, (beforeTxt ? 582 : 546) + eAft.y, afterTxt, aftSz, aftBold, "center", style, BLACK);

    h.drawLine(86, 646, 526, 646, TEAL, 1.0);
    const eFoot = getElStyle(style, "footer");
    const footSz = eFoot.size || defs.footer.size;
    const footBold = eFoot.bold !== null ? eFoot.bold : defs.footer.bold;
    h.drawTextCenter(CENTER_X + eFoot.x, 704 + eFoot.y, sign.footerText || "CONFIRMAR PRECIOS EN CAJA", footSz, footBold, BLACK);
  }

  function renderHalfByTemplate(h, sign, yBase, assets, imageDimsMap, ttfFonts) {
    if (sign.template === "highlight") renderHalfHighlight(h, sign, yBase, assets, imageDimsMap, ttfFonts);
    else if (sign.template === "pack") renderHalfPack(h, sign, yBase, assets, imageDimsMap, ttfFonts);
    else renderHalfList(h, sign, yBase, assets, imageDimsMap, ttfFonts);
  }

  /* =========================================================================
     PDF Assembly with Embedded TrueType Fonts + Built-in Fallbacks + JPEGs
     ========================================================================= */

  async function addTrueTypeFontObject(addObj, fontInfo, postScriptName, isBold) {
    const { bytes: streamBytes, compressed } = await deflateBytes(fontInfo.bytes);
    const filterLine = compressed ? " /Filter /FlateDecode" : "";
    const ffHeader = asciiBytes(
      `<< /Length ${streamBytes.length} /Length1 ${fontInfo.bytes.length}${filterLine} >>\nstream\n`
    );
    const ffFooter = asciiBytes("\nendstream");
    const ffCombined = new Uint8Array(ffHeader.length + streamBytes.length + ffFooter.length);
    ffCombined.set(ffHeader, 0);
    ffCombined.set(streamBytes, ffHeader.length);
    ffCombined.set(ffFooter, ffHeader.length + streamBytes.length);
    const fontFileId = addObj(ffCombined);

    const flags = isBold ? 262176 : 32; // Nonsymbolic (32) + ForceBold bit if bold
    const stemV = isBold ? 135 : 80;
    const bbox = fontInfo.bbox.join(" ");
    const descId = addObj(
      `<< /Type /FontDescriptor /FontName /${postScriptName} /Flags ${flags} /FontBBox [${bbox}] /ItalicAngle ${fontInfo.italicAngle} /Ascent ${fontInfo.ascent} /Descent ${fontInfo.descent} /CapHeight ${fontInfo.capHeight} /StemV ${stemV} /FontFile2 ${fontFileId} 0 R >>`
    );
    const widthsStr = fontInfo.widths.join(" ");
    return addObj(
      `<< /Type /Font /Subtype /TrueType /BaseFont /${postScriptName} /Encoding /WinAnsiEncoding /FirstChar 32 /LastChar 255 /Widths [${widthsStr}] /FontDescriptor ${descId} 0 R >>`
    );
  }

  async function buildPdfBytesFromPages(pagesSpec, assets, ttfFonts) {
    const objBodies = [];
    const addObj = (bodyChunk) => {
      objBodies.push(typeof bodyChunk === "string" ? asciiBytes(bodyChunk) : bodyChunk);
      return objBodies.length;
    };

    const helvRegId = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
    const helvBoldId = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
    const timesRegId = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>");
    const timesBoldId = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Times-Bold /Encoding /WinAnsiEncoding >>");

    const fontRefs = {
      HelvReg: helvRegId,
      HelvBold: helvBoldId,
      TimesReg: timesRegId,
      TimesBold: timesBoldId,
    };

    const fontDictParts = [
      `/FH1 ${helvRegId} 0 R`,
      `/FH2 ${helvBoldId} 0 R`,
      `/FT1 ${timesRegId} 0 R`,
      `/FT2 ${timesBoldId} 0 R`,
    ];

    if (ttfFonts && ttfFonts.MontReg && ttfFonts.MontBold) {
      fontRefs.MontReg = await addTrueTypeFontObject(addObj, ttfFonts.MontReg, "Montserrat-Regular", false);
      fontRefs.MontBold = await addTrueTypeFontObject(addObj, ttfFonts.MontBold, "Montserrat-Bold", true);
      fontDictParts.push(`/FM1 ${fontRefs.MontReg} 0 R`, `/FM2 ${fontRefs.MontBold} 0 R`);
    }

    // Register all Image XObjects (built-in + custom uploaded headers)
    const xObjectRefs = {};
    const imageDimsMap = {};
    Object.keys(assets || {}).forEach((key) => {
      const info = assets[key];
      if (!info || !info.bytes) return;
      const cs = info.components === 1 ? "/DeviceGray" : "/DeviceRGB";
      const header = `<< /Type /XObject /Subtype /Image /Width ${info.width} /Height ${info.height} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /DCTDecode /Length ${info.bytes.length} >>\nstream\n`;
      const footer = `\nendstream`;
      const hBytes = asciiBytes(header);
      const fBytes = asciiBytes(footer);
      const combined = new Uint8Array(hBytes.length + info.bytes.length + fBytes.length);
      combined.set(hBytes, 0);
      combined.set(info.bytes, hBytes.length);
      combined.set(fBytes, hBytes.length + info.bytes.length);
      xObjectRefs[key] = addObj(combined);
      imageDimsMap[key] = { width: info.width, height: info.height };
    });

    const pagesCatalogIndex = objBodies.length + 1;
    addObj(""); // placeholder for /Pages

    const xObjDictParts = Object.entries(xObjectRefs).map(([k, id]) => `/${k} ${id} 0 R`);
    const xObjDictStr = xObjDictParts.length ? ` /XObject << ${xObjDictParts.join(" ")} >>` : "";
    const resourcesStr = `<< /Font << ${fontDictParts.join(" ")} >>${xObjDictStr} >>`;

    const pageIds = [];
    pagesSpec.forEach((pSpec) => {
      const hOps = [];
      const renderSignToOps = (s, fn) => {
        const st = normalizeStyle(s);
        const h = createPageStreamHelpers(st.fontFamily, fontRefs, ttfFonts);
        fn(h);
        hOps.push(h.build());
      };

      if (pSpec.type === "full") {
        const s = pSpec.sign;
        renderSignToOps(s, (h) => {
          if (s.template === "full_single") renderFullSingle(h, s, xObjectRefs, imageDimsMap, ttfFonts);
          else renderFullPctTable(h, s, xObjectRefs, imageDimsMap, ttfFonts);
        });
      } else {
        if (pSpec.top) {
          renderSignToOps(pSpec.top, (h) => renderHalfByTemplate(h, pSpec.top, MARGIN, xObjectRefs, imageDimsMap, ttfFonts));
        }
        if (pSpec.bottom) {
          renderSignToOps(pSpec.bottom, (h) => renderHalfByTemplate(h, pSpec.bottom, MARGIN + HALF_H, xObjectRefs, imageDimsMap, ttfFonts));
        }
        const hCut = createPageStreamHelpers("montserrat", fontRefs, ttfFonts);
        hCut.drawLine(0, PAGE_H / 2, PAGE_W, PAGE_H / 2, TEAL, 0.9);
        hOps.push(hCut.build());
      }

      const streamText = hOps.join("\n");
      const streamBytes = asciiBytes(streamText);
      const contentHeader = asciiBytes(`<< /Length ${streamBytes.length} >>\nstream\n`);
      const contentFooter = asciiBytes(`\nendstream`);
      const contentAll = new Uint8Array(contentHeader.length + streamBytes.length + contentFooter.length);
      contentAll.set(contentHeader, 0);
      contentAll.set(streamBytes, contentHeader.length);
      contentAll.set(contentFooter, contentHeader.length + streamBytes.length);
      const contentId = addObj(contentAll);

      const pageId = addObj(
        `<< /Type /Page /Parent ${pagesCatalogIndex} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources ${resourcesStr} /Contents ${contentId} 0 R >>`
      );
      pageIds.push(pageId);
    });

    objBodies[pagesCatalogIndex - 1] = asciiBytes(
      `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`
    );

    const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesCatalogIndex} 0 R >>`);

    const parts = [];
    const header = asciiBytes("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
    parts.push(header);
    let offset = header.length;
    const offsets = [0];

    for (let i = 0; i < objBodies.length; i += 1) {
      offsets.push(offset);
      const pre = asciiBytes(`${i + 1} 0 obj\n`);
      const body = objBodies[i];
      const post = asciiBytes(`\nendobj\n`);
      parts.push(pre, body, post);
      offset += pre.length + body.length + post.length;
    }

    const xrefOffset = offset;
    let xref = `xref\n0 ${objBodies.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= objBodies.length; i += 1) {
      xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
    }
    xref += `trailer\n<< /Size ${objBodies.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
    parts.push(asciiBytes(xref));

    const totalLen = parts.reduce((acc, p) => acc + p.length, 0);
    const pdfBytes = new Uint8Array(totalLen);
    let cursor = 0;
    for (const part of parts) {
      pdfBytes.set(part, cursor);
      cursor += part.length;
    }
    return pdfBytes;
  }

  function paginateSigns(signs) {
    const pages = [];
    let pendingHalf = null;
    (signs || []).forEach((s) => {
      if (!s) return;
      const isFull = s.mode === "full" || s.template === "full_pct_table" || s.template === "full_single";
      if (isFull) {
        if (pendingHalf) {
          pages.push({ type: "half_pair", top: pendingHalf, bottom: null });
          pendingHalf = null;
        }
        pages.push({ type: "full", sign: s });
      } else {
        if (!pendingHalf) {
          pendingHalf = s;
        } else {
          pages.push({ type: "half_pair", top: pendingHalf, bottom: s });
          pendingHalf = null;
        }
      }
    });
    if (pendingHalf) {
      pages.push({ type: "half_pair", top: pendingHalf, bottom: null });
    }
    return pages;
  }

  /* =========================================================================
     Asset & Font Loaders (with white-background PNG/WebP -> JPEG conversion)
     ========================================================================= */

  let cachedAssetsPromise = null;
  let cachedFontsPromise = null;
  const customImageCache = new Map();

  async function loadPrintAssets(overrideAssets) {
    if (overrideAssets) return { ...overrideAssets };
    if (!cachedAssetsPromise) {
      cachedAssetsPromise = (async () => {
        const result = {};
        const paths = {
          ImLogoNavidad: "/static/assets/print/logo-navidad.jpg",
          ImLogoCannon: "/static/assets/print/logo-cannon-home.jpg",
          ImQrBanner: "/static/assets/print/qr-banner.jpg",
        };
        await Promise.all(
          Object.entries(paths).map(async ([key, url]) => {
            try {
              const resp = await fetch(url);
              if (!resp.ok) return;
              const buf = new Uint8Array(await resp.arrayBuffer());
              const parsed = parseJpegDimensions(buf);
              if (parsed) result[key] = parsed;
            } catch {
              // Non-fatal fallback
            }
          })
        );
        return result;
      })();
    }
    const base = await cachedAssetsPromise;
    return { ...base };
  }

  async function loadTtfFonts(overrideFonts) {
    if (overrideFonts) return overrideFonts;
    if (!cachedFontsPromise) {
      cachedFontsPromise = (async () => {
        const out = {};
        const files = {
          MontReg: "/static/assets/fonts/Montserrat-Regular.ttf",
          MontBold: "/static/assets/fonts/Montserrat-Bold.ttf",
        };
        await Promise.all(
          Object.entries(files).map(async ([key, url]) => {
            try {
              const resp = await fetch(url);
              if (!resp.ok) return;
              const buf = new Uint8Array(await resp.arrayBuffer());
              const parsed = parseTtfFont(buf);
              if (parsed) out[key] = parsed;
            } catch {
              // Non-fatal fallback to Helvetica
            }
          })
        );
        return out;
      })();
    }
    return cachedFontsPromise;
  }

  async function loadCustomHeaderJpeg(url) {
    if (!url) return null;
    if (customImageCache.has(url)) return customImageCache.get(url);
    if (typeof Image === "undefined" || typeof document === "undefined") return null;
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.crossOrigin = "anonymous";
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("No se pudo cargar imagen de encabezado"));
        el.src = url;
      });
      const natW = img.naturalWidth || img.width || 1;
      const natH = img.naturalHeight || img.height || 1;
      const maxDim = 1200;
      const scale = Math.min(1, maxDim / Math.max(natW, natH));
      const w = Math.max(1, Math.round(natW * scale));
      const h = Math.max(1, Math.round(natH * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.92);
      const b64 = dataUrl.split(",")[1];
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      const parsed = parseJpegDimensions(bytes);
      if (parsed) {
        customImageCache.set(url, parsed);
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  }

  function buildPayload(signs) {
    const now = new Date();
    const stamp = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}_${pad2(now.getHours())}${pad2(now.getMinutes())}`;
    return {
      filename: `Carteles_Cannon_Florida_${stamp}.pdf`,
      generatedAt: now.toISOString(),
      signs: (signs || []).map((s) => ({
        id: s.id || "",
        mode: s.mode === "full" ? "full" : "half",
        template: s.template || "list",
        logo: s.logo || "navidad",
        customHeaderUrl: s.customHeaderUrl || "",
        headerLine1: s.headerLine1 || "",
        headerLine2: s.headerLine2 || "",
        style: normalizeStyle(s),
        title: s.title || "",
        brandSubtitle: s.brandSubtitle || "Cannon Home",
        heroBadge: s.heroBadge || "",
        showQr: s.showQr !== false,
        footerText: s.footerText || "CONFIRMAR PRECIOS EN CAJA",
        rows: (s.rows || []).map((r) => ({
          label: r.label || "",
          beforeText: r.beforeText || "",
          afterText: r.afterText || "",
          groupTitle: r.groupTitle || "",
          qtyLabel: r.qtyLabel || "",
        })),
        packGroups: s.packGroups || null,
      })),
    };
  }

  async function generatePdfBytes(signs, overrideAssets, overrideFonts) {
    const payload = buildPayload(signs);
    const pagesSpec = paginateSigns(payload.signs);
    if (!pagesSpec.length) {
      throw new Error("Agrega al menos un cartel antes de exportar.");
    }
    const assets = await loadPrintAssets(overrideAssets);
    const ttfFonts = await loadTtfFonts(overrideFonts);

    // Load any custom header images used by signs
    const customUrls = new Set();
    payload.signs.forEach((s) => {
      if (s.logo === "custom_image" && s.customHeaderUrl) {
        customUrls.add(s.customHeaderUrl);
      }
    });
    await Promise.all(
      Array.from(customUrls).map(async (url) => {
        const k = customImgKey(url);
        if (!assets[k]) {
          const parsed = await loadCustomHeaderJpeg(url);
          if (parsed) assets[k] = parsed;
        }
      })
    );

    return {
      bytes: await buildPdfBytesFromPages(pagesSpec, assets, ttfFonts),
      filename: payload.filename,
      pages: pagesSpec.length,
    };
  }

  async function exportSignsPdf(signs, options) {
    const opts = options || {};
    const payload = buildPayload(signs);
    if (!payload.signs.length) {
      return { ok: false, error: "No hay carteles para exportar." };
    }

    // Use pure-JS PDF engine so Montserrat, custom headers, offsets and "$" styling match 100%
    const { bytes, filename, pages } = await generatePdfBytes(
      payload.signs,
      opts.overrideAssets,
      opts.overrideFonts
    );
    const blob = new Blob([bytes], { type: "application/pdf" });
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = blobUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 30000);

    return {
      ok: true,
      filename,
      pages,
      savedToDownloads: true,
      shared: false,
    };
  }

  async function printSignsPdf(signs, options) {
    const opts = options || {};
    const payload = buildPayload(signs);
    if (!payload.signs.length) {
      return { ok: false, error: "No hay carteles para imprimir." };
    }
    const { bytes, filename, pages } = await generatePdfBytes(
      payload.signs,
      opts.overrideAssets,
      opts.overrideFonts
    );
    const blob = new Blob([bytes], { type: "application/pdf" });
    const blobUrl = URL.createObjectURL(blob);

    // Fallback helper for browsers/WebViews that block iframe PDF printing
    const openFallback = () => {
      try {
        const win = window.open(blobUrl, "_blank", "noopener");
        if (win) return { openedTab: true };
      } catch {}
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      return { savedToDownloads: true };
    };

    try {
      const iframe = document.createElement("iframe");
      iframe.setAttribute("aria-hidden", "true");
      iframe.style.position = "fixed";
      iframe.style.right = "0";
      iframe.style.bottom = "0";
      iframe.style.width = "0";
      iframe.style.height = "0";
      iframe.style.border = "0";
      iframe.style.visibility = "hidden";

      const cleanup = () => {
        setTimeout(() => {
          try { iframe.remove(); } catch {}
          try { URL.revokeObjectURL(blobUrl); } catch {}
        }, 60000);
      };

      const printed = await new Promise((resolve) => {
        let settled = false;
        const done = (val) => {
          if (settled) return;
          settled = true;
          clearTimeout(guardTimer);
          resolve(val);
        };
        const guardTimer = setTimeout(() => done(false), 6000);
        iframe.onload = () => {
          setTimeout(() => {
            try {
              const win = iframe.contentWindow;
              if (!win || typeof win.print !== "function") {
                done(false);
                return;
              }
              win.focus();
              win.print();
              done(true);
            } catch {
              done(false);
            }
          }, 180);
        };
        iframe.onerror = () => done(false);
        iframe.src = blobUrl;
        document.body.appendChild(iframe);
      });

      if (!printed) {
        try { iframe.remove(); } catch {}
        const fb = openFallback();
        setTimeout(() => {
          try { URL.revokeObjectURL(blobUrl); } catch {}
        }, 60000);
        return { ok: true, filename, pages, fallback: true, ...fb };
      }

      cleanup();
      return { ok: true, filename, pages, printed: true };
    } catch {
      const fb = openFallback();
      setTimeout(() => {
        try { URL.revokeObjectURL(blobUrl); } catch {}
      }, 60000);
      return { ok: true, filename, pages, fallback: true, ...fb };
    }
  }

  root.CannonSignPdf = {
    PAGE_W,
    PAGE_H,
    SLIDE_W,
    HALF_H,
    FONT_FAMILIES,
    WORD_FONT_SIZES,
    formatClp,
    formatClpCompact,
    formatShortSize,
    formatShortSignLabel,
    formatPriceParts,
    normalizeStyle,
    getLayoutDefaults,
    dedupeProductVariantsBySize,
    paginateSigns,
    buildPayload,
    parseTtfFont,
    measureTextWidth,
    generatePdfBytes,
    exportSignsPdf,
    printSignsPdf,
    parseJpegDimensions,
  };
})(typeof window !== "undefined" ? window : globalThis);
