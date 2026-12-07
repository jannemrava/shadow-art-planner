/* Shadow Art Planner – UI, simulace v náhledu, ruční úpravy a exporty. */
'use strict';
const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const DEG = Math.PI / 180;
const fmt = (v, d = 1) => { const s = Number(v).toFixed(d); return LANG === 'cs' ? s.replace('.', ',') : s; };
const pct = v => fmt(v * 100, 1);

const HEIGHT_COLORS = [
  [0.98, 0.80, 0.55], [0.62, 0.82, 0.95], [0.70, 0.90, 0.62], [0.97, 0.66, 0.70], [0.80, 0.72, 0.96],
  [0.99, 0.92, 0.48], [0.58, 0.90, 0.86], [0.95, 0.74, 0.95], [0.86, 0.84, 0.66], [0.98, 0.70, 0.45],
  [0.70, 0.78, 0.98], [0.76, 0.95, 0.80],
];

const S = {
  step: 1,
  src: null,
  sil: { mode: 'auto', thr: 128, blur: 1, invert: false, largest: true, tool: 'none', brush: 16 },
  edits: null, autoMask: null, mask: null, maskVer: 0,
  place: { cx: 250, cy: 250, s: 1, rot: 0 },
  frame: { W: 500, H: 500, depth: 120 },
  bulb: { H: 60, D: 5, socket: 40, clearance: 5, auto: true, x: 250, y: 250 },
  cfg: { mode: 'suggested', profiles: '10x10, 10x20', heights: '5-40/5', maxBlocks: 150, chaos: 40, seed: 7 },
  out: { paper: 'A4', kerf: 2, stock: 1000, sil: true },
  blocks: [], report: null, ver: 0, live: null, running: false,
  view: 'on', dH: 0, sel: -1, editTool: 'select',
  zoom: { k: 1, px: 0, py: 0 },
  drag: null, hover: null,
};

// ---------- odvozené veličiny ----------
const rmin = () => S.bulb.socket / 2 + S.bulb.clearance;
const scoreCell = () => Math.max(2, Math.max(S.frame.W, S.frame.H) / 300);
const fineCell = () => Math.max(1, Math.max(S.frame.W, S.frame.H) / 600);
const keyOf = b => `${b.w}×${b.l}`;
function lightGeom(dH) {
  return { W: S.frame.W, Hf: S.frame.H, H: S.bulb.H + (dH || 0), D: S.bulb.D, lx: S.bulb.x, ly: S.bulb.y, rmin: rmin() };
}
function geom(b) { b.c = Core.corners(b); return b; }

function parseProfiles(txt) {
  const out = [], re = /(\d+(?:[.,]\d+)?)\s*[x×*]\s*(\d+(?:[.,]\d+)?)/gi;
  let m;
  while ((m = re.exec(txt || S.cfg.profiles))) out.push([parseFloat(m[1].replace(',', '.')), parseFloat(m[2].replace(',', '.'))]);
  return out.filter(p => p[0] > 0 && p[1] > 0);
}
function parseHeights(txt) {
  const s = String(txt || S.cfg.heights);
  const m = s.match(/(\d+(?:[.,]\d+)?)\s*[-–]\s*(\d+(?:[.,]\d+)?)(?:\s*(?:\/|,|;)?\s*(?:krok|step)?\s*(\d+(?:[.,]\d+)?))?/i);
  let hs = [];
  if (m) {
    const a = parseFloat(m[1].replace(',', '.')), b = parseFloat(m[2].replace(',', '.')), st = m[3] ? parseFloat(m[3].replace(',', '.')) : 5;
    for (let h = a; h <= b + 1e-6 && hs.length < 200; h += Math.max(st, 0.5)) hs.push(Math.round(h * 10) / 10);
  } else {
    hs = (s.match(/\d+(?:[.,]\d+)?/g) || []).map(x => parseFloat(x.replace(',', '.')));
  }
  return [...new Set(hs.filter(h => h > 0))].sort((a, b) => a - b);
}
function feasProfile() {
  if (S.cfg.mode === 'given') {
    const pr = parseProfiles(), hs = parseHeights().filter(h => h < S.bulb.H - 2);
    if (pr.length && hs.length) {
      const ls = pr.map(p => Math.max(p[0], p[1]));
      return { lmin: Math.min(...ls), lmax: Math.max(...ls), heights: hs };
    }
  }
  const hs = [];
  for (let h = 5; h <= Math.min(S.bulb.H - 10, 60); h += 5) hs.push(h);
  return { lmin: 10, lmax: 40, heights: hs.length ? hs : [Math.max(1, S.bulb.H / 2)] };
}

// ---------- cílová maska v rastru rámu ----------
const tcache = new Map();
const placeKey = () => [S.frame.W, S.frame.H, S.place.cx, S.place.cy, S.place.s, S.place.rot, S.maskVer].join('|');
function target(cell) {
  const key = cell + '|' + placeKey();
  if (tcache.has(key)) return tcache.get(key);
  const grid = Core.makeGrid(S.frame.W, S.frame.H, cell), tg = new Uint8Array(grid.n);
  if (S.mask) {
    const { w, h, data } = S.mask, { cx, cy, s, rot } = S.place;
    const c = Math.cos(rot * DEG), sn = Math.sin(rot * DEG);
    for (let j = 0; j < grid.ny; j++) {
      const y = (j + 0.5) * cell;
      if (y > S.frame.H) continue;
      for (let i = 0; i < grid.nx; i++) {
        const x = (i + 0.5) * cell;
        if (x > S.frame.W) continue;
        const dx = x - cx, dy = y - cy;
        const px = Math.floor((dx * c + dy * sn) / s + w / 2), py = Math.floor((-dx * sn + dy * c) / s + h / 2);
        if (px >= 0 && py >= 0 && px < w && py < h && data[py * w + px]) tg[j * grid.nx + i] = 1;
      }
    }
  }
  if (tcache.size > 10) tcache.clear();
  const r = { grid, tg };
  tcache.set(key, r);
  return r;
}

// ---------- obrázek → maska ----------
function boxBlur(v, w, h, r) {
  if (r <= 0) return v;
  const tmp = new Float32Array(v.length);
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < h; y++) {
      let acc = 0;
      for (let x = -r; x <= r; x++) acc += v[y * w + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        tmp[y * w + x] = acc / (2 * r + 1);
        acc += v[y * w + Math.min(w - 1, x + r + 1)] - v[y * w + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        v[y * w + x] = acc / (2 * r + 1);
        acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
      }
    }
  }
  return v;
}

function removeSpecks(m, w, h) {
  const lab = new Int32Array(w * h), sizes = [0], stack = new Int32Array(w * h);
  let id = 0;
  for (let s = 0; s < m.length; s++) {
    if (!m[s] || lab[s]) continue;
    id++;
    let sp = 0, cnt = 0;
    stack[sp++] = s; lab[s] = id;
    while (sp) {
      const c = stack[--sp], x = c % w;
      cnt++;
      if (x > 0 && m[c - 1] && !lab[c - 1]) { lab[c - 1] = id; stack[sp++] = c - 1; }
      if (x < w - 1 && m[c + 1] && !lab[c + 1]) { lab[c + 1] = id; stack[sp++] = c + 1; }
      if (c >= w && m[c - w] && !lab[c - w]) { lab[c - w] = id; stack[sp++] = c - w; }
      if (c < m.length - w && m[c + w] && !lab[c + w]) { lab[c + w] = id; stack[sp++] = c + w; }
    }
    sizes.push(cnt);
  }
  const big = Math.max(0, ...sizes), min = big * 0.02;
  for (let i = 0; i < m.length; i++) if (m[i] && sizes[lab[i]] < min) m[i] = 0;
}

function computeAutoMask() {
  if (!S.src) return;
  const { w, h, img, hasAlpha, bg, bgLum } = S.src, d = img.data, n = w * h;
  let mode = S.sil.mode;
  if (mode === 'auto') mode = hasAlpha ? 'alpha' : (bgLum > 128 ? 'luma' : 'bg');
  const v = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = d[4 * i], g = d[4 * i + 1], b = d[4 * i + 2], a = d[4 * i + 3] / 255;
    if (mode === 'alpha') v[i] = d[4 * i + 3];
    else if (mode === 'luma') v[i] = 255 - ((0.299 * r + 0.587 * g + 0.114 * b) * a + 255 * (1 - a));
    else v[i] = Math.min(255, Math.hypot(r - bg[0], g - bg[1], b - bg[2]) * a);
  }
  boxBlur(v, w, h, S.sil.blur);
  const m = new Uint8Array(n);
  for (let i = 0; i < n; i++) m[i] = (v[i] >= S.sil.thr) !== S.sil.invert ? 1 : 0;
  if (S.sil.largest) removeSpecks(m, w, h);
  S.autoMask = m;
  applyEdits();
}

