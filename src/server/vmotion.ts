// Per-frame global similarity motion (scale, rotation, translation) between consecutive frames:
// sparse feature points, coarse-to-fine block matching with sub-pixel refinement, RANSAC similarity fit.
// Also returns "local motion" (what moves after the camera/effect motion is removed) for speed estimation.

export interface FrameMotion {
  s: number; // scale (1 = none)
  rot: number; // degrees
  tx: number; // px at analysis size
  ty: number;
  conf: number; // 0..1
  local: number; // 75th percentile residual magnitude (px)
  global: number; // magnitude of the translation (px)
}

interface Pyr {
  w: number;
  h: number;
  d: Uint8Array;
}

function down(p: Pyr): Pyr {
  const w = p.w >> 1;
  const h = p.h >> 1;
  const d = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = 2 * y * p.w + 2 * x;
      d[y * w + x] = (p.d[i] + p.d[i + 1] + p.d[i + p.w] + p.d[i + p.w + 1]) >> 2;
    }
  return { w, h, d };
}

export function pyramid(gray: Uint8Array, w: number, h: number): Pyr[] {
  const l0 = { w, h, d: gray };
  const l1 = down(l0);
  return [l0, l1, down(l1)];
}

let B = 4; // half patch → 8x8 patches (3 → 6x6 on the coarsest level)

function sad(a: Pyr, b: Pyr, ax: number, ay: number, bx: number, by: number): number {
  let s = 0;
  for (let y = -B; y < B; y++) {
    const ra = (ay + y) * a.w + ax;
    const rb = (by + y) * b.w + bx;
    for (let x = -B; x < B; x++) s += Math.abs(a.d[ra + x] - b.d[rb + x]);
  }
  return s;
}

const inside = (p: Pyr, x: number, y: number, m: number) => x - m >= 0 && y - m >= 0 && x + m < p.w && y + m < p.h;

/** Pick well-textured points: the best structure-tensor min-eigenvalue per grid cell. */
export function featurePoints(p: Pyr): [number, number][] {
  const out: [number, number][] = [];
  const cols = p.w >= p.h ? 12 : 7;
  const rows = p.w >= p.h ? 7 : 12;
  const margin = 14;
  const cw = (p.w - 2 * margin) / cols;
  const ch = (p.h - 2 * margin) / rows;
  if (cw < 2 || ch < 2) return out;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      let best = 0;
      let bx = -1;
      let by = -1;
      for (let y = Math.floor(margin + r * ch); y < margin + (r + 1) * ch; y += 2)
        for (let x = Math.floor(margin + c * cw); x < margin + (c + 1) * cw; x += 2) {
          let gxx = 0;
          let gyy = 0;
          let gxy = 0;
          for (let v = -2; v <= 2; v++)
            for (let u = -2; u <= 2; u++) {
              const i = (y + v) * p.w + x + u;
              const gx = p.d[i + 1] - p.d[i - 1];
              const gy = p.d[i + p.w] - p.d[i - p.w];
              gxx += gx * gx;
              gyy += gy * gy;
              gxy += gx * gy;
            }
          const tr = gxx + gyy;
          const det = gxx * gyy - gxy * gxy;
          const minEig = tr / 2 - Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
          if (minEig > best) {
            best = minEig;
            bx = x;
            by = y;
          }
        }
      if (bx >= 0 && best > 400) out.push([bx, by]);
    }
  return out;
}

/** Track one point from frame A to frame B (pyramids) → displacement in level-0 px with sub-pixel refinement. */
function track(A: Pyr[], Bp: Pyr[], x: number, y: number): [number, number, number] | null {
  let dx = 0;
  let dy = 0;
  let started = false;
  for (let L = 2; L >= 0; L--) {
    const a = A[L];
    const b = Bp[L];
    const f = 1 << L;
    B = L === 2 ? 3 : 4;
    // First level used searches wide (±4 at L2 = ±16 px, ±5 at L1, ±6 at L0); later levels refine ±1.
    const R = started ? 1 : L === 2 ? 4 : L === 1 ? 5 : 6;
    const ax = Math.round(x / f);
    const ay = Math.round(y / f);
    const cx = Math.round((x + dx) / f);
    const cy = Math.round((y + dy) / f);
    if (!inside(a, ax, ay, B + 1) || !inside(b, cx, cy, B + R + 1)) {
      if (L === 0) return null;
      continue; // too close to the border at this level — start finer
    }
    started = true;
    let best = Infinity;
    let bx = 0;
    let by = 0;
    for (let v = -R; v <= R; v++)
      for (let u = -R; u <= R; u++) {
        const sv = sad(a, b, ax, ay, cx + u, cy + v);
        if (sv < best || (sv === best && Math.abs(u) + Math.abs(v) < Math.abs(bx) + Math.abs(by))) {
          best = sv;
          bx = u;
          by = v;
        }
      }
    dx = (cx + bx) * f - x;
    dy = (cy + by) * f - y;
    if (L === 0) {
      const c0 = best;
      const ex = cx + bx;
      const ey = cy + by;
      if (inside(b, ex, ey, B + 2)) {
        const l = sad(a, b, ax, ay, ex - 1, ey);
        const r = sad(a, b, ax, ay, ex + 1, ey);
        const t = sad(a, b, ax, ay, ex, ey - 1);
        const d = sad(a, b, ax, ay, ex, ey + 1);
        const denx = l - 2 * c0 + r;
        const deny = t - 2 * c0 + d;
        if (denx > 0) dx += Math.max(-0.5, Math.min(0.5, (0.5 * (l - r)) / denx));
        if (deny > 0) dy += Math.max(-0.5, Math.min(0.5, (0.5 * (t - d)) / deny));
      }
      return [dx, dy, best / 64];
    }
  }
  return null;
}

