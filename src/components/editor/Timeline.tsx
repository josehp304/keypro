"use client";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { deleteSelection, splitAtPlayhead, uid, useEditor, usePlayhead } from "@/lib/store";
import { layoutClips, projectDuration, timelineWords, fmtTime, clipDuration } from "@/lib/timeline";
import { newText } from "@/lib/defaults";
import { fileUrl } from "@/lib/api";
import { Button, Icon, cx } from "../ui";

const GUTTER = 76;
const ROWS = { ruler: 24, text: 34, video: 62, words: 26, audio: 40 };

/** Generic pointer drag helper reporting the horizontal delta in pixels. */
function startDrag(e: React.PointerEvent, onMove: (dx: number, ev: PointerEvent) => void, onEnd?: (dx: number) => void) {
  e.preventDefault();
  e.stopPropagation();
  const x0 = e.clientX;
  let dx = 0;
  const move = (ev: PointerEvent) => {
    dx = ev.clientX - x0;
    onMove(dx, ev);
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    onEnd?.(dx);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

export function Timeline() {
  const project = useEditor((s) => s.project)!;
  const selection = useEditor((s) => s.selection);
  const { update, select } = useEditor.getState();
  const scroller = useRef<HTMLDivElement>(null);
  const [pps, setPps] = useState(60); // pixels per second
  const [dragClip, setDragClip] = useState<{ id: string; dx: number } | null>(null);
  const duration = projectDuration(project);
  const placed = useMemo(() => layoutClips(project), [project]);
  const words = useMemo(() => timelineWords(project), [project]);
  const mediaById = useMemo(() => new Map(project.media.map((m) => [m.id, m])), [project.media]);
  const fitted = useRef(false);
  const [snapOn, setSnapOn] = useState(true);

  // Beat grid on the timeline (from any music track with detected beats).
  const beatGrid = useMemo(() => {
    const out: { t: number; down: boolean; drop: boolean }[] = [];
    for (const a of project.audio) {
      const b = mediaById.get(a.mediaId)?.beats;
      if (!b) continue;
      const downs = new Set(b.downbeats.map((x) => x.toFixed(3)));
      for (const x of b.beats) {
        if (x < a.in - 0.001 || x > a.out) continue;
        out.push({ t: a.start + (x - a.in), down: downs.has(x.toFixed(3)), drop: b.drop !== null && Math.abs(x - b.drop) < 0.01 });
      }
    }
    return out.sort((x, y) => x.t - y.t);
  }, [project.audio, mediaById]);
  const snap = (t: number) => {
    if (!snapOn || !beatGrid.length) return t;
    const tol = 8 / pps;
    let best = t;
    let bd = tol;
    for (const b of beatGrid) {
      const d = Math.abs(b.t - t);
      if (d < bd) {
        bd = d;
        best = b.t;
      }
    }
    return best;
  };

  const fit = () => {
    const w = (scroller.current?.clientWidth ?? 800) - GUTTER - 60;
    setPps(Math.max(4, Math.min(400, w / Math.max(duration, 1))));
  };
  useEffect(() => {
    if (!fitted.current && project.clips.length) {
      fitted.current = true;
      fit();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.clips.length]);

  const width = Math.max(duration + 10, 30) * pps;
  const sel = (type: "clip" | "text" | "audio" | "word", id: string) => selection?.type === type && selection.id === id;

  // Scrub on the ruler.
  const scrub = (e: React.PointerEvent) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const seekTo = (clientX: number) => usePlayhead.getState().seek(Math.min(duration, Math.max(0, (clientX - rect.left) / pps)));
    seekTo(e.clientX);
    startDrag(e, (_dx, ev) => seekTo(ev.clientX));
  };

  // Ruler ticks.
  const tickStep = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300].find((s) => s * pps >= 70) ?? 600;
  const ticks: number[] = [];
  for (let t = 0; t <= duration + 10; t += tickStep) ticks.push(t);

  const addTextAtPlayhead = () => {
    const t = newText(uid(), usePlayhead.getState().time, { text: "New text", y: 0.3 });
    update((d) => void d.texts.push(t));
    select({ type: "text", id: t.id });
  };

  return (
    <div className="shrink-0 border-t border-ink-800 bg-ink-900" style={{ height: 250 }}>
      <div className="flex h-9 items-center gap-1 border-b border-ink-800 px-2">
        <Button size="sm" onClick={splitAtPlayhead} title="Split (S)">
          <Icon name="scissors" size={14} /> Split
        </Button>
        <Button size="sm" onClick={deleteSelection} disabled={!selection} title="Delete (Del)">
          <Icon name="trash" size={14} /> Delete
        </Button>
        <Button size="sm" onClick={addTextAtPlayhead}>
          <Icon name="text" size={14} /> Text
        </Button>
        <div className="flex-1" />
        {beatGrid.length ? (
          <button
            onClick={() => setSnapOn(!snapOn)}
            className={cx("mr-2 rounded px-2 py-0.5 text-[11px] font-medium", snapOn ? "bg-volt/20 text-volt" : "text-ink-500 hover:text-ink-300")}
            title="Snap edits to the music's beats"
          >
            ♪ Snap to beat
          </button>
        ) : null}
        <span className="text-[11px] text-ink-500 mr-1">Zoom</span>
        <input type="range" min={4} max={400} step={1} value={pps} onChange={(e) => setPps(Number(e.target.value))} className="w-36" />
        <Button size="sm" onClick={fit}>
          Fit
        </Button>
      </div>

      <div ref={scroller} className="relative h-[calc(100%-36px)] overflow-auto">
        <div className="relative" style={{ width: width + GUTTER, minHeight: "100%" }}>
          {/* Track labels */}
          <div className="sticky left-0 z-20 float-left bg-ink-900 border-r border-ink-800" style={{ width: GUTTER }}>
            <div style={{ height: ROWS.ruler }} />
            {(
              [
                ["Text", ROWS.text, "text"],
                ["Video", ROWS.video, "film"],
                ["Captions", ROWS.words, "captions"],
                ["Audio", ROWS.audio, "music"],
              ] as const
            ).map(([l, h, ic]) => (
              <div key={l} className="flex items-center gap-1.5 border-b border-ink-800 px-2 text-[11px] text-ink-400" style={{ height: h }}>
                <Icon name={ic} size={12} /> {l}
              </div>
            ))}
          </div>

          <div className="absolute top-0" style={{ left: GUTTER, width }}>
            {/* Ruler */}
            <div className="relative cursor-ew-resize border-b border-ink-700 bg-ink-850" style={{ height: ROWS.ruler }} onPointerDown={scrub}>
              {ticks.map((t) => (
                <div key={t} className="absolute top-0 h-full border-l border-ink-600" style={{ left: t * pps }}>
                  <span className="ml-1 font-mono text-[10px] text-ink-400">{tickStep < 1 ? `${t.toFixed(1)}s` : fmtTime(t)}</span>
                </div>
              ))}
              <div className="absolute top-0 h-full bg-ink-950/60" style={{ left: duration * pps, right: 0 }} />
            </div>

            {/* Text track */}
            <div className="relative border-b border-ink-800" style={{ height: ROWS.text }}>
              {project.texts.map((t) => (
                <TimelineBlock
                  key={t.id}
                  left={t.start * pps}
                  width={(t.end - t.start) * pps}
                  selected={sel("text", t.id)}
                  color="bg-[#5b3df5]/80 border-[#8b75ff]"
                  label={t.role === "hook" ? `HOOK · ${t.text}` : t.text}
                  onSelect={() => select({ type: "text", id: t.id })}
                  onMove={(dx) =>
                    update((d) => {
                      const x = d.texts.find((y) => y.id === t.id)!;
                      const len = t.end - t.start;
                      x.start = Math.max(0, snap(t.start + dx / pps));
                      x.end = x.start + len;
                    }, `mv-${t.id}`)
                  }
                  onTrimL={(dx) =>
                    update((d) => {
                      const x = d.texts.find((y) => y.id === t.id)!;
                      x.start = Math.max(0, Math.min(t.end - 0.2, snap(t.start + dx / pps)));
                    }, `tl-${t.id}`)
                  }
                  onTrimR={(dx) =>
                    update((d) => {
                      const x = d.texts.find((y) => y.id === t.id)!;
                      x.end = Math.max(t.start + 0.2, snap(t.end + dx / pps));
                    }, `tr-${t.id}`)
                  }
                />
              ))}
            </div>

            {/* Video track */}
            <div className="relative border-b border-ink-800" style={{ height: ROWS.video }}>
              {placed.map((pc) => {
                const m = pc.media;
                const w = (pc.end - pc.start) * pps;
                const isDrag = dragClip?.id === pc.clip.id;
                const fullW = m && m.kind !== "image" ? (m.duration / pc.clip.speed) * pps : w;
                const bg: React.CSSProperties =
                  m?.thumbs
                    ? { backgroundImage: `url(${fileUrl(m.thumbs)})`, backgroundSize: `${fullW}px 100%`, backgroundPositionX: -(pc.clip.in / pc.clip.speed) * pps }
                    : m?.kind === "image"
                      ? { backgroundImage: `url(${fileUrl(m.file)})`, backgroundSize: "auto 100%", backgroundRepeat: "repeat-x" }
                      : {};
                return (
                  <TimelineBlock
                    key={pc.clip.id}
                    left={pc.start * pps + (isDrag ? dragClip!.dx : 0)}
                    width={w}
                    selected={sel("clip", pc.clip.id)}
                    color="bg-ink-700 border-ink-500"
                    style={{ ...bg, zIndex: isDrag ? 10 : undefined, opacity: isDrag ? 0.85 : 1 }}
                    label={`${m?.name ?? "missing"}${pc.clip.speed !== 1 ? ` · ${pc.clip.speed}×` : ""}`}
                    badge={pc.clip.transition.type !== "none" && pc.index > 0 ? pc.clip.transition.type : undefined}
                    zooms={pc.clip.zooms.map((z) => ({ left: ((z.at - pc.clip.in) / pc.clip.speed) * pps, width: (z.dur / pc.clip.speed) * pps }))}
                    marks={(pc.clip.fx ?? []).map((f) => ({ left: f.at * pps, title: f.type }))}
                    onSelect={() => select({ type: "clip", id: pc.clip.id })}
                    onMove={(dx) => setDragClip({ id: pc.clip.id, dx })}
                    onMoveEnd={(dx) => {
                      setDragClip(null);
                      if (Math.abs(dx) < 4) return;
                      const center = pc.start + clipDuration(pc.clip) / 2 + dx / pps;
                      update((d) => {
                        const others = d.clips.filter((c) => c.id !== pc.clip.id);
                        let acc = 0;
                        let idx = others.length;
                        for (let i = 0; i < others.length; i++) {
                          const cd = clipDuration(others[i]);
                          if (center < acc + cd / 2) {
                            idx = i;
                            break;
                          }
                          acc += cd;
                        }
                        const me = d.clips.find((c) => c.id === pc.clip.id)!;
                        others.splice(idx, 0, me);
                        d.clips = others;
                      });
                    }}
                    onTrimL={(dx) =>
                      update((d) => {
                        const c = d.clips.find((x) => x.id === pc.clip.id)!;
                        c.in = Math.max(0, Math.min(pc.clip.out - 0.1, pc.clip.in + (dx / pps) * pc.clip.speed));
                      }, `cl-${pc.clip.id}`)
                    }
                    onTrimR={(dx) =>
                      update((d) => {
                        const c = d.clips.find((x) => x.id === pc.clip.id)!;
                        const max = m && m.kind !== "image" ? m.duration : 3600;
                        const end = snap(pc.end + dx / pps);
                        c.out = Math.min(max, Math.max(pc.clip.in + 0.1, pc.clip.in + (end - pc.start) * pc.clip.speed));
                      }, `cr-${pc.clip.id}`)
                    }
                  />
                );
              })}
            </div>

            {/* Caption words */}
            <div className="relative border-b border-ink-800" style={{ height: ROWS.words }}>
              {words.map((w) => (
                <div
                  key={w.key}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    select({ type: "word", id: w.key });
                    usePlayhead.getState().seek(w.start + 0.01);
                  }}
                  title={w.text}
                  className={cx(
                    "absolute top-1 bottom-1 overflow-hidden rounded-sm border px-0.5 text-[10px] leading-[16px] cursor-pointer whitespace-nowrap",
                    sel("word", w.key) ? "border-volt bg-volt/30 text-ink-100" : w.meta.emphasis ? "border-[#e8b800] bg-[#e8b800]/25 text-[#ffe680]" : "border-ink-600 bg-ink-800 text-ink-300",
                  )}
                  style={{ left: w.start * pps, width: Math.max(2, (w.end - w.start) * pps - 1) }}
                >
                  {(w.end - w.start) * pps > 14 ? `${w.meta.emoji ?? ""}${w.text}` : ""}
                </div>
              ))}
            </div>

            {/* Audio track */}
            <div className="relative border-b border-ink-800" style={{ height: ROWS.audio }}>
              {project.audio.map((a) => {
                const m = mediaById.get(a.mediaId);
                const fullW = (m?.duration ?? 0) * pps;
                return (
                  <TimelineBlock
                    key={a.id}
                    left={a.start * pps}
                    width={(a.out - a.in) * pps}
                    selected={sel("audio", a.id)}
                    color="bg-[#0b4b5e] border-[#1b89a8]"
                    style={m?.waveform ? { backgroundImage: `url(${fileUrl(m.waveform)})`, backgroundSize: `${fullW}px 100%`, backgroundPositionX: -a.in * pps } : {}}
                    label={`${m?.name ?? "audio"}${m?.beats ? ` · ${Math.round(m.beats.bpm)} BPM` : ""}${a.duck ? " · ducked" : ""}`}
                    onSelect={() => select({ type: "audio", id: a.id })}
                    onMove={(dx) =>
                      update((d) => {
                        const x = d.audio.find((y) => y.id === a.id)!;
                        x.start = Math.max(0, a.start + dx / pps);
                      }, `am-${a.id}`)
                    }
                    onTrimL={(dx) =>
                      update((d) => {
                        const x = d.audio.find((y) => y.id === a.id)!;
                        const nin = Math.max(0, Math.min(a.out - 0.2, a.in + dx / pps));
                        x.start = Math.max(0, a.start + (nin - a.in));
                        x.in = nin;
                      }, `al-${a.id}`)
                    }
                    onTrimR={(dx) =>
                      update((d) => {
                        const x = d.audio.find((y) => y.id === a.id)!;
                        x.out = Math.min(m?.duration ?? a.out, Math.max(a.in + 0.2, a.out + dx / pps));
                      }, `ar-${a.id}`)
                    }
                  />
                );
              })}
            </div>

            {/* Beat markers (over the audio track) */}
            <div
              className="pointer-events-none absolute"
              style={{ top: ROWS.ruler + ROWS.text + ROWS.video + ROWS.words, height: ROWS.audio, left: 0, right: 0 }}
            >
              {pps >= 12 || beatGrid.length < 400
                ? beatGrid.map((b, i) => (
                    <div
                      key={i}
                      className={cx("absolute bottom-0 w-px", b.drop ? "bg-hot" : b.down ? "bg-white/70" : "bg-white/30")}
                      style={{ left: b.t * pps, height: b.drop ? "100%" : b.down ? "45%" : "22%" }}
                    />
                  ))
                : null}
            </div>
            {/* Downbeat guides through the video track */}
            {beatGrid.length && pps >= 20 ? (
              <div className="pointer-events-none absolute" style={{ top: ROWS.ruler + ROWS.text, height: ROWS.video, left: 0, right: 0 }}>
                {beatGrid
                  .filter((b) => b.down || b.drop)
                  .map((b, i) => (
                    <div key={i} className={cx("absolute top-0 h-1.5 w-px", b.drop ? "bg-hot" : "bg-white/60")} style={{ left: b.t * pps }} />
                  ))}
              </div>
            ) : null}

            <Playhead pps={pps} scroller={scroller} />
          </div>
        </div>
      </div>
    </div>
  );
}

