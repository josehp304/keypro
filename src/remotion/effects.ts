import { Easing, interpolate } from "remotion";
import type { BeatFx, Clip, Grade, Zoom } from "../lib/types";

export const fileUrl = (baseUrl: string, file: string) => `${baseUrl}/api/files/${encodeURIComponent(file)}`;

const easeOut = Easing.bezier(0.16, 1, 0.3, 1);

/** Punch-in zoom factor at a given source time. */
export function zoomAt(zooms: Zoom[], srcTime: number): number {
  let best = 1;
  for (const z of zooms) {
    if (srcTime < z.at || srcTime > z.at + z.dur) continue;
    const local = srcTime - z.at;
    const inT = Math.min(0.14, z.dur / 3);
    const outT = Math.min(0.18, z.dur / 3);
    let k = 1;
    if (local < inT) k = easeOut(local / inT);
    else if (local > z.dur - outT) k = 1 - easeOut((local - (z.dur - outT)) / outT);
    best = Math.max(best, 1 + (z.scale - 1) * k);
  }
  return best;
}

/** CSS filter + overlay layers for a colour grade. */
export function gradeStyle(g: Grade): { filter: string; overlays: { background: string; mixBlendMode: string; opacity: number }[] } {
  let b = g.brightness;
  let c = g.contrast;
  let s = g.saturation;
  const extra: string[] = [];
  const overlays: { background: string; mixBlendMode: string; opacity: number }[] = [];
  switch (g.preset) {
    case "vivid":
      s *= 1.15;
      c *= 1.05;
      break;
    case "warm":
      extra.push("sepia(0.12)");
      s *= 1.08;
      overlays.push({ background: "#ff9a3c", mixBlendMode: "soft-light", opacity: 0.25 });
      break;
    case "cool":
      extra.push("hue-rotate(-6deg)");
      overlays.push({ background: "#3c8dff", mixBlendMode: "soft-light", opacity: 0.22 });
      break;
    case "teal-orange":
      c *= 1.06;
      overlays.push({ background: "linear-gradient(180deg,#00b3b3 0%,#ff8a3d 100%)", mixBlendMode: "soft-light", opacity: 0.35 });
      break;
    case "film":
      extra.push("sepia(0.18)");
      c *= 0.94;
      s *= 0.9;
      overlays.push({ background: "#2a2440", mixBlendMode: "lighten", opacity: 0.18 });
      break;
    case "bw":
      extra.push("grayscale(1)");
      c *= 1.12;
      break;
    case "moody":
      s *= 0.85;
      b *= 0.96;
      c *= 1.1;
      overlays.push({ background: "#0f3b4a", mixBlendMode: "soft-light", opacity: 0.35 });
      break;
  }
  const filter = [`brightness(${b.toFixed(3)})`, `contrast(${c.toFixed(3)})`, `saturate(${s.toFixed(3)})`, ...extra].join(" ");
  if (g.vignette > 0) {
    overlays.push({
      background: `radial-gradient(ellipse at center, rgba(0,0,0,0) 45%, rgba(0,0,0,${Math.min(0.95, g.vignette * 1.6)}) 100%)`,
      mixBlendMode: "normal",
      opacity: 1,
    });
  }
  return { filter, overlays };
}

export interface TransitionFx {
  opacity: number;
  scale: number;
  translateX: number; // % of width
  blur: number; // px
  flash: number; // white overlay opacity
  glitch: number; // 0..1 intensity
}

export function transitionIn(c: Clip, t: number): TransitionFx {
  const fx: TransitionFx = { opacity: 1, scale: 1, translateX: 0, blur: 0, flash: 0, glitch: 0 };
  const d = Math.max(0.05, c.transition.dur);
  if (c.transition.type === "none" || t >= d) return fx;
  const p = Math.min(1, Math.max(0, t / d));
  const e = easeOut(p);
  switch (c.transition.type) {
    case "fade":
      fx.opacity = p;
      break;
    case "flash":
      fx.flash = 1 - p;
      fx.scale = 1 + 0.06 * (1 - e);
      break;
    case "zoom":
      fx.scale = 1 + 0.35 * (1 - e);
      fx.blur = 10 * (1 - e);
      break;
    case "slide":
      fx.translateX = 100 * (1 - e);
      break;
    case "whip":
      fx.translateX = 45 * (1 - e);
      fx.blur = 28 * (1 - p);
      fx.scale = 1 + 0.1 * (1 - e);
      break;
    case "glitch":
      fx.glitch = 1 - p;
      break;
  }
  return fx;
}

