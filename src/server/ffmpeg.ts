import { spawn } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import fsp from "node:fs/promises";
import ffmpegStatic from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";
import { DIRS, mediaPath } from "./store";
import type { MediaKind } from "../lib/types";

// ffmpeg-static downloads its binary in an npm install script. If npm blocked that
// script, fall back to an ffmpeg on PATH (install hint in the README).
const staticPath = ffmpegStatic as unknown as string | null;
export const FFMPEG = process.env.FFMPEG_PATH || (staticPath && fs.existsSync(staticPath) ? staticPath : "ffmpeg");
export const FFPROBE = process.env.FFPROBE_PATH || ffprobeStatic?.path || "ffprobe";

export function run(bin: string, args: string[], opts: { onStderr?: (s: string) => void } = {}): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { windowsHide: true });
    let stdout = "";
    let stderr = "";
    p.stdout.on("data", (d) => (stdout += d));
    p.stderr.on("data", (d) => {
      const s = d.toString();
      stderr += s;
      if (stderr.length > 2_000_000) stderr = stderr.slice(-1_000_000);
      opts.onStderr?.(s);
    });
    p.on("error", (e: NodeJS.ErrnoException) =>
      reject(
        e.code === "ENOENT"
          ? new Error(`${path.basename(bin)} not found. Run "npm install-scripts approve ffmpeg-static" then "npm rebuild ffmpeg-static" in the keypro folder, or set FFMPEG_PATH in .env.local.`)
          : e,
      ),
    );
    p.on("close", (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${path.basename(bin)} exited ${code}: ${stderr.slice(-800)}`));
    });
  });
}

export interface ProbeResult {
  kind: MediaKind;
  duration: number;
  width?: number;
  height?: number;
  hasAudio: boolean;
  videoCodec?: string;
  pixFmt?: string;
  rotation: number;
}

const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"]);

export async function probe(file: string): Promise<ProbeResult> {
  const { stdout } = await run(FFPROBE, ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", file]);
  const j = JSON.parse(stdout);
  const streams: any[] = j.streams ?? [];
  const v = streams.find((s) => s.codec_type === "video" && s.disposition?.attached_pic !== 1);
  const a = streams.find((s) => s.codec_type === "audio");
  const duration = Number(j.format?.duration ?? v?.duration ?? a?.duration ?? 0) || 0;
  const isImage = IMAGE_EXT.has(path.extname(file).toLowerCase()) || (v && duration < 0.05 && !a);
  let rotation = 0;
  const sd = v?.side_data_list?.find((x: any) => x.rotation !== undefined);
  if (sd) rotation = Number(sd.rotation) || 0;
  else if (v?.tags?.rotate) rotation = Number(v.tags.rotate) || 0;
  let width = v?.width;
  let height = v?.height;
  if (Math.abs(rotation) % 180 === 90) [width, height] = [height, width];
  return {
    kind: isImage ? "image" : v ? "video" : "audio",
    duration: isImage ? 5 : duration,
    width,
    height,
    hasAudio: !!a,
    videoCodec: v?.codec_name,
    pixFmt: v?.pix_fmt,
    rotation,
  };
}

/** Browsers can't play HEVC/ProRes/etc reliably — make an H.264 proxy for those. */
export function needsProxy(p: ProbeResult, ext: string): boolean {
  if (p.kind !== "video") return false;
  const okCodec = ["h264", "vp8", "vp9", "av1"].includes(p.videoCodec ?? "");
  const okPix = !p.pixFmt || ["yuv420p", "yuvj420p"].includes(p.pixFmt);
  const okContainer = [".mp4", ".webm", ".mov", ".m4v"].includes(ext.toLowerCase());
  return !(okCodec && okPix && okContainer);
}

export async function makeProxy(input: string, output: string) {
  await run(FFMPEG, [
    "-y", "-i", input,
    "-map", "0:v:0", "-map", "0:a:0?",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "192k",
    "-movflags", "+faststart",
    output,
  ]);
}

/** A horizontal strip of 10 thumbnails for the timeline. */
export async function makeThumbs(input: string, duration: number, outName: string): Promise<string | undefined> {
  try {
    const n = 10;
    const rate = n / Math.max(duration, 0.5);
    await run(FFMPEG, [
      "-y", "-i", input,
      "-vf", `fps=${rate.toFixed(5)},scale=-2:90,tile=${n}x1`,
      "-frames:v", "1", "-q:v", "5",
      mediaPath(outName),
    ]);
    return outName;
  } catch {
    return undefined;
  }
}

export async function makeWaveform(input: string, outName: string): Promise<string | undefined> {
  try {
    await run(FFMPEG, [
      "-y", "-i", input,
      "-filter_complex", "aformat=channel_layouts=mono,compand,showwavespic=s=1600x80:colors=#7dd3fc",
      "-frames:v", "1",
      mediaPath(outName),
    ]);
    return outName;
  } catch {
    return undefined;
  }
}

/** Silent ranges (source seconds) via ffmpeg silencedetect. */
export async function detectSilences(input: string, minSilence = 0.35, noiseDb = -35): Promise<[number, number][]> {
  const { stderr } = await run(FFMPEG, [
    "-hide_banner", "-i", input, "-vn",
    "-af", `silencedetect=noise=${noiseDb}dB:d=${minSilence}`,
    "-f", "null", "-",
  ]);
  const out: [number, number][] = [];
  let start: number | null = null;
  for (const line of stderr.split(/\r?\n/)) {
    const s = line.match(/silence_start:\s*(-?[\d.]+)/);
    const e = line.match(/silence_end:\s*([\d.]+)/);
    if (s) start = Math.max(0, Number(s[1]));
    if (e && start !== null) {
      out.push([start, Number(e[1])]);
      start = null;
    }
  }
  if (start !== null) out.push([start, Number.MAX_SAFE_INTEGER]);
  return out;
}

/** 16 kHz mono MP3 — small enough for transcription APIs (≈ 0.5 MB/min). */
export async function extractSpeechAudio(input: string): Promise<string> {
  const out = path.join(DIRS.tmp, `${path.basename(input)}.${Date.now()}.mp3`);
  await run(FFMPEG, ["-y", "-i", input, "-vn", "-ac", "1", "-ar", "16000", "-b:a", "48k", out]);
  return out;
}

export async function cutAudio(input: string, start: number, dur: number): Promise<string> {
  const out = path.join(DIRS.tmp, `${path.basename(input)}.${start.toFixed(0)}.${Date.now()}.mp3`);
  await run(FFMPEG, ["-y", "-ss", String(start), "-t", String(dur), "-i", input, "-c", "copy", out]);
  return out;
}

export async function rmQuiet(f: string) {
  await fsp.rm(f, { force: true }).catch(() => {});
}

/** Low-passed copy of a song for the "muffled during slow-mo" effect. Returns the new file name. */
export async function makeMuffled(file: string): Promise<string> {
  const out = `${path.basename(file).replace(/\.[^.]+$/, "")}-muffled.mp3`;
  try {
    await fsp.access(mediaPath(out));
    return out;
  } catch {
    /* create */
  }
  await run(FFMPEG, ["-y", "-i", mediaPath(file), "-vn", "-af", "lowpass=f=450,lowpass=f=450,volume=1.6", "-b:a", "192k", mediaPath(out)]);
  return out;
}
