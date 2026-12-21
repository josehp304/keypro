import type {
  Aspect,
  AudioItem,
  CaptionStyle,
  Clip,
  Grade,
  MediaAsset,
  Project,
  TextOverlay,
} from "./types";

export const ASPECTS: Record<Aspect, { width: number; height: number; label: string; hint: string }> = {
  "9:16": { width: 1080, height: 1920, label: "9:16", hint: "Reels · Shorts · TikTok" },
  "16:9": { width: 1920, height: 1080, label: "16:9", hint: "YouTube" },
  "1:1": { width: 1080, height: 1080, label: "1:1", hint: "Square feed" },
  "4:5": { width: 1080, height: 1350, label: "4:5", hint: "Instagram feed" },
};

/** Fonts shipped in public/fonts (work offline, identical in preview and export). */
export const FONTS: { family: string; file: string; weight: string; label: string }[] = [
  { family: "Montserrat", file: "Montserrat-900.woff2", weight: "900", label: "Montserrat Black" },
  { family: "Montserrat", file: "Montserrat-700.woff2", weight: "700", label: "Montserrat Bold" },
  { family: "Anton", file: "Anton.woff2", weight: "400", label: "Anton" },
  { family: "Bebas Neue", file: "BebasNeue.woff2", weight: "400", label: "Bebas Neue" },
  { family: "Poppins", file: "Poppins-800.woff2", weight: "800", label: "Poppins ExtraBold" },
  { family: "Inter", file: "Inter-600.woff2", weight: "600", label: "Inter SemiBold" },
  { family: "Bangers", file: "Bangers.woff2", weight: "400", label: "Bangers" },
  { family: "Archivo Black", file: "ArchivoBlack.woff2", weight: "400", label: "Archivo Black" },
  { family: "Noto Sans Malayalam", file: "NotoSansMalayalam-700.woff2", weight: "700", label: "Noto Sans Malayalam" },
];

export const FONT_FAMILIES = Array.from(new Set(FONTS.map((f) => f.family)));

/** CSS font stack: falls back to Malayalam font so mixed-language text renders. */
export const fontStack = (family: string) =>
  `"${family}", "Noto Sans Malayalam", system-ui, sans-serif`;

export const fontWeightFor = (family: string) => {
  const f = FONTS.filter((x) => x.family === family);
  return f.length ? Math.max(...f.map((x) => Number(x.weight))) : 700;
};

export const defaultGrade = (): Grade => ({
  preset: "none",
  brightness: 1,
  contrast: 1,
  saturation: 1,
  vignette: 0,
});

export const defaultCaptions = (aspect: Aspect = "9:16"): CaptionStyle => ({
  enabled: true,
  fontFamily: "Montserrat",
  fontSize: aspect === "16:9" ? 64 : 84,
  color: "#FFFFFF",
  highlightColor: "#FFE600",
  highlightBg: "",
  strokeColor: "#000000",
  strokeWidth: 10,
  shadow: true,
  uppercase: true,
  wordsPerPage: 3,
  animation: "pop",
  y: aspect === "16:9" ? 0.82 : 0.68,
  emojis: true,
  maxWidth: 0.86,
});

export function newProject(id: string, name: string, aspect: Aspect): Project {
  const { width, height } = ASPECTS[aspect];
  const now = Date.now();
  return {
    id,
    name,
    createdAt: now,
    updatedAt: now,
    aspect,
    width,
    height,
    fps: 30,
    background: "#000000",
    media: [],
    clips: [],
    texts: [],
    audio: [],
    captions: defaultCaptions(aspect),
    wordMeta: {},
  };
}

export function clipFromMedia(id: string, m: MediaAsset): Clip {
  return {
    id,
    mediaId: m.id,
    in: 0,
    out: m.kind === "image" ? 3 : m.duration,
    speed: 1,
    volume: 1,
    fit: "cover",
    focusX: 0.5,
    focusY: 0.5,
    scale: 1,
    grade: defaultGrade(),
    zooms: [],
    transition: { type: "none", dur: 0.3 },
  };
}

export function audioFromMedia(id: string, m: MediaAsset, start: number): AudioItem {
  return {
    id,
    mediaId: m.id,
    start,
    in: 0,
    out: m.duration,
    volume: 0.35,
    duck: true,
    fadeIn: 0.5,
    fadeOut: 1,
    kind: "music",
  };
}

export const TEXT_PRESETS: { name: string; patch: Partial<TextOverlay> }[] = [
  {
    name: "Hook (big, top)",
    patch: {
      text: "WAIT FOR IT…",
      y: 0.2,
      fontFamily: "Montserrat",
      fontSize: 96,
      color: "#FFFFFF",
      background: "",
      stroke: "#000000",
      uppercase: true,
      animation: "pop",
      role: "hook",
    },
  },
  {
    name: "Label box",
    patch: {
      text: "Step 1",
      y: 0.15,
      fontFamily: "Archivo Black",
      fontSize: 64,
      color: "#000000",
      background: "#FFE600",
      stroke: "",
      uppercase: false,
      animation: "slide-up",
      role: "label",
    },
  },
  {
    name: "Title (clean)",
    patch: {
      text: "Your title here",
      y: 0.5,
      fontFamily: "Inter",
      fontSize: 72,
      color: "#FFFFFF",
      background: "",
      stroke: "",
      uppercase: false,
      animation: "fade",
      role: "title",
    },
  },
  {
    name: "Call to action",
    patch: {
      text: "Follow for part 2 👉",
      y: 0.82,
      fontFamily: "Poppins",
      fontSize: 60,
      color: "#FFFFFF",
      background: "#E11D48",
      stroke: "",
      uppercase: false,
      animation: "bounce",
      role: "cta",
    },
  },
  {
    name: "Meme (impact)",
    patch: {
      text: "WHEN THE CODE WORKS",
      y: 0.12,
      fontFamily: "Anton",
      fontSize: 100,
      color: "#FFFFFF",
      background: "",
      stroke: "#000000",
      uppercase: true,
      animation: "none",
    },
  },
];

export function newText(id: string, start: number, patch: Partial<TextOverlay> = {}): TextOverlay {
  return {
    id,
    text: "Text",
    start,
    end: start + 2.5,
    x: 0.5,
    y: 0.5,
    fontFamily: "Montserrat",
    fontSize: 80,
    color: "#FFFFFF",
    background: "",
    stroke: "#000000",
    uppercase: false,
    animation: "pop",
    maxWidth: 0.85,
    ...patch,
  };
}
