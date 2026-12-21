// Presets for music-driven "edits" (car edits, sports, gaming montages).
import type { FxType, Grade, Look, Transition } from "./types";

export type Pace = "chill" | "normal" | "insane";

export interface BeatEditPreset {
  id: string;
  category: "cars" | "montage" | "instagram";
  name: string;
  emoji: string;
  description: string;
  pace: Pace;
  grade: Grade;
  look: Look;
  /** Cut style before the drop (build-up). */
  build: { beatsPerCut: number; speed: number; transition: Transition };
  /** Probability per bar of a fast→slow "velocity" speed ramp after the drop. */
  velocity: number;
  /** Probability per bar of a stutter (same shot repeated in quick bursts). */
  stutter: number;
  /** Effects fired on beats after the drop, with the chance of each. */
  beatFx: { type: FxType; chance: number; downbeatOnly?: boolean; intensity: number; dur: number }[];
  dropFx: FxType[];
  /** Occasional transition on bar starts after the drop. */
  barTransition: Transition | null;
  barTransitionChance: number;
  titleFont: string;
  /** Photos (not just videos) work well in this style. */
  photos?: boolean;
  /** Smooth curved velocity ramps (ease into the beat, slam to slow-mo, ease out) instead of 2-step. */
  curve?: boolean;
  /** Low-pass the music while the footage is in slow-mo (2026 car-edit signature). */
  muffleSlowmo?: boolean;
  /** Automatic sound effects. */
  sfx?: { whoosh?: boolean; impact?: boolean; pops?: number; shutter?: boolean; glitch?: boolean; riser?: boolean; turbo?: boolean };
  /** Extra-heavy effects on every beat for the first N seconds (scroll-stopping hook). */
  hook?: { seconds: number; fx: FxType[] };
}

