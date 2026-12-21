// Shot-boundary detection with TransNet V2 (MIT, https://github.com/soCzech/TransNetV2),
// run locally through onnxruntime-node. Model file: models/transnetv2.onnx (48×27 RGB, windows of 100 frames).
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { FFMPEG } from "./ffmpeg";

const MODEL = path.join(/*turbopackIgnore: true*/ process.cwd(), "models", "transnetv2.onnx");
const W = 48;
const H = 27;
const FRAME = W * H * 3;

let session: Promise<any> | null = null;
async function getSession() {
  if (!fs.existsSync(MODEL)) return null;
  if (!session) {
    session = (async () => {
      const ort = await import("onnxruntime-node");
      return ort.InferenceSession.create(MODEL, { intraOpNumThreads: Math.max(1, Math.min(8, (await import("node:os")).cpus().length - 1)) });
    })().catch(() => null);
  }
  return session;
}

function decode48(file: string, fps: number, maxSeconds: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, ["-v", "error", "-t", String(maxSeconds), "-i", file, "-vf", `fps=${fps},scale=${W}:${H}:flags=bilinear,format=rgb24`, "-f", "rawvideo", "-"], {
      windowsHide: true,
    });
    const chunks: Buffer[] = [];
    p.stdout.on("data", (d: Buffer) => chunks.push(d));
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error("decode failed"))));
  });
}

export interface ShotScores {
  /** Probability that frame i is the LAST frame of a shot (so a cut starts at i+1). */
  single: Float32Array;
  /** Probability that frame i is inside a gradual transition. */
  many: Float32Array;
}

/** Returns per-frame scores, or null when the model isn't available. */
export async function transnetScores(file: string, fps: number, maxSeconds: number): Promise<ShotScores | null> {
  const s = await getSession();
  if (!s) return null;
  const ort = await import("onnxruntime-node");
  const raw = await decode48(file, fps, maxSeconds);
  const n = Math.floor(raw.length / FRAME);
  if (n < 2) return null;
  const pad = 25;
  const padded = n + 2 * pad;
  const total = padded + ((50 - (padded % 50)) % 50);
  const frameAt = (i: number) => {
    const k = Math.min(n - 1, Math.max(0, i - pad));
    return raw.subarray(k * FRAME, (k + 1) * FRAME);
  };
  const single = new Float32Array(n);
  const many = new Float32Array(n);
  const [outSingle, outMany] = s.outputNames as string[];
  for (let st = 0; st + 100 <= total; st += 50) {
    const buf = new Float32Array(100 * FRAME);
    for (let j = 0; j < 100; j++) {
      const fr = frameAt(st + j);
      for (let q = 0; q < FRAME; q++) buf[j * FRAME + q] = fr[q];
    }
    const out = await s.run({ [s.inputNames[0]]: new ort.Tensor("float32", buf, [1, 100, H, W, 3]) });
    const a = out[outSingle].data as Float32Array;
    const b = out[outMany].data as Float32Array;
    for (let j = 25; j < 75; j++) {
      const idx = st + j - pad;
      if (idx >= 0 && idx < n) {
        single[idx] = a[j];
        many[idx] = b[j];
      }
    }
  }
  return { single, many };
}