/** Least-squares similarity u = a·x − b·y + tx, v = b·x + a·y + ty (centred coords). */
function fitSimilarity(ps: { x: number; y: number; u: number; v: number }[]) {
  let sx = 0, sy = 0, su = 0, sv = 0;
  for (const p of ps) {
    sx += p.x;
    sy += p.y;
    su += p.u;
    sv += p.v;
  }
  const n = ps.length;
  const mx = sx / n, my = sy / n, mu = su / n, mv = sv / n;
  let num1 = 0, num2 = 0, den = 0;
  for (const p of ps) {
    const x = p.x - mx, y = p.y - my, u = p.u - mu, v = p.v - mv;
    num1 += x * u + y * v;
    num2 += x * v - y * u;
    den += x * x + y * y;
  }
  if (den < 1e-6) return null;
  const a = num1 / den;
  const b = num2 / den;
  return { a, b, tx: mu - (a * mx - b * my), ty: mv - (b * mx + a * my) };
}

let seed = 12345;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

export function estimateMotion(A: Pyr[], Bp: Pyr[], pts: [number, number][]): FrameMotion {
  const w = A[0].w;
  const h = A[0].h;
  const corr: { x: number; y: number; u: number; v: number }[] = [];
  for (const [x, y] of pts) {
    const t = track(A, Bp, x, y);
    if (!t || t[2] > 40) continue;
    // Centred coordinates; u,v = destination position.
    const cx = x - w / 2;
    const cy = y - h / 2;
    corr.push({ x: cx, y: cy, u: cx + t[0], v: cy + t[1] });
  }
  const none: FrameMotion = { s: 1, rot: 0, tx: 0, ty: 0, conf: 0, local: 0, global: 0 };
  if (corr.length < 6) return none;
  // RANSAC with 2-point minimal sets.
  let bestIn: typeof corr = [];
  for (let it = 0; it < 64; it++) {
    const i = Math.floor(rnd() * corr.length);
    let j = Math.floor(rnd() * corr.length);
    if (j === i) j = (j + 1) % corr.length;
    const m = fitSimilarity([corr[i], corr[j]]);
    if (!m) continue;
    const inl = corr.filter((p) => Math.hypot(m.a * p.x - m.b * p.y + m.tx - p.u, m.b * p.x + m.a * p.y + m.ty - p.v) < 0.75);
    if (inl.length > bestIn.length) bestIn = inl;
  }
  if (bestIn.length < 5) bestIn = corr;
  const m = fitSimilarity(bestIn);
  if (!m) return none;
  const res = corr.map((p) => Math.hypot(m.a * p.x - m.b * p.y + m.tx - p.u, m.b * p.x + m.a * p.y + m.ty - p.v)).sort((x, y) => x - y);
  const inlRes = bestIn.map((p) => Math.hypot(m.a * p.x - m.b * p.y + m.tx - p.u, m.b * p.x + m.a * p.y + m.ty - p.v));
  const rms = Math.sqrt(inlRes.reduce((s, v) => s + v * v, 0) / inlRes.length);
  const s = Math.hypot(m.a, m.b);
  return {
    s,
    rot: (Math.atan2(m.b, m.a) * 180) / Math.PI,
    tx: m.tx,
    ty: m.ty,
    conf: (bestIn.length / corr.length) * (1 - Math.min(1, rms)),
    local: res[Math.floor(res.length * 0.75)] ?? 0,
    global: Math.hypot(m.tx, m.ty),
  };
}
