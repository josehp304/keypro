// "Cursor for video": the user describes an edit in chat, the LLM answers with
// edit operations, and we apply them to the project deterministically.
import type { BeatFx, ChatMessage, Clip, FxType, Project, TextOverlay, TransitionType, CaptionStyle, Aspect, GradePreset } from "../lib/types";
import { clipDuration, layoutClips, normWord, projectDuration, timelineWords, fmtTime } from "../lib/timeline";
import { ASPECTS, audioFromMedia, clipFromMedia, newText, TEXT_PRESETS } from "../lib/defaults";
import { BEAT_PRESETS, type BeatEditOptions } from "../lib/beatedit";
import { chatJSON, llmConfigured, type ChatMsg } from "./llm";
import { getCopied, listCopied, listTemplates, mediaPath, newId } from "./store";
import { applyCopiedTemplate } from "./copyedit";
import { analyseMedia } from "./media";
import { analyseBeats } from "./analysis";
import { applyFootageUpdates, prepareFootage } from "./footage";
import { applyTemplate, cutClips, planEdit, type EditPlan } from "./autoedit";
import { buildBeatEdit } from "./beatedit";
import { transcribeConfigured } from "./transcribe";
import { makeMuffled } from "./ffmpeg";
import { SFX, SFX_NAMES, sfxAsset, type SfxName } from "../lib/sfx";

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

export type Op = { op: string; [k: string]: unknown };

const OPS_DOC = `Operations (all times are TIMELINE seconds; clip/text/audio "index" is 0-based as listed in the context):
{"op":"delete_range","start":s,"end":s}                 remove footage between two times (ripple)
{"op":"keep_only","start":s,"end":s}                    trim the whole video to this section
{"op":"split","at":s}
{"op":"move_clip","from":i,"to":i}
{"op":"delete_clip","index":i}
{"op":"add_clip","mediaId":id,"in"?:s,"out"?:s,"position"?:i}   source in/out in seconds of that media
{"op":"set_clip","index":i|"all","speed"?:0.25-4,"volume"?:0-2,"muted"?:bool,"fit"?:"cover"|"contain"|"blur","focusX"?:0-1,"scale"?:1-3,"grade"?:{"preset"?:"none"|"vivid"|"warm"|"cool"|"teal-orange"|"film"|"bw"|"moody","brightness"?,"contrast"?,"saturation"?,"vignette"?},"transition"?:{"type":"none"|"fade"|"flash"|"zoom"|"slide"|"whip"|"glitch","dur":s}}
{"op":"set_speed_range","start":s,"end":s,"speed":x}    slow-mo / speed-up just that section
{"op":"speed_ramp","start":s,"end":s}                   velocity ramp: fast then slow-mo
{"op":"add_zoom","at":s,"dur":s,"scale":1.05-1.5}
{"op":"add_fx","at":s,"type":"shake"|"flash"|"zoom"|"rgb"|"strobe"|"blur"|"bw"|"invert","dur"?:s,"intensity"?:0-1.5}
{"op":"fx_on_beats","type":fxType,"every"?:1|2|4,"downbeatsOnly"?:bool,"start"?:s,"end"?:s,"intensity"?:x,"dur"?:s}   needs music with beats
{"op":"clear_fx","start"?:s,"end"?:s}
{"op":"add_text","text":str,"start":s,"end":s,"preset"?:"hook"|"label"|"title"|"cta"|"meme","y"?:0-1,"fontSize"?:px,"color"?:hex,"background"?:hex|"","fontFamily"?:str,"animation"?:"pop"|"fade"|"slide-up"|"typewriter"|"bounce"|"none"}
{"op":"update_text","index":i, ...same fields}
{"op":"delete_text","index":i}
{"op":"captions","enabled":bool}
{"op":"caption_style", fields of: fontFamily,fontSize,color,highlightColor,highlightBg,strokeColor,strokeWidth,uppercase,wordsPerPage,animation("pop"|"bounce"|"karaoke"|"fade"|"slide"|"none"),y,emojis}
{"op":"emphasize","words":[str],"emoji"?:str}           highlight spoken words (and add an emoji)
{"op":"add_music","mediaId":id,"start"?:s,"volume"?:0-2,"duck"?:bool}
{"op":"set_audio","index":i,"volume"?:x,"duck"?:bool,"fadeIn"?:s,"fadeOut"?:s}
{"op":"delete_audio","index":i}
{"op":"add_sfx","name":"whoosh"|"impact"|"bass-drop"|"riser"|"exhaust-pop"|"turbo"|"shutter"|"glitch","at":s,"volume"?:0-2}   built-in sound effect timed so its hit lands at "at"
{"op":"muffle","start":s,"end":s}                       low-pass (muffle) the music in that range, e.g. during slow-mo
{"op":"look","letterbox"?:0-0.2,"grain"?:0-1}
{"op":"aspect","value":"9:16"|"16:9"|"1:1"|"4:5"}
{"op":"transcribe","language"?:code}                    get word timings (captions). Run before word-based edits.
{"op":"remove_silences","minSilence"?:s,"padding"?:s}
{"op":"remove_fillers"}                                 cut "um", "uh"
{"op":"apply_style","styleId":id,"instructions"?:str}   talking-head trend styles (captions, jump cuts, zooms, hook)
{"op":"copy_edit","templateId":id,"musicMediaId"?:id,"keepTexts"?:bool}   re-make a COPIED EDIT (reverse-engineered from a reference video) with the user's clips
{"op":"beat_edit","presetId":id,"musicMediaId"?:id,"length"?:s,"startAtDrop"?:bool,"pace"?:"chill"|"normal"|"insane","fxIntensity"?:0-1.5,"title"?:str,"footageIds"?:[id]}   music-driven edit from the uploaded clips (car edits, montages, Instagram trends)`;

