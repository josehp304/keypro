"use client";
import { create } from "zustand";
import { produce, type Draft } from "immer";
import type { PlayerRef } from "@remotion/player";
import type { Project, TrendTemplate } from "./types";
import { clipDuration, layoutClips } from "./timeline";

export type Selection =
  | { type: "clip"; id: string }
  | { type: "text"; id: string }
  | { type: "audio"; id: string }
  | { type: "word"; id: string } // `${mediaId}:${index}`
  | null;

interface EditorState {
  project: Project | null;
  past: Project[];
  future: Project[];
  lastMergeKey: string | null;
  lastMergeAt: number;
  selection: Selection;
  saveState: "idle" | "dirty" | "saving" | "saved" | "error";
  busy: string | null;
  aiWorking: boolean;
  toast: { msg: string; kind: "info" | "error" } | null;
  templates: TrendTemplate[];

  load: (p: Project) => void;
  /** Replace project from the server (e.g. after an AI edit) but keep undo. */
  replace: (p: Project) => void;
  update: (fn: (d: Draft<Project>) => void, mergeKey?: string) => void;
  undo: () => void;
  redo: () => void;
  select: (s: Selection) => void;
  setSaveState: (s: EditorState["saveState"]) => void;
  setBusy: (b: string | null) => void;
  setAiWorking: (b: boolean) => void;
  notify: (msg: string, kind?: "info" | "error") => void;
  setTemplates: (t: TrendTemplate[]) => void;
}

const HISTORY = 80;

export const useEditor = create<EditorState>((set, get) => ({
  project: null,
  past: [],
  future: [],
  lastMergeKey: null,
  lastMergeAt: 0,
  selection: null,
  saveState: "idle",
  busy: null,
  aiWorking: false,
  toast: null,
  templates: [],

  load: (p) => set({ project: p, past: [], future: [], selection: null, saveState: "saved" }),
  replace: (p) => {
    const cur = get().project;
    set({
      project: p,
      past: cur ? [...get().past, cur].slice(-HISTORY) : get().past,
      future: [],
      lastMergeKey: null,
      saveState: "saved",
    });
  },
  update: (fn, mergeKey) => {
    const cur = get().project;
    if (!cur) return;
    const next = produce(cur, fn);
    if (next === cur) return;
    const now = Date.now();
    const merge = mergeKey && mergeKey === get().lastMergeKey && now - get().lastMergeAt < 1200;
    set({
      project: next,
      past: merge ? get().past : [...get().past, cur].slice(-HISTORY),
      future: [],
      lastMergeKey: mergeKey ?? null,
      lastMergeAt: now,
      saveState: "dirty",
    });
  },
  undo: () => {
    const { past, project, future } = get();
    if (!past.length || !project) return;
    // The chat transcript is not part of undo history.
    const prev = { ...past[past.length - 1], chat: project.chat };
    set({ project: prev, past: past.slice(0, -1), future: [project, ...future], saveState: "dirty", lastMergeKey: null });
  },
  redo: () => {
    const { past, project, future } = get();
    if (!future.length || !project) return;
    const next = { ...future[0], chat: project.chat };
    set({ project: next, future: future.slice(1), past: [...past, project], saveState: "dirty", lastMergeKey: null });
  },
  select: (s) => set({ selection: s }),
  setSaveState: (s) => set({ saveState: s }),
  setBusy: (b) => set({ busy: b }),
  setAiWorking: (b) => set({ aiWorking: b }),
  notify: (msg, kind = "info") => {
    set({ toast: { msg, kind } });
    setTimeout(() => {
      if (get().toast?.msg === msg) set({ toast: null });
    }, kind === "error" ? 7000 : 3500);
  },
  setTemplates: (t) => set({ templates: t }),
}));

// ---------- Playhead (kept separate so 30fps updates don't re-render the whole editor) ----------

interface PlayheadState {
  time: number;
  playing: boolean;
  player: PlayerRef | null;
  fps: number;
  setPlayer: (p: PlayerRef | null, fps: number) => void;
  setTime: (t: number) => void;
  setPlaying: (b: boolean) => void;
  seek: (t: number) => void;
  toggle: () => void;
}

export const usePlayhead = create<PlayheadState>((set, get) => ({
  time: 0,
  playing: false,
  player: null,
  fps: 30,
  setPlayer: (player, fps) => set({ player, fps }),
  setTime: (time) => set({ time }),
  setPlaying: (playing) => set({ playing }),
  seek: (t) => {
    const { player, fps } = get();
    const time = Math.max(0, t);
    set({ time });
    player?.seekTo(Math.round(time * fps));
  },
  toggle: () => {
    const { player } = get();
    if (!player) return;
    if (player.isPlaying()) player.pause();
    else player.play();
  },
}));

// ---------- Editing helpers ----------

export function splitAtPlayhead() {
  const { project, update, notify } = useEditor.getState();
  const t = usePlayhead.getState().time;
  if (!project) return;
  const pc = layoutClips(project).find((c) => t > c.start + 0.05 && t < c.end - 0.05);
  if (!pc) return notify("Move the playhead over a clip to split it");
  const src = pc.clip.in + (t - pc.start) * pc.clip.speed;
  update((d) => {
    const i = d.clips.findIndex((c) => c.id === pc.clip.id);
    const a = d.clips[i];
    const b = { ...JSON.parse(JSON.stringify(a)), id: Math.random().toString(36).slice(2, 14), in: src, transition: { type: "none", dur: 0.2 } };
    a.out = src;
    a.zooms = a.zooms.filter((z) => z.at < src);
    b.zooms = b.zooms.filter((z: { at: number }) => z.at >= src);
    d.clips.splice(i + 1, 0, b);
  });
}

export function deleteSelection() {
  const { selection, update, select } = useEditor.getState();
  if (!selection) return;
  update((d) => {
    if (selection.type === "clip") d.clips = d.clips.filter((c) => c.id !== selection.id);
    if (selection.type === "text") d.texts = d.texts.filter((c) => c.id !== selection.id);
    if (selection.type === "audio") d.audio = d.audio.filter((c) => c.id !== selection.id);
    if (selection.type === "word") d.wordMeta[selection.id] = { ...d.wordMeta[selection.id], hidden: true };
  });
  select(null);
}

/** Deletes the current clip and ripples, or the part of the clip before/after the playhead. */
export function trimToPlayhead(side: "start" | "end") {
  const { project, update } = useEditor.getState();
  const t = usePlayhead.getState().time;
  if (!project) return;
  const pc = layoutClips(project).find((c) => t > c.start && t < c.end);
  if (!pc) return;
  const src = pc.clip.in + (t - pc.start) * pc.clip.speed;
  update((d) => {
    const c = d.clips.find((x) => x.id === pc.clip.id)!;
    if (side === "start") c.in = src;
    else c.out = src;
  });
  if (side === "start") usePlayhead.getState().seek(pc.start);
}

export const uid = () => Math.random().toString(36).slice(2, 14);

export { clipDuration };
