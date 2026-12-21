import fsp from "node:fs/promises";
import path from "node:path";
import type { Transcript, Word } from "../lib/types";
import { cutAudio, extractSpeechAudio, rmQuiet } from "./ffmpeg";

export function transcribeConfigured(): { ok: boolean; provider: string; hint?: string } {
  const provider = (process.env.TRANSCRIBE_PROVIDER || "openai").toLowerCase();
  if (provider === "elevenlabs") {
    return process.env.ELEVENLABS_API_KEY
      ? { ok: true, provider }
      : { ok: false, provider, hint: "Set ELEVENLABS_API_KEY in .env.local" };
  }
  return process.env.TRANSCRIBE_API_KEY
    ? { ok: true, provider: "openai" }
    : { ok: false, provider: "openai", hint: "Set TRANSCRIBE_API_KEY in .env.local (a free Groq key works)" };
}

const CHUNK = 20 * 60; // seconds per request (keeps uploads < 25 MB)

export async function transcribeFile(input: string, duration: number, language?: string): Promise<Transcript> {
  const cfg = transcribeConfigured();
  if (!cfg.ok) throw new Error(`Transcription is not configured. ${cfg.hint}`);
  const audio = await extractSpeechAudio(input);
  try {
    const words: Word[] = [];
    let detected: string | undefined;
    for (let off = 0; off < Math.max(duration, 0.1); off += CHUNK) {
      const piece = duration > CHUNK ? await cutAudio(audio, off, CHUNK) : audio;
      try {
        const r = cfg.provider === "elevenlabs" ? await elevenlabs(piece, language) : await openaiCompatible(piece, language);
        detected ??= r.language;
        for (const w of r.words) words.push({ text: w.text, start: w.start + off, end: w.end + off });
      } finally {
        if (piece !== audio) await rmQuiet(piece);
      }
      if (duration <= CHUNK) break;
    }
    return { language: detected ?? language, provider: cfg.provider, words: cleanWords(words) };
  } finally {
    await rmQuiet(audio);
  }
}

function cleanWords(words: Word[]): Word[] {
  return words
    .map((w) => ({ text: w.text.trim(), start: Math.max(0, w.start), end: Math.max(w.start, w.end) }))
    .filter((w) => w.text.length > 0)
    .sort((a, b) => a.start - b.start);
}

async function fileBlob(file: string) {
  const buf = await fsp.readFile(file);
  return new Blob([buf], { type: "audio/mpeg" });
}

async function openaiCompatible(file: string, language?: string): Promise<{ language?: string; words: Word[] }> {
  const base = (process.env.TRANSCRIBE_BASE_URL || "https://api.groq.com/openai/v1").replace(/\/$/, "");
  const fd = new FormData();
  fd.append("file", await fileBlob(file), path.basename(file));
  fd.append("model", process.env.TRANSCRIBE_MODEL || "whisper-large-v3-turbo");
  fd.append("response_format", "verbose_json");
  fd.append("timestamp_granularities[]", "word");
  fd.append("timestamp_granularities[]", "segment");
  if (language) fd.append("language", language);
  const res = await fetch(`${base}/audio/transcriptions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.TRANSCRIBE_API_KEY}` },
    body: fd,
  });
  if (!res.ok) throw new Error(`Transcription failed (${res.status}): ${(await res.text()).slice(0, 400)}`);
  const j: any = await res.json();
  let words: Word[] = (j.words ?? []).map((w: any) => ({ text: String(w.word ?? w.text ?? ""), start: Number(w.start), end: Number(w.end) }));
  // Some providers only return segments — spread their words evenly.
  if (!words.length && Array.isArray(j.segments)) {
    for (const s of j.segments) {
      const parts = String(s.text).trim().split(/\s+/).filter(Boolean);
      const step = (s.end - s.start) / Math.max(parts.length, 1);
      parts.forEach((t, i) => words.push({ text: t, start: s.start + i * step, end: s.start + (i + 1) * step }));
    }
  }
  // Whisper returns words without punctuation; re-attach it from the full text.
  if (typeof j.text === "string") words = reattachPunctuation(words, j.text);
  return { language: j.language, words };
}

async function elevenlabs(file: string, language?: string): Promise<{ language?: string; words: Word[] }> {
  const fd = new FormData();
  fd.append("file", await fileBlob(file), path.basename(file));
  fd.append("model_id", process.env.ELEVENLABS_STT_MODEL || "scribe_v1");
  fd.append("timestamps_granularity", "word");
  fd.append("tag_audio_events", "false");
  if (language) fd.append("language_code", language);
  const res = await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
    method: "POST",
    headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY! },
    body: fd,
  });
  if (!res.ok) throw new Error(`ElevenLabs transcription failed (${res.status}): ${(await res.text()).slice(0, 400)}`);
  const j: any = await res.json();
  const words: Word[] = (j.words ?? [])
    .filter((w: any) => (w.type ?? "word") === "word")
    .map((w: any) => ({ text: String(w.text), start: Number(w.start), end: Number(w.end) }));
  return { language: j.language_code, words };
}

/** Matches each bare word against the punctuated transcript text and copies trailing punctuation. */
function reattachPunctuation(words: Word[], text: string): Word[] {
  const tokens = text.trim().split(/\s+/);
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}']/gu, "");
  let ti = 0;
  return words.map((w) => {
    const target = norm(w.text);
    for (let k = ti; k < Math.min(tokens.length, ti + 4); k++) {
      if (norm(tokens[k]) === target) {
        ti = k + 1;
        return { ...w, text: tokens[k].replace(/^[^\p{L}\p{N}']+/u, "") || w.text };
      }
    }
    return w;
  });
}