/** Fade in/out & ducking envelope for a music track. */
export function musicVolume(opts: {
  base: number;
  localT: number;
  length: number;
  fadeIn: number;
  fadeOut: number;
  timelineT: number;
  speech: [number, number][] | null;
}): number {
  const { base, localT, length, fadeIn, fadeOut, timelineT, speech } = opts;
  let v = base;
  if (fadeIn > 0) v *= interpolate(localT, [0, fadeIn], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  if (fadeOut > 0) v *= interpolate(localT, [length - fadeOut, length], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  if (speech) {
    // Smoothly lower to 25% while someone is talking.
    const ramp = 0.25;
    let duck = 0;
    for (const [a, b] of speech) {
      if (timelineT < a - ramp || timelineT > b + ramp) continue;
      if (timelineT < a) duck = Math.max(duck, 1 - (a - timelineT) / ramp);
      else if (timelineT > b) duck = Math.max(duck, 1 - (timelineT - b) / ramp);
      else duck = 1;
    }
    v *= 1 - 0.75 * duck;
  }
  return Math.max(0, Math.min(2, v));
}

// ---------------------------------------------------------------------------
// Beat effects (shake, punch zoom, flash, RGB glitch, strobe, blur, B&W, invert)
// ---------------------------------------------------------------------------
export interface FxState {
  tx: number; // % of width
  ty: number; // % of height
  rot: number; // deg
  scale: number;
  flash: number;
  rgb: number;
  strobe: number;
  blur: number; // px
  gray: number;
  invert: number;
}

const noise = (t: number, a: number, b: number) => Math.sin(t * a) * 0.6 + Math.sin(t * b + 1.3) * 0.4;

export function beatFxAt(fx: BeatFx[] | undefined, t: number): FxState {
  const s: FxState = { tx: 0, ty: 0, rot: 0, scale: 1, flash: 0, rgb: 0, strobe: 0, blur: 0, gray: 0, invert: 0 };
  if (!fx?.length) return s;
  for (const f of fx) {
    if (t < f.at || t > f.at + f.dur) continue;
    const p = Math.min(1, Math.max(0, (t - f.at) / Math.max(0.01, f.dur)));
    const decay = 1 - p;
    const k = f.intensity;
    switch (f.type) {
      case "shake": {
        const amp = 2.4 * k * Math.pow(decay, 1.4);
        s.tx += amp * noise(t, 97.3, 61.7);
        s.ty += amp * 0.8 * noise(t, 83.1, 47.9);
        s.rot += 1.8 * k * decay * noise(t, 71.3, 39.1);
        break;
      }
      case "zoom":
        s.scale *= 1 + 0.16 * k * (1 - easeOut(p));
        break;
      case "flash":
        s.flash = Math.max(s.flash, Math.min(1, k) * decay * decay);
        break;
      case "rgb":
        s.rgb = Math.max(s.rgb, Math.min(1, k) * decay);
        s.tx += 0.8 * k * decay * Math.sign(Math.sin(t * 120));
        break;
      case "strobe":
        s.strobe = Math.max(s.strobe, Math.floor(t * 20) % 2 ? Math.min(1, k) * 0.9 : 0);
        break;
      case "blur":
        s.blur = Math.max(s.blur, 14 * k * Math.sin(Math.PI * Math.min(1, p * 1.2)));
        break;
      case "bw":
        s.gray = 1;
        break;
      case "push":
        // Smooth push-in (zoom ramp) over the whole duration.
        s.scale *= 1 + 0.25 * k * Easing.inOut(Easing.quad)(p);
        break;
      case "invert":
        s.invert = 1;
        break;
    }
  }
  return s;
}