function applyEdits() {
  const { w, h } = S.src, m = S.autoMask.slice(), e = S.edits;
  let x0 = w, y0 = h, x1 = -1, y1 = -1, cnt = 0;
  for (let i = 0; i < m.length; i++) {
    if (e[i] > 0) m[i] = 1; else if (e[i] < 0) m[i] = 0;
    if (m[i]) {
      cnt++;
      const x = i % w, y = (i - x) / w;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  const mk = (rgba) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const x = c.getContext('2d'), id = x.createImageData(w, h);
    for (let i = 0; i < m.length; i++) if (m[i]) { id.data.set(rgba, 4 * i); }
    x.putImageData(id, 0, 0);
    return c;
  };
  S.mask = { w, h, data: m, cnt, bbox: cnt ? { x0, y0, x1, y1 } : null, dark: mk([38, 30, 24, 235]), overlay: mk([194, 105, 27, 200]) };
  S.maskVer++;
  render();
}

function setSourceImage(img, opts) {
  opts = opts || {};
  let w = img.naturalWidth || img.width || 800, h = img.naturalHeight || img.height || 600;
  const k = Math.min(1, 700 / Math.max(w, h));
  w = Math.max(1, Math.round(w * k)); h = Math.max(1, Math.round(h * k));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0, w, h);
  const data = x.getImageData(0, 0, w, h), d = data.data;
  let transp = 0, br = 0, bgc = 0, bb = 0, bn = 0;
  for (let i = 0; i < w * h; i++) if (d[4 * i + 3] < 250) transp++;
  const addB = i => {
    const a = d[4 * i + 3] / 255;
    br += d[4 * i] * a + 255 * (1 - a); bgc += d[4 * i + 1] * a + 255 * (1 - a); bb += d[4 * i + 2] * a + 255 * (1 - a); bn++;
  };
  for (let xx = 0; xx < w; xx++) { addB(xx); addB((h - 1) * w + xx); }
  for (let yy = 0; yy < h; yy++) { addB(yy * w); addB(yy * w + w - 1); }
  const bg = [br / bn, bgc / bn, bb / bn];
  S.src = { w, h, img: data, canvas: c, hasAlpha: transp > w * h * 0.01, bg, bgLum: 0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2] };
  S.edits = new Int8Array(w * h);
  computeAutoMask();
  if (!opts.keep) {
    fitSilhouette();
    if (S.bulb.auto) autoLight();
    S.blocks = []; S.report = null; S.ver++; S.sel = -1;
    $('#report').innerHTML = '';
  }
  syncInputs();
  updateSteps();
  render();
}

function loadImageFromUrl(url, opts) {
  const img = new Image();
  img.onload = () => setSourceImage(img, opts);
  img.onerror = () => toast(t('toastImgErr'));
  img.src = url;
}

function loadImageFile(file) {
  if (!file) return;
  if (file.size > 10 * 1024 * 1024) { toast(t('toastImgBig')); return; }
  loadImageFromUrl(URL.createObjectURL(file));
}

function fitSilhouette() {
  const b = S.mask && S.mask.bbox;
  if (!b) return;
  const bw = b.x1 - b.x0 + 1, bh = b.y1 - b.y0 + 1;
  S.place.s = 0.82 * Math.min(S.frame.W / bw, S.frame.H / bh);
  S.place.rot = 0;
  centerSilhouette();
}
function centerSilhouette() {
  const b = S.mask && S.mask.bbox;
  if (!b) return;
  const { w, h } = S.mask, s = S.place.s, r = S.place.rot * DEG;
  const ox = ((b.x0 + b.x1 + 1) / 2 - w / 2) * s, oy = ((b.y0 + b.y1 + 1) / 2 - h / 2) * s;
  S.place.cx = S.frame.W / 2 - (ox * Math.cos(r) - oy * Math.sin(r));
  S.place.cy = S.frame.H / 2 - (ox * Math.sin(r) + oy * Math.cos(r));
}
const silWidthMM = () => S.mask && S.mask.bbox ? (S.mask.bbox.x1 - S.mask.bbox.x0 + 1) * S.place.s : 0;

function autoLight() {
  if (!S.mask || !S.mask.cnt) return;
  const { grid, tg } = target(scoreCell()), fp = feasProfile();
  const p = Core.autoLight(tg, grid, {
    W: S.frame.W, Hf: S.frame.H, rmin: rmin(), socketR: S.bulb.socket / 2, H: S.bulb.H,
    heights: fp.heights, lmin: fp.lmin, lmax: fp.lmax,
  });
  S.bulb.x = Math.round(p.x * 10) / 10;
  S.bulb.y = Math.round(p.y * 10) / 10;
}

// ---------- proveditelnost ----------
let feasCache = null;
const FEAS_COL = { 1: [60, 154, 95], 2: [224, 154, 43], 3: [214, 64, 58], 4: [138, 127, 116] };
function feasibility() {
  const fp = feasProfile();
  const key = [placeKey(), S.bulb.x, S.bulb.y, S.bulb.H, rmin(), fp.lmin, fp.lmax, fp.heights.join(',')].join('|');
  if (feasCache && feasCache.key === key) return feasCache;
  const { grid, tg } = target(fineCell());
  const r = Core.feasibilityMap(tg, grid, { lx: S.bulb.x, ly: S.bulb.y, rmin: rmin(), H: S.bulb.H, ...fp });
  const c = document.createElement('canvas');
  c.width = grid.nx; c.height = grid.ny;
  const x = c.getContext('2d'), id = x.createImageData(grid.nx, grid.ny);
  for (let i = 0; i < grid.n; i++) {
    const L = r.labels[i];
    if (!L) continue;
    const col = FEAS_COL[L];
    id.data[4 * i] = col[0]; id.data[4 * i + 1] = col[1]; id.data[4 * i + 2] = col[2]; id.data[4 * i + 3] = 215;
  }
  x.putImageData(id, 0, 0);
  feasCache = { key, grid, canvas: c, ok: r.ok, chain: r.chain, bad: r.bad, near: r.near };
  return feasCache;
}

function updateFeasLegend() {
  const ul = $('#feasLegend');
  if (!S.mask) { ul.innerHTML = ''; return; }
  const f = feasibility();
  const rows = [['feasOk', 1, f.ok], ['feasChain', 2, f.chain], ['feasBad', 3, f.bad], ['feasNear', 4, f.near]];
  ul.innerHTML = rows.map(([k, c, v]) => `<li><i style="background:rgb(${FEAS_COL[c].join(',')})"></i>${t(k)}<b>${pct(v)} %</b></li>`).join('');
}

// ---------- skóre ----------
let scoreCache = null;
function score() {
  if (!S.blocks.length || !S.mask) return null;
  const key = [S.ver, S.dH, placeKey(), S.bulb.x, S.bulb.y, S.bulb.H, S.bulb.D, rmin()].join('|');
  if (scoreCache && scoreCache.key === key) return scoreCache.v;
  const { grid, tg } = target(scoreCell());
  const v = Core.evaluate(S.blocks, tg, grid, lightGeom(S.dH), 7);
  scoreCache = { key, v };
  return v;
}

function updateScoreBar() {
  const el = $('#score');
  if (S.step <= 3) {
    if (!S.mask) { el.innerHTML = ''; return; }
    const f = feasibility();
    el.innerHTML = `<span>${t('scoreFeas')}: <b>${pct(f.ok + f.chain)} %</b></span><span>r_min ${fmt(rmin(), 0)} mm</span>`;
    return;
  }
  if (S.running && S.live) {
    el.innerHTML = `<span>${t('scoreIou')} <b>${pct(S.liveIou || 0)} %</b></span><span><b>${S.live.length}</b> ${t('scoreBlocks')}</span>`;
    return;
  }
  const sc = score();
  if (!sc) { el.innerHTML = `<span>${t('noDesign')}</span>`; return; }
  const cls = sc.iou >= 0.85 ? 'good' : 'low';
  el.innerHTML = `<span>${t('scoreIou')} <b class="${cls}">${pct(sc.iou)} %</b></span>` +
    `<span>${t('scoreStrict')} ${pct(sc.iouStrict)} %</span>` +
    `<span><b>${sc.count}</b> ${t('scoreBlocks')}</span><span><b>${sc.heights}</b> ${t('scoreHeights')}</span>` +
    (S.dH ? `<span>H ${S.dH > 0 ? '+' : ''}${S.dH} mm</span>` : '');
}

