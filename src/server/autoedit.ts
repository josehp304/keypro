import type { Clip, ClipSuggestion, Project, TextOverlay, TrendTemplate, Word, WordMeta, Zoom } from "../lib/types";
import { isFiller, layoutClips, mergeRanges, normWord, subtractRanges, timelineWords, type Range, type TimelineWord } from "../lib/timeline";
import { newText } from "../lib/defaults";
import { chatJSON } from "./llm";
import { newId } from "./store";

// ---------------------------------------------------------------------------
// AI plan
// ---------------------------------------------------------------------------

export interface EditPlan {
  hook?: string;
  title?: string;
  /** Inclusive index ranges into the word list that should be cut. */
  cuts: [number, number][];
  emphasis: number[];
  emojis: { i: number; emoji: string }[];
}

const EDITOR_SYSTEM = `You are a senior short-form video editor (Reels, Shorts, TikTok) who knows what is trending and what keeps retention high.
You receive a transcript as numbered words. Decide how to edit it.
Return ONLY JSON with this shape:
{"hook": string (max 8 words, scroll-stopping on-screen hook in the speaker's language), "title": string (post title), "cuts": [[firstWordIndex, lastWordIndex], ...] (inclusive ranges of words to REMOVE: false starts, repeated takes, filler, rambling, dead ends), "emphasis": [wordIndex, ...] (the 1 most important word every ~3-5 seconds: numbers, results, strong claims), "emojis": [{"i": wordIndex, "emoji": "🔥"}, ...] (sparingly, only where it adds meaning)}
Rules: never cut words that make the remaining sentence ungrammatical; when the speaker repeats a sentence keep the LAST (best) take; keep the story/argument complete; do not cut more than 40% unless asked.`;

