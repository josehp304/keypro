// Footage understanding for "copy an edit" and beat edits:
//  • motion + technical quality (sharpness, exposure, camera jitter) from one decode pass,
//  • AI shot labels (shot size, subject, view, usable-ness) from keyframes,
//  • label similarity, so a reference "close-up of a wheel" slot gets a wheel close-up.
import { spawn } from "node:child_process";
import type { MediaAsset, MotionInfo, QualityInfo, ShotLabel } from "../lib/types";
import { FFMPEG } from "./ffmpeg";
import { chatVisionJSON, llmConfigured } from "./llm";
import { mediaPath } from "./store";
import { estimateMotion, featurePoints, pyramid, type FrameMotion } from "./vmotion";

const RATE = 8; // samples per second (same as analysis.ts motion)
const r3 = (x: number) => Math.round(x * 1000) / 1000;

// ---------------------------------------------------------------------------
// Raw frame decoding
// ---------------------------------------------------------------------------

function decodeFrames(args: string[], frameSize: number, onFrame: (f: Buffer) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, args, { windowsHide: true });
    let pending: Buffer = Buffer.alloc(0);
    p.stdout.on("data", (chunk: Buffer) => {
      pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      while (pending.length >= frameSize) {
        onFrame(Buffer.from(pending.subarray(0, frameSize)));
        pending = pending.subarray(frameSize);
      }
    });
    let err = "";
    p.stderr.on("data", (d) => (err = (err + d).slice(-800)));
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg failed: ${err}`))));
  });
}

function analysisSize(m: MediaAsset, long = 192) {
  const vw = m.width ?? 1920;
  const vh = m.height ?? 1080;
  const w = vw >= vh ? long : Math.max(48, Math.round((long * vw) / vh / 2) * 2);
  const h = vw >= vh ? Math.max(48, Math.round((long * vh) / vw / 2) * 2) : long;
  return { w, h };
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

// ---------------------------------------------------------------------------
// Motion + quality in one pass
// ---------------------------------------------------------------------------

export async function analyseClip(m: MediaAsset, maxSeconds = 900): Promise<{ motion: MotionInfo; quality: QualityInfo }> {
  const { w, h } = analysisSize(m);
  const px = w * h;
  const diffs: number[] = [];
  const sharp: number[] = [];
  const light: number[] = [];
  const mo: FrameMotion[] = [];
  let prevGray: Uint8Array | null = null;
  let prevPyr: ReturnType<typeof pyramid> | null = null;
  await decodeFrames(
    ["-v", "error", "-t", String(maxSeconds), "-i", mediaPath(m.file), "-vf", `fps=${RATE},scale=${w}:${h}:flags=area,format=gray`, "-f", "rawvideo", "-"],
    px,
    (fr) => {
      const g = new Uint8Array(fr.buffer, fr.byteOffset, px);
      // Exposure.
      let sum = 0, sq = 0, clip = 0;
      for (let i = 0; i < px; i++) {
        const y = g[i];
        sum += y;
        sq += y * y;
        if (y < 12 || y > 243) clip++;
      }
      const mean = sum / px;
      const std = Math.sqrt(Math.max(0, sq / px - mean * mean));
      const lum = mean < 50 ? Math.max(0, (mean - 12) / 38) : mean > 200 ? Math.max(0, (243 - mean) / 43) : 1;
      const clipPenalty = Math.max(0, Math.min(1, (clip / px - 0.15) / 0.35));
      light.push(r3(lum * (1 - clipPenalty) * Math.min(1, std / 18)));
      // Sharpness: mean |Laplacian| relative to contrast (motion blur and focus misses lower it).
      let lap = 0;
      for (let y = 1; y < h - 1; y++)
        for (let x = 1; x < w - 1; x++) {
          const i = y * w + x;
          lap += Math.abs(4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w]);
        }
      sharp.push(r3(lap / ((w - 2) * (h - 2)) / (std + 6)));
      // Frame difference (movement) on the same frames.
      if (prevGray) {
        let d = 0;
        for (let i = 0; i < px; i++) d += Math.abs(g[i] - prevGray[i]);
        diffs.push(d / px / 255);
      }
      // Camera motion for jitter.
      const pyr = pyramid(g, w, h);
      mo.push(prevPyr ? estimateMotion(prevPyr, pyr, featurePoints(prevPyr[0])) : { s: 1, rot: 0, tx: 0, ty: 0, conf: 0, local: 0, global: 0 });
      prevPyr = pyr;
      prevGray = new Uint8Array(g);
    },
  );
  const n = light.length;
  if (!n) throw new Error("no frames");

  // Movement values + cuts already in the footage (same rules as analysis.ts).
  const cuts: number[] = [];
  for (let i = 0; i < diffs.length; i++) {
    const local = diffs.slice(Math.max(0, i - 8), i + 9).sort((x, y) => x - y);
    const med = local[Math.floor(local.length / 2)];
    if (diffs[i] > 0.18 && diffs[i] > med * 3.5) cuts.push(r3((i + 1) / RATE));
  }
  const cutIdx = new Set(cuts.map((c) => Math.round(c * RATE) - 1));
  const clean = diffs.map((d, i) => (cutIdx.has(i) ? diffs[i - 1] ?? 0 : d));
  const sorted = [...clean].sort((x, y) => x - y);
  const p95 = sorted[Math.floor(sorted.length * 0.95)] || 1e-6;
  const values = clean.length ? [clean[0], ...clean].map((d) => r3(Math.min(1, d / p95))) : [0];

  // Jitter: camera path minus its smoothed version, RMS over ~1 s (% of width).
  const X: number[] = [], Y: number[] = [];
  let ax = 0, ay = 0;
  mo.forEach((f, i) => {
    const ok = f.conf >= 0.15 && !cutIdx.has(i - 1);
    ax += ok ? (f.tx / w) * 100 : 0;
    ay += ok ? (f.ty / w) * 100 : 0;
    X.push(ax);
    Y.push(ay);
  });
  const sx = movingAvg(X, 5);
  const sy = movingAvg(Y, 5);
  const j2 = X.map((v, i) => (v - sx[i]) ** 2 + (Y[i] - sy[i]) ** 2);
  const shake = movingAvg(j2, RATE).map((v) => r3(Math.sqrt(v)));

  return { motion: { rate: RATE, values, cuts }, quality: { rate: RATE, sharp, light, shake } };
}

/** Average a per-sample series over [s, s+len]. */
function span(vals: number[] | undefined, rate: number, s: number, len: number, fallback: number) {
  if (!vals?.length) return fallback;
  const a = Math.max(0, Math.floor(s * rate));
  const b = Math.min(vals.length, Math.max(a + 1, Math.ceil((s + len) * rate)));
  let sum = 0;
  for (let i = a; i < b; i++) sum += vals[i];
  return b > a ? sum / (b - a) : fallback;
}
function spanMin(vals: number[] | undefined, rate: number, s: number, len: number) {
  if (!vals?.length) return 1;
  const a = Math.max(0, Math.floor(s * rate));
  const b = Math.min(vals.length, Math.max(a + 1, Math.ceil((s + len) * rate)));
  let mn = Infinity;
  for (let i = a; i < b; i++) mn = Math.min(mn, vals[i]);
  return Number.isFinite(mn) ? mn : 1;
}

/** Technical quality of a moment, 0..1. `sharpRef` = a typical sharpness in this pool. */
export function momentQuality(m: MediaAsset, s: number, len: number, sharpRef: number, wantMotion: number): number {
  const q = m.quality;
  if (!q) return 0.6;
  const sharpN = Math.min(1, span(q.sharp, q.rate, s, len, sharpRef) / (sharpRef || 1));
  const light = span(q.light, q.rate, s, len, 0.8);
  const worstLight = spanMin(q.light, q.rate, s, len);
  const jitter = span(q.shake, q.rate, s, len, 0.3);
  // Fast shots are allowed some motion blur; handheld jitter is never wanted (shake comes from effects).
  const wSharp = 0.45 * (1 - 0.5 * wantMotion);
  const score = (wSharp * sharpN + 0.35 * light + 0.2 * (1 - Math.min(1, jitter / 1.5))) / (wSharp + 0.55);
  return worstLight < 0.2 ? score - 0.35 : score;
}

export function poolSharpRef(pool: MediaAsset[]): number {
  const all: number[] = [];
  for (const m of pool) for (const v of m.quality?.sharp ?? []) all.push(v);
  if (!all.length) return 1;
  all.sort((a, b) => a - b);
  return all[Math.floor(all.length * 0.75)] || 1;
}

// ---------------------------------------------------------------------------
// AI shot labels
// ---------------------------------------------------------------------------

export const SUBJECTS = ["car", "wheel", "engine", "interior", "driver", "person", "face", "hands", "road", "city", "nature", "sky", "water", "building", "animal", "food", "product", "screen", "text", "other"];
const SHOTS = ["wide", "medium", "close", "detail"] as const;

const LABEL_SYSTEM = `You label video frames so shots in an edit can be matched to raw footage.
Images are numbered from 0 in the order given. Return ONLY JSON:
{"labels":[{"i": index, "shot": "wide"|"medium"|"close"|"detail", "subject": one of ${JSON.stringify(SUBJECTS)},
 "view": "front"|"rear"|"side"|"three-quarter"|"top"|"inside"|"pov"|"none", "action": "moving"|"static",
 "tags": up to 4 short lowercase words (e.g. "drift","smoke","night","rolling","headlights","sunset"),
 "score": 1-10 how usable this frame is as a shot in a polished edit (sharp, well exposed, well framed, interesting subject)}]}