// ---------- plátno ----------
const cv = $('#stage');
let ctx = cv.getContext('2d'), CW = 0, CH = 0, rafPending = false;

function resize() {
  const r = $('#stageBox').getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  CW = r.width; CH = r.height;
  cv.width = Math.max(1, Math.round(CW * dpr)); cv.height = Math.max(1, Math.round(CH * dpr));
  ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  render();
}

function render() {
  if (rafPending) return;
  rafPending = true;
  requestAnimationFrame(() => { rafPending = false; draw(); });
}

function frameView(w, h, zoom) {
  w = w || CW; h = h || CH;
  const pad = 24, s0 = Math.min((w - 2 * pad) / S.frame.W, (h - 2 * pad) / S.frame.H);
  const z = zoom || (S.step >= 4 ? S.zoom : { k: 1, px: 0, py: 0 });
  const s = s0 * z.k;
  return { s, ox: (w - S.frame.W * s) / 2 + z.px, oy: (h - S.frame.H * s) / 2 + z.py };
}
function imageView() {
  const pad = 24, s = Math.min((CW - 2 * pad) / S.src.w, (CH - 2 * pad) / S.src.h);
  return { s, ox: (CW - S.src.w * s) / 2, oy: (CH - S.src.h * s) / 2 };
}

function draw() {
  ctx.fillStyle = '#1c1916';
  ctx.fillRect(0, 0, CW, CH);
  if (CW < 80 || CH < 80) return;
  if (S.step === 1) drawStep1();
  else if (S.step <= 3) drawPlacement(ctx, frameView());
  else drawDesign(ctx, frameView(), S.running ? 'live' : S.view, { fast: !!S.drag || S.running });
  updateScoreBar();
  if (S.step === 2 || S.step === 3) updateFeasLegend();
}

function drawStep1() {
  if (!S.src) {
    ctx.fillStyle = '#8a7f74';
    ctx.font = '15px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(t('dropTitle'), CW / 2, CH / 2);
    return;
  }
  const v = imageView();
  ctx.fillStyle = '#fff';
  ctx.fillRect(v.ox, v.oy, S.src.w * v.s, S.src.h * v.s);
  ctx.globalAlpha = 0.35;
  ctx.drawImage(S.src.canvas, v.ox, v.oy, S.src.w * v.s, S.src.h * v.s);
  ctx.globalAlpha = 1;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(S.mask.overlay, v.ox, v.oy, S.src.w * v.s, S.src.h * v.s);
  ctx.imageSmoothingEnabled = true;
  if (S.hover && S.sil.tool !== 'none') {
    ctx.strokeStyle = S.sil.tool === 'paint' ? '#c2691b' : '#fff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(S.hover[0], S.hover[1], S.sil.brush / 2 * v.s, 0, Math.PI * 2);
    ctx.stroke();
  }
}

function drawBoard(c, v, color) {
  c.fillStyle = color;
  c.fillRect(v.ox, v.oy, S.frame.W * v.s, S.frame.H * v.s);
}
function drawFrameEdge(c, v) {
  c.strokeStyle = '#6b5a48';
  c.lineWidth = 2;
  c.strokeRect(v.ox, v.oy, S.frame.W * v.s, S.frame.H * v.s);
}
function drawSilhouette(c, v) {
  if (!S.mask) return;
  const { w, h } = S.mask, P = S.place;
  c.save();
  c.translate(v.ox + P.cx * v.s, v.oy + P.cy * v.s);
  c.rotate(P.rot * DEG);
  c.scale(P.s * v.s, P.s * v.s);
  c.drawImage(S.mask.dark, -w / 2, -h / 2);
  c.restore();
}
function drawBulb(c, v, lit) {
  const x = v.ox + S.bulb.x * v.s, y = v.oy + S.bulb.y * v.s, R = S.bulb.socket / 2 * v.s;
  if (lit) {
    const g = c.createRadialGradient(x, y, 0, x, y, rmin() * 2.2 * v.s);
    g.addColorStop(0, 'rgba(255,250,230,1)');
    g.addColorStop(0.35, 'rgba(255,236,190,0.75)');
    g.addColorStop(1, 'rgba(255,220,160,0)');
    c.fillStyle = g;
    c.beginPath(); c.arc(x, y, rmin() * 2.2 * v.s, 0, Math.PI * 2); c.fill();
  }
  c.fillStyle = lit ? '#3a322b' : '#4a4038';
  c.beginPath(); c.arc(x, y, R, 0, Math.PI * 2); c.fill();
  c.fillStyle = lit ? '#fffbea' : 'rgba(235,240,245,0.85)';
  c.beginPath(); c.arc(x, y, R * 0.55, 0, Math.PI * 2); c.fill();
  if (lit) {
    c.fillStyle = 'rgba(255,255,255,0.9)';
    c.beginPath(); c.arc(x, y, Math.max(2, S.bulb.D / 2 * v.s), 0, Math.PI * 2); c.fill();
  }
}
function drawRmin(c, v, color) {
  c.strokeStyle = color;
  c.setLineDash([4, 4]);
  c.lineWidth = 1;
  c.beginPath(); c.arc(v.ox + S.bulb.x * v.s, v.oy + S.bulb.y * v.s, rmin() * v.s, 0, Math.PI * 2); c.stroke();
  c.setLineDash([]);
}

function drawPlacement(c, v) {
  drawBoard(c, v, '#e9dcc6');
  if (!S.mask) return;
  const showFeas = $('#showFeas').checked && !S.drag;
  if (showFeas) {
    const f = feasibility();
    c.imageSmoothingEnabled = false;
    c.drawImage(f.canvas, v.ox, v.oy, f.grid.nx * f.grid.cell * v.s, f.grid.ny * f.grid.cell * v.s);
    c.imageSmoothingEnabled = true;
  } else drawSilhouette(c, v);
  drawRmin(c, v, '#6b5a48');
  drawBulb(c, v, false);
  drawFrameEdge(c, v);
}

// Obraz stínu do pomocného plátna (rastr rámu, 1 px = 1 buňka)
let shadowCache = null;
function shadowImage(mode, fast, cellOverride, blocksOverride) {
  const blocks = blocksOverride || S.blocks;
  const cell = cellOverride || (fast ? scoreCell() : fineCell());
  const samples = fast ? 1 : 12;
  const L = lightGeom(S.dH);
  const key = [mode, cell, samples, S.ver, S.dH, placeKey(), L.lx, L.ly, L.H, L.D, L.rmin, blocks.length].join('|');
  if (!blocksOverride && !cellOverride && shadowCache && shadowCache.key === key) return shadowCache;
  const grid = Core.makeGrid(S.frame.W, S.frame.H, cell);
  const f = Core.shadowField(blocks, grid, L, samples);
  const tg = mode === 'overlay' || mode === 'live' ? target(cell).tg : null;
  const c = document.createElement('canvas');
  c.width = grid.nx; c.height = grid.ny;
  const x = c.getContext('2d'), id = x.createImageData(grid.nx, grid.ny), d = id.data;
  const r2min = L.rmin * L.rmin, H = L.H;
  for (let j = 0; j < grid.ny; j++) {
    const yy = (j + 0.5) * cell - L.ly;
    for (let i = 0; i < grid.nx; i++) {
      const k = j * grid.nx + i, xx = (i + 0.5) * cell - L.lx, r2 = xx * xx + yy * yy;
      const sh = f.cnt[k] / f.n;
      let R, G, B;
      if (mode === 'on') {
        const E = Math.pow(H / Math.sqrt(r2 + H * H), 3), tone = Math.min(1, 0.06 + Math.pow(E, 0.22));
        const lit = 1 - sh;
        R = 30 + (255 - 30) * tone * lit; G = 24 + (226 - 24) * tone * lit; B = 20 + (178 - 20) * tone * lit;
      } else {
        const inT = tg[k], dark = sh >= 0.5, ex = r2 < r2min;
        if (ex) { R = 200; G = 196; B = 188; }
        else if (inT && dark) { R = 52; G = 46; B = 42; }
        else if (inT) { R = 226; G = 62; B = 52; }
        else if (dark) { R = 58; G = 112; B = 228; }
        else { R = 238; G = 230; B = 216; }
        if (inT && !ex) {
          const edge = (i > 0 && !tg[k - 1]) || (i < grid.nx - 1 && !tg[k + 1]) || (j > 0 && !tg[k - grid.nx]) || (j < grid.ny - 1 && !tg[k + grid.nx]);
          if (edge) { R = 255; G = 196; B = 0; }
        }
      }
      d[4 * k] = R; d[4 * k + 1] = G; d[4 * k + 2] = B; d[4 * k + 3] = 255;
    }
  }
  x.putImageData(id, 0, 0);
  const res = { key, canvas: c, grid };
  if (!blocksOverride && !cellOverride) shadowCache = res;
  return res;
}