const SYSTEM = `You are keypro's AI video editor — like Cursor, but for video. The creator chats with you and you edit their project directly.
You see the current project state (clips, texts, audio, captions, transcript, music beats). Decide the edit operations that do what they ask and return them.

Return ONLY JSON: {"reply": string, "ops": [operation, ...]}
- "reply": 1–3 short sentences, friendly and concrete, saying what you changed (or asking ONE question if the request is truly ambiguous; then ops = []).
- Prefer the high-level ops (beat_edit, apply_style, remove_silences, transcribe) when they match the request; then fine-tune with low-level ops.
- For a request like "make a car edit / montage / Instagram trend from my clips" use beat_edit with the best presetId. If there is no song uploaded, say they need to upload one.
- Word-based requests (cut the part where I say X, highlight X) need a transcript; if none exists, emit {"op":"transcribe"} and you will be called again with the transcript to finish the job.
- Times must be inside the current timeline. Clip indexes refer to the CURRENT state; ops run in order, so later indexes see earlier changes.
- Never invent media ids — only use ids listed under MEDIA.

${OPS_DOC}`;

const CONTINUE_OPS = new Set(["transcribe", "beat_edit", "apply_style", "remove_silences", "remove_fillers"]);

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

export async function buildContext(p: Project, extra: { playhead?: number; selection?: string | null }): Promise<string> {
  const placed = layoutClips(p);
  const dur = projectDuration(p);
  const L: string[] = [];
  L.push(`PROJECT "${p.name}" · ${p.aspect} ${p.width}×${p.height} · ${p.fps}fps · duration ${dur.toFixed(2)}s${p.templateId ? ` · style ${p.templateId}` : ""}`);
  L.push(`PLAYHEAD ${(extra.playhead ?? 0).toFixed(2)}s${extra.selection ? ` · SELECTED ${extra.selection}` : ""}`);
  L.push("\nMEDIA (uploaded):");
  if (!p.media.length) L.push("  (none)");
  for (const m of p.media) {
    const bits = [`${m.kind}`, m.kind === "image" ? "still" : `${m.duration.toFixed(1)}s`];
    if (m.width) bits.push(`${m.width}×${m.height}`);
    if (m.transcript) bits.push(`transcript ${m.transcript.words.length} words`);
    if (m.beats) bits.push(`song ${Math.round(m.beats.bpm)} BPM${m.beats.drop !== null ? `, drop at ${m.beats.drop.toFixed(1)}s` : ""}`);
    L.push(`  [${m.id}] "${m.name}" ${bits.join(" · ")}`);
  }
  L.push("\nTIMELINE CLIPS:");
  if (!placed.length) L.push("  (empty)");
  for (const pc of placed.slice(0, 200)) {
    const c = pc.clip;
    const bits = [`${pc.start.toFixed(2)}–${pc.end.toFixed(2)}s`, `"${pc.media?.name ?? "?"}"`, `src ${c.in.toFixed(2)}–${c.out.toFixed(2)}`];
    if (c.speed !== 1) bits.push(`${c.speed.toFixed(2)}×`);
    if (c.muted || c.volume === 0) bits.push("muted");
    if (c.grade.preset !== "none") bits.push(`grade ${c.grade.preset}`);
    if (c.transition.type !== "none") bits.push(`in:${c.transition.type}`);
    if (c.fit !== "cover") bits.push(c.fit);
    if (c.fx?.length) bits.push(`fx ${c.fx.map((f) => f.type).join(",")}`);
    if (c.zooms.length) bits.push(`${c.zooms.length} zooms`);
    L.push(`  #${pc.index} ${bits.join(" · ")}`);
  }
  if (placed.length > 200) L.push(`  … ${placed.length - 200} more clips`);
  L.push("\nTEXT OVERLAYS:");
  if (!p.texts.length) L.push("  (none)");
  p.texts.forEach((t, i) => L.push(`  #${i} ${t.start.toFixed(2)}–${t.end.toFixed(2)}s "${t.text}" ${t.fontFamily} ${t.fontSize}px y=${t.y.toFixed(2)}${t.role ? ` (${t.role})` : ""}`));
  L.push("\nAUDIO TRACKS:");
  if (!p.audio.length) L.push("  (none — clip audio only)");
  p.audio.forEach((a, i) => {
    const m = p.media.find((x) => x.id === a.mediaId);
    L.push(`  #${i} ${a.start.toFixed(2)}–${(a.start + a.out - a.in).toFixed(2)}s "${m?.name}" vol ${a.volume} ${a.duck ? "ducked" : ""}`);
  });
  const c = p.captions;
  L.push(`\nCAPTIONS: ${c.enabled ? "on" : "off"} · ${c.fontFamily} ${c.fontSize}px · ${c.color}/${c.highlightColor}${c.highlightBg ? ` box ${c.highlightBg}` : ""} · ${c.wordsPerPage} words · ${c.animation} · y ${c.y}`);
  if (p.look) L.push(`LOOK: letterbox ${p.look.letterbox} · grain ${p.look.grain}`);

  const beats = beatGrid(p);
  if (beats.length) {
    const downs = beats.filter((b) => b.down).map((b) => b.t.toFixed(2));
    L.push(`\nMUSIC BEATS on timeline: ${beats.length} beats; downbeats at ${downs.slice(0, 48).join(", ")}${downs.length > 48 ? " …" : ""}`);
  }
  const words = timelineWords(p);
  if (words.length) {
    L.push("\nTRANSCRIPT on timeline ([time] words):");
    let line = "";
    let lineStart = words[0].start;
    let count = 0;
    for (const w of words.slice(0, 5000)) {
      if (!line) lineStart = w.start;
      line += `${w.text} `;
      count++;
      if (/[.!?]$/.test(w.text) || count >= 14) {
        L.push(`  [${lineStart.toFixed(2)}] ${line.trim()}`);
        line = "";
        count = 0;
      }
    }
    if (line) L.push(`  [${lineStart.toFixed(2)}] ${line.trim()}`);
  } else if (p.media.some((m) => m.kind === "video" && m.hasAudio)) {
    L.push("\nTRANSCRIPT: none yet (use transcribe if needed).");
  }
  const templates = await listTemplates();
  L.push(`\nTALKING STYLES (apply_style): ${templates.map((t) => `${t.id} (${t.name})`).join(", ")}`);
  L.push(`MUSIC STYLES (beat_edit presetId): ${BEAT_PRESETS.map((b) => `${b.id} (${b.name})`).join(", ")}`);
  const copied = await listCopied();
  if (copied.length) L.push(`COPIED EDITS (copy_edit templateId, newest first): ${copied.slice(0, 15).map((c) => `${c.id} ("${c.name}", ${c.stats.cuts} cuts, ${c.duration.toFixed(0)}s)`).join(", ")}`);
  return L.join("\n");
}

