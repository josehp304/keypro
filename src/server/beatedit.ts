// Music-driven auto editor: cuts footage on the beat with velocity ramps,
// stutters and beat-synced effects (car edits, sports, montages).
import type { AudioItem, BeatFx, Clip, MediaAsset, Project, ShotLabel, Transition } from "../lib/types";
import { BEAT_PRESETS, type BeatEditOptions, type Pace } from "../lib/beatedit";
import { newText } from "../lib/defaults";
import { SFX, sfxAsset, type SfxName } from "../lib/sfx";
import { newId } from "./store";
import { labelAt, labelSim, momentQuality, poolSharpRef } from "./footage";

export function rng(seed: number) {
  let a = seed >>> 0 || 1;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BAR_PATTERNS: Record<Pace, number[][]> = {
  chill: [[4], [2, 2], [4]],
  normal: [[2, 1, 1], [1, 1, 2], [2, 2], [1, 1, 1, 1]],
  insane: [[1, 1, 1, 1], [1, 1, 1, 0.5, 0.5], [0.5, 0.5, 1, 1, 1], [1, 1, 0.5, 0.5, 0.5, 0.5], [1, 1, 1, 1]],
};

type SegKind = "build" | "normal" | "velocity" | "stutter";
interface Seg {
  a: number; // beat position (fractional index into beats)
  b: number;
  kind: SegKind;
  barStart: boolean;
  isDrop: boolean;
}

export interface BeatEditResult {
  project: Project;
  summary: string;
}

/**
 * Picks source moments from a pool of clips/photos: prefers the wanted amount of
 * movement, avoids reusing the same moment and avoids cuts already baked into the footage.
 */
export interface PickedMoment {
  m: MediaAsset;
  s: number;
  len: number;
  /** 0..1 how much of this moment was already used by an earlier shot. */
  reused: number;
  /** Content match with the wanted label (0..1), when both are known. */
  match?: number;
}

/**
 * Picks the best source moment for each shot: movement that fits the shot, what it shows
 * (when the shot has an AI label), technical quality (sharp, exposed, steady) and variety.
 */
export function makePicker(pool: MediaAsset[], rand: () => number) {
  const usedRanges = new Map<string, [number, number][]>();
  let lastMedia = "";
  const sharpRef = poolSharpRef(pool);
  const anyLabels = pool.some((m) => m.labels?.length);
  const motionScore = (m: MediaAsset, s: number, len: number) => {
    const mo = m.motion;
    if (!mo || !mo.values.length) return 0.5;
    const a = Math.floor(s * mo.rate);
    const b = Math.max(a + 1, Math.ceil((s + len) * mo.rate));
    let sum = 0;
    let n = 0;
    for (let i = a; i < Math.min(b, mo.values.length); i++) {
      sum += mo.values[i];
      n++;
    }
    return n ? sum / n : 0.3;
  };
  return (srcLen: number, wantMotion: number, want?: ShotLabel): PickedMoment => {
    const contentOn = !!want && anyLabels;
    const noise = contentOn ? 0.25 : 0.5;
    let best: PickedMoment & { score: number } = { m: pool[0], s: 0, len: Math.min(srcLen, pool[0].kind === "image" ? srcLen : pool[0].duration), reused: 0, score: -Infinity };
    for (const m of pool) {
      if (m.kind === "image") {
        // Stills: any length works; prefer the least used photo (and the best match).
        const uses = usedRanges.get(m.id)?.length ?? 0;
        const lab = m.labels?.[0]?.label;
        const match = contentOn && lab ? labelSim(want!, lab) : undefined;
        const score = 0.8 - uses * 0.9 + rand() * noise - (m.id === lastMedia ? 0.5 : 0) + (match !== undefined ? 1.3 * match : 0) + (lab?.score ? 0.4 * ((lab.score - 5) / 5) : 0);
        if (score > best.score) best = { m, s: 0, len: srcLen, reused: uses ? 1 : 0, match, score };
        continue;
      }
      const len = Math.min(srcLen, Math.max(0.1, m.duration - 0.05));
      const step = Math.max(0.2, len / 3);
      for (let s = 0; s + len <= m.duration - 0.02; s += step) {
        let score = 1 - Math.abs(motionScore(m, s, len) - wantMotion) + rand() * noise;
        // Technical quality: blurry, dark/blown-out and jittery moments lose.
        score += 0.9 * (momentQuality(m, s, len, sharpRef, wantMotion) - 0.6);
        // What it shows.
        const lab = labelAt(m, s, len);
        const match = contentOn && lab ? labelSim(want!, lab) : undefined;
        if (match !== undefined) score += 1.3 * match;
        else if (contentOn) score += 1.3 * 0.45; // unknown content: neutral, not a mismatch
        if (lab?.score) score += 0.4 * ((lab.score - 5) / 5);
        let reused = 0;
        for (const [ua, ub] of usedRanges.get(m.id) ?? []) {
          const ov = Math.min(ub, s + len) - Math.max(ua, s);
          if (ov > 0) reused = Math.max(reused, ov / len);
        }
        score -= 1.6 * reused;
        if (m.motion?.cuts.some((c) => c > s + 0.05 && c < s + len - 0.05)) score -= 2;
        if (m.id === lastMedia && pool.length > 1) score -= 0.35;
        if (score > best.score) best = { m, s, len, reused, match, score };
      }
    }
    if (!usedRanges.has(best.m.id)) usedRanges.set(best.m.id, []);
    usedRanges.get(best.m.id)!.push([best.s, best.s + best.len]);
    lastMedia = best.m.id;
    const { score: _score, ...picked } = best;
    return picked;
  };
}

export function buildBeatEdit(p: Project, opt: BeatEditOptions): BeatEditResult {
  const preset = BEAT_PRESETS.find((x) => x.id === opt.presetId) ?? BEAT_PRESETS[0];
  const pace: Pace = opt.pace ?? preset.pace;
  const rand = rng(opt.seed || 1);
  const chance = (pr: number) => rand() < pr;
  const music = p.media.find((m) => m.id === opt.musicMediaId);
  if (!music?.beats || music.beats.beats.length < 8) throw new Error("Couldn't find a beat in that song. Try a track with drums.");
  const B = music.beats.beats;
  const beatsPerSec = (B.length - 1) / (B[B.length - 1] - B[0]);

  // Footage pool: videos on the timeline, else every uploaded video.
  const used = new Set(p.clips.map((c) => c.mediaId));
  const visual = (m: MediaAsset) => (m.kind === "video" || m.kind === "image") && m.id !== music.id;
  let pool = opt.footageIds?.length ? p.media.filter((m) => visual(m) && opt.footageIds!.includes(m.id)) : [];
  if (!pool.length) pool = p.media.filter((m) => visual(m) && used.has(m.id));
  if (!pool.length) pool = p.media.filter(visual);
  if (!pool.length) throw new Error("Upload some clips or photos first (Media tab).");

  // --- Where the music starts and ends -------------------------------------
  const idxOf = (t: number) => {
    let best = 0;
    for (let i = 0; i < B.length; i++) if (Math.abs(B[i] - t) < Math.abs(B[best] - t)) best = i;
    return best;
  };
  const downIdx = new Set(music.beats.downbeats.map(idxOf));
  const dropIdx = music.beats.drop !== null ? idxOf(music.beats.drop) : -1;
  let startIdx: number;
  if (opt.startAtDrop && dropIdx >= 0) startIdx = Math.max(0, dropIdx - 8);
  else startIdx = [...downIdx].filter((i) => B[i] >= 0.2).sort((a, b) => a - b)[0] ?? 0;
  const barPhase = startIdx; // bars counted from here
  const L = Math.min(180, opt.length > 0 ? opt.length : 30);
  let endIdx = startIdx;
  while (endIdx + 1 < B.length && B[endIdx + 1] - B[startIdx] <= L) endIdx++;
  // End on a bar line when possible.
  const barEnd = endIdx - ((endIdx - barPhase) % 4);
  if (barEnd - startIdx >= 8) endIdx = barEnd;
  if (endIdx - startIdx < 4) throw new Error("The song is too short for an edit.");

  const beatTime = (pos: number) => {
    const i = Math.floor(pos);
    if (i >= B.length - 1) return B[B.length - 1] + (pos - (B.length - 1)) / beatsPerSec;
    return B[i] + (B[i + 1] - B[i]) * (pos - i);
  };
  const musicStart = B[startIdx];
  const tl = (pos: number) => beatTime(pos) - musicStart; // timeline seconds

  // --- Segment plan --------------------------------------------------------
  const segs: Seg[] = [];
  let pos = startIdx;
  while (pos < endIdx - 1e-6) {
    const inBuild = dropIdx >= 0 && pos < dropIdx - 1e-6;
    if (inBuild) {
      const step = Math.min(preset.build.beatsPerCut >= 4 && pace === "insane" ? 2 : preset.build.beatsPerCut, dropIdx - pos);
      segs.push({ a: pos, b: pos + Math.max(0.5, step), kind: "build", barStart: (pos - barPhase) % 4 === 0, isDrop: false });
      pos += Math.max(0.5, step);
      continue;
    }
    // One bar after the drop (or a whole song with no detectable drop).
    const barLen = Math.min(4, endIdx - pos);
    const pats = BAR_PATTERNS[pace];
    let pattern = [...pats[Math.floor(rand() * pats.length)]];
    let kinds: SegKind[] = pattern.map(() => "normal");
    const isDropBar = Math.abs(pos - dropIdx) < 1e-6;
    if (!isDropBar && barLen >= 4 && chance(preset.velocity)) {
      pattern = [2, ...(pace === "chill" ? [2] : [1, 1])];
      kinds = ["velocity", ...pattern.slice(1).map(() => "normal" as SegKind)];
    }
    if (!isDropBar && barLen >= 4 && chance(preset.stutter) && pattern.reduce((s, v) => s + v, 0) === 4) {
      // Replace the last beat with a stutter burst.
      let acc = 0;
      const np: number[] = [];
      const nk: SegKind[] = [];
      for (let i = 0; i < pattern.length && acc < 3; i++) {
        const v = Math.min(pattern[i], 3 - acc);
        np.push(v);
        nk.push(kinds[i]);
        acc += v;
      }
      pattern = [...np, 1];
      kinds = [...nk, "stutter"];
    }
    let a = pos;
    pattern.forEach((len, i) => {
      if (a >= pos + barLen - 1e-6) return;
      const b = Math.min(a + len, pos + barLen);
      segs.push({ a, b, kind: kinds[i], barStart: i === 0, isDrop: isDropBar && i === 0 });
      a = b;
    });
    pos += barLen;
  }

  // --- Shot picking (prefer movement, avoid reusing footage & built-in cuts) --
  const pick = makePicker(pool, rand);

  // --- Build clips with effects ---------------------------------------------
  const k = Math.max(0, opt.fxIntensity);
  const clips: Clip[] = [];
  const mk = (m: MediaAsset, inS: number, outS: number, speed: number, transition: Transition, fx: BeatFx[]): Clip => ({
    id: newId(),
    mediaId: m.id,
    in: inS,
    out: Math.max(inS + 0.04, outS),
    speed,
    volume: opt.keepEngineSound ? 0.45 : 0,
    muted: !opt.keepEngineSound,
    fit: "cover",
    focusX: 0.5,
    focusY: 0.5,
    scale: 1,
    grade: { ...preset.grade },
    zooms: [],
    transition,
    fx: k > 0 ? fx : [],
  });
  /** Effects for beats that land inside [a, b) of a segment, relative to clip start. */
  const beatFxFor = (seg: Seg, a: number, b: number): BeatFx[] => {
    const out: BeatFx[] = [];
    if (seg.kind === "build") return out;
    for (let bp = Math.ceil(a - 1e-6); bp < b - 1e-6; bp++) {
      const at = tl(bp) - tl(a);
      const isDown = downIdx.has(bp);
      if (seg.isDrop && bp === Math.round(seg.a)) {
        for (const type of preset.dropFx) out.push({ at, type, intensity: Math.min(1.5, 1.2 * k), dur: type === "flash" ? 0.35 : type === "strobe" ? 0.5 : 0.4 });
        continue;
      }
      for (const f of preset.beatFx) {
        if (f.downbeatOnly && !isDown) continue;
        if (chance(f.chance * (isDown ? 1.2 : 0.9))) out.push({ at, type: f.type, intensity: f.intensity * k, dur: f.dur });
      }
    }
    return out;
  };

  const sfxAt: { name: SfxName; at: number; volume: number }[] = [];
  let first = true;
  for (const seg of segs) {
    const t0 = tl(seg.a);
    const t1 = tl(seg.b);
    const d = t1 - t0;
    if (d <= 0) continue;
    let tr: Transition = { type: "none", dur: 0.2 };
    if (!first) {
      if (seg.kind === "build") tr = { ...preset.build.transition };
      else if (seg.barStart && !seg.isDrop && preset.barTransition && chance(preset.barTransitionChance)) tr = { ...preset.barTransition };
      if (["whip", "zoom", "slide"].includes(tr.type) && preset.sfx?.whoosh) sfxAt.push({ name: "whoosh", at: t0, volume: 0.55 });
      if (tr.type === "glitch" && preset.sfx?.glitch) sfxAt.push({ name: "glitch", at: t0, volume: 0.5 });
    }
    first = false;
    if (seg.isDrop && preset.sfx?.impact) sfxAt.push({ name: "impact", at: t0, volume: 0.8 });
    if (seg.barStart && !seg.isDrop && seg.kind !== "build" && preset.sfx?.pops && chance(preset.sfx.pops)) sfxAt.push({ name: "exhaust-pop", at: t0 + (t1 - t0) * 0.5, volume: 0.6 });

    if (seg.kind === "build") {
      const speed = preset.build.speed;
      const s = pick(d * speed, 0.35);
      const sp = s.len / d; // shrink speed if the footage is shorter than needed
      clips.push(mk(s.m, s.s, s.s + s.len, Math.max(0.2, sp), tr, []));
    } else if (seg.kind === "velocity") {
      // Speed ramp across 2 beats: fast through the first beat, slow-mo lands exactly on the next beat.
      const mid = Math.min(seg.b, seg.a + 1);
      const dA = tl(mid) - t0;
      const dB = t1 - tl(mid);
      // Curved (2026 style): ease 1.6x → 3.2x into the beat, slam to 0.2x, ease back to 0.55x. Classic: 2.4x → 0.4x.
      const parts = preset.curve
        ? [
            { d: dA * 0.45, sp: 1.6, fast: true },
            { d: dA * 0.55, sp: 3.2, fast: true },
            { d: dB * 0.6, sp: 0.2, fast: false },
            { d: dB * 0.4, sp: 0.55, fast: false },
          ]
        : [
            { d: dA, sp: 2.4, fast: true },
            { d: dB, sp: 0.4, fast: false },
          ];
      const need = parts.reduce((acc, p) => acc + p.d * p.sp, 0);
      const s = pick(need, 0.7);
      const scale = s.len / need;
      let src = s.s;
      let tAt = t0;
      let firstSlow = true;
      parts.forEach((part, i) => {
        if (part.d <= 0.005) return;
        const len = part.d * part.sp * scale;
        const fx: BeatFx[] = [];
        if (part.fast) fx.push({ at: 0, type: "blur", intensity: (part.sp > 2.5 ? 0.7 : 0.4) * k, dur: part.d * 0.95 });
        if (!part.fast && firstSlow) {
          fx.push({ at: 0, type: "zoom", intensity: 1.1 * k, dur: Math.min(0.6, part.d) }, { at: 0, type: "shake", intensity: 0.7 * k, dur: 0.3 });
          firstSlow = false;
        }
        // Beat hits that fall inside this part.
        const local = beatFxFor(seg, seg.a, seg.b)
          .map((f) => ({ ...f, at: f.at - (tAt - t0) }))
          .filter((f) => f.at > 0.01 && f.at < part.d);
        clips.push(mk(s.m, src, src + len, part.sp * scale, i === 0 ? tr : { type: "none", dur: 0.2 }, [...fx, ...local]));
        src += len;
        tAt += part.d;
      });
      if (preset.sfx?.turbo && chance(0.5)) sfxAt.push({ name: "turbo", at: t0, volume: 0.5 });
    } else if (seg.kind === "stutter") {
      // Same moment repeated 4× in 16th notes, each hit a bit harder.
      const q = d / 4;
      const s = pick(q * 1.0, 0.8);
      for (let r = 0; r < 4; r++) {
        clips.push(
          mk(s.m, s.s, s.s + s.len, s.len / q, r === 0 ? tr : { type: "none", dur: 0.2 }, [
            { at: 0, type: "zoom", intensity: (0.4 + r * 0.25) * k, dur: q },
            ...(r % 2 ? [{ at: 0, type: "rgb" as const, intensity: 0.8 * k, dur: q * 0.8 }] : []),
          ]),
        );
      }
    } else {
      const speed = pace === "chill" ? 0.75 : 1;
      const s = pick(d * speed, 0.75);
      clips.push(mk(s.m, s.s, s.s + s.len, Math.max(0.2, s.len / d), tr, beatFxFor(seg, seg.a, seg.b)));
    }
  }

  // --- Hook: heavy effects on every beat for the first seconds ------------------
  if (preset.hook && k > 0) {
    let acc = 0;
    const starts = clips.map((c) => {
      const st = acc;
      acc += (c.out - c.in) / c.speed;
      return st;
    });
    for (let bp = startIdx; bp <= endIdx; bp++) {
      const t = tl(bp);
      if (t >= preset.hook.seconds) break;
      const ci = starts.findIndex((st, i) => t >= st - 1e-6 && t < (starts[i + 1] ?? Infinity));
      if (ci < 0) continue;
      const c = clips[ci];
      c.fx = [...(c.fx ?? []), ...preset.hook.fx.map((type) => ({ at: Math.max(0, t - starts[ci]), type, intensity: Math.min(1.5, 1.1 * k), dur: type === "flash" ? 0.15 : 0.22 }))];
      if (preset.sfx?.glitch && bp % 2 === 0) sfxAt.push({ name: "glitch", at: t, volume: 0.45 });
    }
  }

  // --- Muffled music while the footage is in slow-mo -----------------------------
  const muffle: [number, number][] = [];
  if (preset.muffleSlowmo && music.muffledFile) {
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

  // --- Photo dumps: a soft shutter on each photo --------------------------------
  if (preset.sfx?.shutter) {
    let acc = 0;
    for (const c of clips) {
      const m = pool.find((x) => x.id === c.mediaId);
      if (m?.kind === "image") sfxAt.push({ name: "shutter", at: acc, volume: 0.4 });
      acc += (c.out - c.in) / c.speed;
    }
  }

  // --- Music, title, look ------------------------------------------------------
  const editLen = tl(endIdx);
  const musicItem: AudioItem = {
    id: newId(),
    mediaId: music.id,
    start: 0,
    in: musicStart,
    out: Math.min(music.duration, musicStart + editLen + 0.05),
    volume: 1,
    duck: false,
    fadeIn: 0,
    fadeOut: Math.min(0.6, editLen / 10),
    kind: "music",
    ...(muffle.length ? { muffle } : {}),
  };
  // Riser into the drop (needs a build-up before it).
  if (preset.sfx?.riser && dropIdx > startIdx + 2) sfxAt.push({ name: "riser", at: tl(dropIdx), volume: 0.45 });
  const useSfx = opt.sfx !== false && sfxAt.length > 0;
  const sfxMedia = new Map<string, ReturnType<typeof sfxAsset>>();
  const sfxItems: AudioItem[] = useSfx
    ? sfxAt
        .filter((x) => x.at - SFX[x.name].lead >= 0 && x.at < editLen)
        .map((x) => {
          const a = sfxAsset(x.name);
          sfxMedia.set(a.id, a);
          return { id: newId(), mediaId: a.id, start: Math.max(0, x.at - SFX[x.name].lead), in: 0, out: a.duration, volume: x.volume, duck: false, fadeIn: 0, fadeOut: 0, kind: "sfx" as const };
        })
    : [];
  const next: Project = {
    ...p,
    clips,
    media: [...p.media, ...[...sfxMedia.values()].filter((m) => !p.media.some((x) => x.id === m.id))],
    audio: [...p.audio.filter((a) => a.kind === "voice"), musicItem, ...sfxItems],
    texts: p.texts.filter((t) => t.role !== "title"),
    captions: { ...p.captions, enabled: false },
    look: { ...preset.look },
    templateId: `beat:${preset.id}`,
  };
  if ((opt.title ?? "").trim()) {
    const at = dropIdx >= 0 && dropIdx >= startIdx ? tl(dropIdx) : 0;
    const dur = Math.max(1.2, tl(Math.min(endIdx, (dropIdx >= startIdx ? dropIdx : startIdx) + 4)) - at);
    const t = newText(newId(), at, {
      text: (opt.title ?? "").trim(),
      y: p.aspect === "16:9" ? 0.5 : 0.42,
      fontFamily: preset.titleFont,
      fontSize: p.aspect === "16:9" ? 170 : 180,
      color: "#FFFFFF",
      stroke: "",
      background: "",
      uppercase: true,
      animation: "pop",
      maxWidth: 0.92,
      role: "title",
    });
    t.end = at + dur;
    next.texts.push(t);
  }
  const cuts = clips.length - 1;
  const summary = `${preset.name}: ${cuts} cuts in ${editLen.toFixed(1)}s at ${music.beats.bpm} BPM${music.beats.drop !== null && opt.startAtDrop ? ", starts 2 bars before the drop" : ""}.`;
  return { project: next, summary };
}
