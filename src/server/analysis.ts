// Music beat tracking and video motion analysis, pure TypeScript on top of ffmpeg decoding.
import { spawn } from "node:child_process";
import type { BeatInfo, MotionInfo } from "../lib/types";
import { FFMPEG } from "./ffmpeg";

function decode(args: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, args, { windowsHide: true });
    const chunks: Buffer[] = [];
    let err = "";
    p.stdout.on("data", (d: Buffer) => chunks.push(d));
    p.stderr.on("data", (d) => (err = (err + d).slice(-2000)));
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`ffmpeg decode failed: ${err}`))));
  });
}

// ---------------------------------------------------------------------------
// Beats
// ---------------------------------------------------------------------------

const SR = 11025;
const HOP = 128; // ~11.6 ms per onset frame
const WIN = 512;

function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

export async function analyseBeats(file: string, maxSeconds = 600): Promise<BeatInfo> {
  const buf = await decode(["-v", "error", "-t", String(maxSeconds), "-i", file, "-vn", "-ac", "1", "-ar", String(SR), "-f", "f32le", "-"]);
  const x = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
  const frames = Math.max(0, Math.floor((x.length - WIN) / HOP));
  const fps = SR / HOP;
  if (frames < fps * 2) return { bpm: 120, beats: [], downbeats: [], drop: null, energy: [] };

  // 1) Spectral flux onset envelope (bass weighted so kicks/808s dominate) + loudness.
  const win = new Float64Array(WIN).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WIN));
  const re = new Float64Array(WIN);
  const im = new Float64Array(WIN);
  const half = WIN / 2;
  let prev = new Float64Array(half);
  const flux = new Float64Array(frames);
  const low = new Float64Array(frames);
  const rms = new Float64Array(frames);
  const lowBins = Math.ceil((200 / SR) * WIN); // < 200 Hz
  for (let f = 0; f < frames; f++) {
    const o = f * HOP;
    let e = 0;
    for (let i = 0; i < WIN; i++) {
      const v = x[o + i];
      re[i] = v * win[i];
      im[i] = 0;
      e += v * v;
    }
    rms[f] = Math.sqrt(e / WIN);
    fft(re, im);
    const cur = new Float64Array(half);
    let fl = 0;
    let lf = 0;
    for (let k = 1; k < half; k++) {
      const mag = Math.log1p(100 * Math.hypot(re[k], im[k]));
      cur[k] = mag;
      const d = mag - prev[k];
      if (d > 0) {
        const w = k <= lowBins ? 2.5 : 1;
        fl += d * w;
        if (k <= lowBins) lf += d;
      }
    }
    flux[f] = fl;
    low[f] = lf;
    prev = cur;
  }
  // Remove local mean (adaptive threshold), normalise, and favour the low end:
  // kicks/808s sit on the beat, hi-hats often sit between beats.
  const W = Math.round(fps * 0.25);
  const adapt = (src: Float64Array) => {
    const out = new Float64Array(frames);
    let acc = 0;
    const q: number[] = [];
    let mx = 1e-9;
    for (let f = 0; f < frames; f++) {
      acc += src[f];
      q.push(src[f]);
      if (q.length > 2 * W) acc -= q.shift()!;
      out[f] = Math.max(0, src[f] - acc / q.length);
      if (out[f] > mx) mx = out[f];
    }
    for (let f = 0; f < frames; f++) out[f] /= mx;
    return out;
  };
  const fullN = adapt(flux);
  const lowN = adapt(low);
  const onset = new Float64Array(frames);
  for (let f = 0; f < frames; f++) onset[f] = 0.7 * lowN[f] + 0.3 * fullN[f];

  // 2) Tempo by autocorrelation with a preference around 120–150 BPM.
  const minLag = Math.round((fps * 60) / 200);
  const maxLag = Math.round((fps * 60) / 60);
  let bestLag = minLag;
  let bestScore = -Infinity;
  const ac = new Float64Array(maxLag + 1);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let s = 0;
    for (let f = lag; f < frames; f++) s += onset[f] * onset[f - lag];
    ac[lag] = s / (frames - lag);
  }
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = (60 * fps) / lag;
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 130) / 0.9, 2));
    // Reward lags whose double also correlates (true beat period).
    const harmonic = lag * 2 <= maxLag ? ac[lag * 2] * 0.5 : 0;
    const s = (ac[lag] + harmonic) * prior;
    if (s > bestScore) {
      bestScore = s;
      bestLag = lag;
    }
  }
  // Parabolic refinement for sub-frame period.
  const y0 = ac[bestLag - 1] ?? ac[bestLag];
  const y1 = ac[bestLag];
  const y2 = ac[bestLag + 1] ?? ac[bestLag];
  const denom = y0 - 2 * y1 + y2;
  const period = bestLag + (denom !== 0 ? (0.5 * (y0 - y2)) / denom : 0);
  const bpm = (60 * fps) / period;

  // 3) Dynamic-programming beat tracker (Ellis 2007).
  const alpha = 100;
  const score = new Float64Array(frames);
  const back = new Int32Array(frames).fill(-1);
  for (let t = 0; t < frames; t++) {
    let best = 0;
    let bi = -1;
    const lo = Math.max(0, Math.round(t - 2 * period));
    const hi = Math.round(t - period / 2);
    for (let p = lo; p <= hi; p++) {
      const pen = -alpha * Math.pow(Math.log((t - p) / period), 2);
      const v = score[p] + pen;
      if (v > best) {
        best = v;
        bi = p;
      }
    }
    score[t] = onset[t] + best;
    back[t] = bi;
  }
  let t = 0;
  let m = -Infinity;
  for (let i = Math.max(0, frames - Math.round(period * 2)); i < frames; i++) {
    if (score[i] > m) {
      m = score[i];
      t = i;
    }
  }
  const beatFrames: number[] = [];
  while (t >= 0) {
    beatFrames.push(t);
    t = back[t];
  }
  beatFrames.reverse();
  // Snap each beat to the strongest onset within ±40 ms.
  const snap = Math.round(fps * 0.04);
  const beats = beatFrames.map((b) => {
    let bi = b;
    for (let k = Math.max(0, b - snap); k <= Math.min(frames - 1, b + snap); k++) if (onset[k] > onset[bi]) bi = k;
    return (bi * HOP + WIN / 2) / SR;
  });

  // 4) Loudness per beat, downbeats (bar phase with strongest bass), drop.
  const energy = beats.map((b, i) => {
    const a = Math.floor((b * SR) / HOP);
    const e = Math.floor(((beats[i + 1] ?? b + period / fps) * SR) / HOP);
    let s = 0;
    for (let f = a; f < Math.min(e, frames); f++) s += rms[f];
    return s / Math.max(1, e - a);
  });
  const maxE = Math.max(...energy, 1e-9);
  const energyN = energy.map((e) => e / maxE);
  const lowAt = (b: number) => {
    const f = Math.round((b * SR - WIN / 2) / HOP);
    let s = 0;
    for (let k = Math.max(0, f - 2); k <= Math.min(frames - 1, f + 2); k++) s += low[k];
    return s;
  };
  let phase = 0;
  let bestPhase = -1;
  for (let ph = 0; ph < 4; ph++) {
    let s = 0;
    for (let i = ph; i < beats.length; i += 4) s += lowAt(beats[i]) + energyN[i];
    if (s > bestPhase) {
      bestPhase = s;
      phase = ph;
    }
  }
  const downbeats = beats.filter((_, i) => i % 4 === phase % 4 && i >= phase);

  let drop: number | null = null;
  let bestJump = 0;
  for (let i = 8; i < beats.length - 8; i++) {
    if ((i - phase) % 4 !== 0) continue;
    const before = avg(energyN.slice(i - 8, i));
    const after = avg(energyN.slice(i, i + 8));
    const jump = after - before;
    if (after > 0.55 && jump > bestJump) {
      bestJump = jump;
      drop = beats[i];
    }
  }
  if (bestJump < 0.12) drop = null;

  return { bpm: Math.round(bpm * 10) / 10, beats: beats.map(r3), downbeats: downbeats.map(r3), drop: drop === null ? null : r3(drop), energy: energyN.map(r3) };
}