export function beatGrid(p: Project) {
  const out: { t: number; down: boolean }[] = [];
  for (const a of p.audio) {
    const b = p.media.find((m) => m.id === a.mediaId)?.beats;
    if (!b) continue;
    const downs = new Set(b.downbeats.map((x) => x.toFixed(3)));
    for (const x of b.beats) if (x >= a.in - 0.001 && x <= a.out) out.push({ t: a.start + (x - a.in), down: downs.has(x.toFixed(3)) });
  }
  return out.sort((x, y) => x.t - y.t);
}

// ---------------------------------------------------------------------------
// Applying operations
// ---------------------------------------------------------------------------

const num = (v: unknown, d: number) => (typeof v === "number" && isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && isFinite(Number(v)) ? Number(v) : d);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const sec = (s: number) => `${Math.round(s * 10) / 10}s`;

function splitAt(p: Project, t: number) {
  const pc = layoutClips(p).find((c) => t > c.start + 0.02 && t < c.end - 0.02);
  if (!pc) return;
  const src = pc.clip.in + (t - pc.start) * pc.clip.speed;
  const local = t - pc.start;
  const a = pc.clip;
  const b: Clip = {
    ...structuredClone(a),
    id: newId(),
    in: src,
    transition: { type: "none", dur: 0.2 },
    zooms: a.zooms.filter((z) => z.at >= src),
    fx: (a.fx ?? []).filter((f) => f.at >= local).map((f) => ({ ...f, at: f.at - local })),
  };
  const i = p.clips.indexOf(a);
  p.clips[i] = { ...a, out: src, zooms: a.zooms.filter((z) => z.at < src), fx: (a.fx ?? []).filter((f) => f.at < local) };
  p.clips.splice(i + 1, 0, b);
}

function deleteRange(p: Project, a: number, b: number) {
  const dur = projectDuration(p);
  a = clamp(a, 0, dur);
  b = clamp(b, 0, dur);
  if (b - a < 0.02) return;
  splitAt(p, a);
  splitAt(p, b);
  const keep = layoutClips(p).filter((pc) => !(pc.start >= a - 0.01 && pc.end <= b + 0.01));
  p.clips = keep.map((pc) => pc.clip);
  const cut = b - a;
  p.texts = p.texts
    .filter((t) => !(t.start >= a && t.end <= b))
    .map((t) => {
      if (t.start >= b) return { ...t, start: t.start - cut, end: t.end - cut };
      if (t.end > a && t.start < a) return { ...t, end: Math.max(t.start + 0.2, t.end - Math.min(cut, t.end - a)) };
      return t;
    });
}

function clipsInRange(p: Project, a: number, b: number) {
  splitAt(p, a);
  splitAt(p, b);
  return layoutClips(p).filter((pc) => pc.start >= a - 0.01 && pc.end <= b + 0.01);
}

function clipIndexes(p: Project, idx: unknown): number[] {
  if (idx === "all" || idx === undefined) return p.clips.map((_, i) => i);
  if (Array.isArray(idx)) return idx.map((x) => num(x, -1)).filter((i) => i >= 0 && i < p.clips.length);
  const i = num(idx, -1);
  return i >= 0 && i < p.clips.length ? [i] : [];
}

