// Built-in sound effects (procedurally generated, royalty-free) — files in public/sfx.
import type { MediaAsset } from "./types";

export const SFX = {
  whoosh: { label: "Whoosh", duration: 0.73, lead: 0.35 }, // lead = seconds before the hit where the sound should start
  impact: { label: "Impact", duration: 1.44, lead: 0.02 },
  "bass-drop": { label: "Bass drop", duration: 2.04, lead: 0.0 },
  riser: { label: "Riser", duration: 1.65, lead: 1.5 },
  "exhaust-pop": { label: "Exhaust pops", duration: 0.37, lead: 0.0 },
  turbo: { label: "Turbo flutter", duration: 1.04, lead: 0.1 },
  shutter: { label: "Camera shutter", duration: 0.21, lead: 0.02 },
  glitch: { label: "Glitch", duration: 0.39, lead: 0.0 },
} as const;

export type SfxName = keyof typeof SFX;
export const SFX_NAMES = Object.keys(SFX) as SfxName[];

/** The project-media entry for a built-in sound effect (file is copied into data/media on server start). */
export function sfxAsset(name: SfxName): MediaAsset {
  return { id: `sfx-${name}`, name: `SFX · ${SFX[name].label}`, kind: "audio", file: `sfx-${name}.mp3`, duration: SFX[name].duration, hasAudio: true };
}
