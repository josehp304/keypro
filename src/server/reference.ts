// "Copy an edit": reverse-engineer a reference video into a reusable template.
//  • Cuts: TransNet V2 (local ONNX model) + stutter (jump-back) and flash/dip bridging passes.
//  • Motion: per-frame similarity (scale, rotation, translation) → zoom punches, push-ins, shake.
//  • Speed: motion energy relative to the shot's own baseline + held frames → velocity ramps.
//  • Look: grade, B&W hits, strobes, cinema bars. Beat grid of the soundtrack + the soundtrack itself (extracted to refaudio-*.mp3).
//  • Vision LLM: on-screen text + style name.
import { spawn } from "node:child_process";
import fsp from "node:fs/promises";
import type { BeatFx, BeatInfo, CopiedSlot, CopiedTemplate, Grade, MediaAsset, TextOverlay, TransitionType, Aspect } from "../lib/types";
import { FONT_FAMILIES, newText } from "../lib/defaults";
import { FFMPEG, FFPROBE, probe, rmQuiet, run } from "./ffmpeg";
import { analyseBeats } from "./analysis";
import { chatVisionJSON, llmConfigured } from "./llm";
import { mediaPath, newId } from "./store";
import { transnetScores } from "./shots";
import { labelImages, sampleJpegs } from "./footage";
import { estimateMotion, featurePoints, pyramid, type FrameMotion } from "./vmotion";

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const median = (a: ArrayLike<number>) => {
  if (!a.length) return 0;
  const s = Array.from(a).sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
};

// ---------------------------------------------------------------------------
// Decoding (streamed — only grey frames + per-frame stats are kept)
// ---------------------------------------------------------------------------

async function nativeFps(file: string): Promise<number> {
  try {
    const { stdout } = await run(FFPROBE, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=avg_frame_rate,r_frame_rate", "-of", "csv=p=0", file]);
    for (const part of stdout.trim().split(/[\n,]/)) {
      const [a, b] = part.split("/").map(Number);
      const f = b ? a / b : a;
      if (f > 5 && f < 241) return f;
    }
  } catch {
    /* default */
  }
  return 30;
}

interface Frames {
  n: number;
  fps: number;
  w: number;
  h: number;
  L: Float64Array;
  S: Float64Array;
  std: Float64Array;
  warm: Float64Array;
  D: Float64Array; // mean abs RGB diff vs previous frame, 0..1
  gray: Uint8Array[];
  rowLuma: Float64Array;
}

function decodeMeasure(file: string, w: number, h: number, fps: number, maxSeconds: number): Promise<Frames> {
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, ["-v", "error", "-t", String(maxSeconds), "-i", file, "-vf", `fps=${fps},scale=${w}:${h}:flags=area,format=rgb24`, "-f", "rawvideo", "-"], {
      windowsHide: true,
    });
    const size = w * h * 3;
    const px = w * h;
    let pending: Buffer = Buffer.alloc(0);
    let prev: Buffer | null = null;
    const L: number[] = [], S: number[] = [], std: number[] = [], warm: number[] = [], D: number[] = [];
    const gray: Uint8Array[] = [];
    const rowAcc = new Float64Array(h);
    let rowFrames = 0;
    const take = (fr: Buffer) => {
      const g = new Uint8Array(px);
      const rows = new Float64Array(h);
      let sl = 0, ss = 0, sq = 0, rb = 0, d = 0;
      for (let i = 0; i < px; i++) {
        const r = fr[i * 3], gg = fr[i * 3 + 1], b = fr[i * 3 + 2];
        const y = 0.299 * r + 0.587 * gg + 0.114 * b;
        g[i] = y;
        sl += y;
        sq += y * y;
        ss += Math.max(r, gg, b) - Math.min(r, gg, b);
        rb += r - b;
        rows[(i / w) | 0] += y;
        if (prev) d += Math.abs(r - prev[i * 3]) + Math.abs(gg - prev[i * 3 + 1]) + Math.abs(b - prev[i * 3 + 2]);
      }
      const mean = sl / px;
      L.push(mean);
      S.push(ss / px);
      std.push(Math.sqrt(Math.max(0, sq / px - mean * mean)));
      warm.push(rb / px);
      D.push(prev ? d / (px * 3 * 255) : 0);
      gray.push(g);
      if (mean > 25) {
        rowFrames++;
        for (let r = 0; r < h; r++) rowAcc[r] += rows[r] / w;
      }
      prev = fr;
    };
    p.stdout.on("data", (chunk: Buffer) => {
      pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      while (pending.length >= size) {
        take(Buffer.from(pending.subarray(0, size)));
        pending = pending.subarray(size);
      }
    });
    let err = "";
    p.stderr.on("data", (dd) => (err = (err + dd).slice(-1500)));
    p.on("error", reject);
    p.on("close", (code) => {
      if (code !== 0) return reject(new Error(`Couldn't read the reference video: ${err}`));
      resolve({
        n: L.length,
        fps,
        w,
        h,
        L: Float64Array.from(L),
        S: Float64Array.from(S),
        std: Float64Array.from(std),
        warm: Float64Array.from(warm),
        D: Float64Array.from(D),
        gray,
        rowLuma: rowAcc.map((v) => (rowFrames ? v / rowFrames : 0)),
      });
    });
  });
}