function addFxAt(p: Project, t: number, fx: Omit<BeatFx, "at">) {
  const pc = layoutClips(p).find((c) => t >= c.start - 0.001 && t < c.end);
  if (!pc) return false;
  const c = p.clips[pc.index];
  c.fx = [...(c.fx ?? []), { ...fx, at: Math.max(0, t - pc.start) }];
  return true;
}

const FX_TYPES: FxType[] = ["shake", "flash", "zoom", "rgb", "strobe", "blur", "bw", "invert"];
const TRANSITIONS: TransitionType[] = ["none", "fade", "flash", "zoom", "slide", "whip", "glitch"];
const GRADES: GradePreset[] = ["none", "vivid", "warm", "cool", "teal-orange", "film", "bw", "moody"];

function textPatch(op: Op): Partial<TextOverlay> {
  const preset = typeof op.preset === "string" ? TEXT_PRESETS.find((t) => t.patch.role === op.preset || t.name.toLowerCase().startsWith(String(op.preset))) : undefined;
  const patch: Partial<TextOverlay> = { ...(preset?.patch ?? {}) };
  delete patch.text;
  for (const k of ["fontFamily", "color", "background", "stroke", "animation"] as const) if (typeof op[k] === "string") (patch as Record<string, unknown>)[k] = op[k];
  for (const k of ["y", "x", "fontSize", "maxWidth"] as const) if (op[k] !== undefined) (patch as Record<string, unknown>)[k] = num(op[k], 0);
  if (typeof op.uppercase === "boolean") patch.uppercase = op.uppercase;
  if (typeof op.text === "string") patch.text = op.text;
  if (op.start !== undefined) patch.start = Math.max(0, num(op.start, 0));
  if (op.end !== undefined) patch.end = num(op.end, (patch.start ?? 0) + 2.5);
  return patch;
}

export interface ApplyResult {
  project: Project;
  changes: string[];
  needsFollowUp: boolean;
  errors: string[];
}

