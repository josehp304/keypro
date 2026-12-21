// Shared data model for keypro. Used by the browser editor, the API routes
// and the Remotion composition (preview + export), so keep imports relative.

export type Aspect = "9:16" | "16:9" | "1:1" | "4:5";

/** A transcribed word. Times are in SOURCE seconds of its media file. */
export interface Word {
  text: string;
  start: number;
  end: number;
}

export interface Transcript {
  language?: string;
  provider?: string;
  words: Word[];
}

export type MediaKind = "video" | "audio" | "image";

export interface BeatInfo {
  bpm: number;
  beats: number[]; // source seconds
  downbeats: number[]; // first beat of each bar
  drop: number | null; // biggest energy jump (the "drop")
  /** Loudness per beat, 0..1 (same length as beats). */
  energy: number[];
}

export interface MotionInfo {
  rate: number; // samples per second
  values: number[]; // 0..1 amount of movement
  cuts: number[]; // hard scene cuts already in the footage (source seconds)
}

/** What a shot shows — from AI vision. Used to match reference shots to the user's footage. */
export interface ShotLabel {
  shot: "wide" | "medium" | "close" | "detail";
  subject: string; // car, wheel, interior, person, road, …
  view: string; // front, rear, side, three-quarter, top, inside, pov, none
  action: "moving" | "static";
  tags: string[];
  /** 1–10: how usable the frame is in a polished edit (sharp, exposed, framed, interesting). */
  score?: number;
}

/** Per-sample technical quality of a clip (same rate as `motion`). */
export interface QualityInfo {
  rate: number;
  sharp: number[]; // contrast-normalised detail; compare within a pool
  light: number[]; // 0..1 exposure goodness (0 = black / blown out)
  shake: number[]; // unwanted camera jitter, % of frame width
}

export interface MediaAsset {
  id: string;
  name: string;
  kind: MediaKind;
  /** File name inside data/media (served from /api/files/<file>). */
  file: string;
  duration: number;
  width?: number;
  height?: number;
  hasAudio: boolean;
  /** Small filmstrip / waveform previews for the timeline. */
  thumbs?: string;
  waveform?: string;
  transcript?: Transcript;
  /** Silent ranges in source seconds, from ffmpeg silencedetect. */
  silences?: [number, number][];
  beats?: BeatInfo;
  motion?: MotionInfo;
  quality?: QualityInfo;
  /** AI shot labels at sample times (source seconds). */
  labels?: { t: number; label: ShotLabel }[];
  /** Low-passed copy of a song, used to "muffle" the music during slow-mo. */
  muffledFile?: string;
}

export type GradePreset =
  | "none"
  | "vivid"
  | "warm"
  | "cool"
  | "teal-orange"
  | "film"
  | "bw"
  | "moody";

export interface Grade {
  preset: GradePreset;
  brightness: number; // 1 = unchanged
  contrast: number; // 1 = unchanged
  saturation: number; // 1 = unchanged
  vignette: number; // 0..1
}

/** Punch-in zoom. `at` is in SOURCE seconds of the clip's media. */
export interface Zoom {
  at: number;
  dur: number;
  scale: number;
}

export type TransitionType = "none" | "fade" | "flash" | "zoom" | "slide" | "whip" | "glitch";

export interface Transition {
  type: TransitionType;
  dur: number; // seconds
}

export type Fit = "cover" | "contain" | "blur";

export type FxType = "shake" | "flash" | "zoom" | "rgb" | "strobe" | "blur" | "bw" | "invert" | "push";

/** A short effect hit, e.g. on a beat. `at` is seconds since the clip starts on the timeline. */
export interface BeatFx {
  at: number;
  dur: number;
  type: FxType;
  intensity: number; // 0..1.5
}

/** A clip on the main video track. Clips play back-to-back. */
export interface Clip {
  id: string;
  mediaId: string;
  in: number; // source seconds
  out: number; // source seconds
  speed: number;
  volume: number; // 0..2
  muted?: boolean;
  fit: Fit;
  /** 0..1 — which part of the frame stays in view when cropping (reframe). */
  focusX: number;
  focusY: number;
  scale: number; // extra manual zoom, 1 = none
  grade: Grade;
  zooms: Zoom[];
  transition: Transition; // transition INTO this clip
  fx?: BeatFx[];
  /** Image clips have no source time; `out - in` is their display length. */
}

export type TextAnimation = "pop" | "fade" | "slide-up" | "typewriter" | "bounce" | "none";

export interface TextOverlay {
  id: string;
  text: string;
  start: number; // timeline seconds
  end: number;
  x: number; // 0..1, center of text box
  y: number; // 0..1
  fontFamily: string;
  fontSize: number; // px at composition resolution
  color: string;
  background: string; // "" for none
  stroke: string; // "" for none
  uppercase: boolean;
  animation: TextAnimation;
  maxWidth: number; // 0..1 of composition width
  role?: "hook" | "title" | "cta" | "label";
}

export type CaptionAnimation = "pop" | "bounce" | "karaoke" | "fade" | "slide" | "none";

