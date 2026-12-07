/* Shadow Art Planner – výpočetní jádro.
 * Celé jádro je jedna funkce: hlavní vlákno ji zavolá přímo a Web Worker se
 * vytvoří z jejího zdrojového textu (Blob), takže aplikace nepotřebuje server.
 * Jednotky: mm, souřadnice rámu s počátkem vlevo nahoře, osa y dolů. */
function shadowCoreFactory() {
  'use strict';
  const DEG = Math.PI / 180;

  // ---------- pomocné ----------
  function rng(seed) {
    let a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffle(arr, rand) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }

  function convexHull(pts) {
    pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower = [], upper = [];
    for (const p of pts) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
      lower.push(p);
    }
    for (let i = pts.length - 1; i >= 0; i--) {
      const p = pts[i];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
      upper.push(p);
    }
    upper.pop(); lower.pop();
    return lower.concat(upper);
  }

  // ---------- geometrie kostky a stínu ----------
  // Kostka: střed (x, y), ang = směr delší strany (l), w = kratší strana, h = výška.
  function corners(b) {
    const ca = Math.cos(b.ang), sa = Math.sin(b.ang);
    const hl = b.l / 2, hw = b.w / 2;
    return [
      [b.x + ca * hl - sa * hw, b.y + sa * hl + ca * hw],
      [b.x + ca * hl + sa * hw, b.y + sa * hl - ca * hw],
      [b.x - ca * hl + sa * hw, b.y - sa * hl - ca * hw],
      [b.x - ca * hl - sa * hw, b.y - sa * hl + ca * hw],
    ];
  }

  // Stín kvádru z bodového zdroje (sx, sy, H) = konvexní obal půdorysu
  // a průmětu horní stěny; průmět bodu ve výšce h: s + (p − s) · H / (H − h).
  function shadowFromCorners(c, sx, sy, H, h) {
    const k = H / Math.max(H - h, 0.5);
    const pts = [c[0].slice(), c[1].slice(), c[2].slice(), c[3].slice()];
    for (const p of c) pts.push([sx + (p[0] - sx) * k, sy + (p[1] - sy) * k]);
    return convexHull(pts);
  }

  function shadowPolygon(b, sx, sy, H) {
    return shadowFromCorners(corners(b), sx, sy, H, b.h);
  }

  function makeBlock(L, x, y, ang, l, w, h, extra) {
    const b = { x, y, ang, l, w, h };
    if (extra) Object.assign(b, extra);
    b.c = corners(b);
    b.poly = shadowFromCorners(b.c, L.lx, L.ly, L.H, h);
    return b;
  }

  // Půdorys uvnitř rámu a mimo kruh r_min kolem žárovky.
  function footprintOK(L, b) {
    for (const p of b.c) {
      if (p[0] < 0.5 || p[1] < 0.5 || p[0] > L.W - 0.5 || p[1] > L.Hf - 0.5) return false;
    }
    const ca = Math.cos(b.ang), sa = Math.sin(b.ang);
    const dx = L.lx - b.x, dy = L.ly - b.y;
    const u = Math.abs(dx * ca + dy * sa) - b.l / 2;
    const v = Math.abs(-dx * sa + dy * ca) - b.w / 2;
    const d = Math.hypot(Math.max(u, 0), Math.max(v, 0));
    return d >= L.rmin - 0.01;
  }

  function project(c, ax, ay) {
    let mn = Infinity, mx = -Infinity;
    for (const p of c) { const d = p[0] * ax + p[1] * ay; if (d < mn) mn = d; if (d > mx) mx = d; }
    return [mn, mx];
  }

  // SAT test dvou obdélníků s minimální mezerou clr (mm).
  function blocksOverlap(A, B, clr) {
    const rA = Math.hypot(A.l, A.w) / 2, rB = Math.hypot(B.l, B.w) / 2;
    if (Math.hypot(A.x - B.x, A.y - B.y) > rA + rB + clr) return false;
    const axes = [A.ang, A.ang + Math.PI / 2, B.ang, B.ang + Math.PI / 2];
    for (const a of axes) {
      const ax = Math.cos(a), ay = Math.sin(a);
      const pa = project(A.c, ax, ay), pb = project(B.c, ax, ay);
      if (pa[1] + clr <= pb[0] || pb[1] + clr <= pa[0]) return false;
    }
    return true;
  }

  function collides(blocks, b, skip, clr) {
    for (let i = 0; i < blocks.length; i++) {
      if (i === skip || !blocks[i]) continue;
      if (blocksOverlap(blocks[i], b, clr)) return true;
    }
    return false;
  }

  // ---------- rastr ----------
  function makeGrid(W, Hf, cell) {
    const nx = Math.max(1, Math.ceil(W / cell - 1e-6)), ny = Math.max(1, Math.ceil(Hf / cell - 1e-6));
    return { cell, nx, ny, n: nx * ny };
  }

  let SPAN = new Int32Array(8192);
  // Buňky (středy) uvnitř konvexního polygonu jako dvojice [od, do] v SPAN; vrací počet čísel.
  function spans(poly, grid) {
    const g = grid.cell, n = poly.length;
    let ymin = Infinity, ymax = -Infinity;
    for (const p of poly) { if (p[1] < ymin) ymin = p[1]; if (p[1] > ymax) ymax = p[1]; }
    const j0 = Math.max(0, Math.ceil(ymin / g - 0.5)), j1 = Math.min(grid.ny - 1, Math.floor(ymax / g - 0.5));
    if (j1 < j0) return 0;
    if (SPAN.length < (j1 - j0 + 1) * 2) SPAN = new Int32Array((j1 - j0 + 1) * 4);
    let k = 0;
    for (let j = j0; j <= j1; j++) {
      const yc = (j + 0.5) * g;
      let xl = Infinity, xr = -Infinity;
      for (let i = 0; i < n; i++) {
        const a = poly[i], b = poly[i + 1 === n ? 0 : i + 1];
        if ((a[1] <= yc && b[1] > yc) || (b[1] <= yc && a[1] > yc)) {
          const x = a[0] + (yc - a[1]) * (b[0] - a[0]) / (b[1] - a[1]);
          if (x < xl) xl = x;
          if (x > xr) xr = x;
        }
      }
      if (xl > xr) continue;
      const i0 = Math.max(0, Math.ceil(xl / g - 0.5)), i1 = Math.min(grid.nx - 1, Math.floor(xr / g - 0.5));
      if (i1 < i0) continue;
      SPAN[k++] = j * grid.nx + i0;
      SPAN[k++] = j * grid.nx + i1;
    }
    return k;
  }

  // Buňky, které se nehodnotí: mimo rám nebo uvnitř kruhu r_min.
  function excludedMask(grid, L) {
    const ex = new Uint8Array(grid.n), g = grid.cell, r2 = L.rmin * L.rmin;
    for (let j = 0; j < grid.ny; j++) {
      const y = (j + 0.5) * g;
      for (let i = 0; i < grid.nx; i++) {
        const x = (i + 0.5) * g;
        if (x > L.W || y > L.Hf || (x - L.lx) * (x - L.lx) + (y - L.ly) * (y - L.ly) < r2) ex[j * grid.nx + i] = 1;
      }
    }
    return ex;
  }

  // ---------- polární rozklad ----------
  function polarRays(tgt, grid, lx, ly, stepDeg) {
    const rays = Math.round(360 / stepDeg), out = new Array(rays);
    const g = grid.cell, nx = grid.nx, ny = grid.ny, dr = g * 0.5;
    for (let k = 0; k < rays; k++) {
      const th = k * stepDeg * DEG, c = Math.cos(th), s = Math.sin(th);
      const segs = [];
      let inside = false, a = 0, r = 0;
      for (;; r += dr) {
        const i = Math.floor((lx + c * r) / g), j = Math.floor((ly + s * r) / g);
        if (i < 0 || j < 0 || i >= nx || j >= ny) break;
        const v = tgt[j * nx + i] === 1;
        if (v && !inside) { inside = true; a = r; }
        else if (!v && inside) { inside = false; segs.push([a, r]); }
      }
      if (inside) segs.push([a, r]);
      const m = [];
      for (const sg of segs) {
        if (m.length && sg[0] - m[m.length - 1][1] <= g) m[m.length - 1][1] = sg[1];
        else m.push(sg);
      }
      out[k] = m.filter(sg => sg[1] - sg[0] >= g);
    }
    return out;
  }

  // Klasifikace úseku: 1 = OK, 2 = vyžaduje více kostek za sebou, 3 = nejde přesně (příliš krátký úsek).
  function segmentClass(a, b, F) {
    const len = b - a;
    const minLen = (a + F.lmin) * F.kmin - a;
    if (len + 2 < minLen) return 3;
    if (b > (a + F.lmax) * F.kmax) return 2;
    return 1;
  }

  function feasParams(P) {
    const hmin = Math.min.apply(null, P.heights), hmax = Math.max.apply(null, P.heights);
    return {
      rmin: P.rmin,
      lmin: P.lmin, lmax: P.lmax,
      kmin: P.H / Math.max(P.H - hmin, 0.5),
      kmax: P.H / Math.max(P.H - hmax, 0.5),
    };
  }

  // Plošné podíly: bad = nejde přesně, chain = více kostek, near = uvnitř kruhu r_min.
  function feasStats(rays, stepDeg, F) {
    const dth = stepDeg * DEG;
    let tot = 0, bad = 0, chain = 0, near = 0, segCount = 0;
    for (const segs of rays) {
      for (const sg of segs) {
        let a = sg[0];
        const b = sg[1];
        tot += (b * b - a * a) / 2 * dth;
        if (b <= F.rmin) { near += (b * b - a * a) / 2 * dth; continue; }
        if (a < F.rmin) { near += (F.rmin * F.rmin - a * a) / 2 * dth; a = F.rmin; }
        segCount++;
        const area = (b * b - a * a) / 2 * dth;
        const cls = segmentClass(a, b, F);
        if (cls === 3) bad += area;
        else if (cls === 2) chain += area;
      }
    }
    tot = tot || 1;
    return { bad: bad / tot, chain: chain / tot, near: near / tot, ok: 1 - (bad + chain + near) / tot, segPerRay: segCount / rays.length };
  }

  // Mapa proveditelnosti po buňkách: 0 = mimo siluetu, 1 OK, 2 více kostek, 3 nejde přesně, 4 světlý kruh.
  function feasibilityMap(tgt, grid, P) {
    const F = feasParams(P), stepDeg = 0.5;
    const rays = polarRays(tgt, grid, P.lx, P.ly, stepDeg);
    const cls = rays.map(segs => segs.map(sg => {
      const a = Math.max(sg[0], F.rmin);
      return sg[1] <= F.rmin ? 4 : segmentClass(a, sg[1], F);
    }));
    const lab = new Uint8Array(grid.n), g = grid.cell, R = rays.length;
    const cnt = [0, 0, 0, 0, 0];
    for (let j = 0; j < grid.ny; j++) {
      for (let i = 0; i < grid.nx; i++) {
        const id = j * grid.nx + i;
        if (!tgt[id]) continue;
        const dx = (i + 0.5) * g - P.lx, dy = (j + 0.5) * g - P.ly;
        const r = Math.hypot(dx, dy);
        let L = 1;
        if (r < F.rmin) L = 4;
        else {
          let th = Math.atan2(dy, dx) / DEG;
          if (th < 0) th += 360;
          const k0 = Math.round(th / stepDeg) % R;
          let found = 0;
          for (const k of [k0, (k0 + 1) % R, (k0 + R - 1) % R]) {
            const segs = rays[k];
            for (let q = 0; q < segs.length; q++) {
              if (r >= segs[q][0] - g && r <= segs[q][1] + g) { found = cls[k][q]; break; }
            }
            if (found) break;
          }
          L = found || 1;
        }
        lab[id] = L;
        cnt[L]++;
      }
    }
    const tot = cnt[1] + cnt[2] + cnt[3] + cnt[4] || 1;
    return { labels: lab, ok: cnt[1] / tot, chain: cnt[2] / tot, bad: cnt[3] / tot, near: cnt[4] / tot };
  }

  // ---------- automatická pozice žárovky ----------
  function largestComponent(tgt, grid) {
    const lab = new Int32Array(grid.n), nx = grid.nx, ny = grid.ny;
    let best = null, id = 0;
    const stack = new Int32Array(grid.n);
    for (let s = 0; s < grid.n; s++) {
      if (!tgt[s] || lab[s]) continue;
      id++;
      let sp = 0, cnt = 0, sx = 0, sy = 0;
      stack[sp++] = s; lab[s] = id;
      while (sp) {
        const c = stack[--sp], i = c % nx, j = (c - i) / nx;
        cnt++; sx += i; sy += j;
        if (i > 0 && tgt[c - 1] && !lab[c - 1]) { lab[c - 1] = id; stack[sp++] = c - 1; }
        if (i < nx - 1 && tgt[c + 1] && !lab[c + 1]) { lab[c + 1] = id; stack[sp++] = c + 1; }
        if (j > 0 && tgt[c - nx] && !lab[c - nx]) { lab[c - nx] = id; stack[sp++] = c - nx; }
        if (j < ny - 1 && tgt[c + nx] && !lab[c + nx]) { lab[c + nx] = id; stack[sp++] = c + nx; }
      }
      if (!best || cnt > best.cnt) best = { id, cnt, cx: (sx / cnt + 0.5) * grid.cell, cy: (sy / cnt + 0.5) * grid.cell };
    }
    return best ? { lab, ...best } : null;
  }

  function autoLight(tgt, grid, P) {
    const comp = largestComponent(tgt, grid);
    if (!comp) return { x: P.W / 2, y: P.Hf / 2 };
    const F = feasParams(P);
    const g = grid.cell, size = Math.sqrt(comp.cnt * g * g);
    const step = Math.max(g, size / 14);
    const edge = P.socketR + 3;
    const cand = [[comp.cx, comp.cy]];
    for (let y = step / 2; y < P.Hf; y += step) {
      for (let x = step / 2; x < P.W; x += step) {
        const i = Math.floor(x / g), j = Math.floor(y / g);
        if (i >= grid.nx || j >= grid.ny || comp.lab[j * grid.nx + i] !== comp.id) continue;
        cand.push([x, y]);
      }
    }
    let best = null;
    for (const [x, y] of cand) {
      if (x < edge || y < edge || x > P.W - edge || y > P.Hf - edge) continue;
      const st = feasStats(polarRays(tgt, grid, x, y, 2), 2, F);
      const dist = Math.hypot(x - comp.cx, y - comp.cy) / size;
      const cost = st.bad + 0.35 * st.chain + 0.5 * st.near + 0.02 * st.segPerRay + 0.12 * dist;
      if (!best || cost < best.cost) best = { x, y, cost, st };
    }
    return best ? { x: best.x, y: best.y } : { x: comp.cx, y: comp.cy };
  }

  // ---------- simulace a skóre ----------
  function discSamples(R, n) {
    if (n <= 1 || R <= 0) return [[0, 0]];
    const out = [];
    for (let i = 0; i < n; i++) {
      const r = R * Math.sqrt((i + 0.5) / n), a = i * 2.399963;
      out.push([r * Math.cos(a), r * Math.sin(a)]);
    }
    return out;
  }

  // Počet vzorků plochy zdroje, ze kterých je buňka ve stínu (měkký stín).
  function shadowField(blocks, grid, L, samples) {
    const pts = discSamples(L.D / 2, samples);
    const cnt = new Uint8Array(grid.n), stamp = new Uint8Array(grid.n);
    for (let s = 0; s < pts.length; s++) {
      const sx = L.lx + pts[s][0], sy = L.ly + pts[s][1], st = s + 1;
      for (const b of blocks) {
        const c = b.c || corners(b);
        const k = spans(shadowFromCorners(c, sx, sy, L.H, b.h), grid);
        for (let q = 0; q < k; q += 2) {
          for (let i = SPAN[q], e = SPAN[q + 1]; i <= e; i++) if (stamp[i] !== st) { stamp[i] = st; cnt[i]++; }
        }
      }
    }
    return { cnt, n: pts.length };
  }

  function footprintMask(blocks, grid) {
    const m = new Uint8Array(grid.n);
    for (const b of blocks) {
      const k = spans(b.c || corners(b), grid);
      for (let q = 0; q < k; q += 2) for (let i = SPAN[q]; i <= SPAN[q + 1]; i++) m[i] = 1;
    }
    return m;
  }

  // Skóre: IoU stínu (≥ 50 % vzorků) a cíle mimo kruh r_min; iouStrict počítá horní plochy kostek jako světlé.
  function evaluate(blocks, tgt, grid, L, samples) {
    const f = shadowField(blocks, grid, L, samples || 7);
    const ex = excludedMask(grid, L), fp = footprintMask(blocks, grid);
    let T = 0, TP = 0, FP = 0, TPs = 0, FPs = 0;
    for (let i = 0; i < grid.n; i++) {
      if (ex[i]) continue;
      const sh = f.cnt[i] * 2 >= f.n;
      if (tgt[i]) { T++; if (sh) { TP++; if (!fp[i]) TPs++; } }
      else if (sh) { FP++; if (!fp[i]) FPs++; }
    }
    const hs = new Set(blocks.map(b => b.h));
    return {
      iou: TP / Math.max(1, T + FP),
      iouStrict: TPs / Math.max(1, T + FPs),
      missing: (T - TP) / Math.max(1, T),
      excess: FP / Math.max(1, T),
      count: blocks.length,
      heights: hs.size,
    };
  }

  // ---------- optimalizace ----------
  function makeCtx(L, tgt, lambda) {
    const grid = L.grid, ex = excludedMask(grid, L);
    let T = 0;
    for (let i = 0; i < grid.n; i++) if (!ex[i] && tgt[i]) T++;
    const ctx = { L, grid, tgt, ex, w: new Float32Array(grid.n), cov: new Uint16Array(grid.n), TP: 0, FP: 0, T, blocks: [] };
    setLambda(ctx, lambda);
    return ctx;
  }

  function setLambda(ctx, lambda) {
    const { w, ex, tgt } = ctx;
    for (let i = 0; i < w.length; i++) w[i] = ex[i] ? 0 : (tgt[i] ? 1 : -lambda);
    ctx.lambda = lambda;
  }

  function gain(ctx, poly) {
    const k = spans(poly, ctx.grid), cov = ctx.cov, w = ctx.w;
    let s = 0;
    for (let q = 0; q < k; q += 2) for (let i = SPAN[q], e = SPAN[q + 1]; i <= e; i++) if (cov[i] === 0) s += w[i];
    return s;
  }

  function addPoly(ctx, poly) {
    const k = spans(poly, ctx.grid), cov = ctx.cov, ex = ctx.ex, tgt = ctx.tgt;
    for (let q = 0; q < k; q += 2) {
      for (let i = SPAN[q], e = SPAN[q + 1]; i <= e; i++) {
        if (cov[i] === 0 && !ex[i]) { if (tgt[i]) ctx.TP++; else ctx.FP++; }
        cov[i]++;
      }
    }
  }

  function removePoly(ctx, poly) {
    const k = spans(poly, ctx.grid), cov = ctx.cov, ex = ctx.ex, tgt = ctx.tgt;
    for (let q = 0; q < k; q += 2) {
      for (let i = SPAN[q], e = SPAN[q + 1]; i <= e; i++) {
        cov[i]--;
        if (cov[i] === 0 && !ex[i]) { if (tgt[i]) ctx.TP--; else ctx.FP--; }
      }
    }
  }

  const iouOf = ctx => ctx.TP / Math.max(1, ctx.T + ctx.FP);
  const CLEAR = 1; // mm mezi kostkami

  function buildCandidates(L, rays, stepDeg, profiles, heights) {
    const cands = [];
    for (let k = 0; k < rays.length; k++) {
      const th = k * stepDeg * DEG, c = Math.cos(th), s = Math.sin(th);
      for (const sg of rays[k]) {
        const a = Math.max(sg[0], L.rmin), b = sg[1];
        if (b - a < L.grid.cell) continue;
        for (let pi = 0; pi < profiles.length; pi++) {
          const l = profiles[pi].l, w = profiles[pi].w;
          const rins = [a];
          let r = a;
          for (let q = 0; q < 5; q++) {
            r += Math.max(l, (b - r) * 0.4);
            if (r + l > b) break;
            rins.push(r);
          }
          for (const rin of rins) {
            const rc = rin + l / 2, x = L.lx + c * rc, y = L.ly + s * rc;
            let first = true;
            for (const h of heights) {
              const bl = makeBlock(L, x, y, th, l, w, h, { pi });
              if (first) { if (!footprintOK(L, bl)) break; first = false; }
              delete bl.c;
              cands.push(bl);
            }
          }
        }
      }
    }
    return cands;
  }

  function greedy(ctx, cands, maxN, cost, onProgress) {
    const N = cands.length, gains = new Float64Array(N), ver = new Int32Array(N);
    const heap = [];
    const less = (a, b) => gains[a] < gains[b];
    const push = i => {
      heap.push(i);
      let c = heap.length - 1;
      while (c > 0) { const p = (c - 1) >> 1; if (!less(heap[p], heap[c])) break; const t = heap[p]; heap[p] = heap[c]; heap[c] = t; c = p; }
    };
    const pop = () => {
      const top = heap[0], last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        let c = 0;
        for (;;) {
          const l = 2 * c + 1, r = l + 1;
          let m = c;
          if (l < heap.length && less(heap[m], heap[l])) m = l;
          if (r < heap.length && less(heap[m], heap[r])) m = r;
          if (m === c) break;
          const t = heap[m]; heap[m] = heap[c]; heap[c] = t; c = m;
        }
      }
      return top;
    };
    for (let i = 0; i < N; i++) { gains[i] = gain(ctx, cands[i].poly); if (gains[i] > cost) push(i); }
    let it = 0;
    while (ctx.blocks.length < maxN && heap.length) {
      const i = pop();
      if (ver[i] !== it) {
        gains[i] = gain(ctx, cands[i].poly);
        ver[i] = it;
        if (gains[i] > cost) push(i);
        continue;
      }
      const cd = cands[i];
      const b = makeBlock(ctx.L, cd.x, cd.y, cd.ang, cd.l, cd.w, cd.h, { pi: cd.pi });
      if (collides(ctx.blocks, b, -1, CLEAR)) continue;
      ctx.blocks.push(b);
      addPoly(ctx, b.poly);
      it++;
      if (onProgress && it % 5 === 0) onProgress(ctx);
    }
  }

  function alternatives(ctx, b, profiles, heights) {
    const L = ctx.L, out = [];
    const th = Math.atan2(b.y - L.ly, b.x - L.lx), rc = Math.hypot(b.x - L.lx, b.y - L.ly);
    const hi = heights.indexOf(b.h);
    const at = (r, dth, dang, h, pi) => {
      const p = profiles[pi], t = th + dth;
      out.push(makeBlock(L, L.lx + Math.cos(t) * r, L.ly + Math.sin(t) * r, b.ang + dang, p.l, p.w, h, { pi }));
    };
    for (const dh of [-1, 1]) {
      const h = heights[hi + dh];
      if (h === undefined) continue;
      at(rc, 0, 0, h, b.pi);
      at(rc + 3 * dh, 0, 0, h, b.pi);
      at(rc - 3 * dh, 0, 0, h, b.pi);
    }
    for (const dr of [-6, -2.5, 2.5, 6]) at(rc + dr, 0, 0, b.h, b.pi);
    for (const dt of [-3, 3]) at(rc, dt / rc, 0, b.h, b.pi);
    for (const da of [-0.12, 0.12]) at(rc, 0, da, b.h, b.pi);
    for (let pi = 0; pi < profiles.length; pi++) if (pi !== b.pi) at(rc + (profiles[pi].l - b.l) / 2, 0, 0, b.h, pi);
    return out;
  }

  function localSearch(ctx, profiles, heights, cost, passes, rand) {
    for (let pass = 0; pass < passes; pass++) {
      let changed = 0;
      const order = shuffle(ctx.blocks.map((_, i) => i), rand);
      for (const idx of order) {
        const b = ctx.blocks[idx];
        removePoly(ctx, b.poly);
        let best = b, bestG = gain(ctx, b.poly);
        for (const alt of alternatives(ctx, b, profiles, heights)) {
          if (!footprintOK(ctx.L, alt) || collides(ctx.blocks, alt, idx, CLEAR)) continue;
          const g = gain(ctx, alt.poly);
          if (g > bestG + 1e-6) { best = alt; bestG = g; }
        }
        if (bestG <= cost) { ctx.blocks[idx] = null; changed++; }
        else { ctx.blocks[idx] = best; addPoly(ctx, best.poly); if (best !== b) changed++; }
      }
      ctx.blocks = ctx.blocks.filter(Boolean);
      if (!changed) break;
    }
  }

  // Méně různých výšek: málo použité výšky nahradit sousedními, pokud IoU klesne nejvýš o tol.
  function reduceHeights(ctx, profiles, tol) {
    for (let guard = 0; guard < 20; guard++) {
      const use = new Map();
      for (const b of ctx.blocks) use.set(b.h, (use.get(b.h) || 0) + 1);
      if (use.size <= 2) return;
      const order = [...use.entries()].sort((a, b) => a[1] - b[1]);
      let accepted = false;
      for (const [h] of order.slice(0, 3)) {
        const others = [...use.keys()].filter(x => x !== h);
        const before = iouOf(ctx), changes = [];
        let fail = false;
        ctx.blocks.forEach((b, idx) => {
          if (fail || b.h !== h) return;
          removePoly(ctx, b.poly);
          const L = ctx.L, th = Math.atan2(b.y - L.ly, b.x - L.lx), rc = Math.hypot(b.x - L.lx, b.y - L.ly);
          let best = null, bestG = -Infinity;
          for (const h2 of others) {
            for (const dr of [0, -3, 3, -6, 6]) {
              const alt = makeBlock(L, L.lx + Math.cos(th) * (rc + dr), L.ly + Math.sin(th) * (rc + dr), b.ang, b.l, b.w, h2, { pi: b.pi });
              if (!footprintOK(L, alt) || collides(ctx.blocks, alt, idx, CLEAR)) continue;
              const g = gain(ctx, alt.poly);
              if (g > bestG) { bestG = g; best = alt; }
            }
          }
          if (!best) { addPoly(ctx, b.poly); fail = true; return; }
          addPoly(ctx, best.poly);
          ctx.blocks[idx] = best;
          changes.push([idx, b]);
        });
        if (!fail && iouOf(ctx) >= before - tol) { accepted = true; break; }
        for (let q = changes.length - 1; q >= 0; q--) {
          const [idx, orig] = changes[q];
          removePoly(ctx, ctx.blocks[idx].poly);
          ctx.blocks[idx] = orig;
          addPoly(ctx, orig.poly);
        }
      }
      if (!accepted) return;
    }
  }

  // Chaos: náhodné natočení a dekorativní kostky, které nezvětší přebytečný stín.
  function applyChaos(ctx, profiles, heights, chaos, maxN, rand) {
    if (chaos <= 0 || !ctx.blocks.length) return 0;
    const L = ctx.L, limit = iouOf(ctx) - 0.02 * chaos;
    const order = shuffle(ctx.blocks.map((_, i) => i), rand);
    for (const idx of order) {
      const b = ctx.blocks[idx];
      removePoly(ctx, b.poly);
      let ok = false;
      for (const f of [1, 0.5, 0.25]) {
        const da = (rand() * 2 - 1) * chaos * 35 * DEG * f;
        const jt = (rand() * 2 - 1) * chaos * 2.5 * f;
        const alt = makeBlock(L, b.x - Math.sin(b.ang) * jt, b.y + Math.cos(b.ang) * jt, b.ang + da, b.l, b.w, b.h, { pi: b.pi });
        if (!footprintOK(L, alt) || collides(ctx.blocks, alt, idx, CLEAR)) continue;
        addPoly(ctx, alt.poly);
        if (iouOf(ctx) >= limit) { ctx.blocks[idx] = alt; ok = true; break; }
        removePoly(ctx, alt.poly);
      }
      if (!ok) addPoly(ctx, b.poly);
    }
    const base = ctx.blocks.slice();
    const want = Math.min(maxN - ctx.blocks.length, Math.round(chaos * 0.2 * base.length));
    let placed = 0, tries = want * 80;
    const lowH = heights.slice(0, Math.max(1, Math.ceil(heights.length / 2)));
    while (placed < want && tries-- > 0) {
      const B = base[Math.floor(rand() * base.length)];
      const th = Math.atan2(B.y - L.ly, B.x - L.lx), rB = Math.hypot(B.x - L.lx, B.y - L.ly);
      const R = (rB + B.l / 2) * L.H / (L.H - B.h);
      const r = rB + B.l + rand() * Math.max(0, R - rB - B.l);
      const t = th + (rand() - 0.5) * B.w / Math.max(r, 1);
      const pi = Math.floor(rand() * profiles.length), p = profiles[pi];
      const h = lowH[Math.floor(rand() * lowH.length)];
      const alt = makeBlock(L, L.lx + Math.cos(t) * r, L.ly + Math.sin(t) * r, rand() * Math.PI, p.l, p.w, h, { pi, deco: true });
      if (!footprintOK(L, alt) || collides(ctx.blocks, alt, -1, CLEAR)) continue;
      const fp = ctx.FP;
      addPoly(ctx, alt.poly);
      if (ctx.FP > fp || iouOf(ctx) < limit) { removePoly(ctx, alt.poly); continue; }
      ctx.blocks.push(alt);
      placed++;
    }
    return placed;
  }

  // Jeden běh optimalizace pro danou sadu profilů a výšek.
  function runOpt(L, tgt, profiles, heights, opt, onProgress) {
    const rand = rng(opt.seed || 1);
    const ctx = makeCtx(L, tgt, 0.85);
    const stepDeg = opt.rayStep || 0.75;
    const rays = polarRays(tgt, L.grid, L.lx, L.ly, stepDeg);
    const cands = buildCandidates(L, rays, stepDeg, profiles, heights);
    const cost = Math.max(3, 0.0012 * ctx.T);
    const report = p => onProgress && onProgress(p, ctx);
    greedy(ctx, cands, opt.maxBlocks, cost, c => report(0.1 + 0.4 * c.blocks.length / opt.maxBlocks));
    if (!opt.quick) {
      report(0.55);
      localSearch(ctx, profiles, heights, cost, 3, rand);
      setLambda(ctx, Math.max(0.6, Math.min(0.95, iouOf(ctx))));
      greedy(ctx, cands, opt.maxBlocks, cost);
      report(0.7);
      localSearch(ctx, profiles, heights, cost, 3, rand);
      report(0.8);
      reduceHeights(ctx, profiles, 0.004);
      // dodatečné vylepšení, pokud shoda nestačí (místo genetického algoritmu)
      if (iouOf(ctx) < 0.85) {
        setLambda(ctx, Math.max(0.6, iouOf(ctx)));
        greedy(ctx, cands, opt.maxBlocks, cost * 0.5);
        localSearch(ctx, profiles, heights, cost * 0.5, 3, rand);
      }
    }
    let deco = 0;
    if (opt.chaos > 0) { report(0.9); deco = applyChaos(ctx, profiles, heights, opt.chaos, opt.maxBlocks, rand); }
    return { ctx, iou: iouOf(ctx), deco, candidates: cands.length };
  }

  const SUGGEST_PROFILES = [[10, 10], [10, 20], [15, 15], [15, 30], [20, 20], [20, 40]];

  function profObjs(list) {
    return list.map(([a, b]) => ({ w: Math.min(a, b), l: Math.max(a, b), key: Math.min(a, b) + '×' + Math.max(a, b) }));
  }

  function exportBlocks(blocks, profiles) {
    return blocks.map(b => ({
      x: +b.x.toFixed(2), y: +b.y.toFixed(2), ang: +b.ang.toFixed(4),
      l: b.l, w: b.w, h: b.h, deco: !!b.deco, no: 0,
    }));
  }

  function usage(blocks, profiles) {
    const prof = new Map(), hs = new Map();
    for (const b of blocks) {
      const k = profiles[b.pi].key;
      prof.set(k, (prof.get(k) || 0) + 1);
      hs.set(b.h, (hs.get(b.h) || 0) + 1);
    }
    return { prof, hs };
  }

  /* Hlavní vstup. inp: { W, Hf, H, D, lx, ly, rmin, cell, target, mode,
   * profiles: [[w,t]], heights: [..], maxBlocks, chaos (0..1), seed } */
  function design(inp, onProgress) {
    const t0 = Date.now();
    const grid = makeGrid(inp.W, inp.Hf, inp.cell);
    const L = { W: inp.W, Hf: inp.Hf, H: inp.H, D: inp.D, lx: inp.lx, ly: inp.ly, rmin: inp.rmin, grid };
    const tgt = inp.target;
    const prog = (phase, base, span) => (p, ctx) => onProgress && onProgress({
      phase, pct: base + span * p, iou: ctx ? iouOf(ctx) : 0, count: ctx ? ctx.blocks.length : 0,
      blocks: ctx ? exportBlocks(ctx.blocks) : null,
    });
    const opt = { maxBlocks: inp.maxBlocks, seed: inp.seed, chaos: 0 };
    let result, report = { mode: inp.mode, configs: [] };

    if (inp.mode === 'given') {
      const profiles = profObjs(inp.profiles), heights = inp.heights.filter(h => h < inp.H - 2).sort((a, b) => a - b);
      const r = runOpt(L, tgt, profiles, heights, Object.assign({}, opt, { chaos: inp.chaos }), prog('optimize', 0, 1));
      result = { r, profiles };
    } else {
      const hmax = Math.min(inp.H - 10, 60);
      const allH = [];
      for (let h = 5; h <= hmax; h += 5) allH.push(h);
      const allP = profObjs(SUGGEST_PROFILES);
      const quick = runOpt(L, tgt, allP, allH, Object.assign({}, opt, { quick: true }), prog('explore', 0, 0.15));
      const u = usage(quick.ctx.blocks, allP);
      const pRank = allP.map((p, i) => ({ i, n: u.prof.get(p.key) || 0 })).sort((a, b) => b.n - a.n).map(x => allP[x.i]);
      const hRank = allH.map(h => ({ h, n: u.hs.get(h) || 0 })).sort((a, b) => b.n - a.n).map(x => x.h);
      const top = (arr, n) => arr.slice(0, n);
      const sortH = arr => arr.slice().sort((a, b) => a - b);
      const cfgs = [
        { profiles: top(pRank, 2), heights: allH },
        { profiles: top(pRank, 3), heights: allH },
        { profiles: top(pRank, 2), heights: sortH(top(hRank, 6)) },
        { profiles: top(pRank, 2), heights: sortH(top(hRank, 4)) },
        { profiles: top(pRank, 3), heights: sortH(top(hRank, 5)) },
      ];
      const runs = [];
      cfgs.forEach((c, ci) => {
        const r = runOpt(L, tgt, c.profiles, c.heights, opt, prog('config', 0.15 + 0.75 * ci / cfgs.length, 0.75 / cfgs.length));
        const used = new Set(r.ctx.blocks.map(b => b.h));
        const usedP = new Set(r.ctx.blocks.map(b => b.pi));
        const score = r.iou - 0.004 * used.size - 0.01 * usedP.size - 0.00005 * r.ctx.blocks.length;
        runs.push({ c, r, iou: r.iou, used, usedP, score });
        report.configs.push({
          profiles: c.profiles.map(p => p.key), heights: sortH([...used]), iou: r.iou,
          count: r.ctx.blocks.length, score,
        });
      });
      const bestIou = Math.max.apply(null, runs.map(x => x.iou));
      let chosen = 0;
      runs.forEach((x, i) => { if (x.iou >= bestIou - 0.03 && x.score > runs[chosen].score) chosen = i; });
      if (runs[chosen].iou < bestIou - 0.03) chosen = runs.findIndex(x => x.iou === bestIou);
      report.chosen = chosen;
      report.explore = {
        profiles: [...u.prof.entries()].sort((a, b) => b[1] - a[1]),
        heights: [...u.hs.entries()].sort((a, b) => b[1] - a[1]),
      };
      const c = runs[chosen].c;
      // finální běh s chaosem nad vybranou sadou (výšky jen ty skutečně použité)
      const hs = sortH([...runs[chosen].used]);
      const r = runOpt(L, tgt, c.profiles, hs.length ? hs : c.heights, Object.assign({}, opt, { chaos: inp.chaos }), prog('final', 0.9, 0.1));
      result = { r, profiles: c.profiles };
    }
    const ctx = result.r.ctx;
    report.iou = iouOf(ctx);
    report.count = ctx.blocks.length;
    report.deco = result.r.deco;
    report.heights = [...new Set(ctx.blocks.map(b => b.h))].sort((a, b) => a - b);
    report.profiles = [...new Set(ctx.blocks.map(b => result.profiles[b.pi].key))];
    report.candidates = result.r.candidates;
    report.ms = Date.now() - t0;
    return { blocks: exportBlocks(ctx.blocks), report };
  }

  return {
    DEG, rng, corners, shadowPolygon, shadowFromCorners, makeGrid, spans, polarRays, feasibilityMap,
    feasStats, feasParams, autoLight, shadowField, footprintMask, excludedMask, evaluate, design,
    blocksOverlap, footprintOK, makeBlock, discSamples, SPAN: () => SPAN,
  };
}

const Core = shadowCoreFactory();