function woodTone(b) {
  const hsh = Math.sin((b.no || 1) * 12.9898 + b.h * 78.233) * 43758.5453;
  const f = hsh - Math.floor(hsh);
  return [196 + f * 40, 152 + f * 40, 98 + f * 36];
}

function blockPath(c, v, b) {
  c.beginPath();
  b.c.forEach((p, i) => (i ? c.lineTo : c.moveTo).call(c, v.ox + p[0] * v.s, v.oy + p[1] * v.s));
  c.closePath();
}

function drawBlocks(c, v, blocks, mode, opts) {
  const H = S.bulb.H + S.dH;
  const showNo = mode !== 'on' && 10 * v.s >= 16 && !opts.png;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (!b.c) geom(b);
    const wt = woodTone(b);
    blockPath(c, v, b);
    if (mode === 'on') {
      const dx = b.x - S.bulb.x, dy = b.y - S.bulb.y, hh = Math.max(H - b.h, 1);
      const E = Math.pow(hh / Math.sqrt(dx * dx + dy * dy + hh * hh), 3);
      const k = 0.3 + 0.8 * Math.min(1, Math.pow(E, 0.22) * 1.1);
      c.fillStyle = `rgb(${wt.map(q => Math.min(255, q * k) | 0).join(',')})`;
      c.fill();
      c.strokeStyle = 'rgba(40,28,18,0.6)';
    } else if (mode === 'off') {
      c.save();
      c.shadowColor = 'rgba(40,25,10,0.45)';
      c.shadowBlur = Math.max(1, b.h * 0.12 * v.s);
      c.shadowOffsetX = b.h * 0.05 * v.s;
      c.shadowOffsetY = b.h * 0.09 * v.s;
      c.fillStyle = `rgb(${wt.map(q => q | 0).join(',')})`;
      c.fill();
      c.restore();
      c.strokeStyle = 'rgba(90,60,30,0.55)';
    } else {
      c.fillStyle = 'rgba(255,255,255,0.35)';
      c.fill();
      c.strokeStyle = b.deco ? 'rgba(20,120,60,0.9)' : 'rgba(20,20,20,0.85)';
    }
    c.lineWidth = 1;
    c.stroke();
    if (i === S.sel && !opts.png) {
      c.lineWidth = 2.5;
      c.strokeStyle = S.selInvalid ? '#ff3b30' : '#ff9f1c';
      blockPath(c, v, b);
      c.stroke();
    }
    if (showNo) {
      c.fillStyle = mode === 'off' ? '#3b2a18' : '#111';
      c.font = `600 ${Math.max(8, Math.min(12, 3.4 * v.s))}px system-ui, sans-serif`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(String(b.no), v.ox + b.x * v.s, v.oy + b.y * v.s);
    }
  }
}

function drawDesign(c, v, mode, opts) {
  opts = opts || {};
  const blocks = mode === 'live' ? (S.live || []) : S.blocks;
  c.save();
  c.beginPath();
  c.rect(v.ox, v.oy, S.frame.W * v.s, S.frame.H * v.s);
  c.clip();
  if (mode === 'off') {
    const g = c.createLinearGradient(v.ox, v.oy, v.ox + S.frame.W * v.s, v.oy + S.frame.H * v.s);
    g.addColorStop(0, '#e2cfaf'); g.addColorStop(1, '#cdb48e');
    c.fillStyle = g;
    c.fillRect(v.ox, v.oy, S.frame.W * v.s, S.frame.H * v.s);
  } else {
    const live = mode === 'live';
    const img = live
      ? shadowImage('overlay', true, scoreCell(), blocks.map(geom))
      : shadowImage(mode, !!opts.fast, opts.cell);
    c.imageSmoothingEnabled = mode === 'on';
    c.drawImage(img.canvas, v.ox, v.oy, img.grid.nx * img.grid.cell * v.s, img.grid.ny * img.grid.cell * v.s);
    c.imageSmoothingEnabled = true;
  }
  drawBlocks(c, v, blocks, mode === 'live' ? 'overlay' : mode, opts);
  if (mode !== 'on') drawRmin(c, v, 'rgba(80,70,60,0.8)');
  drawBulb(c, v, mode === 'on');
  c.restore();
  drawFrameEdge(c, v);
}

// ---------- kroky ----------
function canGo(step) {
  if (step >= 2 && !S.mask) return false;
  return true;
}
function go(step) {
  if (!canGo(step)) { toast(t('warnNoSil')); return; }
  if (step >= 5 && !S.blocks.length) { toast(t('toastNeedDesign')); if (step > 4) step = 4; }
  S.step = step;
  S.drag = null;
  $$('#panel section').forEach(s => s.classList.toggle('on', +s.dataset.step === step));
  updateSteps();
  $('#viewMode').style.visibility = step >= 5 ? 'visible' : 'hidden';
  if (step === 3) updateCfgWarn();
  if (step === 5) fillEditSelects();
  if (step === 6) { renumberIfNeeded(); updateCutTable(); }
  render();
}
function updateSteps() {
  $$('#steps button').forEach(b => {
    const n = +b.dataset.go;
    b.classList.toggle('on', n === S.step);
    b.classList.toggle('done', (n === 1 && !!S.mask) || (n === 4 && S.blocks.length > 0));
  });
}

// ---------- konfigurace ----------
function updateCfgWarn() {
  const w = [];
  if (S.bulb.H >= S.frame.depth) w.push(t('warnDepth'));
  if (S.cfg.mode === 'given') {
    const pr = parseProfiles(), hs = parseHeights();
    if (!pr.length) w.push(t('warnNoProfiles'));
    if (!hs.filter(h => h < S.bulb.H - 2).length) w.push(t('warnNoHeights'));
    else if (hs.some(h => h >= S.bulb.H - 2)) w.push(t('warnHeights', { H: S.bulb.H - 2 }));
  }
  const el = $('#cfgWarn');
  el.hidden = !w.length;
  el.innerHTML = w.join('<br>');
  $('#modeHint').textContent = t(S.cfg.mode === 'given' ? 'hintGiven' : 'hintSuggested');
  $$('.given-only').forEach(e => { e.style.display = S.cfg.mode === 'given' ? '' : 'none'; });
  return !w.length || (S.cfg.mode === 'given' && parseProfiles().length && parseHeights().some(h => h < S.bulb.H - 2) && S.bulb.H < S.frame.depth);
}

// ---------- návrh (Web Worker) ----------
let worker = null;
function makeWorker() {
  const src = `const Core = (${shadowCoreFactory.toString()})();
onmessage = e => {
  try {
    let last = 0;
    const res = Core.design(e.data, p => { const now = Date.now(); if (now - last > 120) { last = now; postMessage({ type: 'progress', p }); } });
    postMessage({ type: 'done', res });
  } catch (err) { postMessage({ type: 'error', message: String(err && err.message || err) }); }
};`;
  return new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
}

function runDesign() {
  if (!S.mask || !S.mask.cnt) { toast(t('warnNoSil')); return; }
  if (!updateCfgWarn() && S.cfg.mode === 'given') { go(3); return; }
  const cell = scoreCell(), { tg } = target(cell);
  const input = {
    W: S.frame.W, Hf: S.frame.H, H: S.bulb.H, D: S.bulb.D, lx: S.bulb.x, ly: S.bulb.y, rmin: rmin(), cell,
    target: tg, mode: S.cfg.mode, profiles: parseProfiles(), heights: parseHeights(),
    maxBlocks: S.cfg.maxBlocks, chaos: S.cfg.chaos / 100, seed: S.cfg.seed,
  };
  S.running = true; S.live = []; S.liveIou = 0; S.sel = -1;
  $('#runBtn').disabled = true; $('#cancelBtn').disabled = false;
  $('#report').innerHTML = '';
  progress({ phase: S.cfg.mode === 'given' ? 'optimize' : 'explore', pct: 0, iou: 0, count: 0 });
  const onMsg = m => {
    if (m.type === 'progress') progress(m.p);
    else if (m.type === 'done') finishDesign(m.res);
    else if (m.type === 'error') failDesign(m.message);
  };
  try {
    worker = makeWorker();
    worker.onmessage = e => onMsg(e.data);
    worker.onerror = e => failDesign(e.message || 'worker');
    worker.postMessage(input);
  } catch (e) {
    worker = null;
    setTimeout(() => {
      try { finishDesign(Core.design(input, progress)); } catch (err) { failDesign(err.message); }
    }, 30);
  }
  render();
}