/** Mean abs difference of two grey frames after removing brightness/contrast (flash- and fade-proof). */
function ndiff(a: Uint8Array, b: Uint8Array) {
  let ma = 0, mb = 0;
  for (let i = 0; i < a.length; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= a.length;
  mb /= b.length;
  let va = 0, vb = 0;
  for (let i = 0; i < a.length; i++) {
    va += (a[i] - ma) ** 2;
    vb += (b[i] - mb) ** 2;
  }
  const sa = Math.sqrt(va / a.length) || 1;
  const sb = Math.sqrt(vb / b.length) || 1;
  let s = 0;
  for (let i = 0; i < a.length; i += 2) s += Math.abs((a[i] - ma) / sa - (b[i] - mb) / sb);
  return s / (a.length / 2);
}

// ---------------------------------------------------------------------------
// Event detection
// ---------------------------------------------------------------------------

interface Cut {
  f: number;
  transition: TransitionType;
  kind: "cut" | "stutter";
}

interface Events {
  cuts: Cut[];
  flashes: number[]; // frames
  bw: [number, number][]; // frames
  strobes: [number, number][];
  letterbox: number;
  grade: Grade;
  isFlash: Uint8Array;
  detector: "transnet" | "classic";
}

function detectCuts(fr: Frames, tn: { single: Float32Array; many: Float32Array } | null, mot: FrameMotion[]): Events {
  const { n, L, S, D, gray } = fr;
  // Flashes and dips to black.
  const isFlash = new Uint8Array(n);
  const flashStarts: number[] = [];
  for (let f = 1; f < n; f++) {
    const base = Math.min(L[Math.max(0, f - 1)], L[Math.max(0, f - 2)]);
    if (L[f] > 175 && L[f] - base > 55 && !isFlash[f - 1]) {
      let e = f;
      while (e + 1 < n && e - f < 10 && L[e + 1] > base + 25) e++;
      for (let k = f; k <= e; k++) isFlash[k] = 1;
      flashStarts.push(f);
    }
  }
  const isDip = new Uint8Array(n);
  const dipStarts: number[] = [];
  for (let f = 1; f < n; f++) {
    if (L[f] < 8 && Math.max(L[Math.max(0, f - 1)], L[Math.max(0, f - 2)]) > 40) {
      let e = f;
      while (e + 1 < n && L[e + 1] < 12 && e - f < 20) e++;
      if (e + 1 < n && L[Math.min(n - 1, e + 2)] > 35) {
        for (let k = f; k <= e; k++) isDip[k] = 1;
        dipStarts.push(f);
      }
    }
  }

  // A weak "cut" where the camera move simply continues (fast pan / speed-up) is not a cut.
  const continuous = (f: number) => {
    const a = mot[f];
    const b = mot[f - 1];
    if (!a || !b || a.conf < 0.4 || b.conf < 0.3) return false;
    const ma = Math.hypot(a.tx, a.ty);
    const mb = Math.hypot(b.tx, b.ty);
    if (ma < 1 || mb < 0.5) return false;
    const cos = (a.tx * b.tx + a.ty * b.ty) / (ma * mb);
    return cos > 0.6 && ma / mb < 6;
  };
  const cand: Cut[] = [];
  let detector: Events["detector"] = "classic";
  if (tn) {
    detector = "transnet";
    const p = tn.single;
    for (let i = 0; i < n - 1; i++) {
      if (p[i] > 0.2 && p[i] >= (p[i - 1] ?? 0) && p[i] >= (p[i + 1] ?? 0)) {
        if (p[i] < 0.6 && continuous(i + 1)) continue;
        cand.push({ f: i + 1, transition: "none", kind: "cut" });
      }
    }
    // Gradual transitions (dissolves / long whips): middle of runs of high "many" score.
    for (let i = 0; i < n; i++) {
      if (tn.many[i] > 0.5) {
        let e = i;
        while (e + 1 < n && tn.many[e + 1] > 0.5) e++;
        const mid = Math.round((i + e) / 2);
        let cont = 0;
        for (let q = i + 1; q <= e; q++) if (continuous(q)) cont++;
        if (e - i >= 3 && cont < 0.6 * (e - i)) cand.push({ f: mid, transition: "fade", kind: "cut" });
        i = e;
      }
    }
  } else {
    for (let f = 1; f < n; f++) {
      if (isFlash[f] || isDip[f] || isFlash[f - 1] || isDip[f - 1]) continue;
      const win: number[] = [];
      for (let k = Math.max(1, f - 10); k <= Math.min(n - 1, f + 10); k++) if (k !== f) win.push(D[k]);
      const med = median(win);
      if (D[f] > Math.max(0.06, med * 2.6) && D[f] > 1.5 * D[f - 1] && (f + 1 >= n || D[f] > 1.25 * D[f + 1])) cand.push({ f, transition: "none", kind: "cut" });
    }
  }

  // Flash / dip bridging: a shot change hidden under a white flash or a dip to black.
  const bridge = (start: number, mask: Uint8Array, kind: TransitionType, fxList: number[]) => {
    let e = start;
    while (e + 1 < n && mask[e + 1]) e++;
    const before = Math.max(0, start - 1);
    const after = Math.min(n - 1, e + 1);
    if (ndiff(gray[before], gray[after]) > 0.55) cand.push({ f: start, transition: kind, kind: "cut" });
    else fxList.push(start);
  };
  const fxFlashes: number[] = [];
  for (const f of flashStarts) bridge(f, isFlash, "flash", fxFlashes);
  const fxDips: number[] = [];
  for (const f of dipStarts) bridge(f, isDip, "fade", fxDips);

  // Merge candidates within 2 frames; flash/fade labels win.
  cand.sort((a, b) => a.f - b.f);
  const merged: Cut[] = [];
  for (const c of cand) {
    const last = merged[merged.length - 1];
    if (last && c.f - last.f <= 2) {
      if (c.transition !== "none" && last.transition === "none") last.transition = c.transition;
      continue;
    }
    merged.push({ ...c });
  }

  // Stutter pass: the picture jumps BACK to a frame seen 2–8 frames earlier (same shot repeated).
  const cutSet = new Set(merged.map((c) => c.f));
  const isCutNear = (f: number) => cutSet.has(f) || cutSet.has(f - 1) || cutSet.has(f + 1);
  for (let t = 3; t < n; t++) {
    if (isCutNear(t) || isFlash[t] || isDip[t] || continuous(t)) continue;
    const d1 = ndiff(gray[t], gray[t - 1]);
    if (d1 < 0.35) continue;
    let dk = Infinity;
    for (let k = 2; k <= 8 && t - k >= 0; k++) {
      let crosses = false;
      for (let q = t - k + 1; q < t; q++) if (cutSet.has(q)) crosses = true;
      if (crosses) break;
      dk = Math.min(dk, ndiff(gray[t], gray[t - k]));
    }
    if (dk < 0.5 * d1) {
      merged.push({ f: t, transition: "none", kind: "stutter" });
      cutSet.add(t);
    }
  }
  merged.sort((a, b) => a.f - b.f);

  if (process.env.KP_DEBUG) console.log("cuts", JSON.stringify(merged), "flash", flashStarts, "dip", dipStarts);
  // B&W hits, strobes.
  const sMed = median(S);
  const bw: [number, number][] = [];
  if (sMed > 14) {
    const lowS = Math.max(5, 0.18 * sMed);
    const around = (a: number, b: number) => {
      const v: number[] = [];
      for (let q = Math.max(0, a - Math.round(fr.fps)); q < a; q++) if (L[q] > 30) v.push(S[q]);
      for (let q = b + 1; q < Math.min(n, b + 1 + Math.round(fr.fps)); q++) if (L[q] > 30) v.push(S[q]);
      return v.length ? median(v) : sMed;
    };
    for (let f = 0; f < n; f++) {
      if (S[f] < lowS && L[f] > 35 && !isFlash[f] && !isDip[f]) {
        let e = f;
        while (e + 1 < n && S[e + 1] < lowS * 1.15 && L[e + 1] > 30) e++;
        let segS = 0;
        for (let q = f; q <= e; q++) segS += S[q];
        segS /= e - f + 1;
        if (e - f >= 1 && e - f < fr.fps * 3 && segS < 0.45 * around(f, e)) bw.push([f, e + 1]);
        f = e;
      }
    }
  }

  const strobes: [number, number][] = [];
  for (let f = 2; f < n; f++) {
    let k = f;
    while (k + 1 < n && Math.abs(L[k + 1] - L[k]) > 55 && Math.sign(L[k + 1] - L[k]) !== Math.sign(L[k] - L[k - 1])) k++;
    if (k - f >= 3) {
      strobes.push([f, k + 1]);
      f = k;
    }
  }

  // Letterbox + grade.
  let top = 0;
  while (top < fr.h / 3 && fr.rowLuma[top] < 10) top++;
  let bot = 0;
  while (bot < fr.h / 3 && fr.rowLuma[fr.h - 1 - bot] < 10) bot++;
  const letterbox = Math.min(top, bot) / fr.h >= 0.04 ? r3(Math.min(top, bot) / fr.h) : 0;
  const meanL = median(fr.L);
  const meanStd = median(fr.std);
  const meanWarm = median(fr.warm);
  let preset: Grade["preset"] = "none";
  if (sMed < 8) preset = "bw";
  else if (meanL < 75 && meanStd > 45) preset = "moody";
  else if (meanWarm > 14) preset = "warm";
  else if (meanWarm < -12) preset = "cool";
  else if (sMed > 55) preset = "vivid";
  const grade: Grade = {
    preset,
    brightness: r3(Math.min(1.15, Math.max(0.85, 0.9 + meanL / 1100))),
    contrast: r3(Math.min(1.35, Math.max(0.9, meanStd / 52))),
    saturation: r3(Math.min(1.4, Math.max(0.6, sMed / 42))),
    vignette: 0.25,
  };

  return { cuts: merged, flashes: fxFlashes, bw, strobes, letterbox, grade, isFlash, detector };
}

// ---------------------------------------------------------------------------
// Motion → zoom punches, push-ins, shake, speed phases
// ---------------------------------------------------------------------------

interface ShotMotion {
  fx: { f: number; dur: number; type: BeatFx["type"]; intensity: number }[]; // frames
  phases: { f: number; len: number; speed: number }[]; // frames, relative to shot start
}

function movingAvg(a: number[], win: number) {
  const out = new Array(a.length).fill(0);
  const h = win >> 1;
  for (let i = 0; i < a.length; i++) {
    let s = 0, c = 0;
    for (let k = Math.max(0, i - h); k <= Math.min(a.length - 1, i + h); k++) {
      s += a[k];
      c++;
    }
    out[i] = s / c;
  }
  return out;
}

function analyseShot(m: FrameMotion[], dup: boolean[], fps: number, widthPx: number, skip: boolean[]): ShotMotion {
  const n = m.length; // m[i] = motion from frame i-1 → i (m[0] unused)
  const fx: ShotMotion["fx"] = [];
  if (n < 4) return { fx, phases: [] };
  const fpsK = fps / 30;
  const dZ = m.map((x, i) => (i === 0 || skip[i] || x.conf < 0.15 ? 0 : Math.log(x.s)));
  const Z: number[] = [];
  let acc = 0;
  for (const d of dZ) Z.push((acc += d));

  // Zoom punch: rise ≥ 6% within ≤ 4 frames (@30fps), then fall back ≥ 60% within 15 frames — or hold to the cut.
  const attackN = Math.max(2, Math.round(4 * fpsK));
  const releaseN = Math.round(15 * fpsK);
  for (let i = 0; i < n - 1; i++) {
    const j = Math.min(n - 1, i + attackN);
    let pk = i;
    for (let k = i + 1; k <= j; k++) if (Z[k] > Z[pk]) pk = k;
    const rise = Z[pk] - Z[i];
    if (rise < 0.06) continue;
    let end = pk;
    let fell = false;
    for (let k = pk + 1; k < Math.min(n, pk + releaseN); k++) {
      end = k;
      if (Z[pk] - Z[k] > 0.6 * rise) {
        fell = true;
        break;
      }
    }
    const hold = !fell && n - pk <= releaseN;
    if (fell || hold) {
      const scale = Math.exp(rise);
      fx.push({ f: i, dur: (hold ? n - i : end - i + 1) / fps, type: "zoom", intensity: Math.max(0.3, Math.min(1.5, (scale - 1) / 0.16)) });
      i = end;
    }
  }
  // Punch that starts AT the cut (or on a 1-frame jump): only the release is visible —
  // scale shrinks ≥ 5% within ≤ 15 frames from a local maximum.
  for (let i = 0; i < n - 2; i++) {
    const startOfShot = i === 0;
    const jumped = dZ[i] > 0.04; // big 1-frame scale jump (attack hidden in one frame)
    if (!startOfShot && !jumped) continue;
    if (fx.some((z) => z.type === "zoom" && Math.abs(z.f - i) <= attackN)) continue;
    let e = i;
    let minZ = Z[i];
    if (startOfShot) {
      // Punch released from the first frame: follow the decline until it stops.
      for (let k = i + 1; k < Math.min(n, i + releaseN); k++) {
        if (Z[k] < minZ - 0.002) {
          minZ = Z[k];
          e = k;
        } else if (k - e >= 2) break;
      }
    } else {
      for (let k = i + 1; k < Math.min(n, i + releaseN); k++) {
        if (Z[k] < minZ) {
          minZ = Z[k];
          e = k;
        }
      }
    }
    const drop = Z[i] - minZ;
    // Must be a decay (fast first, then slowing), not a slow pull-out.
    const half = Z[i] - (Z[Math.min(n - 1, i + Math.max(2, Math.round((e - i) / 3)))] ?? Z[i]);
    const decays = e - i <= 3 || half >= (e - i <= 6 ? 0.4 : 0.5) * drop;
    if (drop >= (startOfShot ? 0.04 : 0.05) && decays) {
      const scale = Math.exp(drop);
      fx.push({ f: startOfShot ? 0 : i, dur: (e - (startOfShot ? 0 : i) + 1) / fps, type: "zoom", intensity: Math.max(0.3, Math.min(1.5, (scale - 1) / 0.16)) });
      i = e;
    }
  }
  // Push-in / pull-out: same-direction zoom for ≥ 12 frames totalling ≥ 5%.
  const minRun = Math.round(12 * fpsK);
  const sm = movingAvg(dZ, 5);
  for (let i = 1; i < n; i++) {
    const sign = Math.sign(sm[i]);
    if (!sign || Math.abs(sm[i]) < 0.0015) continue;
    let e = i;
    while (e + 1 < n && Math.sign(sm[e + 1]) === sign && Math.abs(sm[e + 1]) > 0.001) e++;
    const total = Z[e] - Z[i - 1];
    if (e - i + 1 >= minRun && Math.abs(total) >= 0.05 && sign > 0 && !fx.some((z) => z.type === "zoom" && z.f >= i && z.f <= e)) {
      fx.push({ f: i, dur: (e - i + 1) / fps, type: "push", intensity: Math.max(0.2, Math.min(1.5, (Math.exp(total) - 1) / 0.25)) });
    }
    i = e;
  }
  // Shake: high-frequency jitter of the camera path (% of width), ≥ 4 Hz.
  const X: number[] = [], Y: number[] = [], R: number[] = [];
  let ax = 0, ay = 0, ar = 0;
  for (let i = 0; i < n; i++) {
    const ok = i > 0 && !skip[i] && m[i].conf >= 0.15;
    ax += ok ? (m[i].tx / widthPx) * 100 : 0;
    ay += ok ? (m[i].ty / widthPx) * 100 : 0;
    ar += ok ? m[i].rot : 0;
    X.push(ax);
    Y.push(ay);
    R.push(ar);
  }
  const win = Math.max(9, Math.round(9 * fpsK) | 1);
  const sx = movingAvg(X, win);
  const sy = movingAvg(Y, win);
  const sr = movingAvg(R, win);
  const jx = X.map((v, i) => v - sx[i]);
  const jy = Y.map((v, i) => v - sy[i]);
  const jr = R.map((v, i) => v - sr[i]);
  const W = Math.min(Math.max(6, Math.round(7 * fpsK)), Math.max(4, n - 1));
  const shaky = new Array(n).fill(0);
  for (let i = 1; i + W <= n; i++) {
    let rms = 0, flips = 0, rrms = 0;
    for (let k = i; k < i + W; k++) {
      rms += jx[k] ** 2 + jy[k] ** 2;
      rrms += jr[k] ** 2;
      // Real shake reverses the camera's direction; pans, speed changes and judder don't.
      const vx = X[k] - X[k - 1], vxp = k > 1 ? X[k - 1] - X[k - 2] : 0;
      const vy = Y[k] - Y[k - 1], vyp = k > 1 ? Y[k - 1] - Y[k - 2] : 0;
      const minV = 0.15; // % of width per frame
      if ((vx * vxp < 0 && Math.abs(vx) > minV && Math.abs(vxp) > minV) || (vy * vyp < 0 && Math.abs(vy) > minV && Math.abs(vyp) > minV)) flips++;
    }
    rms = Math.sqrt(rms / W);
    rrms = Math.sqrt(rrms / W);
    const freq = flips / 2 / (W / fps);
    if ((rms > 0.8 || rrms > 0.5) && freq >= 4) for (let k = i; k < i + W; k++) shaky[k] = Math.max(shaky[k], rms + rrms * 0.6);
  }
  for (let i = 0; i < n; i++) {
    if (!shaky[i]) continue;
    let e = i;
    let peak = 0;
    while (e + 1 < n && shaky[e + 1]) {
      e++;
      peak = Math.max(peak, shaky[e]);
    }
    peak = Math.max(peak, shaky[i]);
    fx.push({ f: i, dur: (e - i + 1) / fps, type: "shake", intensity: Math.max(0.3, Math.min(1.5, peak / 2.4)) });
    i = e;
  }

  // Speed phases: motion energy relative to the shot's own baseline, corrected for held frames.
  const phases: ShotMotion["phases"] = [];
  if (n >= Math.round(12 * fpsK)) {
    const M = m.map((x, i) => (i === 0 || skip[i] || shaky[i] ? NaN : x.global + x.local + Math.abs(Math.log(x.s)) * (widthPx / 3)));
    const valid = M.filter((v) => isFinite(v) && v > 0.05);
    const base = median(valid);
    if (base >= 0.3) {
      const filled = M.map((v, i) => (isFinite(v) ? v : (M.slice(Math.max(0, i - 3), i + 4).find((x) => isFinite(x)) ?? base)));
      const dupRate = movingAvg(dup.map((d) => (d ? 1 : 0)), 9);
      let r = filled.map((v, i) => Math.log2((v + 0.05) / base) + Math.log2(Math.max(1 - dupRate[i], 0.1)));
      r = r.map((_, i) => median(r.slice(Math.max(0, i - 2), i + 3)));
      if (process.env.KP_DEBUG) console.log("base", base.toFixed(2), "r", r.map((v) => v.toFixed(1)).join(" "), "\nshaky", shaky.map((v) => (v ? 1 : 0)).join(""));
      // Hysteresis → FAST / NORMAL / SLOW.
      const state: number[] = [];
      let st = 0;
      for (const v of r) {
        if (st === 0) st = v > 0.8 ? 1 : v < -1.2 ? -1 : 0;
        else if (st === 1 && v < 0.4) st = v < -1.2 ? -1 : 0;
        else if (st === -1 && v > -0.6) st = v > 0.8 ? 1 : 0;
        state.push(st);
      }
      const minLen = Math.max(4, Math.round(5 * fpsK));
      const segs: { f: number; len: number; st: number; mean: number }[] = [];
      for (let i = 0; i < n; i++) {
        let e = i;
        while (e + 1 < n && state[e + 1] === state[i]) e++;
        const sl = r.slice(i, e + 1);
        segs.push({ f: i, len: e - i + 1, st: state[i], mean: sl.reduce((a, b) => a + b, 0) / sl.length });
        i = e;
      }
      const real = segs.filter((s) => s.len >= minLen);
      const fast = real.filter((s) => s.st === 1);
      const slow = real.filter((s) => s.st === -1);
      if (fast.length || slow.length) {
        const mf = fast.length ? fast.reduce((a, s) => a + s.mean * s.len, 0) / fast.reduce((a, s) => a + s.len, 0) : 0;
        const ms = slow.length ? slow.reduce((a, s) => a + s.mean * s.len, 0) / slow.reduce((a, s) => a + s.len, 0) : 0;
        const ratio = 2 ** (mf - ms);
        // Snap to common velocity presets.
        const [fastSp, slowSp] = ratio >= 6 ? [3, 0.3] : ratio >= 3 ? [2, 0.5] : fast.length && !slow.length ? [2, 1] : !fast.length && slow.length ? [1, ms < -1.5 ? 0.35 : 0.5] : [1.6, 0.6];
        for (const s of segs) {
          const prevSp = phases[phases.length - 1]?.speed ?? 1;
          const sp = s.len < minLen ? prevSp : s.st === 1 ? fastSp : s.st === -1 ? slowSp : 1;
          const last = phases[phases.length - 1];
          if (last && last.speed === sp) last.len += s.len;
          else phases.push({ f: s.f, len: s.len, speed: sp });
        }
        if (phases.length === 1 && phases[0].speed === 1) phases.length = 0;
      }
    }
  }
  return { fx, phases };
}

// ---------------------------------------------------------------------------
// Vision: on-screen text + style name
// ---------------------------------------------------------------------------

interface VisionResult {
  name?: string;
  description?: string;
  texts?: { start: number; end: number; text: string; y?: number; color?: string; background?: string; uppercase?: boolean; font?: string; size?: number }[];
  captions?: { present: boolean; color?: string; highlightColor?: string; uppercase?: boolean; wordsPerPage?: number; y?: number; font?: string } | null;
  grade?: Grade["preset"];
}

const VISION_SYSTEM = `You analyse short-form video edits (Reels, TikTok, Shorts) from sampled frames so they can be recreated.
Each image is a frame; its timestamp is given in order. Return ONLY JSON:
{"name": short catchy style name (max 4 words), "description": one sentence describing the edit style,
 "texts": [{"start": s, "end": s, "text": exact on-screen text (not auto-captions of speech), "y": 0-1 vertical centre, "color": hex, "background": hex or "", "uppercase": bool, "font": one of ${JSON.stringify(FONT_FAMILIES)}, "size": text height as fraction of frame height}],
 "captions": null or {"present": true, "color": hex, "highlightColor": hex, "uppercase": bool, "wordsPerPage": n, "y": 0-1, "font": one of the fonts} (only for word-by-word speech captions),
 "grade": one of ["none","vivid","warm","cool","teal-orange","film","bw","moody"]}
Use the frame timestamps to estimate when each text appears and disappears. Ignore watermarks, usernames and platform UI.`;

async function frameJpeg(file: string, t: number, width = 448): Promise<string> {
  const out = mediaPath(`tmp-frame-${newId()}.jpg`);
  await run(FFMPEG, ["-y", "-ss", String(Math.max(0, t)), "-i", file, "-frames:v", "1", "-vf", `scale=${width}:-2`, "-q:v", "5", out]);
  const b64 = (await fsp.readFile(out)).toString("base64");
  await fsp.rm(out, { force: true });
  return b64;
}

async function vision(file: string, duration: number, cuts: number[]): Promise<{ v: VisionResult | null; error: string }> {
  if (!llmConfigured().ok) return { v: null, error: "no AI key — on-screen text wasn't read" };
  const bounds = [0, ...cuts, duration];
  const mids = bounds.slice(0, -1).map((b, i) => (b + bounds[i + 1]) / 2);
  const even = Array.from({ length: 8 }, (_, i) => ((i + 0.5) / 8) * duration);
  let times = [...mids, ...even].sort((a, b) => a - b);
  times = times.filter((x, i) => i === 0 || x - times[i - 1] > 0.25);
  while (times.length > 16) times = times.filter((_, i) => i % 2 === 0 || i === times.length - 1);
  const imgs: string[] = [];
  for (const tt of times) imgs.push(await frameJpeg(file, tt));
  const text = `Frames at these timestamps (seconds), in order: ${times.map((x) => x.toFixed(2)).join(", ")}. Video length ${duration.toFixed(1)}s.`;
  try {
    return { v: await chatVisionJSON<VisionResult>(VISION_SYSTEM, text, imgs, 3000), error: "" };
  } catch (e) {
    return { v: null, error: `couldn't read on-screen text (${(e as Error).message.slice(0, 120)})` };
  }
}

/** Label what each reference shot shows, so the copy can pick matching footage. Returns an error note or "". */
async function labelSlots(file: string, slots: CopiedSlot[], landscape: boolean): Promise<string> {
  if (!llmConfigured().ok || !slots.length) return "";
  try {
    const frames = await sampleJpegs(file, { every: 0.1, landscape, maxSeconds: 120 });
    if (!frames.length) return "";
    const pickIdx = slots.map((sl) => {
      const mid = (sl.start + sl.end) / 2;
      let bi = 0;
      frames.forEach((f, i) => {
        if (Math.abs(f.t - mid) < Math.abs(frames[bi].t - mid)) bi = i;
      });
      return bi;
    });
    const uniq = [...new Set(pickIdx)];
    const labels = await labelImages(uniq.map((i) => frames[i].b64));
    const byFrame = new Map(uniq.map((fi, k) => [fi, labels[k]]));
    slots.forEach((sl, i) => {
      const l = byFrame.get(pickIdx[i]);
      if (l) sl.label = l;
    });
    return slots.some((sl) => sl.label) ? "" : "couldn't label the shots — copies will match footage by movement only";
  } catch (e) {
    return `couldn't label the shots (${(e as Error).message.slice(0, 80)}) — copies will match footage by movement only`;
  }
}

// ---------------------------------------------------------------------------
// Build the template
// ---------------------------------------------------------------------------

function beatPos(beats: number[], t: number) {
  if (beats.length < 2) return 0;
  if (t <= beats[0]) return (t - beats[0]) / (beats[1] - beats[0]);
  for (let i = 0; i < beats.length - 1; i++) if (t <= beats[i + 1]) return i + (t - beats[i]) / (beats[i + 1] - beats[i]);
  const last = beats.length - 1;
  return last + (t - beats[last]) / (beats[last] - beats[last - 1]);
}

export async function analyseReference(ref: MediaAsset, onStep?: (s: string) => void): Promise<CopiedTemplate> {
  if (ref.kind !== "video") throw new Error("The reference must be a video");
  const file = mediaPath(ref.file);
  const vw = ref.width ?? 1080;
  const vh = ref.height ?? 1920;
  const maxSeconds = 120;
  // Native frame rate (keeps 1–2-frame stutters), capped for long videos.
  let fps = Math.min(60, await nativeFps(file));
  if ((ref.duration || 30) > 45 && fps > 30) fps = 30;
  const long = 192;
  const w = vw >= vh ? long : Math.max(48, Math.round((long * vw) / vh / 2) * 2);
  const h = vw >= vh ? Math.max(48, Math.round((long * vh) / vw / 2) * 2) : long;

  onStep?.("Reading frames");
  const [fr, tn] = await Promise.all([decodeMeasure(file, w, h, fps, maxSeconds), transnetScores(file, fps, maxSeconds).catch(() => null)]);
  if (fr.n < 10) throw new Error("The reference video is too short");
  onStep?.("Tracking motion");
  const pyr = fr.gray.map((g) => pyramid(g, w, h));
  const still: FrameMotion = { s: 1, rot: 0, tx: 0, ty: 0, conf: 0, local: 0, global: 0 };
  const motion: FrameMotion[] = [still];
  const dupAll: boolean[] = [false];
  for (let f = 1; f < fr.n; f++) {
    dupAll.push(fr.D[f] < 0.6 / 255);
    motion.push(fr.D[f] > 0.25 ? still : estimateMotion(pyr[f - 1], pyr[f], featurePoints(pyr[f - 1][0])));
  }
  onStep?.("Detecting cuts & effects");
  const ev = detectCuts(fr, tn, motion);
  const duration = Math.min(ref.duration || fr.n / fps, fr.n / fps);
  const T = (f: number) => r3(f / fps);
  // No motion across cuts or flashes.
  for (const c of ev.cuts) motion[c.f] = still;
  for (let f = 1; f < fr.n; f++) if (ev.isFlash[f] || ev.isFlash[f - 1]) motion[f] = still;

  // Soundtrack: beat grid + the song itself (saved as refaudio-*.mp3 so the copy can reuse it).
  let refBeats: BeatInfo | undefined;
  let music: MediaAsset | undefined;
  if (ref.hasAudio) {
    onStep?.("Finding the beat");
    try {
      refBeats = await analyseBeats(file);
    } catch {
      refBeats = undefined;
    }
    onStep?.("Extracting the song");
    const musicId = `refmusic-${newId()}`;
    const audioFile = `refaudio-${musicId}.mp3`;
    try {
      await run(FFMPEG, ["-y", "-i", file, "-vn", "-map", "0:a:0", "-t", String(maxSeconds), "-c:a", "libmp3lame", "-b:a", "192k", mediaPath(audioFile)]);
      music = {
        id: musicId,
        name: `${ref.name.replace(/\.[^.]+$/, "")} (original sound)`,
        kind: "audio",
        file: audioFile,
        duration: r3(Math.min(ref.duration || 0, maxSeconds) || (await probe(mediaPath(audioFile))).duration),
        hasAudio: true,
        ...(refBeats ? { beats: refBeats } : {}),
      };
    } catch {
      await rmQuiet(mediaPath(audioFile));
      music = undefined;
    }
  }
  const beats = refBeats?.beats ?? [];
  const bpm = refBeats?.bpm;

  const cutTimes = ev.cuts.map((c) => T(c.f)).filter((c) => c > 0.03 && c < duration - 0.03);
  let onBeat = 0;
  if (beats.length > 4) {
    const beatLen = 60 / (bpm || 120);
    for (const c of cutTimes) {
      const pos = beatPos(beats, c);
      const frac = Math.abs(pos * 4 - Math.round(pos * 4)) / 4; // nearest 16th (stutters)
      if (frac * beatLen < 0.07) onBeat++;
    }
  }
  const syncScore = cutTimes.length ? onBeat / cutTimes.length : 0;
  const beatSynced = beats.length > 4 && cutTimes.length >= 3 && syncScore >= 0.5;

  // Slots.
  const boundsF = [0, ...ev.cuts.map((c) => c.f).filter((f) => f > 0 && f < fr.n - 1), fr.n];
  const p90 = [...fr.D].sort((a, b) => a - b)[Math.floor(fr.n * 0.9)] || 1e-6;
  const slots: CopiedSlot[] = [];
  let zooms = 0, pushes = 0, shakes = 0, ramps = 0;
  for (let i = 0; i < boundsF.length - 1; i++) {
    const fa = boundsF[i];
    const fb = boundsF[i + 1];
    if (fb - fa < 1) continue;
    let mo = 0, k = 0;
    for (let f = fa + 1; f < fb; f++) {
      mo += fr.D[f];
      k++;
    }
    const cut = ev.cuts.find((c) => c.f === fa);
    const shot = analyseShot(motion.slice(fa, fb), dupAll.slice(fa, fb), fps, w, Array.from({ length: fb - fa }, (_, q) => q === 0 || !!ev.isFlash[fa + q]));
    const slot: CopiedSlot = {
      start: T(fa),
      end: T(fb),
      ...(beatSynced ? { beatA: r3(beatPos(beats, T(fa))), beatB: r3(beatPos(beats, T(fb))) } : {}),
      speed: 1,
      motion: r3(Math.min(1, k ? mo / k / p90 : 0.4)),
      transition: cut && cut.transition !== "none" ? { type: cut.transition, dur: cut.transition === "flash" ? 0.15 : 0.3 } : { type: "none", dur: 0.2 },
      fx: shot.fx.map((x) => ({ at: r3(x.f / fps), dur: r3(x.dur), type: x.type, intensity: r3(x.intensity) })),
    };
    if (shot.phases.length > 1) {
      slot.speedPhases = shot.phases.map((ph) => ({ at: r3(ph.f / fps), dur: r3(ph.len / fps), speed: ph.speed }));
      ramps++;
    }
    zooms += shot.fx.filter((x) => x.type === "zoom").length;
    pushes += shot.fx.filter((x) => x.type === "push").length;
    shakes += shot.fx.filter((x) => x.type === "shake").length;
    slots.push(slot);
  }
  const slotAt = (tt: number) => slots.find((s) => tt >= s.start && tt < s.end) ?? slots[slots.length - 1];
  const addFx = (tt: number, fx: Omit<BeatFx, "at">) => {
    const s = slotAt(tt);
    if (s) s.fx.push({ ...fx, at: r3(Math.max(0, tt - s.start)) });
  };
  for (const f of ev.flashes) addFx(T(f), { type: "flash", dur: 0.2, intensity: 1 });
  for (const [a, b] of ev.bw) addFx(T(a), { type: "bw", dur: r3((b - a) / fps), intensity: 1 });
  for (const [a, b] of ev.strobes) addFx(T(a), { type: "strobe", dur: r3((b - a) / fps), intensity: 1 });

  onStep?.("Reading on-screen text & style");
  const [{ v: vis, error: visErr }, labelErr] = await Promise.all([vision(file, duration, cutTimes), labelSlots(file, slots, vw >= vh)]);
  const aspect: Aspect = Math.abs(vw / vh - 9 / 16) < 0.08 ? "9:16" : Math.abs(vw / vh - 16 / 9) < 0.1 ? "16:9" : Math.abs(vw / vh - 1) < 0.08 ? "1:1" : vw < vh ? "4:5" : "16:9";
  const H = aspect === "16:9" || aspect === "1:1" ? 1080 : aspect === "4:5" ? 1350 : 1920;
  const texts: TextOverlay[] = (vis?.texts ?? [])
    .filter((x) => x && typeof x.text === "string" && x.text.trim())
    .slice(0, 20)
    .map((x) =>
      newText(newId(), Math.max(0, Number(x.start) || 0), {
        text: x.text.trim(),
        end: Math.min(duration, Math.max((Number(x.start) || 0) + 0.4, Number(x.end) || (Number(x.start) || 0) + 2)),
        y: Math.min(0.95, Math.max(0.05, Number(x.y) || 0.5)),
        color: /^#/.test(x.color ?? "") ? x.color! : "#FFFFFF",
        background: /^#/.test(x.background ?? "") ? x.background! : "",
        stroke: "",
        uppercase: !!x.uppercase,
        fontFamily: FONT_FAMILIES.includes(x.font ?? "") ? x.font! : "Montserrat",
        fontSize: Math.round(Math.min(220, Math.max(36, (Number(x.size) || 0.05) * H * 0.85))),
        animation: "pop",
        role: "title",
      }),
    );
  const cutPts = [0, ...cutTimes, duration];
  const snapCut = (x: number) => {
    const c = cutPts.reduce((b, v) => (Math.abs(v - x) < Math.abs(b - x) ? v : b), cutPts[0]);
    return Math.abs(c - x) <= 1.2 ? c : x;
  };
  for (const tx of texts) {
    const a = snapCut(tx.start);
    const b = snapCut(tx.end);
    if (b - a >= 0.3) {
      tx.start = r3(a);
      tx.end = r3(b);
    }
  }
  const grade: Grade = vis?.grade && ev.grade.preset === "none" ? { ...ev.grade, preset: vis.grade } : ev.grade;
  const captions = vis?.captions?.present
    ? {
        color: vis.captions.color,
        highlightColor: vis.captions.highlightColor,
        uppercase: vis.captions.uppercase,
        wordsPerPage: vis.captions.wordsPerPage,
        y: vis.captions.y,
        fontFamily: FONT_FAMILIES.includes(vis.captions.font ?? "") ? vis.captions.font : undefined,
      }
    : null;

  // Thumbnail: a heavily blurred frame — shows the colour mood, not someone else's footage.
  const thumb = `refthumb-${newId()}.jpg`;
  await run(FFMPEG, ["-y", "-ss", String(duration * 0.35), "-i", file, "-frames:v", "1", "-vf", "scale=90:-2,gblur=sigma=6,scale=360:-2", "-q:v", "6", mediaPath(thumb)]).catch(() => {});

  const shots = slots.map((s) => s.end - s.start);
  return {
    id: `copy-${newId()}`,
    name: vis?.name?.slice(0, 40) || `Copied edit · ${slots.length} cuts${bpm ? ` · ${Math.round(bpm)} BPM` : ""}`,
    description: vis?.description || `${slots.length} shots, avg ${(shots.reduce((a, b) => a + b, 0) / Math.max(1, shots.length)).toFixed(2)}s each${beatSynced ? ", cut on the beat" : ""}.`,
    createdAt: Date.now(),
    aspect,
    duration: r3(duration),
    thumb,
    referenceFile: ref.file,
    refBeats,
    music,
    bpm,
    beatSynced,
    syncScore: r3(syncScore),
    slots,
    grade,
    look: { letterbox: ev.letterbox, grain: grade.preset === "moody" || grade.preset === "film" ? 0.2 : 0 },
    texts,
    captions,
    notes: [visErr, labelErr].filter(Boolean),
    detector: ev.detector,
    stats: {
      cuts: Math.max(0, slots.length - 1),
      avgShot: r3(shots.reduce((a, b) => a + b, 0) / Math.max(1, shots.length)),
      flashes: ev.flashes.length + ev.cuts.filter((c) => c.transition === "flash").length,
      shakes,
      bw: ev.bw.length,
      strobes: ev.strobes.length,
      fades: ev.cuts.filter((c) => c.transition === "fade").length,
      zooms,
      pushes,
      ramps,
      stutters: ev.cuts.filter((c) => c.kind === "stutter").length,
    },
  };
}