export async function applyOps(input: Project, ops: Op[]): Promise<ApplyResult> {
  let p: Project = structuredClone(input);
  const changes: string[] = [];
  const errors: string[] = [];
  let needsFollowUp = false;

  for (const op of ops.slice(0, 80)) {
    try {
      switch (op.op) {
        case "delete_range": {
          const a = num(op.start, 0);
          const b = num(op.end, a);
          deleteRange(p, a, b);
          changes.push(`Cut ${sec(a)}–${sec(b)}`);
          break;
        }
        case "keep_only": {
          const a = num(op.start, 0);
          const b = num(op.end, projectDuration(p));
          deleteRange(p, b, projectDuration(p) + 1);
          deleteRange(p, 0, a);
          changes.push(`Trimmed to ${fmtTime(a)}–${fmtTime(b)}`);
          break;
        }
        case "split":
          splitAt(p, num(op.at, 0));
          changes.push(`Split at ${sec(num(op.at, 0))}`);
          break;
        case "move_clip": {
          const from = num(op.from, -1);
          const to = clamp(num(op.to, 0), 0, p.clips.length - 1);
          if (from < 0 || from >= p.clips.length) throw new Error("bad clip index");
          const [c] = p.clips.splice(from, 1);
          p.clips.splice(to, 0, c);
          changes.push(`Moved clip ${from + 1} → ${to + 1}`);
          break;
        }
        case "delete_clip": {
          const i = num(op.index, -1);
          if (i < 0 || i >= p.clips.length) throw new Error("bad clip index");
          p.clips.splice(i, 1);
          changes.push(`Removed clip ${i + 1}`);
          break;
        }
        case "add_clip": {
          const m = p.media.find((x) => x.id === op.mediaId);
          if (!m || m.kind === "audio") throw new Error("add_clip needs a video or image id");
          const c = clipFromMedia(newId(), m);
          if (op.in !== undefined) c.in = clamp(num(op.in, 0), 0, m.duration);
          if (op.out !== undefined) c.out = clamp(num(op.out, c.out), c.in + 0.1, m.kind === "image" ? 600 : m.duration);
          const pos = op.position === undefined ? p.clips.length : clamp(num(op.position, p.clips.length), 0, p.clips.length);
          p.clips.splice(pos, 0, c);
          changes.push(`Added ${m.name}`);
          break;
        }
        case "set_clip": {
          const idx = clipIndexes(p, op.index);
          for (const i of idx) {
            const c = p.clips[i];
            if (op.speed !== undefined) c.speed = clamp(num(op.speed, 1), 0.2, 8);
            if (op.volume !== undefined) c.volume = clamp(num(op.volume, 1), 0, 2);
            if (typeof op.muted === "boolean") c.muted = op.muted;
            if (op.fit === "cover" || op.fit === "contain" || op.fit === "blur") c.fit = op.fit;
            if (op.focusX !== undefined) c.focusX = clamp(num(op.focusX, 0.5), 0, 1);
            if (op.focusY !== undefined) c.focusY = clamp(num(op.focusY, 0.5), 0, 1);
            if (op.scale !== undefined) c.scale = clamp(num(op.scale, 1), 1, 3);
            const g = op.grade as Record<string, unknown> | undefined;
            if (g && typeof g === "object") {
              if (GRADES.includes(g.preset as GradePreset)) c.grade.preset = g.preset as GradePreset;
              for (const k of ["brightness", "contrast", "saturation", "vignette"] as const) if (g[k] !== undefined) c.grade[k] = clamp(num(g[k], c.grade[k]), 0, 2);
            }
            const tr = op.transition as Record<string, unknown> | undefined;
            if (tr && TRANSITIONS.includes(tr.type as TransitionType)) c.transition = { type: tr.type as TransitionType, dur: clamp(num(tr.dur, 0.3), 0.05, 1.5) };
          }
          changes.push(`Updated ${idx.length === p.clips.length && idx.length > 1 ? "all clips" : `clip${idx.length > 1 ? "s" : ""} ${idx.map((i) => i + 1).join(", ")}`}`);
          break;
        }
        case "set_speed_range": {
          const a = num(op.start, 0);
          const b = num(op.end, a);
          const s = clamp(num(op.speed, 1), 0.2, 8);
          for (const pc of clipsInRange(p, a, b)) p.clips[pc.index].speed = s;
          changes.push(`${s < 1 ? "Slow-mo" : "Speed"} ${s}× on ${sec(a)}–${sec(b)}`);
          break;
        }
        case "speed_ramp": {
          const a = num(op.start, 0);
          const b = num(op.end, a + 1);
          const mid = a + (b - a) / 2;
          if (!clipsInRange(p, a, b).length) throw new Error("no clip there");
          splitAt(p, mid);
          const placedNow = layoutClips(p);
          const fastIds = placedNow.filter((pc) => pc.start >= a - 0.01 && pc.end <= mid + 0.01).map((pc) => pc.clip.id);
          const slowIds = placedNow.filter((pc) => pc.start >= mid - 0.01 && pc.end <= b + 0.01).map((pc) => pc.clip.id);
          for (const c of p.clips) {
            if (fastIds.includes(c.id)) {
              c.speed *= 2.4;
              c.fx = [...(c.fx ?? []), { at: 0, type: "blur", intensity: 0.6, dur: clipDuration(c) }];
            } else if (slowIds.includes(c.id)) {
              c.speed *= 0.4;
              c.fx = [...(c.fx ?? []), { at: 0, type: "zoom", intensity: 1, dur: 0.5 }];
            }
          }
          changes.push(`Velocity ramp ${sec(a)}–${sec(b)}`);
          break;
        }
        case "add_zoom": {
          const t = num(op.at, 0);
          const pc = layoutClips(p).find((c) => t >= c.start && t < c.end);
          if (!pc) throw new Error("no clip at that time");
          const c = p.clips[pc.index];
          c.zooms.push({ at: c.in + (t - pc.start) * c.speed, dur: num(op.dur, 1.2) * c.speed, scale: clamp(num(op.scale, 1.2), 1.02, 1.8) });
          changes.push(`Zoom at ${sec(t)}`);
          break;
        }
        case "add_fx": {
          const type = op.type as FxType;
          if (!FX_TYPES.includes(type)) throw new Error(`unknown effect ${op.type}`);
          const t = num(op.at, 0);
          if (!addFxAt(p, t, { type, dur: num(op.dur, 0.3), intensity: clamp(num(op.intensity, 1), 0, 1.5) })) throw new Error("no clip at that time");
          changes.push(`${type} at ${sec(t)}`);
          break;
        }
        case "fx_on_beats": {
          const type = op.type as FxType;
          if (!FX_TYPES.includes(type)) throw new Error(`unknown effect ${op.type}`);
          const grid = beatGrid(p);
          if (!grid.length) throw new Error("no music with beats on the timeline");
          const every = Math.max(1, Math.round(num(op.every, 1)));
          const a = num(op.start, 0);
          const b = num(op.end, projectDuration(p));
          let n = 0;
          grid
            .filter((g) => g.t >= a && g.t <= b && (!op.downbeatsOnly || g.down))
            .forEach((g, i) => {
              if (i % every === 0 && addFxAt(p, g.t, { type, dur: num(op.dur, type === "flash" ? 0.2 : 0.28), intensity: clamp(num(op.intensity, 1), 0, 1.5) })) n++;
            });
          changes.push(`${type} on ${n} beats`);
          break;
        }
        case "clear_fx": {
          const a = num(op.start, 0);
          const b = num(op.end, Infinity);
          for (const pc of layoutClips(p)) {
            const c = p.clips[pc.index];
            c.fx = (c.fx ?? []).filter((f) => pc.start + f.at < a || pc.start + f.at > b);
          }
          changes.push("Removed effects");
          break;
        }
        case "add_text": {
          const patch = textPatch(op);
          const t = newText(newId(), patch.start ?? 0, patch);
          if (t.end <= t.start) t.end = t.start + 2.5;
          p.texts.push(t);
          changes.push(`Text “${t.text}”`);
          break;
        }
        case "update_text": {
          const i = num(op.index, -1);
          if (!p.texts[i]) throw new Error("bad text index");
          const patch = textPatch(op);
          delete patch.role;
          p.texts[i] = { ...p.texts[i], ...patch };
          changes.push(`Edited text ${i + 1}`);
          break;
        }
        case "delete_text": {
          const i = num(op.index, -1);
          if (!p.texts[i]) throw new Error("bad text index");
          p.texts.splice(i, 1);
          changes.push(`Removed text ${i + 1}`);
          break;
        }
        case "captions":
          p.captions.enabled = op.enabled !== false;
          changes.push(`Captions ${p.captions.enabled ? "on" : "off"}`);
          break;
        case "caption_style": {
          const c: CaptionStyle = p.captions;
          for (const k of ["fontFamily", "color", "highlightColor", "highlightBg", "strokeColor", "animation"] as const) if (typeof op[k] === "string") (c as unknown as Record<string, unknown>)[k] = op[k];
          for (const k of ["fontSize", "strokeWidth", "wordsPerPage", "y", "maxWidth"] as const) if (op[k] !== undefined) (c as unknown as Record<string, unknown>)[k] = num(op[k], c[k]);
          for (const k of ["uppercase", "emojis", "shadow"] as const) if (typeof op[k] === "boolean") c[k] = op[k] as boolean;
          c.enabled = true;
          changes.push("Caption style");
          break;
        }
        case "emphasize": {
          const targets = (Array.isArray(op.words) ? op.words : [op.words]).map((w) => normWord(String(w)));
          let n = 0;
          for (const w of timelineWords(p)) {
            if (targets.includes(normWord(w.text))) {
              p.wordMeta[w.key] = { ...p.wordMeta[w.key], emphasis: true, ...(typeof op.emoji === "string" ? { emoji: op.emoji } : {}) };
              n++;
            }
          }
          changes.push(`Highlighted ${n} word${n === 1 ? "" : "s"}`);
          break;
        }
        case "add_music": {
          const m = p.media.find((x) => x.id === op.mediaId);
          if (!m || !m.hasAudio) throw new Error("add_music needs an audio media id");
          if (!m.beats && m.kind === "audio") m.beats = await analyseBeats(mediaPath(m.file)).catch(() => undefined);
          const a = audioFromMedia(newId(), m, num(op.start, 0));
          if (op.volume !== undefined) a.volume = clamp(num(op.volume, 0.35), 0, 2);
          if (typeof op.duck === "boolean") a.duck = op.duck;
          p.audio.push(a);
          changes.push(`Music: ${m.name}`);
          break;
        }
        case "set_audio": {
          const a = p.audio[num(op.index, -1)];
          if (!a) throw new Error("bad audio index");
          if (op.volume !== undefined) a.volume = clamp(num(op.volume, a.volume), 0, 2);
          if (typeof op.duck === "boolean") a.duck = op.duck;
          if (op.fadeIn !== undefined) a.fadeIn = clamp(num(op.fadeIn, 0), 0, 10);
          if (op.fadeOut !== undefined) a.fadeOut = clamp(num(op.fadeOut, 0), 0, 10);
          changes.push("Audio settings");
          break;
        }
        case "delete_audio": {
          const i = num(op.index, -1);
          if (!p.audio[i]) throw new Error("bad audio index");
          p.audio.splice(i, 1);
          changes.push("Removed audio");
          break;
        }
        case "add_sfx": {
          const name = op.name as SfxName;
          if (!SFX_NAMES.includes(name)) throw new Error(`unknown sound effect ${op.name}`);
          const a = sfxAsset(name);
          if (!p.media.some((m) => m.id === a.id)) p.media.push(a);
          const at = num(op.at, 0);
          p.audio.push({ id: newId(), mediaId: a.id, start: Math.max(0, at - SFX[name].lead), in: 0, out: a.duration, volume: clamp(num(op.volume, 0.7), 0, 2), duck: false, fadeIn: 0, fadeOut: 0, kind: "sfx" });
          changes.push(`${SFX[name].label} at ${sec(at)}`);
          break;
        }
        case "muffle": {
          const item = p.audio.find((x) => x.kind === "music");
          if (!item) throw new Error("no music track to muffle");
          const m = p.media.find((x) => x.id === item.mediaId);
          if (m && !m.muffledFile) m.muffledFile = await makeMuffled(m.file);
          item.muffle = [...(item.muffle ?? []), [num(op.start, 0), num(op.end, 0)]];
          changes.push(`Muffled music ${sec(num(op.start, 0))}–${sec(num(op.end, 0))}`);
          break;
        }
        case "look":
          p.look = { letterbox: clamp(num(op.letterbox, p.look?.letterbox ?? 0), 0, 0.25), grain: clamp(num(op.grain, p.look?.grain ?? 0), 0, 1) };
          changes.push("Look");
          break;
        case "aspect": {
          const a = op.value as Aspect;
          if (!ASPECTS[a]) throw new Error("bad aspect");
          p.aspect = a;
          p.width = ASPECTS[a].width;
          p.height = ASPECTS[a].height;
          changes.push(`Aspect ${a}`);
          break;
        }
        case "transcribe": {
          if (!transcribeConfigured().ok) throw new Error("transcription isn't set up (add TRANSCRIBE_API_KEY in .env.local)");
          const errs = await analyseMedia(p, { transcribe: true, language: typeof op.language === "string" ? op.language : undefined, force: false });
          if (errs.length) throw new Error(errs[0]);
          p.captions.enabled = true;
          changes.push("Transcribed speech");
          needsFollowUp = true;
          break;
        }
        case "remove_silences":
        case "remove_fillers": {
          const fillers = op.op === "remove_fillers";
          await analyseMedia(p, { transcribe: fillers && transcribeConfigured().ok, force: false });
          const before = p.clips.length;
          p.clips = cutClips(p, { removeSilences: !fillers, removeFillers: fillers, minSilence: num(op.minSilence, 0.4), padding: num(op.padding, 0.08) }, null);
          const n = Math.max(0, p.clips.length - before);
          changes.push(`${fillers ? "Removed fillers" : "Removed silences"} (${n} cut${n === 1 ? "" : "s"})`);
          needsFollowUp = true;
          break;
        }
        case "apply_style": {
          const t = (await listTemplates()).find((x) => x.id === op.styleId);
          if (!t) throw new Error(`unknown style ${op.styleId}`);
          if (!p.clips.length) throw new Error("add a video first");
          if (transcribeConfigured().ok) await analyseMedia(p, { transcribe: true, force: false });
          else await analyseMedia(p, { transcribe: false, force: false });
          let plan: EditPlan | null = null;
          const words = timelineWords(p);
          if (words.length && llmConfigured().ok) plan = await planEdit(words, t, typeof op.instructions === "string" ? op.instructions : "").catch(() => null);
          p = applyTemplate(p, t, plan);
          changes.push(`Style: ${t.name}`);
          needsFollowUp = true;
          break;
        }
        case "beat_edit": {
          const preset = BEAT_PRESETS.find((b) => b.id === op.presetId) ?? BEAT_PRESETS[0];
          const songs = p.media.filter((m) => m.kind === "audio" && !m.id.startsWith("sfx-"));
          const music = p.media.find((m) => m.id === op.musicMediaId) ?? p.media.find((m) => p.audio.some((a) => a.mediaId === m.id && a.kind === "music")) ?? songs[songs.length - 1];
          if (!music) throw new Error("upload a song first (MP3/WAV) — music edits cut to its beat");
          if (!music.beats) music.beats = await analyseBeats(mediaPath(music.file));
          if (preset.muffleSlowmo && !music.muffledFile) music.muffledFile = await makeMuffled(music.file).catch(() => undefined);
          applyFootageUpdates(p.media, (await prepareFootage(p.media.filter((v) => v.kind === "video"), { labels: false })).updates);
          const footage = Array.isArray(op.footageIds) ? (op.footageIds as string[]) : p.media.filter((m) => m.kind === "video" || m.kind === "image").map((m) => m.id);
          const opts: BeatEditOptions = {
            presetId: preset.id,
            musicMediaId: music.id,
            length: num(op.length, 20),
            startAtDrop: op.startAtDrop !== false,
            pace: op.pace === "chill" || op.pace === "normal" || op.pace === "insane" ? op.pace : undefined,
            fxIntensity: clamp(num(op.fxIntensity, 1), 0, 1.5),
            keepEngineSound: op.keepEngineSound === true,
            title: typeof op.title === "string" ? op.title : "",
            seed: Math.floor(Math.random() * 1e6) + 1,
            footageIds: footage,
          };
          const r = buildBeatEdit(p, opts);
          p = r.project;
          changes.push(r.summary);
          needsFollowUp = true;
          break;
        }
        case "copy_edit": {
          const t = await getCopied(String(op.templateId));
          if (!t) throw new Error("unknown copied edit");
          const prep = await prepareFootage(
            p.media.filter((v) => (v.kind === "video" || v.kind === "image") && v.file !== t.referenceFile),
            { labels: t.slots.some((s) => s.label) },
          );
          applyFootageUpdates(p.media, prep.updates);
          const songs = p.media.filter((m) => m.kind === "audio" && !m.file.startsWith("refaudio-") && !m.id.startsWith("sfx-"));
          const music = op.music === "original" && t.music ? "original" : songs.length ? "mine" : "none";
          const song = music === "mine" ? (p.media.find((m) => m.id === op.musicMediaId) ?? songs[songs.length - 1]) : undefined;
          if (song && !song.beats) song.beats = await analyseBeats(mediaPath(song.file)).catch(() => undefined);
          const r = applyCopiedTemplate(p, t, {
            templateId: t.id,
            music,
            musicMediaId: song?.id,
            keepTexts: op.keepTexts !== false,
            matchAspect: true,
            fxIntensity: clamp(num(op.fxIntensity, 1), 0, 1.5),
            keepClipAudio: false,
            seed: Math.floor(Math.random() * 1e6) + 1,
          });
          p = r.project;
          changes.push([r.summary, ...prep.warnings, ...r.warnings].join(" "));
          needsFollowUp = true;
          break;
        }
        default:
          throw new Error(`unknown operation "${op.op}"`);
      }
    } catch (e) {
      errors.push(`${op.op}: ${(e as Error).message}`);
    }
  }
  return { project: p, changes, needsFollowUp, errors };
}