export const BEAT_PRESETS: BeatEditPreset[] = [
  {
    id: "phonk",
    category: "cars",
    name: "Phonk Car Edit",
    emoji: "🏎️",
    description: "Insane cuts on every beat, stutters, velocity ramps, shake + RGB glitch on the 808s, B&W flashes, dark moody grade.",
    pace: "insane",
    grade: { preset: "moody", brightness: 0.96, contrast: 1.25, saturation: 1.05, vignette: 0.45 },
    look: { letterbox: 0, grain: 0.25 },
    build: { beatsPerCut: 2, speed: 0.5, transition: { type: "flash", dur: 0.15 } },
    velocity: 0.45,
    stutter: 0.3,
    beatFx: [
      { type: "shake", chance: 0.65, intensity: 1, dur: 0.28 },
      { type: "zoom", chance: 0.5, intensity: 1, dur: 0.3 },
      { type: "rgb", chance: 0.3, downbeatOnly: true, intensity: 1, dur: 0.22 },
      { type: "bw", chance: 0.18, downbeatOnly: true, intensity: 1, dur: 0.4 },
    ],
    dropFx: ["flash", "shake", "zoom", "rgb"],
    barTransition: { type: "whip", dur: 0.18 },
    barTransitionChance: 0.2,
    titleFont: "Anton",
    curve: true,
    muffleSlowmo: true,
    sfx: { whoosh: true, impact: true, pops: 0.2, riser: true },
  },
  {
    id: "cinematic-car",
    category: "cars",
    name: "Cinematic Car",
    emoji: "🎬",
    description: "Slow-mo build, cinema bars, teal & orange, cuts every bar then every beat after the drop with smooth zoom punches.",
    pace: "normal",
    grade: { preset: "teal-orange", brightness: 1, contrast: 1.12, saturation: 1.05, vignette: 0.3 },
    look: { letterbox: 0.1, grain: 0.15 },
    build: { beatsPerCut: 4, speed: 0.5, transition: { type: "fade", dur: 0.35 } },
    velocity: 0.35,
    stutter: 0.05,
    beatFx: [
      { type: "zoom", chance: 0.45, intensity: 0.7, dur: 0.35 },
      { type: "shake", chance: 0.2, downbeatOnly: true, intensity: 0.5, dur: 0.25 },
    ],
    dropFx: ["flash", "zoom"],
    barTransition: { type: "zoom", dur: 0.25 },
    barTransitionChance: 0.15,
    titleFont: "Bebas Neue",
    curve: true,
    muffleSlowmo: true,
    sfx: { whoosh: true, impact: true, riser: true },
  },
  {
    id: "jdm-night",
    category: "cars",
    name: "JDM Night",
    emoji: "🌃",
    description: "Cool neon grade, glitch hits, strobe on the drop, velocity edits and whip pans.",
    pace: "insane",
    grade: { preset: "cool", brightness: 0.98, contrast: 1.18, saturation: 1.25, vignette: 0.35 },
    look: { letterbox: 0, grain: 0.3 },
    build: { beatsPerCut: 2, speed: 0.6, transition: { type: "glitch", dur: 0.2 } },
    velocity: 0.5,
    stutter: 0.25,
    beatFx: [
      { type: "rgb", chance: 0.45, intensity: 1, dur: 0.2 },
      { type: "shake", chance: 0.45, intensity: 0.8, dur: 0.25 },
      { type: "invert", chance: 0.08, downbeatOnly: true, intensity: 1, dur: 0.1 },
    ],
    dropFx: ["strobe", "rgb", "shake"],
    barTransition: { type: "whip", dur: 0.18 },
    barTransitionChance: 0.3,
    titleFont: "Bebas Neue",
    curve: true,
    sfx: { whoosh: true, impact: true, glitch: true, turbo: true },
  },
  {
    id: "hype-sport",
    category: "montage",
    name: "Hype / Sports",
    emoji: "⚡",
    description: "Punchy vivid colour, flash cuts and zoom pulses on the beat. Good for sports, gym and bike edits.",
    pace: "normal",
    grade: { preset: "vivid", brightness: 1.03, contrast: 1.12, saturation: 1.3, vignette: 0.2 },
    look: { letterbox: 0, grain: 0 },
    build: { beatsPerCut: 2, speed: 0.75, transition: { type: "none", dur: 0.2 } },
    velocity: 0.25,
    stutter: 0.15,
    beatFx: [
      { type: "zoom", chance: 0.6, intensity: 0.9, dur: 0.3 },
      { type: "flash", chance: 0.15, downbeatOnly: true, intensity: 0.6, dur: 0.15 },
      { type: "shake", chance: 0.3, intensity: 0.7, dur: 0.25 },
    ],
    dropFx: ["flash", "zoom", "shake"],
    barTransition: { type: "flash", dur: 0.15 },
    barTransitionChance: 0.2,
    titleFont: "Montserrat",
  },
  {
    id: "smooth",
    category: "cars",
    name: "Smooth Showcase",
    emoji: "✨",
    description: "Calm, premium dealership look: cuts every bar, slow-mo, crossfades, film grade, no shake.",
    pace: "chill",
    grade: { preset: "film", brightness: 1.02, contrast: 1.05, saturation: 0.95, vignette: 0.25 },
    look: { letterbox: 0.08, grain: 0.1 },
    build: { beatsPerCut: 4, speed: 0.6, transition: { type: "fade", dur: 0.5 } },
    velocity: 0.1,
    stutter: 0,
    beatFx: [{ type: "zoom", chance: 0.25, downbeatOnly: true, intensity: 0.4, dur: 0.6 }],
    dropFx: ["zoom"],
    barTransition: { type: "fade", dur: 0.35 },
    barTransitionChance: 0.5,
    titleFont: "Inter",
  },
  {
    id: "velocity",
    category: "instagram",
    name: "Velocity Edit",
    emoji: "🌀",
    description: "The Instagram velocity trend: every bar ramps fast → slow-mo right on the beat, with blur, flashes and zoom punches.",
    pace: "normal",
    grade: { preset: "vivid", brightness: 1.02, contrast: 1.15, saturation: 1.2, vignette: 0.25 },
    look: { letterbox: 0, grain: 0.1 },
    build: { beatsPerCut: 2, speed: 0.5, transition: { type: "none", dur: 0.2 } },
    velocity: 0.9,
    stutter: 0.1,
    beatFx: [
      { type: "zoom", chance: 0.5, intensity: 0.9, dur: 0.3 },
      { type: "flash", chance: 0.15, downbeatOnly: true, intensity: 0.7, dur: 0.15 },
    ],
    dropFx: ["flash", "zoom", "shake"],
    barTransition: null,
    barTransitionChance: 0,
    titleFont: "Montserrat",
    curve: true,
    muffleSlowmo: true,
    sfx: { whoosh: true, impact: true },
  },
  {
    id: "photo-dump",
    category: "instagram",
    name: "Photo Dump Beat Sync",
    emoji: "📸",
    description: "Photos and short clips flashing on every beat with zoom pulses, warm film grain. Works great with just photos.",
    pace: "insane",
    grade: { preset: "warm", brightness: 1.03, contrast: 1.05, saturation: 1.05, vignette: 0.2 },
    look: { letterbox: 0, grain: 0.35 },
    build: { beatsPerCut: 1, speed: 1, transition: { type: "none", dur: 0.2 } },
    velocity: 0,
    stutter: 0.1,
    beatFx: [{ type: "zoom", chance: 0.7, intensity: 0.6, dur: 0.25 }],
    dropFx: ["flash", "zoom"],
    barTransition: { type: "flash", dur: 0.12 },
    barTransitionChance: 0.15,
    titleFont: "Poppins",
    photos: true,
  },
  {
    id: "travel",
    category: "montage",
    name: "Travel Montage",
    emoji: "✈️",
    description: "Whip pans between shots, warm vivid colour, speed ramps on landscapes, cuts that follow the bars.",
    pace: "normal",
    grade: { preset: "warm", brightness: 1.03, contrast: 1.08, saturation: 1.2, vignette: 0.2 },
    look: { letterbox: 0, grain: 0.1 },
    build: { beatsPerCut: 4, speed: 0.6, transition: { type: "fade", dur: 0.3 } },
    velocity: 0.3,
    stutter: 0.05,
    beatFx: [{ type: "zoom", chance: 0.35, intensity: 0.6, dur: 0.4 }],
    dropFx: ["flash", "zoom"],
    barTransition: { type: "whip", dur: 0.22 },
    barTransitionChance: 0.55,
    titleFont: "Bebas Neue",
    photos: true,
  },
  {
    id: "gym",
    category: "montage",
    name: "Gym Motivation",
    emoji: "💪",
    description: "Dark gritty grade, black & white hits on the 808s, shake on every rep, fast cuts after the drop.",
    pace: "insane",
    grade: { preset: "moody", brightness: 0.95, contrast: 1.3, saturation: 0.7, vignette: 0.5 },
    look: { letterbox: 0, grain: 0.35 },
    build: { beatsPerCut: 2, speed: 0.5, transition: { type: "none", dur: 0.2 } },
    velocity: 0.3,
    stutter: 0.25,
    beatFx: [
      { type: "shake", chance: 0.6, intensity: 0.9, dur: 0.25 },
      { type: "bw", chance: 0.3, downbeatOnly: true, intensity: 1, dur: 0.45 },
      { type: "zoom", chance: 0.35, intensity: 0.8, dur: 0.3 },
    ],
    dropFx: ["flash", "shake", "bw"],
    barTransition: null,
    barTransitionChance: 0,
    titleFont: "Anton",
  },
  {
    id: "phonk-2026",
    category: "cars",
    name: "Phonk Velocity 2026",
    emoji: "💨",
    description: "This year's car-edit look: 7–15 s, smooth 4x → 0.1x ramps slamming on the bass, music muffles in slow-mo, turbo + exhaust pops, cool JDM grade.",
    pace: "normal",
    grade: { preset: "cool", brightness: 0.97, contrast: 1.22, saturation: 1.1, vignette: 0.4 },
    look: { letterbox: 0, grain: 0.15 },
    build: { beatsPerCut: 2, speed: 0.45, transition: { type: "none", dur: 0.2 } },
    velocity: 0.7,
    stutter: 0.15,
    beatFx: [
      { type: "shake", chance: 0.5, intensity: 1, dur: 0.3 },
      { type: "zoom", chance: 0.45, intensity: 1, dur: 0.3 },
      { type: "flash", chance: 0.12, downbeatOnly: true, intensity: 0.7, dur: 0.15 },
    ],
    dropFx: ["flash", "shake", "zoom"],
    barTransition: { type: "whip", dur: 0.16 },
    barTransitionChance: 0.25,
    titleFont: "Anton",
    curve: true,
    muffleSlowmo: true,
    sfx: { whoosh: true, impact: true, pops: 0.3, turbo: true, riser: true },
  },
  {
    id: "glitch-hook",
    category: "instagram",
    name: "Glitch Hook",
    emoji: "📺",
    description: "Scroll-stopping first 2 seconds: RGB glitch, strobe and flashes on every beat, then it settles into clean beat-synced cuts.",
    pace: "normal",
    grade: { preset: "vivid", brightness: 1.02, contrast: 1.12, saturation: 1.15, vignette: 0.2 },
    look: { letterbox: 0, grain: 0.1 },
    build: { beatsPerCut: 1, speed: 1, transition: { type: "glitch", dur: 0.15 } },
    velocity: 0.15,
    stutter: 0.2,
    beatFx: [
      { type: "zoom", chance: 0.4, intensity: 0.8, dur: 0.3 },
      { type: "rgb", chance: 0.15, downbeatOnly: true, intensity: 0.8, dur: 0.2 },
    ],
    dropFx: ["flash", "rgb", "shake"],
    barTransition: { type: "glitch", dur: 0.15 },
    barTransitionChance: 0.3,
    titleFont: "Archivo Black",
    hook: { seconds: 2, fx: ["rgb", "flash", "shake"] },
    sfx: { glitch: true, impact: true },
  },
  {
    id: "amv",
    category: "montage",
    name: "AMV / Anime Edit",
    emoji: "⚔️",
    description: "Hard beat sync with 2 cuts per beat on the drop, invert & strobe hits, shake and zoom transitions, vivid colour. Works with anime clips or any footage.",
    pace: "insane",
    grade: { preset: "vivid", brightness: 1.03, contrast: 1.18, saturation: 1.35, vignette: 0.2 },
    look: { letterbox: 0, grain: 0.1 },
    build: { beatsPerCut: 2, speed: 0.6, transition: { type: "zoom", dur: 0.2 } },
    velocity: 0.25,
    stutter: 0.35,
    beatFx: [
      { type: "shake", chance: 0.55, intensity: 0.9, dur: 0.22 },
      { type: "zoom", chance: 0.4, intensity: 1, dur: 0.25 },
      { type: "invert", chance: 0.1, downbeatOnly: true, intensity: 1, dur: 0.08 },
      { type: "strobe", chance: 0.06, downbeatOnly: true, intensity: 0.8, dur: 0.3 },
    ],
    dropFx: ["flash", "invert", "shake", "zoom"],
    barTransition: { type: "zoom", dur: 0.2 },
    barTransitionChance: 0.3,
    titleFont: "Bangers",
    curve: true,
    sfx: { whoosh: true, impact: true },
  },
  {
    id: "year-recap",
    category: "instagram",
    name: "Year Recap Dump",
    emoji: "🗓️",
    description: "The year-end photo dump: clean straight cuts every beat, no heavy effects, film grade and grain, a soft shutter click on each photo.",
    pace: "normal",
    grade: { preset: "film", brightness: 1.03, contrast: 1.02, saturation: 0.95, vignette: 0.25 },
    look: { letterbox: 0, grain: 0.3 },
    build: { beatsPerCut: 2, speed: 1, transition: { type: "none", dur: 0.2 } },
    velocity: 0,
    stutter: 0,
    beatFx: [],
    dropFx: [],
    barTransition: null,
    barTransitionChance: 0,
    titleFont: "Poppins",
    photos: true,
    sfx: { shutter: true },
  },
];


export interface BeatEditOptions {
  presetId: string;
  musicMediaId: string;
  length: number; // seconds, 0 = until footage/music runs out (max 90s)
  startAtDrop: boolean;
  pace?: Pace; // override preset
  fxIntensity: number; // 0..1.5
  keepEngineSound: boolean;
  title: string;
  seed: number;
  /** Videos to cut from (default: videos on the timeline, else all uploaded videos). */
  footageIds?: string[];
  /** Add the preset's automatic sound effects (default true). */
  sfx?: boolean;
}