"shot" is the framing of the main subject. Ignore overlaid text, captions, flashes, colour grades and black bars.
Label every image.`;

function normLabel(x: any): ShotLabel | null {
  if (!x || typeof x !== "object") return null;
  const shot = SHOTS.includes(x.shot) ? x.shot : "medium";
  const subject = SUBJECTS.includes(String(x.subject).toLowerCase()) ? String(x.subject).toLowerCase() : "other";
  return {
    shot,
    subject,
    view: String(x.view || "none").toLowerCase().slice(0, 20),
    action: x.action === "static" ? "static" : "moving",
    tags: Array.isArray(x.tags) ? x.tags.slice(0, 4).map((t: unknown) => String(t).toLowerCase().slice(0, 20)) : [],
    score: Number.isFinite(+x.score) ? Math.max(1, Math.min(10, +x.score)) : undefined,
  };
}

/** Label JPEG frames (base64) in batches. Returns one label (or null) per image. */
export async function labelImages(imgs: string[]): Promise<(ShotLabel | null)[]> {
  const out: (ShotLabel | null)[] = new Array(imgs.length).fill(null);
  const B = 24;
  const batches: number[][] = [];
  for (let i = 0; i < imgs.length; i += B) batches.push(Array.from({ length: Math.min(B, imgs.length - i) }, (_, k) => i + k));
  let lastErr: Error | null = null;
  // A couple of batches in parallel keeps it quick without hammering the API.
  for (let i = 0; i < batches.length; i += 2) {
    await Promise.all(
      batches.slice(i, i + 2).map(async (idx) => {
        try {
          const r = await chatVisionJSON<{ labels: any[] }>(LABEL_SYSTEM, `${idx.length} frames, numbered 0-${idx.length - 1}.`, idx.map((k) => imgs[k]), 2500);
          for (const x of r.labels ?? []) {
            const k = Number(x?.i);
            if (Number.isInteger(k) && k >= 0 && k < idx.length) out[idx[k]] = normLabel(x);
          }
        } catch (e) {
          lastErr = e as Error;
        }
      }),
    );
  }
  if (lastErr && out.every((x) => !x)) throw lastErr;
  return out;
}

/** JPEG frames (base64) at roughly `every` seconds. Keyframe-only decoding when `fast` (raw footage: fast even for 4K HEVC). */
export function sampleJpegs(file: string, opts: { every: number; long?: number; maxSeconds?: number; fast?: boolean; landscape: boolean }): Promise<{ t: number; b64: string }[]> {
  const long = opts.long ?? 320;
  const scale = opts.landscape ? `scale=${long}:-2` : `scale=-2:${long}`;
  const args = [
    "-v", "error",
    ...(opts.fast ? ["-skip_frame", "nokey"] : []),
    "-t", String(opts.maxSeconds ?? 900),
    "-i", file,
    "-vf", opts.fast ? `${scale},showinfo` : `fps=${1 / opts.every},${scale},showinfo`,
    ...(opts.fast ? ["-fps_mode", "vfr"] : []),
    "-q:v", "6", "-f", "image2pipe", "-vcodec", "mjpeg", "-",
  ];
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, args, { windowsHide: true });
    const chunks: Buffer[] = [];
    const times: number[] = [];
    let errTail = "";
    p.stdout.on("data", (c: Buffer) => chunks.push(c));
    p.stderr.on("data", (d: Buffer) => {
      const s = d.toString();
      for (const m of s.matchAll(/pts_time:\s*([0-9.]+)/g)) times.push(parseFloat(m[1]));
      errTail = (errTail + s).slice(-600);
    });
    p.on("error", reject);
    p.on("close", (code) => {
      if (code !== 0) return reject(new Error(`ffmpeg failed: ${errTail}`));
      const all = Buffer.concat(chunks);
      const frames: Buffer[] = [];
      let start = -1;
      for (let i = 0; i < all.length - 1; i++) {
        if (all[i] === 0xff && all[i + 1] === 0xd8 && start < 0) start = i;
        else if (all[i] === 0xff && all[i + 1] === 0xd9 && start >= 0) {
          frames.push(all.subarray(start, i + 2));
          start = -1;
          i++;
        }
      }
      let res = frames.map((f, k) => ({ t: times[k] ?? k * opts.every, b64: f.toString("base64") }));
      if (opts.fast) {
        // Keep frames at least `every` apart.
        const kept: typeof res = [];
        for (const f of res) if (!kept.length || f.t - kept[kept.length - 1].t >= opts.every * 0.8) kept.push(f);
        res = kept;
      }
      resolve(res);
    });
  });
}

/** Similarity of two labels, 0..1. */
export function labelSim(a: ShotLabel, b: ShotLabel): number {
  const ia = SHOTS.indexOf(a.shot);
  const ib = SHOTS.indexOf(b.shot);
  const shot = 1 - Math.abs(ia - ib) / 3;
  const near = (x: string, y: string) =>
    x === y ? 1 : [["car", "wheel", "engine"], ["interior", "driver"], ["person", "face", "hands", "driver"], ["road", "city"], ["nature", "sky", "water"]].some((g) => g.includes(x) && g.includes(y)) ? 0.4 : 0;
  const subject = near(a.subject, b.subject);
  const view = a.view === b.view ? 1 : a.view === "none" || b.view === "none" ? 0.3 : a.view.includes("side") && b.view.includes("side") ? 0.6 : 0;
  const action = a.action === b.action ? 1 : 0;
  const ta = new Set(a.tags);
  const tagHits = b.tags.filter((t) => ta.has(t)).length;
  const tags = Math.min(1, tagHits / 2);
  return 0.35 * subject + 0.3 * shot + 0.15 * view + 0.1 * action + 0.1 * tags;
}

/** The label nearest to a moment in a clip. */
export function labelAt(m: MediaAsset, s: number, len: number): ShotLabel | undefined {
  if (!m.labels?.length) return undefined;
  const mid = s + len / 2;
  let best = m.labels[0];
  for (const l of m.labels) if (Math.abs(l.t - mid) < Math.abs(best.t - mid)) best = l;
  return Math.abs(best.t - mid) < Math.max(2.5, len) ? best.label : undefined;
}

// ---------------------------------------------------------------------------
// Prepare a footage pool (only what's missing is computed; results are cached on the media)
// ---------------------------------------------------------------------------

export interface FootageUpdates {
  updates: Map<string, Partial<MediaAsset>>;
  warnings: string[];
}

export async function prepareFootage(pool: MediaAsset[], opts: { labels: boolean; onStep?: (s: string) => void }): Promise<FootageUpdates> {
  const updates = new Map<string, Partial<MediaAsset>>();
  const warnings: string[] = [];
  const set = (id: string, patch: Partial<MediaAsset>) => updates.set(id, { ...(updates.get(id) ?? {}), ...patch });

  for (const m of pool) {
    if (m.kind !== "video" || (m.motion && m.quality)) continue;
    opts.onStep?.(`Checking ${m.name}`);
    try {
      const r = await analyseClip(m);
      set(m.id, { motion: r.motion, quality: r.quality });
    } catch {
      /* still usable without */
    }
  }

  if (opts.labels) {
    const todo = pool.filter((m) => (m.kind === "video" || m.kind === "image") && !m.labels);
    if (todo.length && !llmConfigured().ok) {
      warnings.push("Shots were matched by movement only — add an AI key (Gemini or Claude) to also match them by what they show.");
    } else if (todo.length) {
      opts.onStep?.("Looking at your clips");
      const totalDur = todo.reduce((s, m) => s + (m.kind === "video" ? m.duration : 0), 0);
      const every = Math.max(1, totalDur / 110); // ~110 frames at most across the pool
      const frames: { id: string; t: number; b64: string }[] = [];
      for (const m of todo) {
        const landscape = (m.width ?? 1920) >= (m.height ?? 1080);
        try {
          if (m.kind === "image") {
            const [f] = await sampleJpegs(mediaPath(m.file), { every: 1, landscape, maxSeconds: 1 });
            if (f) frames.push({ id: m.id, t: 0, b64: f.b64 });
            continue;
          }
          let fr = await sampleJpegs(mediaPath(m.file), { every, landscape, fast: true });
          // Few keyframes (long GOP) → fall back to timed sampling for this clip.
          if (fr.length < Math.max(2, Math.floor(m.duration / every) * 0.6)) fr = await sampleJpegs(mediaPath(m.file), { every, landscape });
          if (!fr.length) fr = await sampleJpegs(mediaPath(m.file), { every: Math.max(0.5, m.duration / 3), landscape });
          for (const f of fr) frames.push({ id: m.id, ...f });
        } catch {
          /* skip this clip */
        }
      }
      try {
        const labels = await labelImages(frames.map((f) => f.b64));
        const byId = new Map<string, { t: number; label: ShotLabel }[]>();
        frames.forEach((f, i) => {
          const l = labels[i];
          if (!l) return;
          if (!byId.has(f.id)) byId.set(f.id, []);
          byId.get(f.id)!.push({ t: r3(f.t), label: l });
        });
        for (const [id, ls] of byId) set(id, { labels: ls });
        const missed = todo.filter((m) => !byId.has(m.id)).length;
        if (missed) warnings.push(`${missed} clip${missed === 1 ? "" : "s"} couldn't be looked at by the AI and were matched by movement only.`);
      } catch (e) {
        warnings.push(`The AI couldn't look at your clips right now (${(e as Error).message.slice(0, 80)}), so shots were matched by movement only. Try again in a minute.`);
      }
    }
  }
  return { updates, warnings };
}

export function applyFootageUpdates(media: MediaAsset[], u: FootageUpdates["updates"]) {
  for (const m of media) {
    const patch = u.get(m.id);
    if (patch) Object.assign(m, patch);
  }
}