// ---------------------------------------------------------------------------
// Chat turn
// ---------------------------------------------------------------------------

export interface ChatTurnResult {
  project: Project;
  reply: string;
  changes: string[];
  errors: string[];
}

export async function runChatTurn(p: Project, message: string, extra: { playhead?: number; selection?: string | null }): Promise<ChatTurnResult> {
  if (!llmConfigured().ok) return runOffline(p, message);

  const history: ChatMsg[] = (p.chat ?? [])
    .slice(-12)
    .map((m) => ({ role: m.role, content: m.role === "assistant" && m.changes?.length ? `${m.content}\n(Changes: ${m.changes.join("; ")})` : m.content }));
  let project = p;
  const allChanges: string[] = [];
  const allErrors: string[] = [];
  let reply = "";

  for (let round = 0; round < 3; round++) {
    const ctx = await buildContext(project, extra);
    const msgs: ChatMsg[] = [
      ...history,
      {
        role: "user",
        content:
          round === 0
            ? `CURRENT PROJECT STATE:\n${ctx}\n\nREQUEST: ${message}`
            : `UPDATED PROJECT STATE after your previous operations (${allChanges.join("; ") || "none"}${allErrors.length ? `; errors: ${allErrors.join("; ")}` : ""}):\n${ctx}\n\nContinue the original request "${message}" if anything is left; otherwise return {"reply": your final summary, "ops": []}.`,
      },
    ];
    // Anthropic requires alternating roles: merge consecutive same-role messages.
    const merged: ChatMsg[] = [];
    for (const m of msgs) {
      const last = merged[merged.length - 1];
      if (last && last.role === m.role) last.content += `\n\n${m.content}`;
      else merged.push({ ...m });
    }
    if (merged[0]?.role === "assistant") merged.shift();
    const out = await chatJSON<{ reply?: string; ops?: Op[] }>(SYSTEM, merged, 4000);
    reply = typeof out.reply === "string" ? out.reply : reply;
    const ops = Array.isArray(out.ops) ? out.ops.filter((o) => o && typeof o.op === "string") : [];
    if (!ops.length) break;
    const r = await applyOps(project, ops);
    project = r.project;
    allChanges.push(...r.changes);
    allErrors.push(...r.errors);
    if (!r.needsFollowUp && !r.errors.length) break;
    if (round === 2) break;
  }
  return { project, reply: reply || (allChanges.length ? "Done." : "I couldn't work out an edit for that."), changes: allChanges, errors: allErrors };
}