function progress(p) {
  $('#progBar').style.width = Math.round(p.pct * 100) + '%';
  $('#progText').textContent = t('progress', { phase: t('phase_' + p.phase), pct: Math.round(p.pct * 100), iou: pct(p.iou || 0), n: p.count || 0 });
  if (p.blocks) { S.live = p.blocks; S.liveIou = p.iou; render(); }
}

function stopWorker() {
  if (worker) { worker.terminate(); worker = null; }
  S.running = false; S.live = null;
  $('#runBtn').disabled = false; $('#cancelBtn').disabled = true;
}

function finishDesign(res) {
  stopWorker();
  S.blocks = res.blocks.map(geom);
  S.report = res.report;
  renumber();
  $('#progBar').style.width = '100%';
  $('#progText').textContent = t('done', { s: fmt(res.report.ms / 1000, 1), c: res.report.candidates });
  showReport();
  fillEditSelects();
  updateSteps();
  render();
}
function failDesign(msg) {
  stopWorker();
  $('#progText').textContent = t('error', { m: msg });
  render();
}

function showReport() {
  const r = S.report;
  if (!r) { $('#report').innerHTML = ''; return; }
  const sc = score();
  let h = `<table class="tbl">
    <tr><th>${t('repIou')}</th><td class="num"><b>${pct(sc ? sc.iou : r.iou)} %</b></td></tr>
    <tr><th>${t('repCount')}</th><td class="num">${r.count}${r.deco ? ` (${t('repDeco')} ${r.deco})` : ''}</td></tr>
    <tr><th>${t('repHeights')}</th><td class="num">${r.heights.join(', ')} mm</td></tr>
    <tr><th>${t('repProfiles')}</th><td class="num">${r.profiles.join(', ')} mm</td></tr></table>`;
  if (r.mode !== 'given' && r.configs) {
    h += `<h3>${t('repConfigs')}</h3><table class="tbl"><tr><th>${t('repCfg')}</th><th class="num">IoU</th><th class="num">${t('repCount')}</th></tr>`;
    r.configs.forEach((c, i) => {
      h += `<tr class="${i === r.chosen ? 'chosen' : ''}"><td>${c.profiles.join(', ')}<br><span class="muted">${c.heights.join(', ')}</span></td><td class="num">${pct(c.iou)} %</td><td class="num">${c.count}</td></tr>`;
    });
    h += '</table>';
    const ch = r.configs[r.chosen];
    const top = r.explore.profiles.slice(0, 2).map(p => p[0]).join(' a ');
    h += `<p class="hint">${t('repWhy', { p: top, nh: ch.heights.length, np: ch.profiles.length, iou: pct(ch.iou) })}</p>`;
  } else {
    h += `<p class="hint">${t('repGiven')}</p>`;
  }
  $('#report').innerHTML = h;
}

// ---------- číslování a řezný seznam ----------
let numberedVer = -1;
function renumber() {
  const L = S.bulb;
  S.blocks.sort((a, b) => a.w - b.w || a.l - b.l || a.h - b.h ||
    Math.atan2(a.y - L.y, a.x - L.x) - Math.atan2(b.y - L.y, b.x - L.x));
  S.blocks.forEach((b, i) => { b.no = i + 1; });
  S.sel = -1;
  S.ver++;
  numberedVer = S.ver;
}
function renumberIfNeeded() { if (numberedVer !== S.ver) renumber(); }

function ranges(nums) {
  nums = nums.slice().sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < nums.length; i++) {
    let j = i;
    while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
    out.push(i === j ? `${nums[i]}` : `${nums[i]}–${nums[j]}`);
    i = j;
  }
  return out.join(', ');
}

function cutList() {
  const groups = new Map();
  for (const b of S.blocks) {
    const k = keyOf(b) + '|' + b.h;
    if (!groups.has(k)) groups.set(k, { key: keyOf(b), w: b.w, l: b.l, h: b.h, nos: [] });
    groups.get(k).nos.push(b.no);
  }
  const rows = [...groups.values()].sort((a, b) => a.w - b.w || a.l - b.l || a.h - b.h)
    .map(g => ({ key: g.key, h: g.h, count: g.nos.length, nos: ranges(g.nos), list: g.nos }));
  const kerf = S.out.kerf, stock = S.out.stock, bars = new Map();
  for (const b of S.blocks) {
    if (!bars.has(keyOf(b))) bars.set(keyOf(b), []);
    bars.get(keyOf(b)).push(b.h);
  }
  const barRows = [...bars.entries()].map(([key, hs]) => {
    const total = hs.reduce((s, h) => s + h + kerf, 0);
    const bins = [];
    for (const h of hs.slice().sort((a, b) => b - a)) {
      const need = h + kerf;
      const bin = bins.find(r => r >= need - 1e-9);
      if (bin !== undefined) bins[bins.indexOf(bin)] -= need;
      else bins.push(stock - need);
    }
    return { key, total, pieces: bins.length };
  });
  return { rows, bars: barRows };
}

function heightColorMap() {
  const hs = [...new Set(S.blocks.map(b => b.h))].sort((a, b) => a - b);
  const m = new Map();
  hs.forEach((h, i) => m.set(h, HEIGHT_COLORS[i % HEIGHT_COLORS.length]));
  return m;
}

function updateCutTable() {
  if (!S.blocks.length) { $('#cutTable').innerHTML = ''; $('#tileInfo').textContent = ''; return; }
  const cl = cutList(), cm = heightColorMap();
  const sw = h => `<span class="swatch" style="background:rgb(${cm.get(h).map(v => v * 255 | 0).join(',')})"></span>`;
  let h = `<table class="tbl"><tr><th>${t('cutProfile')}</th><th class="num">${t('cutHeight')}</th><th class="num">${t('cutCount')}</th><th>${t('cutNos')}</th></tr>`;
  for (const r of cl.rows) h += `<tr><td>${r.key} mm</td><td class="num">${sw(r.h)}${r.h} mm</td><td class="num">${r.count}</td><td>${r.nos}</td></tr>`;
  h += `<tr><th>Σ</th><td></td><td class="num"><b>${S.blocks.length}</b></td><td></td></tr></table>`;
  h += `<table class="tbl"><tr><th>${t('barProfile')}</th><th class="num">${t('barTotal')}</th><th class="num">${t('barPieces', { L: S.out.stock })}</th></tr>`;
  for (const b of cl.bars) h += `<tr><td>${b.key} mm</td><td class="num">${fmt(b.total, 0)} mm</td><td class="num">${b.pieces}</td></tr>`;
  h += '</table>';
  $('#cutTable').innerHTML = h;
  const lay = tileLayout(S.frame.W, S.frame.H, S.out.paper);
  $('#tileInfo').textContent = t('tileInfo', { n: lay.count, paper: S.out.paper, o: t(lay.o) });
}

// ---------- ruční úpravy ----------
function allHeights() {
  const hs = new Set(S.blocks.map(b => b.h));
  (S.cfg.mode === 'given' ? parseHeights() : feasProfile().heights).forEach(h => { if (h < S.bulb.H - 2) hs.add(h); });
  return [...hs].sort((a, b) => a - b);
}
function allProfiles() {
  const m = new Map();
  S.blocks.forEach(b => m.set(keyOf(b), [b.w, b.l]));
  if (S.cfg.mode === 'given') parseProfiles().forEach(p => { const w = Math.min(...p), l = Math.max(...p); m.set(`${w}×${l}`, [w, l]); });
  if (!m.size) m.set('10×10', [10, 10]);
  return m;
}
function fillEditSelects() {
  const hs = allHeights(), pr = [...allProfiles().keys()];
  const hOpts = hs.map(h => `<option value="${h}">${h} mm</option>`).join('');
  const pOpts = pr.map(k => `<option value="${k}">${k} mm</option>`).join('');
  const keepH = $('#addHeight').value, keepP = $('#addProfile').value;
  $('#addHeight').innerHTML = hOpts; $('#selHeight').innerHTML = hOpts;
  $('#addProfile').innerHTML = pOpts; $('#selProfile').innerHTML = pOpts;
  if (hs.includes(+keepH)) $('#addHeight').value = keepH; else if (hs.length) $('#addHeight').value = hs[Math.floor(hs.length / 2)];
  if (pr.includes(keepP)) $('#addProfile').value = keepP;
  updateSelPanel();
}
function updateSelPanel() {
  const b = S.blocks[S.sel];
  $('#selPanel').hidden = !b;
  if (!b) return;
  $('#selTitle').textContent = t('selTitle', { no: b.no || '?' });
  $('#selHeight').value = b.h;
  $('#selProfile').value = keyOf(b);
}