export interface CaptionStyle {
  enabled: boolean;
  fontFamily: string;
  fontSize: number;
  color: string;
  highlightColor: string;
  /** Box drawn behind the active word ("" = none). */
  highlightBg: string;
  strokeColor: string;
  strokeWidth: number;
  shadow: boolean;
  uppercase: boolean;
  wordsPerPage: number;
  animation: CaptionAnimation;
  y: number; // 0..1, vertical centre of captions
  emojis: boolean;
  maxWidth: number; // 0..1
}

export interface WordMeta {
  emphasis?: boolean;
  emoji?: string;
  hidden?: boolean;
  text?: string; // manual correction
}

export interface AudioItem {
  id: string;
  mediaId: string;
  start: number; // timeline seconds
  in: number; // source seconds
  out: number; // source seconds
  volume: number;
  duck: boolean; // lower under speech
  fadeIn: number;
  fadeOut: number;
  kind: "music" | "sfx" | "voice";
  /** Timeline ranges where the music sounds muffled (low-pass), e.g. during slow-mo. */
  muffle?: [number, number][];
}

export interface Project {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  aspect: Aspect;
  width: number;
  height: number;
  fps: number;
  background: string;
  media: MediaAsset[];
  clips: Clip[];
  texts: TextOverlay[];
  audio: AudioItem[];
  captions: CaptionStyle;
  /** Per-word overrides, keyed `${mediaId}:${wordIndex}`. */
  wordMeta: Record<string, WordMeta>;
  templateId?: string;
  look?: Look;
  chat?: ChatMessage[];
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  at: number;
  /** Short human-readable list of what the AI changed. */
  changes?: string[];
  error?: boolean;
}

/** Whole-frame finishing touches. */
export interface Look {
  letterbox: number; // 0..0.2 — height of each cinema bar as a fraction of frame height
  grain: number; // 0..1
}

/** Props handed to the Remotion composition. */
export interface CompositionProps {
  project: Project;
  /** "" in the browser preview, "http://host:port" when exporting. */
  baseUrl: string;
  [key: string]: unknown;
}

// ---------- Trend templates ----------

export interface TrendTemplate {
  id: string;
  name: string;
  emoji: string;
  description: string;
  tags: string[];
  builtIn?: boolean;
  aspect?: Aspect;
  captions: Partial<CaptionStyle>;
  pacing: {
    removeSilences: boolean;
    minSilence: number; // seconds of silence before it is cut
    padding: number; // seconds of air kept around speech
    removeFillers: boolean;
  };
  zoom: {
    mode: "emphasis" | "interval" | "none";
    interval: number; // seconds between zooms in interval mode
    scale: number;
  };
  grade: Grade;
  transition: Transition;
  hook: {
    enabled: boolean;
    style: Partial<TextOverlay>;
  };
  /** Extra guidance for the LLM editor (tone, pacing, what to cut). */
  aiInstructions: string;
}

export interface RenderJob {
  id: string;
  projectId: string;
  status: "queued" | "bundling" | "rendering" | "done" | "error";
  progress: number; // 0..1
  output?: string; // file name in data/exports
  error?: string;
  createdAt: number;
  quality: "1080p" | "720p" | "480p";
}

export interface ClipSuggestion {
  start: number;
  end: number;
  title: string;
  hook: string;
  score: number; // 0..100
  reason: string;
}

// ---------- Copied edits (templates reverse-engineered from a reference video) ----------

export interface CopiedSlot {
  start: number; // seconds in the reference
  end: number;
  /** Fractional beat positions in the reference song (when the edit is beat-synced). */
  beatA?: number;
  beatB?: number;
  speed: number;
  /** Speed changes inside the shot (velocity ramps), times relative to the slot start. */
  speedPhases?: { at: number; dur: number; speed: number }[];
  motion: number; // 0..1 how much movement the reference shot had
  /** What the reference shot shows (AI vision), when available. */
  label?: ShotLabel;
  transition: Transition;
  fx: BeatFx[]; // `at` relative to the slot start
}

export interface CopiedTemplate {
  id: string;
  name: string;
  description: string;
  createdAt: number;
  aspect: Aspect;
  duration: number;
  thumb?: string; // file in data/media
  referenceFile: string; // the uploaded reference video (data/media)
  /** Legacy: older templates kept the reference soundtrack. New ones keep only its beat grid. */
  music?: MediaAsset;
  /** Beat grid of the reference soundtrack (the audio itself is not kept). */
  refBeats?: BeatInfo;
  bpm?: number;
  beatSynced: boolean;
  syncScore: number; // 0..1 share of cuts that land on a beat
  slots: CopiedSlot[];
  grade: Grade;
  look: Look;
  texts: TextOverlay[]; // times in reference seconds
  captions?: Partial<CaptionStyle> | null;
  notes?: string[];
  stats: { cuts: number; avgShot: number; flashes: number; shakes: number; bw: number; strobes: number; fades: number; zooms?: number; pushes?: number; ramps?: number; stutters?: number };
  /** How cuts were found. */
  detector?: "transnet" | "classic";
}
