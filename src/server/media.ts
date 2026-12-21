import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { MediaAsset, Project } from "../lib/types";
import { detectSilences, makeProxy, makeThumbs, makeWaveform, needsProxy, probe, rmQuiet } from "./ffmpeg";
import { transcribeFile } from "./transcribe";
import { analyseBeats } from "./analysis";
import { mediaPath, newId } from "./store";

const ALLOWED = /\.(mp4|mov|m4v|webm|mkv|avi|mts|m2ts|3gp|mp3|wav|m4a|aac|ogg|opus|flac|png|jpe?g|webp|gif)$/i;

export async function ingestUpload(body: ReadableStream<Uint8Array>, originalName: string): Promise<MediaAsset> {
  const name = path.basename(originalName || "upload").replace(/[^\w.\- ()]/g, "_").slice(-120) || "upload";
  if (!ALLOWED.test(name)) throw new Error("Unsupported file type");
  const id = newId();
  const ext = path.extname(name).toLowerCase();
  const raw = `${id}${ext}`;
  await pipeline(Readable.fromWeb(body as any), fs.createWriteStream(mediaPath(raw)));

  const info = await probe(mediaPath(raw));
  let file = raw;
  if (info.kind === "video" && needsProxy(info, ext)) {
    file = `${id}.mp4`;
    if (file === raw) file = `${id}-h264.mp4`;
    await makeProxy(mediaPath(raw), mediaPath(file));
    await rmQuiet(mediaPath(raw));
  } else if (info.kind === "audio" && ![".mp3", ".wav", ".m4a", ".aac", ".ogg", ".opus"].includes(ext)) {
    // e.g. FLAC → keep, Chrome plays FLAC too.
  }

  const asset: MediaAsset = {
    id,
    name,
    kind: info.kind,
    file,
    duration: info.duration,
    width: info.width,
    height: info.height,
    hasAudio: info.hasAudio,
  };
  if (info.kind === "video") asset.thumbs = await makeThumbs(mediaPath(file), info.duration, `${id}-thumbs.jpg`);
  if (info.hasAudio) asset.waveform = await makeWaveform(mediaPath(file), `${id}-wave.png`);
  if (info.kind === "audio") {
    // Songs get beat markers right away (≈1 s for a 3-minute track).
    asset.beats = await analyseBeats(mediaPath(file)).catch(() => undefined);
  }
  if (info.hasAudio && info.kind === "video") {
    asset.silences = await detectSilences(mediaPath(file), 0.25).catch(() => []);
  }
  return asset;
}

/** Makes sure every video in use has silences + (if possible) a transcript. */
export async function analyseMedia(p: Project, opts: { transcribe: boolean; language?: string; force?: boolean; onlyMediaId?: string }) {
  const used = new Set(p.clips.map((c) => c.mediaId));
  const errors: string[] = [];
  for (const m of p.media) {
    if (opts.onlyMediaId ? m.id !== opts.onlyMediaId : !used.has(m.id)) continue;
    if (!m.hasAudio || m.kind === "image") continue;
    if (!m.silences && m.kind === "video") m.silences = await detectSilences(mediaPath(m.file), 0.25).catch(() => []);
    if (opts.transcribe && (opts.force || !m.transcript)) {
      try {
        m.transcript = await transcribeFile(mediaPath(m.file), m.duration, opts.language || undefined);
      } catch (e) {
        errors.push((e as Error).message);
      }
    }
  }
  return errors;
}
