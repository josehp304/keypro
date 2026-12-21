// Re-make a copied edit with the user's own clips (and the original sound or their own song).
import type { AudioItem, Clip, CopiedTemplate, MediaAsset, Project, ShotLabel } from "../lib/types";
import { ASPECTS, defaultCaptions } from "../lib/defaults";
import { makePicker, rng } from "./beatedit";
import { newId } from "./store";

export interface CopyEditOptions {
  templateId: string;
  footageIds?: string[];
  music: "original" | "mine" | "none";
  musicMediaId?: string;
  keepTexts: boolean;
  matchAspect: boolean;
  fxIntensity: number;
  keepClipAudio: boolean;
  seed: number;
}

const describe = (l: ShotLabel) => {
  const size = { wide: "wide shot", medium: "medium shot", close: "close-up", detail: "detail shot" }[l.shot];
  const view = l.view && l.view !== "none" && l.view !== "pov" && l.view !== "inside" ? `${l.view} ` : l.view === "pov" ? "POV " : "";
  return `${size} of ${view}${l.subject === "other" ? (l.tags[0] ?? "the subject") : l.subject}`.replace("  ", " ");
};

export function applyCopiedTemplate(p: Project, t: CopiedTemplate, o: CopyEditOptions): { project: Project; summary: string; warnings: string[] } {
  const rand = rng(o.seed || 1);
  const visual = (m: MediaAsset) => m.kind === "video" || m.kind === "image";
  let pool = o.footageIds?.length ? p.media.filter((m) => visual(m) && o.footageIds!.includes(m.id)) : [];
  if (!pool.length) pool = p.media.filter((m) => visual(m) && m.file !== t.referenceFile);
  if (!pool.length) throw new Error("Upload your own clips or photos first (Media tab).");
  if (!t.slots.length) throw new Error("This template has no shots.");

  // --- Timing: original seconds, or remapped onto the user's song beats -------------
  const song = o.music === "mine" ? p.media.find((m) => m.id === o.musicMediaId && m.hasAudio) : undefined;
  if (o.music === "mine" && !song) throw new Error("Pick one of your songs (upload an MP3 in the Media tab).");
  if (o.music === "original" && !t.music) o = { ...o, music: "none" };
  const refBeats = t.refBeats ?? t.music?.beats;
  let musicStart = 0;
  let toNew = (tRef: number) => tRef - t.slots[0].start;
  let remapped = false;
  if (song?.beats && t.beatSynced && refBeats && refBeats.beats.length > 4 && song.beats.beats.length > 4) {
    const RB = refBeats.beats;
    const NB = song.beats.beats;
    const pos = (B: number[], x: number) => {
      if (x <= B[0]) return (x - B[0]) / (B[1] - B[0]);
      for (let i = 0; i < B.length - 1; i++) if (x <= B[i + 1]) return i + (x - B[i]) / (B[i + 1] - B[i]);
      const l = B.length - 1;
      return l + (x - B[l]) / (B[l] - B[l - 1]);
    };
    const time = (B: number[], q: number) => {
      const l = B.length - 1;
      if (q <= 0) return B[0] + q * (B[1] - B[0]);
      if (q >= l) return B[l] + (q - l) * (B[l] - B[l - 1]);
      const i = Math.floor(q);
      return B[i] + (q - i) * (B[i + 1] - B[i]);
    };
    const idx = (B: number[], x: number) => Math.round(pos(B, x));
    // Line the drops up when both songs have one; otherwise first downbeat ↔ first beat of the edit.
    const refAnchor = refBeats.drop !== null ? idx(RB, refBeats.drop) : Math.round(pos(RB, t.slots[0].start));
    const newAnchor =
      refBeats.drop !== null && song.beats.drop !== null
        ? idx(NB, song.beats.drop)
        : idx(NB, song.beats.downbeats.find((d) => d > 0.2) ?? NB[0]);
    let offset = newAnchor - refAnchor;
    // Don't start before the song does.
    const firstPos = pos(RB, t.slots[0].start) + offset;
    if (firstPos < 0) offset += Math.ceil(-firstPos / 4) * 4;
    const start = time(NB, pos(RB, t.slots[0].start) + offset);
    musicStart = start;
    toNew = (tRef: number) => time(NB, pos(RB, tRef) + offset) - start;
    remapped = true;
  } else if (song?.beats) {
    musicStart = song.beats.downbeats.find((d) => d > 0.2) ?? 0;
  }

  // --- Clips ---------------------------------------------------------------------
  const pick = makePicker(pool, rand);
  const k = Math.max(0, o.fxIntensity);
  const clips: Clip[] = [];
  let need = 0; // source seconds the edit uses
  let reusedShots = 0;
  let flip = false;
  const weak: { at: number; label: ShotLabel }[] = [];
  let matchedShots = 0;
  // A moment that was already used gets a different crop, so repeats don't look identical.
  const vary = (c: Clip, reused: number): Clip => {
    if (reused < 0.3) return c;
    reusedShots++;
    flip = !flip;
    return { ...c, scale: 1.28, focusX: flip ? 0.3 : 0.7, focusY: 0.45 };
  };
  const note = (sh: { match?: number }, s: (typeof t.slots)[number]) => {
    if (sh.match === undefined || !s.label) return;
    matchedShots++;
    if (sh.match < 0.5) weak.push({ at: s.start, label: s.label });
  };
  for (const s of t.slots) {
    const a = toNew(s.start);
    const b = toNew(s.end);
    const d = b - a;
    if (d <= 0.01) continue;
    const ratio = d / (s.end - s.start);
    const transition = clips.length ? { ...s.transition } : { type: "none" as const, dur: 0.2 };
    const fxAll = k > 0 ? s.fx.map((f) => ({ ...f, at: f.at * ratio, dur: f.dur * ratio, intensity: Math.min(1.5, f.intensity * k) })) : [];
    const base = (m: MediaAsset, inS: number, outS: number, speed: number, tr: Clip["transition"], fx: Clip["fx"]): Clip => ({
      id: newId(),
      mediaId: m.id,
      in: inS,
      out: outS,
      speed: Math.max(0.1, speed),
      volume: o.keepClipAudio ? 0.5 : 0,
      muted: !o.keepClipAudio,
      fit: "cover",
      focusX: 0.5,
      focusY: 0.5,
      scale: 1,
      grade: { ...t.grade },
      zooms: [],
      transition: tr,
      fx,
    });
    const phases = s.speedPhases?.length ? s.speedPhases : null;
    if (!phases) {
      need += d * s.speed;
      const sh = pick(d * s.speed, s.motion, s.label);
      note(sh, s);
      clips.push(vary(base(sh.m, sh.s, sh.s + sh.len, sh.len / d, transition, fxAll), sh.reused));
      continue;
    }
    // Velocity ramp inside the shot: one source moment, split into phases with their own speeds.
    const phaseDur = phases.map((ph) => ph.dur * ratio);
    const srcNeed = phases.reduce((acc, ph, i) => acc + phaseDur[i] * ph.speed, 0);
    const sh = pick(srcNeed, Math.max(s.motion, 0.6), s.label);
    note(sh, s);
    need += srcNeed;
    const sc = sh.len / srcNeed; // < 1 when the clip is shorter than needed
    const firstIdx = clips.length;
    let src = sh.s;
    let tl = 0;
    phases.forEach((ph, i) => {
      const dur = phaseDur[i];
      if (dur <= 0.005) return;
      const len = dur * ph.speed * sc;
      const local = fxAll.filter((f) => f.at >= tl - 1e-6 && f.at < tl + dur).map((f) => ({ ...f, at: f.at - tl }));
      if (ph.speed >= 1.8) local.push({ at: 0, type: "blur", intensity: 0.5 * Math.max(k, 0.5), dur: dur * 0.9 });
      clips.push(base(sh.m, src, src + len, len / dur, i === 0 ? transition : { type: "none", dur: 0.2 }, local));
      src += len;
      tl += dur;
    });
    if (sh.reused >= 0.3) {
      const v = vary(clips[firstIdx], sh.reused);
      for (let q = firstIdx; q < clips.length; q++) clips[q] = { ...clips[q], scale: v.scale, focusX: v.focusX, focusY: v.focusY };
    }
  }

  // --- How well the footage covered the edit ------------------------------------------
  const warnings: string[] = [];
  const have = pool.reduce((acc, m) => acc + (m.kind === "video" ? m.duration : 1.5), 0);
  if (have < need * 1.1) {
    const more = Math.max(3, Math.ceil(need * 1.5 - have));
    warnings.push(
      `Your clips have about ${have.toFixed(0)}s of footage and this edit uses about ${need.toFixed(0)}s${reusedShots ? `, so ${reusedShots} shot${reusedShots === 1 ? " reuses" : "s reuse"} footage with a different crop` : ""}. Add about ${more}s more footage for a cleaner copy.`,
    );
  } else if (reusedShots) {
    warnings.push(`${reusedShots} shot${reusedShots === 1 ? " reuses a moment" : "s reuse moments"} with a different crop — there weren't enough good, fitting moments. More footage will avoid repeats.`);
  }
  if (weak.length) {
    const kinds = [...new Set(weak.map((w) => describe(w.label)))].slice(0, 3);
    warnings.push(`${weak.length} of ${matchedShots} shots had no close match in your footage. To get closer to the reference, film: ${kinds.join("; ")}.`);
  }
  const total = clips.reduce((sum, c) => sum + (c.out - c.in) / c.speed, 0);

  // --- Music -------------------------------------------------------------------------
  const media = [...p.media];
  let audio: AudioItem[] = p.audio.filter((x) => x.kind !== "music");
  if (o.music === "original" && t.music) {
    if (!media.some((m) => m.id === t.music!.id)) media.push(t.music);
    audio = [
      ...audio,
      { id: newId(), mediaId: t.music.id, start: 0, in: t.slots[0].start, out: Math.min(t.music.duration, t.slots[0].start + total + 0.05), volume: 1, duck: false, fadeIn: 0, fadeOut: 0.3, kind: "music" },
    ];
  } else if (song) {
    // Muffle the music wherever the copied edit drops into slow-mo.
    const muffle: [number, number][] = [];
    if (song.muffledFile) {
      let acc = 0;
      for (const c of clips) {
        const d = (c.out - c.in) / c.speed;
        if (c.speed < 0.6 && d > 0.12) {
          const last = muffle[muffle.length - 1];
          if (last && acc - last[1] < 0.05) last[1] = acc + d;
          else muffle.push([acc, acc + d]);
        }
        acc += d;
      }
    }
    audio = [
      ...audio,
      {
        id: newId(),
        mediaId: song.id,
        start: 0,
        in: musicStart,
        out: Math.min(song.duration, musicStart + total + 0.05),
        volume: 1,
        duck: false,
        fadeIn: 0,
        fadeOut: 0.5,
        kind: "music",
        ...(muffle.length ? { muffle } : {}),
      },
    ];
  }

  // --- Text, captions, look ---------------------------------------------------------
  const tplTexts = new Set(t.texts.map((x) => x.text.trim().toLowerCase()));
  const texts = p.texts.filter((x) => x.role !== "title" && x.role !== "hook" && !(o.keepTexts && tplTexts.has(x.text.trim().toLowerCase())));
  if (o.keepTexts) {
    for (const x of t.texts) {
      const s = Math.max(0, toNew(x.start));
      const e = Math.min(total, toNew(x.end));
      if (e - s > 0.1) texts.push({ ...x, id: newId(), start: s, end: e });
    }
  }
  const aspect = o.matchAspect ? t.aspect : p.aspect;
  const hasWords = p.media.some((m) => m.transcript?.words.length);
  const next: Project = {
    ...p,
    media,
    aspect,
    width: ASPECTS[aspect].width,
    height: ASPECTS[aspect].height,
    clips,
    audio,
    texts,
    look: { ...t.look },
    captions: t.captions && hasWords ? { ...defaultCaptions(aspect), ...p.captions, ...stripUndefined(t.captions), enabled: true } : { ...p.captions, enabled: false },
    templateId: t.id,
  };
  const how = o.music === "original" ? "with the original sound" : song ? (remapped ? `re-timed to the beat of ${song.name}` : `with ${song.name}`) : "without music";
  const matchNote = matchedShots ? `, shots matched by what they show (${matchedShots - weak.length}/${matchedShots} close matches)` : "";
  return {
    project: next,
    summary: `Copied “${t.name}”: ${clips.length} shots from your ${pool.length} clip${pool.length === 1 ? "" : "s"}, ${total.toFixed(1)}s, ${how}${matchNote}.`,
    warnings,
  };
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null)) as Partial<T>;
}
