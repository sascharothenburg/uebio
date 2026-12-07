/* =====================================================================
   brueche-pdf.js  ·  PDF-Modul für die Brüche-App (pdf-lib)
   © 2026 Sascha Rothenburg

   Gleiche Seitengeometrie, Kopfzeile und Schriften (Helvetica) wie
   einmaleins-pdf.js. Brüche werden gestapelt gezeichnet (Zähler, Bruch-
   strich als Linie, Nenner), Antwortfelder als Kästchen.

   Kapazität wird aus der Geometrie BERECHNET und über
   BruechePDF.capacity(stepBox) an die App gegeben (eine Quelle der Wahrheit).

   spec: { tasks:[{op,a:{w,n,d},b:{w,n,d},res:{w,n,d}}], numPages, cols,
           wholeBox, stepBox, title, subtitle, hint, showSol }
   opts: { showName, showDate, showKl }
   Hinweis: U+2212 gibt es in WinAnsi nicht -> Minus wird als Linie gezeichnet.
   ===================================================================== */

(function (global) {
  'use strict';

  const MM = 2.834645;
  const PT = { pageW: 595.28, pageH: 841.89, marginX: 14 * MM, marginY: 12 * MM };
  PT.contentW = PT.pageW - PT.marginX * 2;
  PT.contentH = PT.pageH - PT.marginY * 2;

  const C = {
    blue:    rgb01(0x03, 0x69, 0xa1),
    blueLn:  rgb01(0xba, 0xe6, 0xfd),
    ink:     rgb01(0x1e, 0x29, 0x3b),
    sub:     rgb01(0x55, 0x55, 0x55),
    metaLine:rgb01(0x88, 0x88, 0x88),
    box:     rgb01(0x94, 0xa3, 0xb8),
    sol:     rgb01(0x16, 0xa3, 0x4a),
  };
  function rgb01(r,g,b){ return {r:r/255,g:g/255,b:b/255}; }
  function col(c){ return global.PDFLib.rgb(c.r,c.g,c.b); }

  // ---- Geometrie der Aufgaben ----
  const FS      = 15;          // Ziffern in Brüchen
  const CAP     = 0.718;       // Helvetica Versalhöhe (Ziffern) je pt
  const ROW_H   = 46;          // Zeilenhöhe
  const BOX_W   = 21, BOX_H = 16, BOX_GAP = 2.5;
  const STEP_W  = 38;
  const WHOLE_W = 17, WHOLE_H = 22;
  const HDR_BOTTOM = PT.marginY + 30 + 12;   // wie drawHeader zurückgibt
  const TOP_N      = PT.marginY + 4;
  const BOTTOM     = PT.pageH - PT.marginY - 4;

  function rowsFrom(topY){ return Math.max(1, Math.floor((BOTTOM - topY) / ROW_H)); }
  // Aufgaben pro Seite (2 Spalten); stepBox ändert die Höhe nicht
  function capacity(_stepBox, cols) {
    cols = cols || 2;
    const p1 = rowsFrom(HDR_BOTTOM) * cols;
    return { p1: p1, p2: p1 + rowsFrom(TOP_N) * cols };
  }

  function makeCtx(page, fonts) {
    return {
      page, fonts,
      line(x1, y1, x2, y2, o) {
        o = o || {};
        page.drawLine({ start:{x:x1, y:PT.pageH-y1}, end:{x:x2, y:PT.pageH-y2},
          thickness:o.w||1, color:col(o.color||C.ink) });
      },
      // yTop-Variante wie im 1×1-Modul (für Kopfzeile)
      text(str, x, yTop, o) {
        o = o || {};
        const f = o.font || fonts.regular, size = o.size || 10;
        page.drawText(String(str), { x, y: PT.pageH - yTop - f.heightAtSize(size) * 0.76,
          size, font: f, color: col(o.color||C.ink) });
      },
      // Grundlinien-Variante (für Brüche)
      base(str, x, yBase, o) {
        page.drawText(String(str), { x, y: PT.pageH - yBase, size: o.size, font: o.font, color: col(o.color||C.ink) });
      },
      rect(x, yTop, w, h, o) {
        o = o || {};
        page.drawRectangle({ x, y: PT.pageH - yTop - h, width: w, height: h,
          borderColor: col(o.color||C.box), borderWidth: o.w||0.9, color: global.PDFLib.rgb(1,1,1) });
      },
      tw(str, font, size){ return font.widthOfTextAtSize(String(str), size); },
    };
  }

  function drawHeader(ctx, opts, spec) {
    const F = ctx.fonts, top = PT.marginY;
    ctx.text(spec.title || 'Brüche rechnen', PT.marginX, top, { font: F.heavy, size: 14, color: C.blue });
    const sub = (spec.subtitle || '') + (spec.hint ? ' · ' + spec.hint : '');
    ctx.text(sub, PT.marginX, top + 18, { font: F.regular, size: 8, color: C.sub });

    const fields = [];
    if (opts.showName) fields.push(['Name:', 95]);
    if (opts.showDate) fields.push(['Datum:', 55]);
    if (opts.showKl)   fields.push(['Klasse:', 32]);
    const right = PT.pageW - PT.marginX, gap = 14, my = top + 1;
    let totalW = 0;
    fields.forEach(f => { totalW += ctx.tw(f[0], F.regular, 8) + 3 + f[1] + gap; });
    totalW -= gap;
    let mx = right - totalW;
    fields.forEach(f => {
      const labW = ctx.tw(f[0], F.regular, 8);
      ctx.text(f[0], mx, my, { font: F.regular, size: 8, color: C.sub });
      const lineX = mx + labW + 3;
      ctx.line(lineX, my + 10, lineX + f[1], my + 10, { color: C.metaLine, w: 1 });
      mx = lineX + f[1] + gap;
    });
    const lineY = top + 30;
    ctx.line(PT.marginX, lineY, PT.pageW - PT.marginX, lineY, { color: C.blue, w: 2.5 });
    return lineY + 12;
  }

  // Zahl {w,n,d} zentriert auf Achse yc zeichnen, gibt neue x-Position zurück
  function drawNum(ctx, m, x, yc, fs, color) {
    const F = ctx.fonts.bold, cap = CAP * fs, o = { font: F, size: fs, color: color };
    if (m.w || !m.n) {
      const s = String(m.w || 0);
      ctx.base(s, x, yc + cap / 2, o);
      x += ctx.tw(s, F, fs) + (m.n ? fs * 0.18 : 0);
    }
    if (m.n) {
      const ns = String(m.n), ds = String(m.d);
      const wn = ctx.tw(ns, F, fs), wd = ctx.tw(ds, F, fs);
      const pad = fs * 0.2, w = Math.max(wn, wd) + 2 * pad;
      const gap = fs * 0.22;
      ctx.base(ns, x + (w - wn) / 2, yc - gap, o);
      ctx.line(x, yc, x + w, yc, { w: fs * 0.08, color: color || C.ink });
      ctx.base(ds, x + (w - wd) / 2, yc + gap + cap, o);
      x += w;
    }
    return x;
  }
  function drawOp(ctx, sym, x, yc, fs) {
    const F = ctx.fonts.regular, sp = fs * 0.42;
    if (sym === '−' || sym === '-') {        // Minus als Linie (WinAnsi)
      const w = fs * 0.5;
      ctx.line(x + sp, yc, x + sp + w, yc, { w: fs * 0.085, color: C.sub });
      return x + sp * 2 + w;
    }
    if (sym === '·') {                        // Malpunkt als Kreis, sauber mittig
      ctx.page.drawCircle({ x: x + sp + fs * 0.12, y: PT.pageH - yc, size: fs * 0.1, color: col(C.sub) });
      return x + sp * 2 + fs * 0.24;
    }
    const w = ctx.tw(sym, F, fs);
    // + = : sitzen in Helvetica um ~0,33·fs über der Grundlinie
    ctx.base(sym, x + sp, yc + fs * 0.31, { font: F, size: fs, color: C.sub });
    return x + sp * 2 + w;
  }
  function drawSlot(ctx, x, yc, withWhole, wide) {
    if (withWhole) {
      ctx.rect(x, yc - WHOLE_H / 2, WHOLE_W, WHOLE_H);
      x += WHOLE_W + 3;
    }
    const w = wide ? STEP_W : BOX_W;
    ctx.rect(x, yc - BOX_GAP - BOX_H, w, BOX_H);
    ctx.line(x - 1.5, yc, x + w + 1.5, yc, { w: 1.2, color: C.ink });
    ctx.rect(x, yc + BOX_GAP, w, BOX_H);
    return x + w;
  }

  function drawTask(ctx, t, idx, x, yTop, spec) {
    const F = ctx.fonts, yc = yTop + ROW_H / 2;
    ctx.text((idx + 1) + '.', x, yc - 4.5, { font: F.heavy, size: 9, color: C.blue });
    let tx = x + ctx.tw('00.', F.heavy, 9) + 8;
    tx = drawNum(ctx, t.a, tx, yc, FS);
    tx = drawOp(ctx, t.op, tx, yc, FS);
    tx = drawNum(ctx, t.b, tx, yc, FS);
    tx = drawOp(ctx, '=', tx, yc, FS);
    if (spec.stepBox) { tx = drawSlot(ctx, tx, yc, false, true); tx = drawOp(ctx, '=', tx, yc, FS); }
    return drawSlot(ctx, tx, yc, !!spec.wholeBox, false);
  }

  async function buildWorksheetPDF(spec, opts, _unused) {
    const { PDFDocument, StandardFonts } = global.PDFLib;
    const pdf = await PDFDocument.create();
    const fonts = {
      regular: await pdf.embedFont(StandardFonts.Helvetica),
      bold:    await pdf.embedFont(StandardFonts.HelveticaBold),
      heavy:   await pdf.embedFont(StandardFonts.HelveticaBold),
    };
    opts = opts || {}; spec = spec || {};
    const cols = spec.cols || 2, colW = PT.contentW / cols;
    const tasks = spec.tasks || [];
    const cap = capacity(spec.stepBox, cols);

    if (!tasks.length) {
      const ctx = makeCtx(pdf.addPage([PT.pageW, PT.pageH]), fonts);
      ctx.text('Keine Aufgaben – bitte Rechenart auswählen.', PT.marginX, PT.marginY + 20,
               { font: fonts.bold, size: 11, color: C.sub });
      return await pdf.save();
    }

    const slices = [tasks.slice(0, cap.p1)];
    if (tasks.length > cap.p1) slices.push(tasks.slice(cap.p1, cap.p2));

    let lastBottom = 0;
    for (let pg = 0; pg < slices.length; pg++) {
      const ctx = makeCtx(pdf.addPage([PT.pageW, PT.pageH]), fonts);
      const y = pg === 0 ? drawHeader(ctx, opts, spec) : TOP_N;
      const start = pg === 0 ? 0 : slices[0].length;
      slices[pg].forEach((t, i) => {
        drawTask(ctx, t, start + i, PT.marginX + (i % cols) * colW, y + Math.floor(i / cols) * ROW_H, spec);
      });
      lastBottom = y + Math.ceil(slices[pg].length / cols) * ROW_H;
    }

    if (spec.showSol) {
      const SC = 5, SFS = 10, SROW = 27, scw = PT.contentW / SC;
      const used = tasks.slice(0, slices.reduce((s, x) => s + x.length, 0));
      const needed = 22 + Math.ceil(used.length / SC) * SROW;
      const pages = pdf.getPages();
      let ctx, y;
      if (BOTTOM - (lastBottom + 8) >= needed) { ctx = makeCtx(pages[pages.length - 1], fonts); y = lastBottom + 8; }
      else { ctx = makeCtx(pdf.addPage([PT.pageW, PT.pageH]), fonts); y = PT.marginY + 6; }
      ctx.line(PT.marginX, y, PT.pageW - PT.marginX, y, { color: C.blueLn, w: 1 });
      y += 8;
      ctx.text('LÖSUNGEN', PT.marginX, y, { font: fonts.heavy, size: 8, color: C.blue });
      y += 14;
      used.forEach((t, i) => {
        const x = PT.marginX + (i % SC) * scw, yc = y + Math.floor(i / SC) * SROW + SROW / 2;
        ctx.text((i + 1) + '.', x, yc - 3.5, { font: fonts.regular, size: 7.5, color: C.sub });
        drawNum(ctx, t.res, x + 18, yc, SFS, C.sol);
      });
    }
    return await pdf.save();
  }

  global.BruechePDF = { API: 1, PT, capacity, buildWorksheetPDF };

})(typeof window !== 'undefined' ? window : this);
