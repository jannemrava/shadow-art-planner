/* Minimální zapisovač PDF (vektorově, standardní písmo Helvetica) a šablona 1:1.
 * Kreslí se v mm s počátkem vlevo nahoře; měřítko 1 mm = 72 / 25,4 pt přesně. */
const PDFKit = (() => {
  const K = 72 / 25.4;
  const MAP = { '–': '-', '—': '-', '×': 'x', '·': '-', '≥': '>=', '≤': '<=', '…': '...', '„': '"', '“': '"', '”': '"', '°': ' st.', '’': "'", '→': '->' };

  function ascii(s) {
    return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^\x20-\x7e]/g, c => MAP[c] || '?');
  }
  const n = v => (Math.round(v * 1000) / 1000).toString();
  const esc = s => ascii(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

  function textWidth(s, size, bold) {
    let w = 0;
    for (const ch of ascii(s)) {
      if (/[0-9]/.test(ch)) w += 0.556;
      else if (ch === ' ' || ch === '.' || ch === ',' || ch === ':' || ch === 'i' || ch === 'l' || ch === '|') w += 0.278;
      else if (/[A-Z]/.test(ch)) w += 0.667;
      else if (ch === 'm' || ch === 'w') w += 0.833;
      else w += 0.52;
    }
    return w * size * (bold ? 1.06 : 1);
  }

  class Page {
    constructor(w, h) {
      this.w = w; this.h = h;
      this.ops = [`${n(K)} 0 0 ${n(-K)} 0 ${n(h * K)} cm`, '1 J 1 j'];
    }
    op(s) { this.ops.push(s); return this; }
    fill(r, g, b) { return this.op(`${n(r)} ${n(g)} ${n(b)} rg`); }
    stroke(r, g, b) { return this.op(`${n(r)} ${n(g)} ${n(b)} RG`); }
    lw(w) { return this.op(`${n(w)} w`); }
    dash(on, off) { return this.op(on ? `[${n(on)} ${n(off)}] 0 d` : '[] 0 d'); }
    save() { return this.op('q'); }
    restore() { return this.op('Q'); }
    translate(x, y) { return this.op(`1 0 0 1 ${n(x)} ${n(y)} cm`); }
    scale(s) { return this.op(`${n(s)} 0 0 ${n(s)} 0 0 cm`); }
    clip(x, y, w, h) { return this.op(`${n(x)} ${n(y)} ${n(w)} ${n(h)} re W n`); }
    line(x1, y1, x2, y2) { return this.op(`${n(x1)} ${n(y1)} m ${n(x2)} ${n(y2)} l S`); }
    rect(x, y, w, h, mode) { return this.op(`${n(x)} ${n(y)} ${n(w)} ${n(h)} re ${mode || 'S'}`); }
    poly(pts, mode) {
      const s = pts.map((p, i) => `${n(p[0])} ${n(p[1])} ${i ? 'l' : 'm'}`).join(' ');
      return this.op(`${s} h ${mode || 'S'}`);
    }
    circle(cx, cy, r, mode) {
      const c = 0.5523 * r;
      return this.op([
        `${n(cx + r)} ${n(cy)} m`,
        `${n(cx + r)} ${n(cy + c)} ${n(cx + c)} ${n(cy + r)} ${n(cx)} ${n(cy + r)} c`,
        `${n(cx - c)} ${n(cy + r)} ${n(cx - r)} ${n(cy + c)} ${n(cx - r)} ${n(cy)} c`,
        `${n(cx - r)} ${n(cy - c)} ${n(cx - c)} ${n(cy - r)} ${n(cx)} ${n(cy - r)} c`,
        `${n(cx + c)} ${n(cy - r)} ${n(cx + r)} ${n(cy - c)} ${n(cx + r)} ${n(cy)} c`,
        mode || 'S',
      ].join(' '));
    }
    // y = účaří; align: 'left' | 'center' | 'right'
    text(x, y, s, size, opt) {
      opt = opt || {};
      const w = textWidth(s, size, opt.bold);
      const x0 = opt.align === 'center' ? x - w / 2 : opt.align === 'right' ? x - w : x;
      return this.op(`BT /${opt.bold ? 'F2' : 'F1'} ${n(size)} Tf 1 0 0 -1 ${n(x0)} ${n(y)} Tm (${esc(s)}) Tj ET`);
    }
  }

  function build(pages) {
    const objs = [];
    const add = s => { objs.push(s); return objs.length; };
    add('<< /Type /Catalog /Pages 2 0 R >>');
    add('');
    add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const kids = [];
    for (const p of pages) {
      const body = p.ops.join('\n');
      const c = add(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
      kids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(p.w * K)} ${n(p.h * K)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${c} 0 R >>`));
    }
    objs[1] = `<< /Type /Pages /Kids [${kids.map(k => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`;
    let out = '%PDF-1.4\n';
    const offs = [];
    objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = out.length;
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
    for (const o of offs) out += String(o).padStart(10, '0') + ' 00000 n \n';
    out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    const bytes = new Uint8Array(out.length);
    for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
    return bytes;
  }

  function wrap(s, maxW, size) {
    const words = String(s).split(' '), lines = [];
    let cur = '';
    for (const w of words) {
      const next = cur ? cur + ' ' + w : w;
      if (textWidth(next, size) > maxW && cur) { lines.push(cur); cur = w; } else cur = next;
    }
    if (cur) lines.push(cur);
    return lines;
  }

  return { Page, build, ascii, textWidth, wrap };
})();

const PAPERS = { A4: [210, 297], A3: [297, 420] };
const PDF_M = 8, PDF_FOOT = 16, PDF_OV = 10, PDF_BLEED = 6;

// Rozvržení listů: zvolí orientaci s menším počtem listů.
function tileLayout(W, H, paper) {
  const [a, b] = PAPERS[paper];
  const opts = [[a, b, 'portrait'], [b, a, 'landscape']].map(([pw, ph, o]) => {
    const cw = pw - 2 * PDF_M, ch = ph - 2 * PDF_M - PDF_FOOT;
    const RW = W + 2 * PDF_BLEED, RH = H + 2 * PDF_BLEED;
    const nx = RW <= cw ? 1 : Math.ceil((RW - PDF_OV) / (cw - PDF_OV));
    const ny = RH <= ch ? 1 : Math.ceil((RH - PDF_OV) / (ch - PDF_OV));
    return { pw, ph, cw, ch, nx, ny, o, count: nx * ny };
  });
  return opts[0].count <= opts[1].count ? opts[0] : opts[1];
}

/* d: { W, H, depth, bulb:{H,D,socket,x,y,rmin}, blocks:[{no,c,h,key,x,y}], colorOf(h)->[r,g,b] 0..1,
 *      outline:[[x1,y1,x2,y2]], cut:[{key,h,count,nos}], bars:[{key,total,pieces}], kerf, stock,
 *      paper, showSil, score:{iou,count,heights} } */
function buildTemplatePdf(d) {
  const P = PDFKit.Page, pages = [];
  const lay = tileLayout(d.W, d.H, d.paper);
  const heights = [...new Set(d.blocks.map(b => b.h))].sort((a, b) => a - b);

  function drawLayout(p, full) {
    // zarovnávací křížky po 50 mm
    p.stroke(0.6, 0.6, 0.6).lw(0.15);
    for (let x = 0; x <= d.W + 0.1; x += 50) {
      for (let y = 0; y <= d.H + 0.1; y += 50) {
        p.line(x - 2, y, x + 2, y).line(x, y - 2, x, y + 2);
        if (full) p.fill(0.55, 0.55, 0.55).text(x + 0.8, y - 0.8, `${x}/${y}`, 1.6);
      }
    }
    if (d.showSil && d.outline.length) {
      p.stroke(0.62, 0.62, 0.62).lw(0.2);
      for (const s of d.outline) p.line(s[0], s[1], s[2], s[3]);
    }
    p.stroke(0, 0, 0).lw(0.6).rect(0, 0, d.W, d.H);
    const B = d.bulb;
    p.lw(0.25).dash(1.5, 1).circle(B.x, B.y, B.rmin).dash(0);
    p.lw(0.35).circle(B.x, B.y, B.socket / 2);
    p.lw(0.2).line(B.x - 10, B.y, B.x + 10, B.y).line(B.x, B.y - 10, B.x, B.y + 10);
    if (full) p.fill(0, 0, 0).text(B.x, B.y + B.socket / 2 + 3.5, PDFKit.ascii(t('pdfSocket')) + ` ${B.socket} mm`, 2.2, { align: 'center' });
    for (const b of d.blocks) {
      const col = d.colorOf(b.h);
      p.fill(col[0], col[1], col[2]).stroke(0, 0, 0).lw(0.25).poly(b.c, 'B');
      // hrana blíž k žárovce zesíleně = orientace
      let bi = 0, bd = Infinity;
      for (let i = 0; i < 4; i++) {
        const m = [(b.c[i][0] + b.c[(i + 1) % 4][0]) / 2, (b.c[i][1] + b.c[(i + 1) % 4][1]) / 2];
        const dd = Math.hypot(m[0] - B.x, m[1] - B.y);
        if (dd < bd) { bd = dd; bi = i; }
      }
      p.lw(0.7).line(b.c[bi][0], b.c[bi][1], b.c[(bi + 1) % 4][0], b.c[(bi + 1) % 4][1]);
      if (full) {
        p.fill(0, 0, 0).text(b.x, b.y + 0.2, String(b.no), 2.6, { align: 'center', bold: true });
        p.text(b.x, b.y + 2.6, `${b.h}`, 1.9, { align: 'center' });
      }
    }
  }

  function scaleBar(p, x, y) {
    p.stroke(0, 0, 0).lw(0.3).line(x, y, x + 100, y);
    for (let i = 0; i <= 10; i++) p.line(x + i * 10, y, x + i * 10, y - (i % 5 === 0 ? 3 : 1.6));
    p.fill(0, 0, 0);
    p.text(x, y + 3, '0', 2.2, { align: 'center' }).text(x + 50, y + 3, '50', 2.2, { align: 'center' }).text(x + 100, y + 3, '100 mm', 2.2, { align: 'center' });
    p.text(x + 108, y - 0.5, t('pdfScale'), 2.4);
  }

  // ---- souhrnná strana ----
  const [sw, sh] = PAPERS[d.paper];
  const s = new P(sw, sh);
  let y = PDF_M + 8;
  const X = PDF_M + 4, colW = sw - 2 * PDF_M - 8;
  s.fill(0, 0, 0).text(X, y, t('pdfTitle'), 6, { bold: true }); y += 8;
  s.text(X, y, t('pdfPrint'), 3, { bold: true }); y += 7;
  s.text(X, y, t('pdfParams'), 3.6, { bold: true }); y += 5;
  const lines = [
    t('pdfFrame', { W: d.W, H: d.H, d: d.depth }),
    t('pdfBulb', { H: d.bulb.H, D: d.bulb.D, s: d.bulb.socket, x: d.bulb.x.toFixed(1), y: d.bulb.y.toFixed(1) }),
    t('pdfScore', { iou: (d.score.iou * 100).toFixed(1), n: d.score.count, nh: d.score.heights }),
  ];
  for (const l of lines) for (const w of PDFKit.wrap(l, colW, 3)) { s.text(X, y, w, 3); y += 4.2; }
  y += 3;
  s.text(X, y, t('pdfCut'), 3.6, { bold: true }); y += 5;
  const cols = [X, X + 34, X + 56, X + 72];
  s.lw(0.2).stroke(0.6, 0.6, 0.6);
  [t('cutProfile'), t('cutHeight'), t('cutCount'), t('cutNos')].forEach((h, i) => s.text(cols[i], y, h, 2.8, { bold: true }));
  y += 1.5; s.line(X, y, X + colW, y); y += 3.8;
  for (const r of d.cut) {
    const nosLines = PDFKit.wrap(r.nos, X + colW - cols[3], 2.8);
    const col = d.colorOf(r.h);
    s.fill(col[0], col[1], col[2]).stroke(0, 0, 0).lw(0.15).rect(cols[1] - 4, y - 2.4, 2.6, 2.6, 'B');
    s.fill(0, 0, 0).text(cols[0], y, `${r.key} mm`, 2.8).text(cols[1], y, `${r.h} mm`, 2.8).text(cols[2], y, String(r.count), 2.8);
    nosLines.forEach((l, i) => s.text(cols[3], y + i * 3.6, l, 2.8));
    y += Math.max(1, nosLines.length) * 3.6 + 0.8;
  }
  y += 3;
  s.text(X, y, t('pdfBars', { k: d.kerf }), 3.6, { bold: true }); y += 5;
  for (const b of d.bars) {
    s.text(X, y, `${b.key} mm: ${b.total.toFixed(0)} mm  ->  ${t('barPieces', { L: d.stock })}: ${b.pieces}`, 2.8); y += 4;
  }
  y += 3;
  for (const l of PDFKit.wrap(t('pdfAssembly'), colW, 2.8)) { s.text(X, y, l, 2.8); y += 3.8; }
  y += 4;
  s.text(X, y, t('pdfOverview'), 3.6, { bold: true }); y += 3;
  const availH = sh - PDF_M - 4 - y, availW = colW;
  const k = Math.min(availW / (d.W + 2 * PDF_BLEED), availH / (d.H + 2 * PDF_BLEED));
  if (k > 0.05) {
    s.save().translate(X, y).scale(k).translate(PDF_BLEED, PDF_BLEED);
    drawLayout(s, false);
    s.stroke(0.85, 0.3, 0.1).lw(0.5 / k).dash(2 / k, 1.5 / k);
    for (let r = 0; r < lay.ny; r++) {
      for (let c = 0; c < lay.nx; c++) {
        const ox = -PDF_BLEED + c * (lay.cw - PDF_OV), oy = -PDF_BLEED + r * (lay.ch - PDF_OV);
        s.rect(ox, oy, lay.cw, lay.ch);
        s.fill(0.85, 0.3, 0.1).text(ox + 3 / k, oy + 7 / k, `${r + 1}-${c + 1}`, 4 / k, { bold: true });
      }
    }
    s.dash(0).restore();
  }
  pages.push(s);

  // ---- listy 1:1 ----
  const total = lay.nx * lay.ny;
  let idx = 0;
  for (let r = 0; r < lay.ny; r++) {
    for (let c = 0; c < lay.nx; c++) {
      idx++;
      const p = new P(lay.pw, lay.ph);
      const ox = -PDF_BLEED + c * (lay.cw - PDF_OV), oy = -PDF_BLEED + r * (lay.ch - PDF_OV);
      p.save().clip(PDF_M, PDF_M, lay.cw, lay.ch).translate(PDF_M - ox, PDF_M - oy);
      drawLayout(p, true);
      p.restore();
      // překryv se sousedními listy
      p.stroke(0.85, 0.3, 0.1).lw(0.3).dash(2, 1.5).fill(0.85, 0.3, 0.1);
      if (c < lay.nx - 1) {
        const x = PDF_M + lay.cw - PDF_OV;
        p.line(x, PDF_M, x, PDF_M + lay.ch);
        p.text(x - 1, PDF_M + 4, t('pdfOverlap', { id: `${r + 1}-${c + 2}` }), 2.2, { align: 'right' });
      }
      if (r < lay.ny - 1) {
        const yy = PDF_M + lay.ch - PDF_OV;
        p.line(PDF_M, yy, PDF_M + lay.cw, yy);
        p.text(PDF_M + 2, yy - 1.2, t('pdfOverlap', { id: `${r + 2}-${c + 1}` }), 2.2);
      }
      p.dash(0);
      // ořezové značky
      p.stroke(0, 0, 0).lw(0.2);
      const x0 = PDF_M, y0 = PDF_M, x1 = PDF_M + lay.cw, y1 = PDF_M + lay.ch, L = 5, g = 1;
      for (const [cx, cy, sx, sy] of [[x0, y0, -1, -1], [x1, y0, 1, -1], [x0, y1, -1, 1], [x1, y1, 1, 1]]) {
        p.line(cx + sx * g, cy, cx + sx * (g + L), cy).line(cx, cy + sy * g, cx, cy + sy * (g + L));
      }
      p.fill(0, 0, 0).text(x1, lay.ph - PDF_M - 2, t('pdfSheet', { r: r + 1, c: c + 1, i: idx, n: total }), 3, { bold: true, align: 'right' });
      scaleBar(p, PDF_M + 2, y1 + 8);
      pages.push(p);
    }
  }
  return { bytes: PDFKit.build(pages), layout: lay };
}