const avg = (a: number[]) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
const r3 = (v: number) => Math.round(v * 1000) / 1000;

// ---------------------------------------------------------------------------
// Motion
// ---------------------------------------------------------------------------

const MW = 64;
const MH = 36;
const MRATE = 8;

/** Amount of movement over time + hard cuts already in the footage. */
export async function analyseMotion(file: string, maxSeconds = 1800): Promise<MotionInfo> {
  const buf = await decode([
    "-v", "error", "-t", String(maxSeconds), "-i", file,
    "-vf", `fps=${MRATE},scale=${MW}:${MH}:flags=area,format=gray`,
    "-f", "rawvideo", "-",
  ]);
  const size = MW * MH;
  const n = Math.floor(buf.length / size);
  const diffs: number[] = [];
  for (let f = 1; f < n; f++) {
    let s = 0;
    const a = (f - 1) * size;
    const b = f * size;
    for (let i = 0; i < size; i++) s += Math.abs(buf[b + i] - buf[a + i]);
    diffs.push(s / size / 255);
  }
  if (!diffs.length) return { rate: MRATE, values: [0], cuts: [] };
  // Hard cuts: a spike far above the local median.
  const cuts: number[] = [];
  for (let i = 0; i < diffs.length; i++) {
    const local = diffs.slice(Math.max(0, i - 8), i + 9).sort((x, y) => x - y);
    const med = local[Math.floor(local.length / 2)];
    if (diffs[i] > 0.18 && diffs[i] > med * 3.5) cuts.push(r3((i + 1) / MRATE));
  }
  // Movement score, robustly normalised, cuts removed.
  const clean = diffs.map((d, i) => (cuts.includes(r3((i + 1) / MRATE)) ? diffs[i - 1] ?? 0 : d));
  const sorted = [...clean].sort((x, y) => x - y);
  const p95 = sorted[Math.floor(sorted.length * 0.95)] || 1e-6;
  const values = [clean[0], ...clean].map((d) => r3(Math.min(1, d / p95)));
  return { rate: MRATE, values, cuts };
}