function blockValid(b, idx) {
  if (!Core.footprintOK(lightGeom(), b)) return false;
  for (let i = 0; i < S.blocks.length; i++) if (i !== idx && Core.blocksOverlap(S.blocks[i], b, 0.5)) return false;
  return true;
}
function changed() {
  S.ver++;
  const b = S.blocks[S.sel];
  S.selInvalid = b ? !blockValid(b, S.sel) : false;
  updateSelPanel();
  render();
  if (S.step === 4) showReport();
}
function editSel(fn) {
  const b = S.blocks[S.sel];
  if (!b) return;
  const before = { x: b.x, y: b.y, ang: b.ang, h: b.h, w: b.w, l: b.l };
  fn(b);
  geom(b);
  if (!blockValid(b, S.sel)) { Object.assign(b, before); geom(b); toast(t('toastInvalid')); }
  changed();
}
function hitBlock(mx, my) {
  for (let i = S.blocks.length - 1; i >= 0; i--) {
    const b = S.blocks[i], ca = Math.cos(b.ang), sa = Math.sin(b.ang);
    const dx = mx - b.x, dy = my - b.y;
    if (Math.abs(dx * ca + dy * sa) <= b.l / 2 + 1 && Math.abs(-dx * sa + dy * ca) <= b.w / 2 + 1) return i;
  }
  return -1;
}
function addBlockAt(mx, my) {
  const [w, l] = allProfiles().get($('#addProfile').value) || [10, 10];
  const h = +$('#addHeight').value || allHeights()[0];
  const ang = Math.atan2(my - S.bulb.y, mx - S.bulb.x);
  const b = geom({ x: mx, y: my, ang, w, l, h, deco: false, no: S.blocks.reduce((m, q) => Math.max(m, q.no || 0), 0) + 1 });
  if (!blockValid(b, -1)) { toast(t('toastInvalid')); return; }
  S.blocks.push(b);
  S.sel = S.blocks.length - 1;
  changed();
}
function deleteSel() {
  if (S.sel < 0) return;
  S.blocks.splice(S.sel, 1);
  S.sel = -1;
  changed();
}

// ---------- ovládání plátna ----------
function toMM(e, v) {
  const r = cv.getBoundingClientRect();
  return [(e.clientX - r.left - v.ox) / v.s, (e.clientY - r.top - v.oy) / v.s];
}
function paintAt(e) {
  const v = imageView(), r = cv.getBoundingClientRect();
  const px = (e.clientX - r.left - v.ox) / v.s, py = (e.clientY - r.top - v.oy) / v.s;
  const R = S.sil.brush / 2, val = S.sil.tool === 'paint' ? 1 : -1, w = S.src.w, h = S.src.h;
  for (let y = Math.max(0, Math.floor(py - R)); y <= Math.min(h - 1, Math.ceil(py + R)); y++) {
    for (let x = Math.max(0, Math.floor(px - R)); x <= Math.min(w - 1, Math.ceil(px + R)); x++) {
      if ((x - px) * (x - px) + (y - py) * (y - py) <= R * R) S.edits[y * w + x] = val;
    }
  }
  applyEdits();
}

cv.addEventListener('pointerdown', e => {
  cv.setPointerCapture(e.pointerId);
  if (S.step === 1) {
    if (S.src && S.sil.tool !== 'none') { S.drag = { type: 'paint' }; paintAt(e); }
    return;
  }
  if (!S.mask) return;
  const v = frameView(), [mx, my] = toMM(e, v);
  if (S.step === 2 || S.step === 3) {
    const db = Math.hypot(mx - S.bulb.x, my - S.bulb.y) * v.s;
    if (db <= S.bulb.socket / 2 * v.s + 8) {
      S.drag = { type: 'bulb', dx: S.bulb.x - mx, dy: S.bulb.y - my };
      setLightMode(false);
    } else {
      S.drag = { type: 'sil', dx: S.place.cx - mx, dy: S.place.cy - my };
    }
    return;
  }
  if (S.step === 5 && S.blocks.length) {
    if (S.editTool === 'add') { addBlockAt(mx, my); return; }
    const hit = hitBlock(mx, my);
    S.sel = hit;
    if (hit >= 0) {
      const b = S.blocks[hit];
      S.drag = { type: 'block', dx: b.x - mx, dy: b.y - my, ox: b.x, oy: b.y };
      S.selInvalid = false;
      updateSelPanel();
    } else {
      updateSelPanel();
      S.drag = { type: 'pan', sx: e.clientX, sy: e.clientY, px: S.zoom.px, py: S.zoom.py };
    }
    render();
    return;
  }
  if (S.step >= 4) S.drag = { type: 'pan', sx: e.clientX, sy: e.clientY, px: S.zoom.px, py: S.zoom.py };
});

cv.addEventListener('pointermove', e => {
  if (S.step === 1 && S.src) {
    const r = cv.getBoundingClientRect();
    S.hover = [e.clientX - r.left, e.clientY - r.top];
    if (S.drag && S.drag.type === 'paint') paintAt(e); else render();
    return;
  }
  if (!S.drag) return;
  const v = frameView(), [mx, my] = toMM(e, v), d = S.drag;
  if (d.type === 'bulb') {
    S.bulb.x = Math.min(S.frame.W, Math.max(0, Math.round((mx + d.dx) * 10) / 10));
    S.bulb.y = Math.min(S.frame.H, Math.max(0, Math.round((my + d.dy) * 10) / 10));
    updateLightInfo();
  } else if (d.type === 'sil') {
    S.place.cx = mx + d.dx; S.place.cy = my + d.dy;
  } else if (d.type === 'block') {
    const b = S.blocks[S.sel];
    b.x = mx + d.dx; b.y = my + d.dy;
    geom(b);
    S.selInvalid = !blockValid(b, S.sel);
    S.ver++;
  } else if (d.type === 'pan') {
    S.zoom.px = d.px + e.clientX - d.sx; S.zoom.py = d.py + e.clientY - d.sy;
  }
  render();
});

function endDrag() {
  const d = S.drag;
  S.drag = null;
  if (!d) return;
  if (d.type === 'sil' && S.bulb.auto) autoLight();
  if (d.type === 'block') {
    const b = S.blocks[S.sel];
    if (b && !blockValid(b, S.sel)) { b.x = d.ox; b.y = d.oy; geom(b); toast(t('toastInvalid')); }
    changed();
  }
  updateLightInfo();
  render();
}
cv.addEventListener('pointerup', endDrag);
cv.addEventListener('pointercancel', endDrag);
cv.addEventListener('pointerleave', () => { if (S.step === 1) { S.hover = null; render(); } });

cv.addEventListener('wheel', e => {
  if (S.step < 4) return;
  e.preventDefault();
  const r = cv.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
  const v0 = frameView(), mm = [(sx - v0.ox) / v0.s, (sy - v0.oy) / v0.s];
  S.zoom.k = Math.min(12, Math.max(1, S.zoom.k * Math.exp(-e.deltaY * 0.0015)));
  if (S.zoom.k === 1) { S.zoom.px = 0; S.zoom.py = 0; }
  else {
    const v1 = frameView();
    S.zoom.px += sx - (v1.ox + mm[0] * v1.s);
    S.zoom.py += sy - (v1.oy + mm[1] * v1.s);
  }
  render();
}, { passive: false });
cv.addEventListener('dblclick', () => { if (S.step >= 4 && S.sel < 0) { S.zoom = { k: 1, px: 0, py: 0 }; render(); } });

