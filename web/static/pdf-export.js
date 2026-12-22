/**
 * CannonPdf — Offline PDF Quote Exporter (Native Android PDF + Pure-JS PDF 1.4 Browser Fallback).
 * Exports cart items with SKU, Producto, Valor original, Descuento, Valor final, Suma total,
 * Local (Florida Center), Fecha, and optional Vendedor + Teléfono (or blank writing lines).
 */
(function (root) {
  "use strict";

  const PAGE_W = 612; // US Letter width (pt)
  const PAGE_H = 792; // US Letter height (pt)
  const MARGIN = 36;
  const CONTENT_W = PAGE_W - MARGIN * 2; // 540 pt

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
    0x00d7: 0xd7, // multiplication sign ×
  };

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function formatClp(amount) {
    const n = Math.max(0, Math.round(Number(amount) || 0));
    return "$" + n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  }

  function formatDateParts(dateObj) {
    const d = dateObj instanceof Date ? dateObj : new Date();
    const dd = pad2(d.getDate());
    const mm = pad2(d.getMonth() + 1);
    const yyyy = d.getFullYear();
    const hh = pad2(d.getHours());
    const mi = pad2(d.getMinutes());
    const ss = pad2(d.getSeconds());
    return {
      dateDisplay: `${dd}/${mm}/${yyyy}`,
      timeDisplay: `${hh}:${mi}`,
      fileStamp: `${yyyy}${mm}${dd}_${hh}${mi}${ss}`,
    };
  }

  function buildQuotePayload(cartSummary, sellerName, sellerPhone, nowDate) {
    const tcfg = (window.TenantRuntime && window.TenantRuntime.get()) || {};
    const branding = tcfg.branding || {};
    const fallbackProduct = (tcfg.catalog && tcfg.catalog.defaultProductFallback) || "Producto Cannon Home";
    const storeShort = branding.branchShort || "Florida Center";
    const storeName = branding.name || "Cannon Home";
    const storeBranch = branding.branch || "Mall Florida Center";
    const storeFull = `${storeName} · Local ${storeBranch}`;
    const safeSlug = String(branding.slug || "cannon").replace(/[^a-z0-9_-]+/gi, "_");
    const summary = cartSummary || { lines: [], totalCount: 0, totalPvp: 0, totalFinal: 0, totalSavings: 0 };
    const dt = formatDateParts(nowDate || new Date());
    const items = (summary.lines || []).map((line) => {
      const product = line.product || {};
      const variant = line.variant || {};
      const pricing = line.pricing || {};
      const qty = Math.max(1, Number(line.qty) || 1);
      const originalTotal = Math.max(0, Math.round((Number(pricing.pvp) || 0) * qty));
      const finalTotal = Math.max(0, Math.round(Number(pricing.total) || 0));
      const discountAmount = Math.max(0, originalTotal - finalTotal);
      const discountPct = originalTotal > 0 ? Math.round((discountAmount / originalTotal) * 100) : 0;
      const metaParts = [
        variant.color || "",
        variant.size || "",
        qty > 1 ? `${qty} uds.` : "",
        pricing.appliedPackLabel || (pricing.isStoreOffer ? "Oferta tienda" : ""),
      ].filter(Boolean);

      return {
        sku: String(variant.sku || "").trim().toUpperCase(),
        name: String(product.name || fallbackProduct).trim(),
        meta: metaParts.join(" · "),
        qty,
        originalTotal,
        discountAmount,
        discountPct,
        finalTotal,
        packLabel: pricing.appliedPackLabel || "",
      };
    });

    const subtotalOriginal = Math.max(0, Math.round(Number(summary.totalPvp) || 0));
    const totalFinal = Math.max(0, Math.round(Number(summary.totalFinal) || 0));
    const totalDiscount = Math.max(0, subtotalOriginal - totalFinal);

    return {
      store: storeShort,
      storeName,
      storeFull,
      fallbackProduct,
      dateDisplay: dt.dateDisplay,
      timeDisplay: dt.timeDisplay,
      filename: `Cotizacion_${safeSlug}_${dt.fileStamp}.pdf`,
      sellerName: String(sellerName || "").trim(),
      sellerPhone: String(sellerPhone || "").trim(),
      totalUnits: Number(summary.totalCount) || items.reduce((acc, it) => acc + it.qty, 0),
      subtotalOriginal,
      totalDiscount,
      totalFinal,
      items,
    };
  }

  /* ========================================================================
     Pure-JS PDF 1.4 Generator (Zero dependencies, WinAnsi accents, exact xref)
     ======================================================================== */

  function strToWinAnsiPdfLiteral(str) {
    const clean = String(str == null ? "" : str);
    let out = "(";
    for (let i = 0; i < clean.length; i++) {
      let code = clean.charCodeAt(i);
      if (WIN_ANSI_MAP[code] !== undefined) {
        code = WIN_ANSI_MAP[code];
      } else if (code > 0xff) {
        code = 0x2d; // '-' fallback for rare symbols outside WinAnsi
      }
      if (code === 0x28 || code === 0x29 || code === 0x5c) {
        out += "\\" + String.fromCharCode(code);
      } else if (code >= 0x20 && code <= 0x7e) {
        out += String.fromCharCode(code);
      } else {
        out += "\\" + code.toString(8).padStart(3, "0");
      }
    }
    out += ")";
    return out;
  }

  function stringToSingleByteUint8(str) {
    const bytes = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) {
      bytes[i] = str.charCodeAt(i) & 0xff;
    }
    return bytes;
  }

  function rgbFill(r, g, b) {
    return `${(r / 255).toFixed(3)} ${(g / 255).toFixed(3)} ${(b / 255).toFixed(3)} rg`;
  }

  function rgbStroke(r, g, b) {
    return `${(r / 255).toFixed(3)} ${(g / 255).toFixed(3)} ${(b / 255).toFixed(3)} RG`;
  }

  function py(topPt) {
    return (PAGE_H - topPt).toFixed(2);
  }

  function approxWidthPt(str, sizePt, fontKey) {
    const factor = fontKey === "F3" ? 0.6 : fontKey === "F2" ? 0.56 : 0.52;
    let w = 0;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if ("ilI.,·!|:; ".includes(ch)) w += sizePt * 0.28;
      else if ("MWmw@#".includes(ch)) w += sizePt * 0.78;
      else w += sizePt * factor;
    }
    return w;
  }

  function drawText(cmds, text, xPt, topPt, sizePt, fontKey, colorRgb) {
    const [r, g, b] = colorRgb || [30, 26, 24];
    cmds.push(
      `BT /${fontKey} ${sizePt.toFixed(1)} Tf ${rgbFill(r, g, b)} 1 0 0 1 ${xPt.toFixed(2)} ${py(topPt)} Tm ${strToWinAnsiPdfLiteral(text)} Tj ET`
    );
  }

  function drawTextRight(cmds, text, rightXPt, topPt, sizePt, fontKey, colorRgb) {
    const w = approxWidthPt(text, sizePt, fontKey);
    drawText(cmds, text, Math.max(MARGIN, rightXPt - w), topPt, sizePt, fontKey, colorRgb);
  }

  function fillRect(cmds, x, top, w, h, rgb) {
    const [r, g, b] = rgb;
    cmds.push(`${rgbFill(r, g, b)} ${x.toFixed(2)} ${(PAGE_H - top - h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
  }

  function strokeRect(cmds, x, top, w, h, rgb, lineW = 0.75) {
    const [r, g, b] = rgb;
    cmds.push(
      `${lineW.toFixed(2)} w ${rgbStroke(r, g, b)} ${x.toFixed(2)} ${(PAGE_H - top - h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S`
    );
  }

  function drawHLine(cmds, x1, x2, top, rgb, lineW = 0.75) {
    const [r, g, b] = rgb;
    const y = py(top);
    cmds.push(`${lineW.toFixed(2)} w ${rgbStroke(r, g, b)} ${x1.toFixed(2)} ${y} m ${x2.toFixed(2)} ${y} l S`);
  }

  function wrapTitleLines(text, maxChars, maxLines) {
    const words = String(text || "").trim().split(/\s+/).filter(Boolean);
    const lines = [];
    let current = "";
    for (const word of words) {
      const cand = current ? `${current} ${word}` : word;
      if (cand.length <= maxChars) {
        current = cand;
      } else {
        if (current) lines.push(current);
        current = word.length > maxChars ? word.slice(0, maxChars - 1) + "-" : word;
        if (lines.length === maxLines - 1) break;
      }
    }
    if (current && lines.length < maxLines) {
      lines.push(current);
    }
    if (lines.length === maxLines && words.join(" ").length > lines.join(" ").length + 3) {
      lines[maxLines - 1] = lines[maxLines - 1].slice(0, maxChars - 3) + "...";
    }
    const tcfg = (window.TenantRuntime && window.TenantRuntime.get()) || {};
    const fallbackProduct = (tcfg.catalog && tcfg.catalog.defaultProductFallback) || "Producto Cannon Home";
    return lines.length ? lines : [fallbackProduct];
  }

  function drawPageHeader(cmds, quote, isFirstPage) {
    const brandTitle = quote.storeName || "Cannon Home";
    const monogram = `${brandTitle.trim().charAt(0).toUpperCase() || "C"}.`;
    fillRect(cmds, MARGIN, 32, 32, 32, [166, 25, 46]);
    drawText(cmds, monogram, MARGIN + 7.5, 53.5, 16, "F2", [255, 255, 255]);

    drawText(cmds, brandTitle, MARGIN + 42, 46, 16.5, "F2", [30, 26, 24]);
    drawText(cmds, "COTIZACIÓN DE PRODUCTOS", MARGIN + 42, 60, 8.8, "F2", [166, 25, 46]);

    // Store & date metadata right-aligned
    drawTextRight(cmds, `Local: ${quote.store}`, PAGE_W - MARGIN, 44, 10.5, "F2", [30, 26, 24]);
    drawTextRight(cmds, `Fecha: ${quote.dateDisplay} · ${quote.timeDisplay}`, PAGE_W - MARGIN, 58, 9, "F1", [82, 72, 66]);

    if (!isFirstPage) {
      drawHLine(cmds, MARGIN, PAGE_W - MARGIN, 74, [221, 210, 198], 0.8);
      return 86;
    }

    // Seller & Phone box (always present: shows filled value OR writing blank line)
    const boxTop = 76;
    const boxH = 44;
    fillRect(cmds, MARGIN, boxTop, CONTENT_W, boxH, [248, 245, 241]);
    strokeRect(cmds, MARGIN, boxTop, CONTENT_W, boxH, [221, 210, 198], 0.8);

    const sellerLabelX = MARGIN + 12;
    drawText(cmds, "Vendedor:", sellerLabelX, boxTop + 26, 9.5, "F2", [82, 72, 66]);
    if (quote.sellerName) {
      drawText(cmds, quote.sellerName.slice(0, 36), sellerLabelX + 54, boxTop + 26, 10, "F2", [30, 26, 24]);
    } else {
      drawHLine(cmds, sellerLabelX + 54, MARGIN + 306, boxTop + 28, [140, 128, 118], 0.75);
    }

    const phoneLabelX = MARGIN + 324;
    drawText(cmds, "Teléfono:", phoneLabelX, boxTop + 26, 9.5, "F2", [82, 72, 66]);
    if (quote.sellerPhone) {
      drawText(cmds, quote.sellerPhone.slice(0, 24), phoneLabelX + 52, boxTop + 26, 10, "F2", [30, 26, 24]);
    } else {
      drawHLine(cmds, phoneLabelX + 52, PAGE_W - MARGIN - 12, boxTop + 28, [140, 128, 118], 0.75);
    }

    return boxTop + boxH + 14;
  }

  function drawTableHeader(cmds, topPt) {
    const h = 23;
    fillRect(cmds, MARGIN, topPt, CONTENT_W, h, [44, 38, 35]);
    const textTop = topPt + 15;
    drawText(cmds, "SKU", MARGIN + 8, textTop, 8.5, "F2", [255, 255, 255]);
    drawText(cmds, "Producto", MARGIN + 98, textTop, 8.5, "F2", [255, 255, 255]);
    drawTextRight(cmds, "Valor original", MARGIN + 382, textTop, 8.5, "F2", [255, 255, 255]);
    drawTextRight(cmds, "Descuento", MARGIN + 462, textTop, 8.5, "F2", [255, 255, 255]);
    drawTextRight(cmds, "Valor final", PAGE_W - MARGIN - 8, textTop, 8.5, "F2", [255, 255, 255]);
    return topPt + h;
  }

  function generatePdfBytes(quote) {
    const q = quote || buildQuotePayload({ lines: [] }, "", "");
    const pagesCmds = [];
    let cmds = [];
    let cursorTop = drawPageHeader(cmds, q, true);
    cursorTop = drawTableHeader(cmds, cursorTop);

    const maxBodyTop = PAGE_H - 64; // Reserve space for page footer

    (q.items || []).forEach((item, idx) => {
      const titleLines = wrapTitleLines(item.name, 38, 2);
      const rowH = titleLines.length > 1 ? 42 : 32;

      if (cursorTop + rowH > maxBodyTop) {
        pagesCmds.push(cmds);
        cmds = [];
        cursorTop = drawPageHeader(cmds, q, false);
        cursorTop = drawTableHeader(cmds, cursorTop);
      }

      if (idx % 2 === 1) {
        fillRect(cmds, MARGIN, cursorTop, CONTENT_W, rowH, [250, 247, 244]);
      }
      drawHLine(cmds, MARGIN, PAGE_W - MARGIN, cursorTop + rowH, [232, 224, 215], 0.5);

      const firstLineTop = cursorTop + 14;
      drawText(cmds, item.sku.slice(0, 15), MARGIN + 8, firstLineTop, 8.2, "F3", [63, 57, 53]);

      titleLines.forEach((ln, lineIdx) => {
        drawText(cmds, ln, MARGIN + 98, firstLineTop + lineIdx * 10.5, 9, "F2", [30, 26, 24]);
      });
      if (item.meta) {
        drawText(cmds, item.meta.slice(0, 48), MARGIN + 98, firstLineTop + titleLines.length * 10.5 + 1, 7.6, "F1", [98, 88, 81]);
      }

      drawTextRight(cmds, formatClp(item.originalTotal), MARGIN + 382, firstLineTop, 8.8, "F1", [82, 72, 66]);

      if (item.discountAmount > 0) {
        const discText = `-${formatClp(item.discountAmount)}`;
        drawTextRight(cmds, discText, MARGIN + 462, firstLineTop, 8.6, "F2", [166, 25, 46]);
        if (item.discountPct > 0) {
          drawTextRight(cmds, `(-${item.discountPct}%)`, MARGIN + 462, firstLineTop + 10.5, 7.5, "F1", [166, 25, 46]);
        }
      } else {
        drawTextRight(cmds, "$0", MARGIN + 462, firstLineTop, 8.6, "F1", [120, 112, 104]);
      }

      drawTextRight(cmds, formatClp(item.finalTotal), PAGE_W - MARGIN - 8, firstLineTop, 9.5, "F2", [30, 26, 24]);

      cursorTop += rowH;
    });

    // Totals summary box
    const summaryH = 82;
    if (cursorTop + summaryH + 16 > maxBodyTop) {
      pagesCmds.push(cmds);
      cmds = [];
      cursorTop = drawPageHeader(cmds, q, false);
    }

    const boxTop = cursorTop + 14;
    const boxW = 258;
    const boxX = PAGE_W - MARGIN - boxW;
    fillRect(cmds, boxX, boxTop, boxW, summaryH, [243, 237, 230]);
    strokeRect(cmds, boxX, boxTop, boxW, summaryH, [221, 210, 198], 0.85);

    drawText(cmds, `Subtotal original (${q.totalUnits} u.)`, boxX + 12, boxTop + 20, 9, "F1", [82, 72, 66]);
    drawTextRight(cmds, formatClp(q.subtotalOriginal), PAGE_W - MARGIN - 12, boxTop + 20, 9.5, "F2", [82, 72, 66]);

    drawText(cmds, "Descuento total aplicado", boxX + 12, boxTop + 37, 9, "F1", [166, 25, 46]);
    drawTextRight(cmds, `-${formatClp(q.totalDiscount)}`, PAGE_W - MARGIN - 12, boxTop + 37, 9.5, "F2", [166, 25, 46]);

    drawHLine(cmds, boxX + 12, PAGE_W - MARGIN - 12, boxTop + 48, [205, 193, 180], 0.8);

    drawText(cmds, "TOTAL A PAGAR", boxX + 12, boxTop + 69, 10.5, "F2", [30, 26, 24]);
    drawTextRight(cmds, formatClp(q.totalFinal), PAGE_W - MARGIN - 12, boxTop + 69, 13.5, "F2", [166, 25, 46]);

    pagesCmds.push(cmds);

    // Draw consistent footer across every page
    const totalPages = pagesCmds.length;
    pagesCmds.forEach((pCmds, pageIdx) => {
      drawHLine(pCmds, MARGIN, PAGE_W - MARGIN, PAGE_H - 46, [221, 210, 198], 0.6);
      drawText(
        pCmds,
        `${q.storeName || "Cannon Home"} · Local ${q.store} · Valores vigentes al ${q.dateDisplay} sujetos a stock en sala`,
        MARGIN,
        PAGE_H - 31,
        8,
        "F1",
        [110, 100, 92]
      );
      drawTextRight(
        pCmds,
        `Página ${pageIdx + 1} de ${totalPages}`,
        PAGE_W - MARGIN,
        PAGE_H - 31,
        8,
        "F2",
        [110, 100, 92]
      );
    });

    // Assemble PDF 1.4 objects with exact byte offsets
    // Obj 1: Catalog, Obj 2: Pages, Obj 3: F1 Helvetica, Obj 4: F2 Helvetica-Bold, Obj 5: F3 Courier
    // Followed by per-page Content stream + Page dict objects
    const objects = [];
    const pageObjNums = [];
    let nextObjNum = 6;

    const pageEntries = pagesCmds.map((pCmds) => {
      const contentNum = nextObjNum++;
      const pageNum = nextObjNum++;
      pageObjNums.push(pageNum);
      return { contentNum, pageNum, streamStr: pCmds.join("\n") };
    });

    objects.push({ num: 1, body: "<< /Type /Catalog /Pages 2 0 R >>" });
    objects.push({
      num: 2,
      body: `<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(" ")}] /Count ${pageObjNums.length} >>`,
    });
    objects.push({ num: 3, body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>" });
    objects.push({ num: 4, body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>" });
    objects.push({ num: 5, body: "<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>" });

    for (const entry of pageEntries) {
      objects.push({
        num: entry.contentNum,
        body: `<< /Length ${entry.streamStr.length} >>\nstream\n${entry.streamStr}\nendstream`,
      });
      objects.push({
        num: entry.pageNum,
        body:
          `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] ` +
          `/Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> ` +
          `/Contents ${entry.contentNum} 0 R >>`,
      });
    }

    let pdfStr = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
    const offsets = [0];
    for (const obj of objects) {
      offsets[obj.num] = pdfStr.length;
      pdfStr += `${obj.num} 0 obj\n${obj.body}\nendobj\n`;
    }

    const xrefStart = pdfStr.length;
    const totalObjs = objects.length + 1;
    pdfStr += `xref\n0 ${totalObjs}\n0000000000 65535 f \n`;
    for (let num = 1; num < totalObjs; num++) {
      pdfStr += `${String(offsets[num]).padStart(10, "0")} 00000 n \n`;
    }
    pdfStr += `trailer\n<< /Size ${totalObjs} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

    return stringToSingleByteUint8(pdfStr);
  }

  async function exportQuote(cartSummary, opts = {}) {
    const quote = buildQuotePayload(cartSummary, opts.sellerName, opts.sellerPhone);
    const share = opts.share !== false;

    if (
      typeof window !== "undefined" &&
      window.CannonNative &&
      typeof window.CannonNative.exportQuotePdf === "function"
    ) {
      const raw = window.CannonNative.exportQuotePdf(JSON.stringify(quote), Boolean(share));
      const res = JSON.parse(raw || "{}");
      if (!res.ok) {
        throw new Error(res.error || "No se pudo generar el PDF en Android");
      }
      return { ...res, native: true };
    }

    // Browser download fallback
    const pdfBytes = generatePdfBytes(quote);
    const blob = new Blob([pdfBytes], { type: "application/pdf" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = quote.filename;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);

    return {
      ok: true,
      native: false,
      filename: quote.filename,
      savedToDownloads: true,
      shared: false,
    };
  }

  const api = {
    formatClp,
    formatDateParts,
    buildQuotePayload,
    generatePdfBytes,
    exportQuote,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.CannonPdf = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
