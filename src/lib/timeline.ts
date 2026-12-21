// Pure timeline math shared by the editor, the server and the composition.
import type { Clip, MediaAsset, Project, Word, WordMeta } from "./types";

export const clipDuration = (c: Clip) => Math.max(0, (c.out - c.in) / (c.speed || 1));

export interface PlacedClip {
  clip: Clip;
  media: MediaAsset | undefined;
  start: number; // timeline seconds
  end: number;
  index: number;
}

export function layoutClips(p: Project): PlacedClip[] {
  const byId = new Map(p.media.map((m) => [m.id, m]));
  let t = 0;
  return p.clips.map((clip, index) => {
    const d = clipDuration(clip);
    const placed = { clip, media: byId.get(clip.mediaId), start: t, end: t + d, index };
    t += d;
    return placed;
  });
}

export function projectDuration(p: Project): number {
  const clipsEnd = p.clips.reduce((s, c) => s + clipDuration(c), 0);
  const textEnd = p.texts.reduce((m, t) => Math.max(m, t.end), 0);
  // Music never extends the video — it gets cut at the last clip/text.
  return Math.max(1, clipsEnd, textEnd);
}

/** Timeline time → source time inside a placed clip. */
export const toSource = (pc: PlacedClip, t: number) => pc.clip.in + (t - pc.start) * pc.clip.speed;
/** Source time inside a placed clip → timeline time. */
export const toTimeline = (pc: PlacedClip, s: number) => pc.start + (s - pc.clip.in) / pc.clip.speed;

export function clipAt(p: Project, t: number): PlacedClip | undefined {
  const placed = layoutClips(p);
  return placed.find((pc) => t >= pc.start && t < pc.end) ?? placed[placed.length - 1];
}

export interface TimelineWord {
  key: string; // `${mediaId}:${index}`
  text: string;
  start: number; // timeline seconds
  end: number;
  meta: WordMeta;
  clipId: string;
}

/** All transcribed words that are visible on the timeline, after cuts and speed changes. */
export function timelineWords(p: Project): TimelineWord[] {
  const out: TimelineWord[] = [];
  for (const pc of layoutClips(p)) {
    const words = pc.media?.transcript?.words;
    if (!words || pc.clip.muted) continue;
    words.forEach((w, i) => {
      const mid = (w.start + w.end) / 2;
      if (mid < pc.clip.in || mid >= pc.clip.out) return;
      const key = `${pc.clip.mediaId}:${i}`;
      const meta = p.wordMeta[key] ?? {};
      if (meta.hidden) return;
      const s = toTimeline(pc, Math.max(w.start, pc.clip.in));
      const e = toTimeline(pc, Math.min(w.end, pc.clip.out));
      out.push({ key, text: meta.text ?? w.text, start: s, end: Math.max(e, s + 0.05), meta, clipId: pc.clip.id });
    });
  }
  return out;
}

export interface CaptionPage {
  start: number;
  end: number;
  words: TimelineWord[];
}

/** Groups words into short "pages" the way viral captions do. */
export function captionPages(words: TimelineWord[], perPage: number): CaptionPage[] {
  const pages: CaptionPage[] = [];
  let cur: TimelineWord[] = [];
  const flush = () => {
    if (!cur.length) return;
    pages.push({ start: cur[0].start, end: cur[cur.length - 1].end, words: cur });
    cur = [];
  };
  words.forEach((w, i) => {
    const prev = words[i - 1];
    if (prev && w.start - prev.end > 0.6) flush();
    cur.push(w);
    const sentenceEnd = /[.!?…]$/.test(w.text.trim());
    if (cur.length >= Math.max(1, perPage) || sentenceEnd || w.meta.emphasis) flush();
  });
  flush();
  // Hold each page until the next one starts (no flicker in tiny gaps).
  for (let i = 0; i < pages.length - 1; i++) {
    const gap = pages[i + 1].start - pages[i].end;
    if (gap > 0 && gap < 0.5) pages[i].end = pages[i + 1].start;
  }
  return pages;
}

/** Speech intervals on the timeline, used to duck music under voice. */
export function speechIntervals(p: Project, pad = 0.15): [number, number][] {
  const ws = timelineWords(p);
  const out: [number, number][] = [];
  for (const w of ws) {
    const s = w.start - pad;
    const e = w.end + pad;
    const last = out[out.length - 1];
    if (last && s <= last[1] + 0.3) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

// ---------- Range helpers (used for silence / filler removal) ----------

export type Range = [number, number];

export function mergeRanges(ranges: Range[]): Range[] {
  const sorted = ranges.filter((r) => r[1] > r[0]).sort((a, b) => a[0] - b[0]);
  const out: Range[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}

/** Subtract `remove` ranges from [start, end] → list of kept ranges. */
export function subtractRanges(start: number, end: number, remove: Range[], minKeep = 0.08): Range[] {
  const keep: Range[] = [];
  let cursor = start;
  for (const [a, b] of mergeRanges(remove)) {
    if (b <= cursor || a >= end) continue;
    if (a > cursor) keep.push([cursor, Math.min(a, end)]);
    cursor = Math.max(cursor, b);
    if (cursor >= end) break;
  }
  if (cursor < end) keep.push([cursor, end]);
  return keep.filter(([a, b]) => b - a >= minKeep);
}

export const FILLER_WORDS = new Set([
  "um", "umm", "uh", "uhh", "uhm", "erm", "er", "ah", "ahh", "hmm", "mm", "mhm",
  "like,", "you know", "basically,", "actually,", "so,",
]);

export const normWord = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}']/gu, "");

export function isFiller(w: Word): boolean {
  const n = normWord(w.text);
  return ["um", "umm", "uh", "uhh", "uhm", "erm", "er", "ah", "ahh", "hmm", "mm", "mhm"].includes(n);
}

export const fmtTime = (s: number, withFrames = false, fps = 30) => {
  if (!isFinite(s)) s = 0;
  const neg = s < 0;
  s = Math.abs(s);
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  const base = `${neg ? "-" : ""}${m}:${String(sec).padStart(2, "0")}`;
  if (!withFrames) return base;
  const f = Math.floor((s - Math.floor(s)) * fps);
  return `${base}.${String(f).padStart(2, "0")}`;
};