document.addEventListener('keydown', e => {
  if (S.step !== 5 || S.sel < 0 || /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
  const hs = allHeights();
  const map = {
    ArrowLeft: b => { b.x -= 1; }, ArrowRight: b => { b.x += 1; }, ArrowUp: b => { b.y -= 1; }, ArrowDown: b => { b.y += 1; },
    r: b => { b.ang += 5 * DEG; }, e: b => { b.ang -= 5 * DEG; },
    '+': b => { const i = hs.indexOf(b.h); if (i < hs.length - 1) b.h = hs[i + 1]; },
    '-': b => { const i = hs.indexOf(b.h); if (i > 0) b.h = hs[i - 1]; },
  };
  if (e.key === 'Delete' || e.key === 'Backspace') { deleteSel(); e.preventDefault(); return; }
  const fn = map[e.key] || map[e.key.toLowerCase()];
  if (fn) { editSel(fn); e.preventDefault(); }
});

// ---------- vstupy ----------
function setLightMode(auto) {
  S.bulb.auto = auto;
  $$('#lightMode button').forEach(b => b.classList.toggle('on', (b.dataset.light === 'auto') === auto));
  if (auto) autoLight();
  updateLightInfo();
  render();
}
function updateLightInfo() {
  $('#lightPos').textContent = t('lightPos', { x: fmt(S.bulb.x, 1), y: fmt(S.bulb.y, 1) });
  $('#rminInfo').textContent = t('rminInfo', { r: fmt(rmin(), 1) });
}

function syncInputs() {
  const set = (id, v) => { const el = $('#' + id); if (el && document.activeElement !== el) el.value = v; };
  set('silMode', S.sil.mode); set('threshold', S.sil.thr); set('blur', S.sil.blur); set('brushSize', S.sil.brush);
  $('#invert').checked = S.sil.invert; $('#largest').checked = S.sil.largest;
  $('#thrOut').textContent = S.sil.thr; $('#blurOut').textContent = S.sil.blur; $('#brushOut').textContent = S.sil.brush;
  set('frameW', S.frame.W); set('frameH', S.frame.H); set('depth', S.frame.depth);
  set('bulbH', S.bulb.H); set('bulbD', S.bulb.D); set('socket', S.bulb.socket); set('clearance', S.bulb.clearance);
  const sw = silWidthMM();
  $('#silW').max = Math.max(1000, S.frame.W * 2);
  set('silW', Math.round(sw)); $('#silWOut').textContent = fmt(sw, 0);
  set('silR', Math.round(S.place.rot)); $('#silROut').textContent = Math.round(S.place.rot);
  set('profiles', S.cfg.profiles); set('heights', S.cfg.heights); set('maxBlocks', S.cfg.maxBlocks);
  set('chaos', S.cfg.chaos); $('#chaosOut').textContent = S.cfg.chaos + ' %'; set('seed', S.cfg.seed);
  set('paper', S.out.paper); set('kerf', S.out.kerf); set('stock', S.out.stock); $('#pdfSil').checked = S.out.sil;
  $$('#blockMode button').forEach(b => b.classList.toggle('on', b.dataset.mode === S.cfg.mode));
  $$('#lightMode button').forEach(b => b.classList.toggle('on', (b.dataset.light === 'auto') === S.bulb.auto));
  $$('#viewMode button').forEach(b => b.classList.toggle('on', b.dataset.view === S.view));
  updateLightInfo();
  updateCfgWarn();
}

function bindNum(id, obj, key, after) {
  $('#' + id).addEventListener('input', e => {
    const v = parseFloat(e.target.value);
    if (!isFinite(v)) return;
    obj[key] = v;
    if (after) after();
    render();
  });
}

function relight() { if (S.bulb.auto) autoLight(); updateLightInfo(); updateCfgWarn(); }
let relightTimer = 0;
const relightSoon = () => { clearTimeout(relightTimer); relightTimer = setTimeout(() => { relight(); render(); }, 250); };

function initUI() {
  applyI18n();
  $$('#steps button').forEach(b => b.addEventListener('click', () => go(+b.dataset.go)));
  $$('[data-next]').forEach(b => b.addEventListener('click', () => go(+b.dataset.next)));
  $('#langBtn').addEventListener('click', () => {
    LANG = LANG === 'cs' ? 'en' : 'cs';
    $('#langBtn').textContent = LANG === 'cs' ? 'EN' : 'CZ';
    applyI18n(); syncInputs(); showReport(); updateCutTable(); updateSelPanel(); render();
  });

  // krok 1
  const drop = $('#drop');
  $('#imgFile').addEventListener('change', e => loadImageFile(e.target.files[0]));
  ['dragover', 'dragenter'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => loadImageFile(e.dataTransfer.files[0]));
  $('#stageBox').addEventListener('dragover', e => e.preventDefault());
  $('#stageBox').addEventListener('drop', e => { e.preventDefault(); if (S.step === 1) loadImageFile(e.dataTransfer.files[0]); });
  $$('[data-sample]').forEach(b => b.addEventListener('click', () => {
    loadImageFromUrl('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(SAMPLES[b.dataset.sample]));
  }));
  $('#silMode').addEventListener('change', e => { S.sil.mode = e.target.value; computeAutoMask(); });
  $('#threshold').addEventListener('input', e => { S.sil.thr = +e.target.value; $('#thrOut').textContent = S.sil.thr; if (S.src) computeAutoMask(); });
  $('#blur').addEventListener('input', e => { S.sil.blur = +e.target.value; $('#blurOut').textContent = S.sil.blur; if (S.src) computeAutoMask(); });
  $('#invert').addEventListener('change', e => { S.sil.invert = e.target.checked; if (S.src) computeAutoMask(); });
  $('#largest').addEventListener('change', e => { S.sil.largest = e.target.checked; if (S.src) computeAutoMask(); });
  $$('#brushTool button').forEach(b => b.addEventListener('click', () => {
    S.sil.tool = b.dataset.tool;
    $$('#brushTool button').forEach(x => x.classList.toggle('on', x === b));
  }));
  $('#brushSize').addEventListener('input', e => { S.sil.brush = +e.target.value; $('#brushOut').textContent = S.sil.brush; });
  $('#clearEdits').addEventListener('click', () => { if (S.src) { S.edits.fill(0); applyEdits(); } });

  // krok 2
  bindNum('frameW', S.frame, 'W', relightSoon);
  bindNum('frameH', S.frame, 'H', relightSoon);
  bindNum('depth', S.frame, 'depth', updateCfgWarn);
  bindNum('bulbH', S.bulb, 'H', relightSoon);
  bindNum('bulbD', S.bulb, 'D');
  bindNum('socket', S.bulb, 'socket', relightSoon);
  bindNum('clearance', S.bulb, 'clearance', relightSoon);
  $$('#lightMode button').forEach(b => b.addEventListener('click', () => setLightMode(b.dataset.light === 'auto')));
  $('#silW').addEventListener('input', e => {
    const b = S.mask && S.mask.bbox;
    if (!b) return;
    S.place.s = +e.target.value / (b.x1 - b.x0 + 1);
    $('#silWOut').textContent = e.target.value;
    render(); relightSoon();
  });
  $('#silR').addEventListener('input', e => { S.place.rot = +e.target.value; $('#silROut').textContent = e.target.value; render(); relightSoon(); });
  $('#centerSil').addEventListener('click', () => { centerSilhouette(); relight(); render(); });
  $('#fitSil').addEventListener('click', () => { fitSilhouette(); syncInputs(); relight(); render(); });
  $('#showFeas').addEventListener('change', render);

  // krok 3
  $$('#blockMode button').forEach(b => b.addEventListener('click', () => {
    S.cfg.mode = b.dataset.mode; syncInputs(); render();
  }));
  $('#profiles').addEventListener('input', e => { S.cfg.profiles = e.target.value; updateCfgWarn(); render(); });
  $('#heights').addEventListener('input', e => { S.cfg.heights = e.target.value; updateCfgWarn(); render(); });
  bindNum('maxBlocks', S.cfg, 'maxBlocks');
  $('#chaos').addEventListener('input', e => { S.cfg.chaos = +e.target.value; $('#chaosOut').textContent = S.cfg.chaos + ' %'; });
  bindNum('seed', S.cfg, 'seed');

  // krok 4
  $('#runBtn').addEventListener('click', runDesign);
  $('#cancelBtn').addEventListener('click', () => { stopWorker(); $('#progText').textContent = t('cancelled'); render(); });

  // krok 5
  $$('#viewMode button').forEach(b => b.addEventListener('click', () => {
    S.view = b.dataset.view;
    $$('#viewMode button').forEach(x => x.classList.toggle('on', x === b));
    render();
  }));
  $('#dH').addEventListener('input', e => { S.dH = +e.target.value; $('#dHOut').textContent = (S.dH > 0 ? '+' : '') + S.dH; render(); });
  $$('#editTool button').forEach(b => b.addEventListener('click', () => {
    S.editTool = b.dataset.tool;
    $$('#editTool button').forEach(x => x.classList.toggle('on', x === b));
    if (S.editTool === 'add') toast(t('toastAdd'));
  }));
  $('#selDelete').addEventListener('click', deleteSel);
  $('#selHeight').addEventListener('change', e => editSel(b => { b.h = +e.target.value; }));
  $('#selProfile').addEventListener('change', e => editSel(b => { const p = allProfiles().get(e.target.value); b.w = p[0]; b.l = p[1]; }));
  $$('[data-rot]').forEach(btn => btn.addEventListener('click', () => editSel(b => { b.ang += +btn.dataset.rot * DEG; })));
  $('#selRadial').addEventListener('click', () => editSel(b => { b.ang = Math.atan2(b.y - S.bulb.y, b.x - S.bulb.x); }));
  $('#renumber').addEventListener('click', () => { renumber(); render(); });

  // krok 6
  $('#paper').addEventListener('change', e => { S.out.paper = e.target.value; updateCutTable(); });
  bindNum('kerf', S.out, 'kerf', updateCutTable);
  bindNum('stock', S.out, 'stock', updateCutTable);
  $('#pdfSil').addEventListener('change', e => { S.out.sil = e.target.checked; });
  $('#expPdf').addEventListener('click', exportPdf);
  $('#expCsv').addEventListener('click', exportCsv);
  $('#expPngOn').addEventListener('click', () => exportPng('on'));
  $('#expPngOff').addEventListener('click', () => exportPng('off'));
  $('#expJson').addEventListener('click', saveProject);
  $('#saveProject').addEventListener('click', saveProject);
  $('#projectFile').addEventListener('change', e => { loadProject(e.target.files[0]); e.target.value = ''; });

  new ResizeObserver(resize).observe($('#stageBox'));
  syncInputs();
  go(1);
}

// ---------- exporty ----------
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
function needDesign() { if (!S.blocks.length) { toast(t('toastNeedDesign')); return false; } return true; }

function outlineSegments() {
  const cell = Math.max(1, Math.max(S.frame.W, S.frame.H) / 800);
  const { grid, tg } = target(cell), nx = grid.nx, ny = grid.ny, segs = [];
  const at = (i, j) => (i >= 0 && j >= 0 && i < nx && j < ny) ? tg[j * nx + i] : 0;
  for (let j = 0; j <= ny; j++) {
    let i = 0;
    while (i < nx) {
      if (at(i, j - 1) !== at(i, j)) {
        const i0 = i;
        while (i < nx && at(i, j - 1) !== at(i, j)) i++;
        segs.push([i0 * cell, j * cell, i * cell, j * cell]);
      } else i++;
    }
  }
  for (let i = 0; i <= nx; i++) {
    let j = 0;
    while (j < ny) {
      if (at(i - 1, j) !== at(i, j)) {
        const j0 = j;
        while (j < ny && at(i - 1, j) !== at(i, j)) j++;
        segs.push([i * cell, j0 * cell, i * cell, j * cell]);
      } else j++;
    }
  }
  return segs.map(s => [Math.min(s[0], S.frame.W), Math.min(s[1], S.frame.H), Math.min(s[2], S.frame.W), Math.min(s[3], S.frame.H)]);
}

function exportPdf() {
  if (!needDesign()) return;
  renumberIfNeeded();
  const cl = cutList(), cm = heightColorMap(), sc = score();
  const res = buildTemplatePdf({
    W: S.frame.W, H: S.frame.H, depth: S.frame.depth,
    bulb: { H: S.bulb.H, D: S.bulb.D, socket: S.bulb.socket, x: S.bulb.x, y: S.bulb.y, rmin: rmin() },
    blocks: S.blocks.map(b => ({ no: b.no, c: b.c, h: b.h, x: b.x, y: b.y })),
    colorOf: h => cm.get(h) || [0.9, 0.9, 0.9],
    outline: S.out.sil ? outlineSegments() : [],
    cut: cl.rows, bars: cl.bars, kerf: S.out.kerf, stock: S.out.stock,
    paper: S.out.paper, showSil: S.out.sil,
    score: { iou: sc.iou, count: sc.count, heights: sc.heights },
  });
  download(new Blob([res.bytes], { type: 'application/pdf' }), 'shadow-art-sablona.pdf');
  render();
}

function exportCsv() {
  if (!needDesign()) return;
  renumberIfNeeded();
  const cl = cutList(), q = s => `"${String(s).replace(/"/g, '""')}"`;
  const lines = [[t('cutProfile'), t('cutHeight') + ' (mm)', t('cutCount'), t('cutNos')].map(q).join(';')];
  for (const r of cl.rows) lines.push([q(r.key + ' mm'), r.h, r.count, q(r.nos)].join(';'));
  lines.push([q('Σ'), '', S.blocks.length, ''].join(';'));
  lines.push('');
  lines.push([t('barProfile'), t('barTotal') + ' (mm)', t('barPieces', { L: S.out.stock })].map(q).join(';'));
  for (const b of cl.bars) lines.push([q(b.key + ' mm'), b.total.toFixed(0), b.pieces].join(';'));
  lines.push('');
  lines.push(['no', 'x_mm', 'y_mm', 'angle_deg', 'w_mm', 't_mm', 'h_mm', 'decorative'].map(q).join(';'));
  for (const b of S.blocks) lines.push([b.no, b.x.toFixed(1), b.y.toFixed(1), (b.ang / DEG).toFixed(1), b.w, b.l, b.h, b.deco ? 1 : 0].join(';'));
  download(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), 'shadow-art-rezny-seznam.csv');
}

function exportPng(mode) {
  if (!needDesign()) return;
  const pxPerMM = Math.min(4, 2400 / Math.max(S.frame.W, S.frame.H));
  const w = Math.round(S.frame.W * pxPerMM + 40), h = Math.round(S.frame.H * pxPerMM + 40);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d');
  x.fillStyle = '#1c1916';
  x.fillRect(0, 0, w, h);
  const v = { s: pxPerMM, ox: 20, oy: 20 };
  const sel = S.sel;
  S.sel = -1;
  drawDesign(x, v, mode, { png: true, cell: Math.max(0.5, Math.max(S.frame.W, S.frame.H) / 1000) });
  S.sel = sel;
  c.toBlob(b => download(b, `shadow-art-${mode === 'on' ? 'svetlo-zap' : 'svetlo-vyp'}.png`), 'image/png');
}

function maskToDataURL() {
  const { w, h, data } = S.mask;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d'), id = x.createImageData(w, h);
  for (let i = 0; i < data.length; i++) {
    const v = data[i] ? 0 : 255;
    id.data[4 * i] = v; id.data[4 * i + 1] = v; id.data[4 * i + 2] = v; id.data[4 * i + 3] = 255;
  }
  x.putImageData(id, 0, 0);
  return c.toDataURL('image/png');
}

function saveProject() {
  if (!S.mask) { toast(t('warnNoSil')); return; }
  const p = {
    app: 'shadow-art-planner', version: 1, saved: new Date().toISOString(),
    frame: S.frame, bulb: S.bulb, place: S.place, cfg: S.cfg, out: S.out,
    mask: maskToDataURL(),
    blocks: S.blocks.map(b => ({ no: b.no, x: +b.x.toFixed(2), y: +b.y.toFixed(2), ang: +b.ang.toFixed(5), w: b.w, l: b.l, h: b.h, deco: !!b.deco })),
    report: S.report,
  };
  download(new Blob([JSON.stringify(p, null, 1)], { type: 'application/json' }), 'shadow-art-projekt.json');
}

function loadProject(file) {
  if (!file) return;
  const rd = new FileReader();
  rd.onload = () => {
    let p;
    try { p = JSON.parse(rd.result); } catch (e) { toast(t('toastProjErr')); return; }
    if (!p || p.app !== 'shadow-art-planner' || !p.mask) { toast(t('toastProjErr')); return; }
    Object.assign(S.frame, p.frame); Object.assign(S.bulb, p.bulb); Object.assign(S.place, p.place);
    Object.assign(S.cfg, p.cfg); Object.assign(S.out, p.out);
    Object.assign(S.sil, { mode: 'luma', thr: 128, blur: 0, invert: false, largest: false });
    const img = new Image();
    img.onload = () => {
      setSourceImage(img, { keep: true });
      S.blocks = (p.blocks || []).map(geom);
      S.report = p.report || null;
      S.ver++;
      numberedVer = S.ver;
      showReport();
      fillEditSelects();
      updateSteps();
      toast(t('toastProjOk'));
      go(S.blocks.length ? 5 : 2);
    };
    img.onerror = () => toast(t('toastProjErr'));
    img.src = p.mask;
  };
  rd.readAsText(file);
}

let toastTimer = 0;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3200);
}

initUI();
