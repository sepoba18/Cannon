/**
 * CannonSignPdf — Printable US Letter Price Sign Generator (2-per-sheet & Full-page PPTX Templates).
 * Mirrors EDITABLE_2026_ULTIMO.pptx 1:1 with #1D9A78 accent rules, ESTA NAVIDAD REGALA CANNON logo,
 * ESCANEA EL QR banner, and Montserrat/Helvetica hierarchy.
 *
 * Exports PDF bytes in browser (Pure-JS PDF 1.4 with DCTDecode JPEG XObjects) or calls
 * AndroidNative.exportSignsPdf(json, shareAfterSave) inside the Android APK.
 */
(function (root) {
  "use strict";

  const PAGE_W = 612; // 8.5 in US Letter
  const PAGE_H = 792; // 11 in US Letter
  const MARGIN = 36; // Centers 540x720 PPTX frame cleanly on US Letter
  const SLIDE_W = PAGE_W - MARGIN * 2; // 540 pt
  const HALF_H = 360; // Half-sheet height inside 720 pt frame
  const CENTER_X = PAGE_W / 2; // 306 pt
  const TEAL = [29 / 255, 154 / 255, 120 / 255]; // #1D9A78
  const BLACK = [0, 0, 0];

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

  // Helvetica Type1 character width approximation (em * 1000) for clean centering/right-align in JS PDF
  const NARROW_CHARS = "iltfrjIJ.,:;!'|()[]{}/\\ ";
  const WIDE_CHARS = "MWQGOCDmw@#%&";

  function approxTextWidth(str, fontSize, isBold) {
    const s = String(str || "");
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
    return (units / 1000) * fontSize;
  }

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
    const low = normalizeText(s);
    if (low === "1 plaza" || low === "1.0 plazas" || low === "1") return "1 Plaza";
    if (low === "1,5 plazas" || low === "1.5 plazas" || low === "1.5") return "1.5 Pl";
    if (low === "2 plazas" || low === "2.0 plazas" || low === "2") return "2 Pl";
    if (low === "2,5 plazas" || low === "2.5 plazas" || low === "king") return "King";
    if (low === "3 plazas" || low === "3.0 plazas" || low === "super king" || low === "superking") return "Super King";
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

  function wrapLines(text, maxWidth, fontSize, isBold, maxLines) {
    const words = String(text || "").trim().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const lines = [];
    let current = words[0];
    for (let i = 1; i < words.length; i += 1) {
      const candidate = current + " " + words[i];
      if (approxTextWidth(candidate, fontSize, isBold) <= maxWidth) {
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

  function fitTextForWidth(text, maxWidth, startSize, minSize, isBold) {
    let sz = startSize;
    let s = String(text || "").trim();
    while (sz > minSize && approxTextWidth(s, sz, isBold) > maxWidth) {
      sz -= 0.75;
    }
    if (approxTextWidth(s, sz, isBold) > maxWidth) {
      while (s.length > 4 && approxTextWidth(s + "…", sz, isBold) > maxWidth) {
        s = s.slice(0, -1);
      }
      s = s.trimEnd() + "…";
    }
    return { text: s, size: sz };
  }

  function createPageStreamHelpers() {
    const ops = [];
    const yPdf = (topY) => PAGE_H - topY;
    const fmt = (n) => Number(n).toFixed(2);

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
      const f = isBold ? "/F2" : "/F1";
      setFillRgb(rgb || BLACK);
      const tcStart = charSpace ? `${fmt(charSpace)} Tc ` : "";
      const tcEnd = charSpace ? " 0 Tc" : "";
      ops.push(`BT ${f} ${fmt(fontSize)} Tf ${tcStart}1 0 0 1 ${fmt(x)} ${fmt(yPdf(topBaselineY))} Tm (${encodePdfText(text)}) Tj${tcEnd} ET`);
    }

    function drawTextCenter(centerX, topBaselineY, text, fontSize, isBold, rgb, charSpace) {
      const s = String(text || "");
      const w = approxTextWidth(s, fontSize, isBold) + (charSpace ? Math.max(0, s.length - 1) * charSpace : 0);
      drawTextLeft(centerX - w / 2, topBaselineY, s, fontSize, isBold, rgb, charSpace);
    }

    function drawTextRight(rightX, topBaselineY, text, fontSize, isBold, rgb) {
      const w = approxTextWidth(text, fontSize, isBold);
      drawTextLeft(rightX - w, topBaselineY, text, fontSize, isBold, rgb);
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
      drawImage,
      build: () => ops.join("\n"),
    };
  }

  function resolveLogoKey(sign) {
    return sign && sign.logo === "cannon_home" ? "ImLogoCannon" : "ImLogoNavidad";
  }

  function renderHalfList(h, sign, yBase, assets) {
    const logoKey = assets[resolveLogoKey(sign)] ? resolveLogoKey(sign) : null;
    if (logoKey) {
      const logoW = 168;
      const logoH = logoKey === "ImLogoNavidad" ? 47.1 : 51.7;
      h.drawImage(logoKey, CENTER_X - logoW / 2, yBase + 18, logoW, logoH);
    } else {
      h.drawTextCenter(CENTER_X, yBase + 38, "ESTA NAVIDAD", 17, false, BLACK);
      h.drawTextCenter(CENTER_X, yBase + 58, "REGALA CANNON", 18, true, BLACK);
    }

    const rows = Array.isArray(sign.rows) ? sign.rows.slice(0, 8) : [];
    const rightBefore = 456;
    const rightAfter = 564;

    h.drawTextRight(rightBefore, yBase + 104, "ANTES", 14.5, false, BLACK);
    h.drawTextRight(rightAfter, yBase + 104, "AHORA", 14.5, true, BLACK);

    const count = Math.max(1, rows.length);
    const listTop = yBase + 128;
    const maxListBottom = yBase + 234;
    const availH = maxListBottom - listTop;
    const rowGap = count <= 4 ? 22 : Math.max(14, Math.min(20, availH / count));
    const fontSz = count <= 4 ? 14.5 : count === 5 ? 13 : count === 6 ? 11.5 : 10.5;

    rows.forEach((row, idx) => {
      const ry = listTop + idx * rowGap;
      const fitted = fitTextForWidth(row.label || "", 310, fontSz, 9, false);
      h.drawTextLeft(46, ry, fitted.text, fitted.size, false, BLACK);
      if (row.beforeText) {
        h.drawTextRight(rightBefore, ry, row.beforeText, fontSz, false, BLACK);
      }
      if (row.afterText) {
        h.drawTextRight(rightAfter, ry, row.afterText, fontSz, true, BLACK);
      }
    });

    if (sign.showQr !== false && assets.ImQrBanner) {
      const qrW = 508;
      const qrH = 85.9;
      h.drawImage("ImQrBanner", CENTER_X - qrW / 2, yBase + 242, qrW, qrH);
    }

    const footer = sign.footerText || "CONFIRMAR PRECIOS EN CAJA";
    h.drawTextCenter(CENTER_X, yBase + 345, footer, 13.5, false, BLACK);
  }

  function renderHalfHighlight(h, sign, yBase, assets) {
    const logoKey = assets[resolveLogoKey(sign)] ? resolveLogoKey(sign) : null;
    if (logoKey) {
      const logoW = 168;
      const logoH = logoKey === "ImLogoNavidad" ? 47.1 : 51.7;
      h.drawImage(logoKey, CENTER_X - logoW / 2, yBase + 20, logoW, logoH);
    }

    h.drawLine(86, yBase + 106, 526, yBase + 106, TEAL, 1.0);

    const fallbackTitle =
      sign.rows && sign.rows[0] && sign.rows[0].label
        ? String(sign.rows[0].label).replace(/\s*\/\s*[^/]+$/, "").trim()
        : "";
    const rawTitle = String(sign.title || fallbackTitle || "Producto Cannon Home").trim();
    let titleSz = 29;
    let lines = wrapLines(rawTitle, 446, titleSz, false, 2);
    if (lines.length > 1) {
      titleSz = 24;
      lines = wrapLines(rawTitle, 456, titleSz, false, 2);
    }
    if (lines.length === 1) {
      const fitted = fitTextForWidth(lines[0], 460, 30, 19, false);
      h.drawTextCenter(CENTER_X, yBase + 156, fitted.text, fitted.size, false, BLACK);
    } else {
      const l0 = fitTextForWidth(lines[0], 460, titleSz, 17, false);
      const l1 = fitTextForWidth(lines[1], 460, titleSz, 17, false);
      h.drawTextCenter(CENTER_X, yBase + 140, l0.text, l0.size, false, BLACK);
      h.drawTextCenter(CENTER_X, yBase + 170, l1.text, l1.size, false, BLACK);
    }

    h.drawLine(86, yBase + 190, 526, yBase + 190, TEAL, 1.0);

    const row = (sign.rows && sign.rows[0]) || {};
    const beforeTxt = String(row.beforeText || sign.normalPriceText || "");
    const afterTxt = String(row.afterText || sign.finalPriceText || "");

    if (beforeTxt) {
      const fittedAfter = fitTextForWidth(afterTxt, 265, 44, 28, true);
      h.drawTextCenter(162, yBase + 228, "ANTES", 18, false, BLACK);
      h.drawTextCenter(162, yBase + 272, beforeTxt, 22, false, BLACK);
      h.drawTextCenter(420, yBase + 228, "AHORA", 19, true, BLACK);
      h.drawTextCenter(420, yBase + 284, fittedAfter.text, fittedAfter.size, true, BLACK);
    } else {
      const fittedAfter = fitTextForWidth(afterTxt, 470, 52, 32, true);
      h.drawTextCenter(CENTER_X, yBase + 228, "AHORA", 20, true, BLACK);
      h.drawTextCenter(CENTER_X, yBase + 288, fittedAfter.text, fittedAfter.size, true, BLACK);
    }

    h.drawTextCenter(CENTER_X, yBase + 344, sign.footerText || "CONFIRMAR PRECIOS EN CAJA", 13.5, false, BLACK);
  }

  function renderHalfPack(h, sign, yBase, assets) {
    const logoKey = assets[resolveLogoKey(sign)] ? resolveLogoKey(sign) : null;
    if (logoKey) {
      const logoW = 168;
      const logoH = logoKey === "ImLogoNavidad" ? 47.1 : 51.7;
      h.drawImage(logoKey, CENTER_X - logoW / 2, yBase + 16, logoW, logoH);
    }

    h.drawLine(68, yBase + 78, 544, yBase + 78, TEAL, 1.0);

    const groups = buildPackGroups(sign).slice(0, 2);
    const totalItems = groups.reduce((acc, g) => acc + 1 + Math.min(4, g.tiers.length), 0);
    const titleSz = totalItems <= 6 ? 20.5 : totalItems > 7 ? 15.5 : 17.5;
    const rowSz = totalItems <= 6 ? 22.5 : totalItems > 7 ? 16 : 18.5;
    const tierGap = totalItems <= 6 ? 31 : totalItems > 7 ? 22 : 25;
    const titleRowGap = totalItems <= 6 ? 32 : 27;
    const groupHeights = groups.map((g) => titleRowGap + Math.min(4, g.tiers.length) * tierGap);
    const interGroupGap = groups.length > 1 ? 18 : 0;
    const blockH = groupHeights.reduce((a, b) => a + b, 0) + interGroupGap;
    // Center pack content neatly between top line (yBase + 78) and bottom line (yBase + 322)
    const bandTop = yBase + 92;
    const bandAvail = 216;
    const startY = Math.max(yBase + 100, Math.round(bandTop + Math.max(0, (bandAvail - blockH) / 2)));
    const stepGroup = groups.length <= 1 ? 0 : Math.min(118, Math.max(92, (bandAvail - 12) / groups.length));

    let cursorY = startY;
    groups.forEach((g, idx) => {
      if (idx > 0) {
        cursorY = Math.max(cursorY + 14, startY + idx * stepGroup);
      }
      const fittedTitle = fitTextForWidth(g.title, 476, titleSz, 13, false);
      h.drawTextLeft(68, cursorY, fittedTitle.text, fittedTitle.size, false, BLACK);
      let rowY = cursorY + titleRowGap;
      g.tiers.slice(0, 4).forEach((tier) => {
        const cleanQty = String(tier.qtyLabel || "").replace(/\s+/g, " ").trim();
        h.drawTextLeft(76, rowY, cleanQty, rowSz, false, BLACK);
        h.drawTextRight(542, rowY, tier.priceText, rowSz + 1, true, BLACK);
        rowY += tierGap;
      });
      cursorY = rowY;
    });

    h.drawLine(68, yBase + 322, 544, yBase + 322, TEAL, 1.0);
    h.drawTextCenter(CENTER_X, yBase + 344, sign.footerText || "CONFIRMAR PRECIOS EN CAJA", 13.5, false, BLACK);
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

  function renderFullHeader(h, sign, assets) {
    const logoKey = assets[resolveLogoKey(sign)] ? resolveLogoKey(sign) : null;
    if (logoKey) {
      const logoW = 248;
      const logoH = logoKey === "ImLogoNavidad" ? 69.5 : 76.3;
      h.drawImage(logoKey, CENTER_X - logoW / 2, 68, logoW, logoH);
    }

    const fallbackTitle =
      sign.rows && sign.rows[0] && sign.rows[0].label
        ? String(sign.rows[0].label).replace(/\s*\/\s*[^/]+$/, "").trim()
        : "";
    const rawTitle = String(sign.title || fallbackTitle || "Producto Cannon Home").trim();
    let titleSz = 35;
    let lines = wrapLines(rawTitle, 470, titleSz, false, 2);
    if (lines.length > 1) {
      titleSz = 31;
      lines = wrapLines(rawTitle, 480, titleSz, false, 2);
    }
    if (lines.length === 1) {
      const f = fitTextForWidth(lines[0], 485, 35, 22, false);
      h.drawTextCenter(CENTER_X, 206, f.text, f.size, false, BLACK);
    } else {
      const l0 = fitTextForWidth(lines[0], 485, titleSz, 20, false);
      const l1 = fitTextForWidth(lines[1], 485, titleSz, 20, false);
      h.drawTextCenter(CENTER_X, 188, l0.text, l0.size, false, BLACK);
      h.drawTextCenter(CENTER_X, 228, l1.text, l1.size, false, BLACK);
    }

    const sub = String(sign.brandSubtitle || "Cannon Home").trim();
    if (sub) {
      const fs = fitTextForWidth(sub, 470, 22, 16, false);
      h.drawTextCenter(CENTER_X, 282, fs.text, fs.size, false, BLACK);
    }
    h.drawLine(86, 318, 526, 318, TEAL, 1.0);
  }

  function renderFullPctTable(h, sign, assets) {
    renderFullHeader(h, sign, assets);

    const heroRaw = String(sign.heroBadge || "").trim();
    const hastaMatch = heroRaw.match(/^(hasta\s+)?(\d{1,3})\s*%?/i);
    if (hastaMatch) {
      const hasHasta = Boolean(hastaMatch[1]);
      const numStr = hastaMatch[2];
      if (hasHasta) {
        h.drawTextCenter(CENTER_X, 344, "HASTA", 18, true, BLACK);
      }
      const numSz = 132;
      const numCharSpace = numStr.length >= 2 ? 4.5 : 0;
      const numW = approxTextWidth(numStr, numSz, true) + Math.max(0, numStr.length - 1) * numCharSpace;
      const blockW = numW + 98;
      const numX = CENTER_X - blockW / 2;
      const baseNumY = hasHasta ? 470 : 464;
      h.drawTextLeft(numX, baseNumY, numStr, numSz, true, BLACK, numCharSpace);
      const rightColX = numX + numW + 14;
      h.drawTextLeft(rightColX, baseNumY - 46, "%", 72, true, BLACK);
      h.drawTextLeft(rightColX + 4, baseNumY, "Dcto", 34, false, BLACK);
    } else if (heroRaw) {
      const f = fitTextForWidth(heroRaw, 480, 58, 28, true);
      h.drawTextCenter(CENTER_X, 446, f.text, f.size, true, BLACK);
    }

    const rows = Array.isArray(sign.rows) ? sign.rows.slice(0, 6) : [];
    const rightBefore = 456;
    const rightAfter = 566;

    h.drawTextRight(rightBefore, 520, "ANTES", 18, false, BLACK);
    h.drawTextRight(rightAfter, 520, "AHORA", 18, true, BLACK);

    const count = Math.max(1, rows.length);
    const gap = count <= 4 ? 29 : Math.max(21, 122 / count);
    const sz = count <= 4 ? 19.5 : 16.5;
    rows.forEach((row, idx) => {
      const ry = 552 + idx * gap;
      const f = fitTextForWidth(row.label || "", 298, sz, 12, false);
      h.drawTextLeft(46, ry, f.text, f.size, false, BLACK);
      if (row.beforeText) h.drawTextRight(rightBefore, ry, row.beforeText, sz, false, BLACK);
      if (row.afterText) h.drawTextRight(rightAfter, ry, row.afterText, sz, true, BLACK);
    });

    h.drawLine(86, 682, 526, 682, TEAL, 1.0);
    h.drawTextCenter(CENTER_X, 728, sign.footerText || "CONFIRMAR PRECIOS EN CAJA", 14.5, false, BLACK);
  }

  function renderFullSingle(h, sign, assets) {
    renderFullHeader(h, sign, assets);

    const row = (sign.rows && sign.rows[0]) || {};
    const beforeTxt = String(row.beforeText || sign.normalPriceText || "").trim();
    const afterTxt = String(row.afterText || sign.finalPriceText || "").trim();

    if (beforeTxt) {
      h.drawTextCenter(CENTER_X, 386, "Normal", 27, false, BLACK);
      h.drawTextCenter(CENTER_X, 424, beforeTxt, 27, false, BLACK);
    }

    h.drawTextCenter(CENTER_X, beforeTxt ? 498 : 444, "Ahora", 23, true, BLACK);

    const bigPrice = fitTextForWidth(afterTxt, 510, 82, 48, false);
    h.drawTextCenter(CENTER_X, beforeTxt ? 582 : 546, bigPrice.text, bigPrice.size, false, BLACK);

    h.drawLine(86, 646, 526, 646, TEAL, 1.0);
    h.drawTextCenter(CENTER_X, 704, sign.footerText || "CONFIRMAR PRECIOS EN CAJA", 14.5, false, BLACK);
  }

  function buildPdfBytesFromPages(pagesSpec, assets) {
    const objBodies = [];
    const addObj = (bodyChunk) => {
      objBodies.push(typeof bodyChunk === "string" ? asciiBytes(bodyChunk) : bodyChunk);
      return objBodies.length;
    };

    const fontRegId = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
    const fontBoldId = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");

    // Register Image XObjects
    const xObjectRefs = {};
    ["ImLogoNavidad", "ImLogoCannon", "ImQrBanner"].forEach((key) => {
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
    });

    const pagesCatalogIndex = objBodies.length + 1;
    addObj(""); // placeholder for /Pages

    const xObjDictParts = Object.entries(xObjectRefs).map(([k, id]) => `/${k} ${id} 0 R`);
    const xObjDictStr = xObjDictParts.length ? ` /XObject << ${xObjDictParts.join(" ")} >>` : "";
    const resourcesStr = `<< /Font << /F1 ${fontRegId} 0 R /F2 ${fontBoldId} 0 R >>${xObjDictStr} >>`;

    const pageIds = [];
    pagesSpec.forEach((pSpec) => {
      const h = createPageStreamHelpers();
      if (pSpec.type === "full") {
        const s = pSpec.sign;
        if (s.template === "full_single") renderFullSingle(h, s, xObjectRefs);
        else renderFullPctTable(h, s, xObjectRefs);
      } else {
        if (pSpec.top) renderHalfByTemplate(h, pSpec.top, MARGIN, xObjectRefs);
        if (pSpec.bottom) renderHalfByTemplate(h, pSpec.bottom, MARGIN + HALF_H, xObjectRefs);
        h.drawLine(0, PAGE_H / 2, PAGE_W, PAGE_H / 2, TEAL, 0.9);
      }
      const streamText = h.build();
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

    // Assemble final PDF binary cleanly with exact byte offsets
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

  function renderHalfByTemplate(h, sign, yBase, assets) {
    if (sign.template === "highlight") renderHalfHighlight(h, sign, yBase, assets);
    else if (sign.template === "pack") renderHalfPack(h, sign, yBase, assets);
    else renderHalfList(h, sign, yBase, assets);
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

  let cachedAssetsPromise = null;

  async function loadPrintAssets(overrideAssets) {
    if (overrideAssets) return overrideAssets;
    if (cachedAssetsPromise) return cachedAssetsPromise;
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
    return cachedAssetsPromise;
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

  async function generatePdfBytes(signs, overrideAssets) {
    const payload = buildPayload(signs);
    const pagesSpec = paginateSigns(payload.signs);
    if (!pagesSpec.length) {
      throw new Error("Agrega al menos un cartel antes de exportar.");
    }
    const assets = await loadPrintAssets(overrideAssets);
    return {
      bytes: buildPdfBytesFromPages(pagesSpec, assets),
      filename: payload.filename,
      pages: pagesSpec.length,
    };
  }

  async function exportSignsPdf(signs, options) {
    const opts = options || {};
    const shareAfterSave = opts.shareAfterSave !== false;
    const payload = buildPayload(signs);
    if (!payload.signs.length) {
      return { ok: false, error: "No hay carteles para exportar." };
    }

    if (
      typeof root.AndroidNative !== "undefined" &&
      typeof root.AndroidNative.exportSignsPdf === "function"
    ) {
      try {
        const raw = root.AndroidNative.exportSignsPdf(JSON.stringify(payload), shareAfterSave);
        return JSON.parse(raw);
      } catch (err) {
        return { ok: false, error: String(err && err.message ? err.message : err) };
      }
    }

    const { bytes, filename, pages } = await generatePdfBytes(payload.signs, opts.overrideAssets);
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

  root.CannonSignPdf = {
    PAGE_W,
    PAGE_H,
    SLIDE_W,
    HALF_H,
    formatClp,
    formatClpCompact,
    formatShortSize,
    formatShortSignLabel,
    dedupeProductVariantsBySize,
    paginateSigns,
    buildPayload,
    generatePdfBytes,
    exportSignsPdf,
    parseJpegDimensions,
  };
})(typeof window !== "undefined" ? window : globalThis);
