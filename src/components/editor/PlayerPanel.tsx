"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Player, type PlayerRef } from "@remotion/player";
import { Main } from "@/remotion/Main";
import { splitAtPlayhead, useEditor, usePlayhead } from "@/lib/store";
import { fmtTime, projectDuration } from "@/lib/timeline";
import type { CompositionProps } from "@/lib/types";
import { Button, Icon } from "../ui";

export function PlayerPanel() {
  const project = useEditor((s) => s.project)!;
  const selection = useEditor((s) => s.selection);
  const ref = useRef<PlayerRef>(null);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 300, h: 500 });
  const playing = usePlayhead((s) => s.playing);
  const time = usePlayhead((s) => s.time);

  const fps = project.fps;
  const duration = projectDuration(project);
  const durationInFrames = Math.max(1, Math.round(duration * fps));
  const inputProps = useMemo<CompositionProps>(() => ({ project, baseUrl: "" }), [project]);

  // Fit the composition inside the available area.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const W = el.clientWidth - 32;
      const H = el.clientHeight - 24;
      const s = Math.min(W / project.width, H / project.height);
      setSize({ w: Math.max(80, project.width * s), h: Math.max(80, project.height * s) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [project.width, project.height]);

  useEffect(() => {
    const p = ref.current;
    if (!p) return;
    usePlayhead.getState().setPlayer(p, fps);
    const onFrame = (e: { detail: { frame: number } }) => usePlayhead.getState().setTime(e.detail.frame / fps);
    const onPlay = () => usePlayhead.getState().setPlaying(true);
    const onPause = () => usePlayhead.getState().setPlaying(false);
    p.addEventListener("frameupdate", onFrame);
    p.addEventListener("play", onPlay);
    p.addEventListener("pause", onPause);
    p.addEventListener("ended", onPause);
    return () => {
      p.removeEventListener("frameupdate", onFrame);
      p.removeEventListener("play", onPlay);
      p.removeEventListener("pause", onPause);
      p.removeEventListener("ended", onPause);
    };
  }, [fps]);

  const selectedText = selection?.type === "text" ? project.texts.find((t) => t.id === selection.id) : undefined;
  const scale = size.w / project.width;

  // Drag a selected text overlay directly on the preview.
  const dragText = (e: React.PointerEvent) => {
    if (!selectedText) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const ox = selectedText.x;
    const oy = selectedText.y;
    const move = (ev: PointerEvent) => {
      const nx = Math.min(1, Math.max(0, ox + (ev.clientX - startX) / size.w));
      const ny = Math.min(1, Math.max(0, oy + (ev.clientY - startY) / size.h));
      useEditor.getState().update((d) => {
        const t = d.texts.find((x) => x.id === selectedText.id);
        if (t) {
          t.x = Math.abs(nx - 0.5) < 0.015 ? 0.5 : nx; // snap to centre
          t.y = ny;
        }
      }, `drag-${selectedText.id}`);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-ink-950">
      <div ref={box} className="relative flex min-h-0 flex-1 items-center justify-center">
        <div className="relative shadow-[0_0_0_1px_var(--color-ink-700),0_20px_60px_rgba(0,0,0,0.5)]" style={{ width: size.w, height: size.h }}>
          <Player
            ref={ref}
            component={Main}
            inputProps={inputProps}
            durationInFrames={durationInFrames}
            compositionWidth={project.width}
            compositionHeight={project.height}
            fps={fps}
            style={{ width: size.w, height: size.h }}
            clickToPlay={!selectedText}
            doubleClickToFullscreen
            spaceKeyToPlayOrPause={false}
            numberOfSharedAudioTags={8}
            acknowledgeRemotionLicense
          />
          {selectedText ? (
            <div
              onPointerDown={dragText}
              title="Drag to move"
              className="absolute cursor-move border-2 border-dashed border-volt/80 bg-volt/5"
              style={{
                left: selectedText.x * size.w - (selectedText.maxWidth * project.width * scale) / 2,
                top: selectedText.y * size.h - selectedText.fontSize * scale * 0.9,
                width: selectedText.maxWidth * project.width * scale,
                height: selectedText.fontSize * scale * 1.8,
              }}
            />
          ) : null}
          {project.clips.length === 0 && project.texts.length === 0 ? (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center text-ink-400">
              <Icon name="upload" size={28} />
              <div className="text-sm">Upload a video in the Media tab, then click it to add it to the timeline.</div>
            </div>
          ) : null}
        </div>
      </div>
      <div className="flex h-11 shrink-0 items-center justify-center gap-2 border-t border-ink-800 bg-ink-900 px-3">
        <Button size="sm" onClick={() => usePlayhead.getState().seek(0)} title="Go to start (Home)">
          ⏮
        </Button>
        <button
          onClick={() => usePlayhead.getState().toggle()}
          className="grid h-8 w-8 place-items-center rounded-full bg-ink-100 text-ink-950 hover:bg-white"
          title="Play / pause (Space)"
        >
          <Icon name={playing ? "pause" : "play"} size={14} />
        </button>
        <Button size="sm" onClick={() => usePlayhead.getState().seek(duration - 1 / fps)} title="Go to end">
          ⏭
        </Button>
        <span className="w-32 text-center font-mono text-xs tabular-nums text-ink-300">
          {fmtTime(time, true, fps)} / {fmtTime(duration)}
        </span>
        <Button size="sm" onClick={splitAtPlayhead} title="Split clip at playhead (S)">
          <Icon name="split" /> Split
        </Button>
      </div>
    </div>
  );
}