export async function planEdit(words: TimelineWord[], template: TrendTemplate, extra = ""): Promise<EditPlan> {
  const list = words.slice(0, 6000).map((w, i) => {
    const gap = i > 0 ? w.start - words[i - 1].end : 0;
    return `${gap > 0.7 ? `[pause ${gap.toFixed(1)}s] ` : ""}${i}:${w.text}`;
  });
  const user = `Template: ${template.name} — ${template.description}
Editing guidance: ${template.aiInstructions}
${extra ? `Creator's request: ${extra}\n` : ""}Total speech: ${(words.at(-1)?.end ?? 0).toFixed(1)}s, ${words.length} words.

Transcript:
${list.join(" ")}`;
  const plan = await chatJSON<Partial<EditPlan>>(EDITOR_SYSTEM, user, 6000);
  const n = words.length;
  const okI = (i: unknown) => Number.isInteger(i) && (i as number) >= 0 && (i as number) < n;
  return {
    hook: typeof plan.hook === "string" ? plan.hook : undefined,
    title: typeof plan.title === "string" ? plan.title : undefined,
    cuts: (plan.cuts ?? []).filter((c) => Array.isArray(c) && okI(c[0]) && okI(c[1]) && c[1] >= c[0]) as [number, number][],
    emphasis: (plan.emphasis ?? []).filter(okI),
    emojis: (plan.emojis ?? []).filter((e) => e && okI(e.i) && typeof e.emoji === "string"),
  };
}

// ---------------------------------------------------------------------------
// Heuristic plan (no API key needed)
// ---------------------------------------------------------------------------

const EMOJI_MAP: [RegExp, string][] = [
  [/^(money|cash|rich|paid|salary|income|profit|\$|₹|rupees?|dollars?)/, "💰"],
  [/^(fire|hot|insane|crazy|viral)/, "🔥"],
  [/^(love|heart)/, "❤️"],
  [/^(time|minutes?|hours?|seconds?|fast|quick)/, "⏱️"],
  [/^(idea|think|brain|smart|learn)/, "🧠"],
  [/^(win|won|success|best|top|number)/, "🏆"],
  [/^(mistake|wrong|never|stop|fail)/, "❌"],
  [/^(secret|hidden)/, "🤫"],
  [/^(growth|grow|increase|more)/, "📈"],
  [/^(phone|app|code|ai|computer)/, "💻"],
  [/^(food|eat|chai|tea|coffee)/, "☕"],
  [/^(car|drive|bike)/, "🚗"],
];

export function heuristicPlan(words: TimelineWord[]): EditPlan {
  const emphasis: number[] = [];
  const emojis: { i: number; emoji: string }[] = [];
  let lastEmph = -10;
  words.forEach((w, i) => {
    const n = normWord(w.text);
    const strong = /\d/.test(w.text) || /!$/.test(w.text) || n.length >= 8 || (w.text.length > 2 && w.text === w.text.toUpperCase() && /\p{Lu}/u.test(w.text));
    if (strong && w.start - lastEmph > 2.5) {
      emphasis.push(i);
      lastEmph = w.start;
      const e = EMOJI_MAP.find(([re]) => re.test(n));
      if (e) emojis.push({ i, emoji: e[1] });
    }
  });
  // Hook: first sentence, trimmed.
  const first: string[] = [];
  for (const w of words) {
    if (isFiller(w)) continue;
    first.push(w.text);
    if (/[.!?]$/.test(w.text) || first.length >= 7) break;
  }
  let hook = first.join(" ").replace(/[.,]$/, "");
  if (first.length >= 7) hook += "…";
  return { hook: words.length ? hook : undefined, cuts: [], emphasis, emojis };
}

// ---------------------------------------------------------------------------
// Apply a template (+ plan) to a project
// ---------------------------------------------------------------------------

export interface CutOptions {
  removeSilences: boolean;
  minSilence: number;
  padding: number;
  removeFillers: boolean;
}

/**
 * Removes silences / fillers / AI-chosen word ranges from every video clip.
 * Returns new clips (other clip settings are preserved, zooms are kept when
 * they fall inside the kept range). `transition` is used at the new cut points.
 */
export function cutClips(p: Project, pacing: CutOptions, plan: EditPlan | null, transition?: Clip["transition"]): Clip[] {
  const words = timelineWords(p);
  const mediaById = new Map(p.media.map((m) => [m.id, m]));
  const remove = new Map<string, Range[]>();
  const add = (mediaId: string, r: Range) => {
    if (!remove.has(mediaId)) remove.set(mediaId, []);
    remove.get(mediaId)!.push(r);
  };
  const srcWord = (key: string): { mediaId: string; idx: number; w: Word; list: Word[] } | null => {
    const [mediaId, idxS] = key.split(":");
    const list = mediaById.get(mediaId)?.transcript?.words;
    const idx = Number(idxS);
    return list && list[idx] ? { mediaId, idx, w: list[idx], list } : null;
  };
  /** A word range, widened to the middle of the neighbouring gaps. */
  const wordSpan = (list: Word[], a: number, b: number): Range => {
    const prevEnd = a > 0 ? list[a - 1].end : list[a].start - 0.15;
    const nextStart = b < list.length - 1 ? list[b + 1].start : list[b].end + 0.15;
    return [(prevEnd + list[a].start) / 2, (list[b].end + nextStart) / 2];
  };

  for (const m of p.media) {
    const list = m.transcript?.words;
    if (pacing.removeSilences) {
      for (const [a, b] of m.silences ?? []) {
        if (b - a >= pacing.minSilence) add(m.id, [a + pacing.padding, b - pacing.padding]);
      }
      if (list?.length) {
        // Gaps between words (works even when there's background music).
        for (let i = 1; i < list.length; i++) {
          const gap = list[i].start - list[i - 1].end;
          if (gap >= pacing.minSilence) add(m.id, [list[i - 1].end + pacing.padding, list[i].start - pacing.padding]);
        }
        if (list[0].start > pacing.minSilence) add(m.id, [0, list[0].start - pacing.padding]);
        const last = list[list.length - 1];
        if (m.duration - last.end > pacing.minSilence) add(m.id, [last.end + pacing.padding * 3, m.duration + 1]);
      }
    }
    if (pacing.removeFillers && list) {
      list.forEach((w, i) => {
        if (isFiller(w)) add(m.id, wordSpan(list, i, i));
      });
    }
  }
  if (plan) {
    for (const [a, b] of plan.cuts) {
      const wa = words[a] && srcWord(words[a].key);
      const wb = words[b] && srcWord(words[b].key);
      if (!wa || !wb) continue;
      if (wa.mediaId !== wb.mediaId) {
        for (let i = a; i <= b; i++) {
          const s = srcWord(words[i].key);
          if (s) add(s.mediaId, wordSpan(s.list, s.idx, s.idx));
        }
      } else add(wa.mediaId, wordSpan(wa.list, wa.idx, wb.idx));
    }
  }

  const clips: Clip[] = [];
  for (const c of p.clips) {
    const m = mediaById.get(c.mediaId);
    // Muted clips (e.g. music edits) aren't cut by their own audio.
    if (!m || m.kind !== "video" || c.muted || c.volume === 0) {
      clips.push(c);
      continue;
    }
    const keep = subtractRanges(c.in, c.out, mergeRanges(remove.get(c.mediaId) ?? []), 0.12);
    keep.forEach(([a, b], i) => {
      clips.push({
        ...c,
        id: i === 0 ? c.id : newId(),
        in: a,
        out: b,
        zooms: c.zooms.filter((z) => z.at >= a && z.at < b).map((z) => ({ ...z, dur: Math.min(z.dur, b - z.at) })),
        transition: i === 0 ? c.transition : transition ? { ...transition } : { type: "none", dur: 0.2 },
      });
    });
  }
  return clips;
}

export function applyTemplate(p: Project, t: TrendTemplate, plan: EditPlan | null, opts: { aiHook?: boolean } = {}): Project {
  const words = timelineWords(p);
  const mediaById = new Map(p.media.map((m) => [m.id, m]));
  const cutTransition = t.transition.type === "fade" ? { type: "none" as const, dur: 0.2 } : t.transition;
  const clips = cutClips(p, t.pacing, plan, cutTransition).map((c, i) => ({
    ...c,
    grade: { ...t.grade },
    zooms: [] as Zoom[],
    // Original shot changes get the template transition; first clip never does.
    transition: i === 0 ? { type: "none" as const, dur: 0.2 } : p.clips.some((o) => o.id === c.id) ? { ...t.transition } : c.transition,
  }));
  const next: Project = { ...p, clips, templateId: t.id };

  // 3) Word metadata (emphasis / emoji) — keep manual text fixes.
  const wordMeta: Record<string, WordMeta> = {};
  for (const [k, v] of Object.entries(p.wordMeta)) {
    const { emphasis: _e, emoji: _m, ...rest } = v;
    if (Object.keys(rest).length) wordMeta[k] = rest;
  }
  const activePlan = plan ?? heuristicPlan(words);
  for (const i of activePlan.emphasis) {
    const k = words[i]?.key;
    if (k) wordMeta[k] = { ...wordMeta[k], emphasis: true };
  }
  for (const e of activePlan.emojis) {
    const k = words[e.i]?.key;
    if (k) wordMeta[k] = { ...wordMeta[k], emoji: e.emoji };
  }
  next.wordMeta = wordMeta;

  // 4) Captions style.
  const hasWords = words.length > 0;
  next.captions = { ...p.captions, ...t.captions, enabled: hasWords ? true : p.captions.enabled };
  if (p.aspect === "16:9" && (t.captions.y ?? 0) < 0.75) next.captions.y = 0.82;
  if (p.aspect === "16:9" && t.captions.fontSize) next.captions.fontSize = Math.round(t.captions.fontSize * 0.72);

  // 5) Punch-in zooms.
  if (t.zoom.mode === "emphasis") {
    const emphKeys = new Set(Object.entries(wordMeta).filter(([, v]) => v.emphasis).map(([k]) => k));
    for (const c of next.clips) {
      const list = mediaById.get(c.mediaId)?.transcript?.words ?? [];
      list.forEach((w, i) => {
        if (!emphKeys.has(`${c.mediaId}:${i}`)) return;
        if (w.start < c.in || w.start >= c.out) return;
        const dur = Math.min(c.out - w.start, Math.max(0.9, (w.end - w.start) * 3));
        c.zooms.push({ at: w.start, dur, scale: t.zoom.scale });
      });
    }
  } else if (t.zoom.mode === "interval") {
    let tl = 0;
    let n = 0;
    for (const c of next.clips) {
      const d = (c.out - c.in) / c.speed;
      for (let s = Math.ceil(tl / t.zoom.interval) * t.zoom.interval; s < tl + d; s += t.zoom.interval) {
        if (n++ % 2 === 0) {
          const at = c.in + (s - tl) * c.speed;
          const z: Zoom = { at, dur: Math.min(t.zoom.interval * c.speed, c.out - at), scale: t.zoom.scale };
          if (z.dur > 0.2) c.zooms.push(z);
        }
      }
      tl += d;
    }
  }

  // 6) Hook text.
  next.texts = p.texts.filter((x) => x.role !== "hook");
  if (t.hook.enabled && activePlan.hook && (opts.aiHook !== false)) {
    const hook: TextOverlay = newText(newId(), 0, {
      text: activePlan.hook,
      y: 0.18,
      fontSize: 84,
      maxWidth: 0.86,
      ...t.hook.style,
      role: "hook",
    });
    hook.end = Math.min(3, Math.max(1.5, layoutClips(next).at(-1)?.end ?? 3));
    next.texts.unshift(hook);
  }
  return next;
}

// ---------------------------------------------------------------------------
// Viral clip finder (long video → shorts)
// ---------------------------------------------------------------------------

interface Sentence {
  start: number;
  end: number;
  text: string;
}

export function sentences(words: Word[]): Sentence[] {
  const out: Sentence[] = [];
  let cur: Word[] = [];
  const flush = () => {
    if (cur.length) out.push({ start: cur[0].start, end: cur[cur.length - 1].end, text: cur.map((w) => w.text).join(" ") });
    cur = [];
  };
  words.forEach((w, i) => {
    if (cur.length && w.start - words[i - 1].end > 0.9) flush();
    cur.push(w);
    if (/[.!?]$/.test(w.text) || cur.length >= 30) flush();
  });
  flush();
  return out;
}

const FINDER_SYSTEM = `You find the most viral-worthy moments in long videos for Reels/Shorts/TikTok.
Good clips: start with a strong hook in the first sentence, contain one complete idea/story/payoff, are self-contained without context, and are emotional, surprising, funny, controversial or highly useful.
Return ONLY JSON: {"clips":[{"from": sentenceIndex, "to": sentenceIndex, "title": string, "hook": string (max 8 words on-screen hook), "score": 0-100, "reason": string}]}`;

export async function findClipsAI(words: Word[], count: number, minDur: number, maxDur: number): Promise<ClipSuggestion[]> {
  const sents = sentences(words);
  const lines = sents.map((s, i) => `[${i}] (${s.start.toFixed(1)}–${s.end.toFixed(1)}s) ${s.text}`);
  const user = `Find the ${count} best clips, each between ${minDur} and ${maxDur} seconds long, not overlapping.\n\n${lines.join("\n")}`;
  const r = await chatJSON<{ clips: { from: number; to: number; title: string; hook: string; score: number; reason: string }[] }>(FINDER_SYSTEM, user, 4000);
  return (r.clips ?? [])
    .filter((c) => sents[c.from] && sents[c.to] && c.to >= c.from)
    .map((c) => ({
      start: Math.max(0, sents[c.from].start - 0.1),
      end: sents[c.to].end + 0.25,
      title: c.title,
      hook: c.hook,
      score: Math.max(0, Math.min(100, Number(c.score) || 50)),
      reason: c.reason,
    }))
    .sort((a, b) => b.score - a.score);
}

export function findClipsHeuristic(words: Word[], count: number, minDur: number, maxDur: number): ClipSuggestion[] {
  const sents = sentences(words);
  const scoreSent = (s: Sentence) => {
    const t = s.text.toLowerCase();
    let sc = 0;
    if (/\?/.test(t)) sc += 2;
    if (/\d/.test(t)) sc += 2;
    if (/!/.test(t)) sc += 1;
    if (/\b(secret|mistake|never|always|how to|why|best|worst|money|crazy|truth|nobody|everyone|stop)\b/.test(t)) sc += 3;
    sc += Math.min(3, (t.split(/\s+/).length / Math.max(0.5, s.end - s.start)) / 1.2);
    return sc;
  };
  const cands: ClipSuggestion[] = [];
  for (let i = 0; i < sents.length; i++) {
    let j = i;
    let sc = scoreSent(sents[i]) * 1.5; // first line = hook, weighted
    while (j + 1 < sents.length && sents[j + 1].end - sents[i].start <= maxDur) {
      j++;
      sc += scoreSent(sents[j]);
    }
    const dur = sents[j].end - sents[i].start;
    if (dur < minDur) continue;
    cands.push({
      start: Math.max(0, sents[i].start - 0.1),
      end: sents[j].end + 0.25,
      title: sents[i].text.slice(0, 60),
      hook: sents[i].text.split(/\s+/).slice(0, 7).join(" "),
      score: sc / Math.max(1, j - i + 1),
      reason: "Dense, question/number-rich section (heuristic — add an LLM key for smarter picks).",
    });
  }
  cands.sort((a, b) => b.score - a.score);
  const picked: ClipSuggestion[] = [];
  for (const c of cands) {
    if (picked.length >= count) break;
    if (picked.some((p) => c.start < p.end && c.end > p.start)) continue;
    picked.push(c);
  }
  const max = Math.max(...picked.map((p) => p.score), 1);
  return picked.map((p) => ({ ...p, score: Math.round((p.score / max) * 90) }));
}

// ---------------------------------------------------------------------------
// Trend template generator
// ---------------------------------------------------------------------------

const TEMPLATE_SYSTEM = `You design editing-style presets for a short-form video editor from a description of a trend.
Return ONLY JSON matching:
{"name": string, "emoji": string, "description": string, "tags": string[],
 "captions": {"fontFamily": one of ["Montserrat","Anton","Bebas Neue","Poppins","Inter","Bangers","Archivo Black","Noto Sans Malayalam"], "fontSize": 50-130, "color": hex, "highlightColor": hex, "highlightBg": hex or "", "strokeColor": hex, "strokeWidth": 0-16, "uppercase": bool, "wordsPerPage": 1-8, "animation": one of ["pop","bounce","karaoke","fade","slide","none"], "y": 0.1-0.9, "emojis": bool, "shadow": bool},
 "pacing": {"removeSilences": bool, "minSilence": 0.2-1.5, "padding": 0.02-0.3, "removeFillers": bool},
 "zoom": {"mode": "emphasis"|"interval"|"none", "interval": 1-8, "scale": 1.03-1.35},
 "grade": {"preset": one of ["none","vivid","warm","cool","teal-orange","film","bw","moody"], "brightness": 0.8-1.2, "contrast": 0.8-1.4, "saturation": 0-1.6, "vignette": 0-0.6},
 "transition": {"type": one of ["none","fade","flash","zoom","slide","whip","glitch"], "dur": 0.1-0.6},
 "hook": {"enabled": bool, "style": {"fontFamily": string, "fontSize": number, "color": hex, "background": hex or "", "stroke": hex or "", "uppercase": bool, "animation": one of ["pop","fade","slide-up","typewriter","bounce","none"], "y": number}},
 "aiInstructions": string}`;

export async function generateTemplate(description: string): Promise<TrendTemplate> {
  const r = await chatJSON<Omit<TrendTemplate, "id">>(TEMPLATE_SYSTEM, `Trend / style to recreate:\n${description}`, 2000);
  return { ...r, id: `custom-${newId()}`, builtIn: false } as TrendTemplate;
}