function Playhead({ pps, scroller }: { pps: number; scroller: React.RefObject<HTMLDivElement | null> }) {
  const time = usePlayhead((s) => s.time);
  const playing = usePlayhead((s) => s.playing);
  const x = time * pps;
  // Keep the playhead in view while playing.
  useEffect(() => {
    const el = scroller.current;
    if (!el || !playing) return;
    const viewL = el.scrollLeft;
    const viewR = viewL + el.clientWidth - GUTTER;
    if (x > viewR - 40 || x < viewL) el.scrollLeft = Math.max(0, x - 80);
  }, [x, playing, scroller]);
  return (
    <div className="pointer-events-none absolute top-0 bottom-0 z-10" style={{ left: x }}>
      <div className="absolute -left-[5px] top-0 h-3 w-[11px] rounded-b-sm bg-volt" />
      <div className="absolute left-0 top-0 h-full w-px bg-volt" style={{ minHeight: 216 }} />
    </div>
  );
}

function TimelineBlock({
  left,
  width,
  label,
  selected,
  color,
  style,
  badge,
  zooms,
  marks,
  onSelect,
  onMove,
  onMoveEnd,
  onTrimL,
  onTrimR,
}: {
  left: number;
  width: number;
  label: string;
  selected: boolean;
  color: string;
  style?: React.CSSProperties;
  badge?: string;
  zooms?: { left: number; width: number }[];
  marks?: { left: number; title: string }[];
  onSelect: () => void;
  onMove: (dx: number) => void;
  onMoveEnd?: (dx: number) => void;
  onTrimL: (dx: number) => void;
  onTrimR: (dx: number) => void;
}) {
  return (
    <div
      className={cx(
        "group absolute top-1 bottom-1 overflow-hidden rounded-md border bg-repeat-x cursor-grab active:cursor-grabbing",
        color,
        selected && "ring-2 ring-volt ring-offset-1 ring-offset-ink-900",
      )}
      style={{ left, width: Math.max(4, width), ...style }}
      onPointerDown={(e) => {
        onSelect();
        startDrag(e, (dx) => onMove(dx), onMoveEnd);
      }}
    >
      {marks?.map((mk, i) => (
        <div key={`m${i}`} className="absolute top-3.5 h-2 w-2 -translate-x-1/2 rotate-45 bg-hot/90" style={{ left: mk.left }} title={mk.title} />
      ))}
      {zooms?.map((z, i) => (
        <div key={i} className="absolute bottom-0 h-1 rounded-sm bg-volt/80" style={{ left: z.left, width: Math.max(2, z.width) }} title="Zoom" />
      ))}
      <div className="pointer-events-none absolute inset-x-0 top-0 truncate bg-gradient-to-b from-black/70 to-transparent px-2 py-0.5 text-[10px] font-medium text-white">
        {label}
      </div>
      {badge ? <div className="pointer-events-none absolute left-1 bottom-1 rounded bg-black/70 px-1 text-[9px] uppercase text-volt">{badge}</div> : null}
      <div
        className="absolute inset-y-0 left-0 w-2 cursor-ew-resize bg-white/0 hover:bg-white/40 group-hover:bg-white/20"
        onPointerDown={(e) => {
          onSelect();
          startDrag(e, (dx) => onTrimL(dx));
        }}
      />
      <div
        className="absolute inset-y-0 right-0 w-2 cursor-ew-resize bg-white/0 hover:bg-white/40 group-hover:bg-white/20"
        onPointerDown={(e) => {
          onSelect();
          startDrag(e, (dx) => onTrimR(dx));
        }}
      />
    </div>
  );
}