/** Without an LLM key: understand a handful of common requests by keywords. */
async function runOffline(p: Project, message: string): Promise<ChatTurnResult> {
  const m = message.toLowerCase();
  const ops: Op[] = [];
  const secs = m.match(/(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds)\b/);
  const preset = BEAT_PRESETS.find((b) => m.includes(b.id.replace("-", " ")) || m.includes(b.name.toLowerCase()));
  if (/car edit|phonk|montage|beat|velocity|photo dump|jdm|gym|travel/.test(m) || preset) {
    const id = preset?.id ?? (/velocity/.test(m) ? "velocity" : /photo/.test(m) ? "photo-dump" : /gym/.test(m) ? "gym" : /travel/.test(m) ? "travel" : /jdm|night/.test(m) ? "jdm-night" : /cinematic/.test(m) ? "cinematic-car" : "phonk");
    const title = message.match(/["“](.+?)["”]/)?.[1];
    ops.push({ op: "beat_edit", presetId: id, ...(secs ? { length: Number(secs[1]) } : {}), ...(title ? { title } : {}) });
  }
  if (/silence|pause|dead air/.test(m)) ops.push({ op: "remove_silences" });
  if (/\bum+\b|\buh+\b|filler/.test(m)) ops.push({ op: "remove_fillers" });
  if (/caption|subtitle/.test(m) && !/off|remove|no caption/.test(m)) ops.push({ op: "transcribe" });
  if (/(caption|subtitle).*(off|remove)|no captions/.test(m)) ops.push({ op: "captions", enabled: false });
  if (/cinema bars|letterbox/.test(m)) ops.push({ op: "look", letterbox: 0.1 });
  if (/grain/.test(m)) ops.push({ op: "look", grain: 0.3 });
  for (const g of GRADES) if (m.includes(g) && g !== "none") ops.push({ op: "set_clip", index: "all", grade: { preset: g } });
  if (/shake/.test(m) && /beat/.test(m)) ops.push({ op: "fx_on_beats", type: "shake" });
  const t = message.match(/(?:add|put) (?:text|title)\s*["“](.+?)["”]/i);
  if (t) ops.push({ op: "add_text", text: t[1], start: 0, end: 3, preset: "hook" });
  if (/9:16|vertical|reel|short/.test(m) && /make it|convert|switch/.test(m)) ops.push({ op: "aspect", value: "9:16" });
  if (/16:9|horizontal|youtube/.test(m) && /make it|convert|switch/.test(m)) ops.push({ op: "aspect", value: "16:9" });
  if (secs && /under|max|shorter|trim to|only/.test(m) && !ops.some((o) => o.op === "beat_edit")) ops.push({ op: "keep_only", start: 0, end: Number(secs[1]) });

  if (!ops.length) {
    return {
      project: p,
      reply:
        "I'm running without an AI key, so I only understand simple requests like “make a phonk car edit 20s”, “remove silences”, “add captions”, “teal-orange grade”, or “add text \"Part 2\"”. Add ANTHROPIC_API_KEY (or a Groq/Ollama LLM) in .env.local for full chat editing.",
      changes: [],
      errors: [],
    };
  }
  const r = await applyOps(p, ops);
  return { project: r.project, reply: r.changes.length ? "Done — here's what I changed." : "I couldn't apply that.", changes: r.changes, errors: r.errors };
}

export function pushChat(p: Project, msg: Omit<ChatMessage, "id" | "at">): Project {
  const chat = [...(p.chat ?? []), { ...msg, id: newId(), at: Date.now() }].slice(-100);
  return { ...p, chat };
}
