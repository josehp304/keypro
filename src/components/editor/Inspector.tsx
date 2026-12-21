"use client";
import { uid, useEditor, usePlayhead } from "@/lib/store";
import { FONT_FAMILIES, defaultGrade } from "@/lib/defaults";
import { layoutClips, fmtTime } from "@/lib/timeline";
import type { Clip, FxType, GradePreset, TextAnimation, TransitionType, Fit } from "@/lib/types";
import { Button, Color, Icon, Label, Section, Select, Slider, TextArea, TextInput, Toggle } from "../ui";

const GRADES: { value: GradePreset; label: string }[] = [
  { value: "none", label: "None" },
  { value: "vivid", label: "Vivid" },
  { value: "warm", label: "Warm" },
  { value: "cool", label: "Cool" },
  { value: "teal-orange", label: "Teal & Orange" },
  { value: "film", label: "Film" },
  { value: "moody", label: "Moody" },
  { value: "bw", label: "Black & White" },
];
const TRANSITIONS: { value: TransitionType; label: string }[] = [
  { value: "none", label: "Cut" },
  { value: "fade", label: "Fade" },
  { value: "flash", label: "Flash" },
  { value: "zoom", label: "Zoom in" },
  { value: "slide", label: "Slide" },
  { value: "whip", label: "Whip pan" },
  { value: "glitch", label: "Glitch" },
];
const ANIMS: { value: TextAnimation; label: string }[] = [
  { value: "pop", label: "Pop" },
  { value: "bounce", label: "Bounce" },
  { value: "fade", label: "Fade" },
  { value: "slide-up", label: "Slide up" },
  { value: "typewriter", label: "Typewriter" },
  { value: "none", label: "None" },
];
const FX_TYPES: { value: FxType; label: string }[] = [
  { value: "shake", label: "Camera shake" },
  { value: "zoom", label: "Zoom punch" },
  { value: "flash", label: "White flash" },
  { value: "rgb", label: "RGB glitch" },
  { value: "strobe", label: "Strobe" },
  { value: "blur", label: "Motion blur" },
  { value: "bw", label: "Black & white hit" },
  { value: "invert", label: "Invert flash" },
];
const QUICK_EMOJI = ["🔥", "💰", "😱", "🤯", "😂", "❤️", "✅", "❌", "🚀", "👀", "💡", "📈", "⚡", "🏆"];

export function Inspector() {
  const selection = useEditor((s) => s.selection);
  const project = useEditor((s) => s.project)!;

  let body: React.ReactNode = <ProjectInspector />;
  if (selection?.type === "clip" && project.clips.some((c) => c.id === selection.id)) body = <ClipInspector id={selection.id} />;
  if (selection?.type === "text" && project.texts.some((c) => c.id === selection.id)) body = <TextInspector id={selection.id} />;
  if (selection?.type === "audio" && project.audio.some((c) => c.id === selection.id)) body = <AudioInspector id={selection.id} />;
  if (selection?.type === "word") body = <WordInspector id={selection.id} />;

  return <div className="h-full overflow-y-auto">{body}</div>;
}

function ProjectInspector() {
  const project = useEditor((s) => s.project)!;
  const { update } = useEditor.getState();
  return (
    <>
      <Section title="Project">
        <div className="text-sm text-ink-300">
          {project.width}×{project.height} · {project.fps} fps
        </div>
        <Color label="Background" value={project.background} onChange={(v) => update((d) => void (d.background = v), "bg")} />
        <Select
          label="Frame rate"
          value={String(project.fps) as "24" | "25" | "30" | "60"}
          options={[
            { value: "24", label: "24 fps (cinematic)" },
            { value: "25", label: "25 fps" },
            { value: "30", label: "30 fps (social)" },
            { value: "60", label: "60 fps (smooth)" },
          ]}
          onChange={(v) => update((d) => void (d.fps = Number(v)))}
        />
      </Section>
      <Section title="Look">
        <Slider
          label="Cinema bars"
          value={project.look?.letterbox ?? 0}
          min={0}
          max={0.2}
          step={0.005}
          format={(v) => (v ? `${Math.round(v * 100)}%` : "off")}
          onChange={(v) => update((d) => void (d.look = { grain: d.look?.grain ?? 0, letterbox: v }), "lb")}
        />
        <Slider
          label="Film grain"
          value={project.look?.grain ?? 0}
          min={0}
          max={1}
          format={(v) => (v ? `${Math.round(v * 100)}%` : "off")}
          onChange={(v) => update((d) => void (d.look = { letterbox: d.look?.letterbox ?? 0, grain: v }), "gr")}
        />
      </Section>
      <Section title="Tips">
        <ul className="space-y-1.5 text-xs leading-relaxed text-ink-400">
          <li>• Click a clip, text, word or music block in the timeline to edit it here.</li>
          <li>• Drag clip edges to trim, drag the clip to reorder.</li>
          <li>• Trends tab → one-click viral edit (captions, cuts, zooms, hook).</li>
          <li>• Select a text block and drag it directly on the preview.</li>
        </ul>
      </Section>
    </>
  );
}

function ClipInspector({ id }: { id: string }) {
  const project = useEditor((s) => s.project)!;
  const { update, select } = useEditor.getState();
  const clip = project.clips.find((c) => c.id === id)!;
  const media = project.media.find((m) => m.id === clip.mediaId);
  const set = (fn: (c: Clip) => void, key?: string) =>
    update((d) => {
      const c = d.clips.find((x) => x.id === id);
      if (c) fn(c as Clip);
    }, key ? `${key}-${id}` : undefined);
  const placed = layoutClips(project).find((p) => p.clip.id === id);

  const addZoom = () => {
    const t = usePlayhead.getState().time;
    if (!placed) return;
    const at = Math.min(clip.out - 0.3, Math.max(clip.in, clip.in + (t - placed.start) * clip.speed));
    set((c) => void c.zooms.push({ at, dur: 1.2, scale: 1.2 }));
  };

  return (
    <>
      <Section
        title="Clip"
        right={
          <Button size="sm" variant="danger" onClick={() => (update((d) => void (d.clips = d.clips.filter((c) => c.id !== id))), select(null))}>
            <Icon name="trash" size={13} />
          </Button>
        }
      >
        <div className="truncate text-sm text-ink-300" title={media?.name}>
          {media?.name}
        </div>
        <div className="font-mono text-[11px] text-ink-500">
          source {fmtTime(clip.in, true)} → {fmtTime(clip.out, true)} · on timeline {placed ? fmtTime(placed.start, true) : ""}
        </div>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="solid"
            onClick={() =>
              update((d) => {
                const i = d.clips.findIndex((c) => c.id === id);
                d.clips.splice(i + 1, 0, { ...JSON.parse(JSON.stringify(d.clips[i])), id: uid() });
              })
            }
          >
            Duplicate
          </Button>
          {placed ? (
            <Button size="sm" variant="solid" onClick={() => usePlayhead.getState().seek(placed.start)}>
              Go to
            </Button>
          ) : null}
        </div>
      </Section>

      <Section title="Speed & audio">
        <Slider label="Speed" value={clip.speed} min={0.25} max={4} step={0.05} format={(v) => `${v.toFixed(2)}×`} onChange={(v) => set((c) => void (c.speed = v), "speed")} />
        <div className="flex flex-wrap gap-1">
          {[0.5, 1, 1.25, 1.5, 2].map((s) => (
            <Button key={s} size="sm" variant={clip.speed === s ? "solid" : "ghost"} onClick={() => set((c) => void (c.speed = s))}>
              {s}×
            </Button>
          ))}
        </div>
        <Slider label="Volume" value={clip.volume} min={0} max={2} step={0.01} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => set((c) => void (c.volume = v), "vol")} />
        <Toggle label="Mute clip audio" checked={!!clip.muted} onChange={(v) => set((c) => void (c.muted = v))} />
      </Section>

      <Section title="Frame">
        <Select<Fit>
          label="Fit"
          value={clip.fit}
          onChange={(v) => set((c) => void (c.fit = v))}
          options={[
            { value: "cover", label: "Fill (crop to frame)" },
            { value: "contain", label: "Fit (letterbox)" },
            { value: "blur", label: "Fit + blurred background" },
          ]}
        />
        <Slider label="Reframe horizontal" value={clip.focusX} min={0} max={1} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => set((c) => void (c.focusX = v), "fx")} />
        <Slider label="Reframe vertical" value={clip.focusY} min={0} max={1} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => set((c) => void (c.focusY = v), "fy")} />
        <Slider label="Scale" value={clip.scale} min={1} max={3} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => set((c) => void (c.scale = v), "sc")} />
      </Section>

      <Section title="Colour">
        <Select<GradePreset> label="Look" value={clip.grade.preset} options={GRADES} onChange={(v) => set((c) => void (c.grade.preset = v))} />
        <Slider label="Brightness" value={clip.grade.brightness} min={0.5} max={1.5} onChange={(v) => set((c) => void (c.grade.brightness = v), "gb")} />
        <Slider label="Contrast" value={clip.grade.contrast} min={0.5} max={1.6} onChange={(v) => set((c) => void (c.grade.contrast = v), "gc")} />
        <Slider label="Saturation" value={clip.grade.saturation} min={0} max={2} onChange={(v) => set((c) => void (c.grade.saturation = v), "gs")} />
        <Slider label="Vignette" value={clip.grade.vignette} min={0} max={0.8} onChange={(v) => set((c) => void (c.grade.vignette = v), "gv")} />
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" onClick={() => set((c) => void (c.grade = defaultGrade()))}>
            Reset
          </Button>
          <Button size="sm" variant="solid" onClick={() => update((d) => d.clips.forEach((c) => (c.grade = { ...clip.grade })))}>
            Apply to all clips
          </Button>
        </div>
      </Section>

      <Section title="Transition in">
        <Select<TransitionType> value={clip.transition.type} options={TRANSITIONS} onChange={(v) => set((c) => void (c.transition.type = v))} />
        <Slider label="Duration" value={clip.transition.dur} min={0.1} max={1} format={(v) => `${v.toFixed(2)}s`} onChange={(v) => set((c) => void (c.transition.dur = v), "td")} />
        <Button size="sm" variant="solid" onClick={() => update((d) => d.clips.forEach((c, i) => i > 0 && (c.transition = { ...clip.transition })))}>
          Use on every cut
        </Button>
      </Section>

      <FxEditor id={id} />

      <Section title="Speed ramp">
        <p className="text-[11px] leading-relaxed text-ink-500">Velocity edit: first half plays fast, then drops into slow-mo (the classic car-edit ramp). Splits this clip in two.</p>
        <Button
          size="sm"
          variant="solid"
          onClick={() =>
            update((d) => {
              const i = d.clips.findIndex((c) => c.id === id);
              const c = d.clips[i];
              const dur = (c.out - c.in) / c.speed;
              const fast = c.speed * 2.4;
              const slow = c.speed * 0.4;
              // Same total length on the timeline: half the time fast, half slow.
              const srcA = (dur / 2) * fast;
              const srcB = (dur / 2) * slow;
              const scale = (c.out - c.in) / (srcA + srcB);
              const split = c.in + srcA * scale;
              const b = JSON.parse(JSON.stringify(c));
              b.id = uid();
              b.in = split;
              b.speed = slow * scale;
              b.transition = { type: "none", dur: 0.2 };
              b.fx = [{ at: 0, type: "zoom", intensity: 1, dur: 0.5 }, { at: 0, type: "shake", intensity: 0.7, dur: 0.3 }];
              c.out = split;
              c.speed = fast * scale;
              c.fx = [...(c.fx ?? []), { at: 0, type: "blur", intensity: 0.6, dur: dur / 2 }];
              d.clips.splice(i + 1, 0, b);
            })
          }
        >
          Fast → slow-mo ramp
        </Button>
      </Section>

      <Section
        title={`Punch-in zooms (${clip.zooms.length})`}
        right={
          <Button size="sm" variant="solid" onClick={addZoom}>
            <Icon name="zoomin" size={13} /> At playhead
          </Button>
        }
      >
        {clip.zooms.length === 0 ? <div className="text-xs text-ink-500">No zooms. Trend templates add them on key words automatically.</div> : null}
        {clip.zooms.map((z, i) => (
          <div key={i} className="rounded-md border border-ink-700 p-2 space-y-2">
            <div className="flex items-center justify-between text-[11px] text-ink-400 font-mono">
              <span>@ {fmtTime(z.at, true)}</span>
              <button className="text-hot" onClick={() => set((c) => void c.zooms.splice(i, 1))}>
                remove
              </button>
            </div>
            <Slider label="Scale" value={z.scale} min={1.02} max={1.6} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => set((c) => void (c.zooms[i].scale = v), `zs${i}`)} />
            <Slider label="Length" value={z.dur} min={0.3} max={5} format={(v) => `${v.toFixed(1)}s`} onChange={(v) => set((c) => void (c.zooms[i].dur = v), `zd${i}`)} />
          </div>
        ))}
      </Section>
    </>
  );
}

function FxEditor({ id }: { id: string }) {
  const project = useEditor((s) => s.project)!;
  const { update } = useEditor.getState();
  const clip = project.clips.find((c) => c.id === id)!;
  const placed = layoutClips(project).find((p) => p.clip.id === id);
  const fx = clip.fx ?? [];
  const setFx = (fn: (f: NonNullable<Clip["fx"]>) => void, key?: string) =>
    update((d) => {
      const c = d.clips.find((x) => x.id === id);
      if (c) {
        c.fx = c.fx ?? [];
        fn(c.fx);
      }
    }, key ? `${key}-${id}` : undefined);
  const add = (type: FxType) => {
    const t = usePlayhead.getState().time;
    const at = placed ? Math.max(0, Math.min(placed.end - placed.start - 0.05, t - placed.start)) : 0;
    setFx((f) => void f.push({ at, type, intensity: 1, dur: type === "flash" ? 0.3 : type === "blur" ? 0.4 : 0.3 }));
  };
  return (
    <Section title={`Beat effects (${fx.length})`}>
      <Select<FxType | "">
        value=""
        options={[{ value: "", label: "+ Add effect at playhead…" }, ...FX_TYPES]}
        onChange={(v) => v && add(v)}
      />
      {fx.length === 0 ? <div className="text-xs text-ink-500">Shake, flash, glitch… The Beat edit tab adds these on the beat automatically.</div> : null}
      {fx.map((f, i) => (
        <div key={i} className="space-y-2 rounded-md border border-ink-700 p-2">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-medium text-ink-200">{FX_TYPES.find((x) => x.value === f.type)?.label ?? f.type}</span>
            <span className="font-mono text-ink-500">+{f.at.toFixed(2)}s</span>
            <button className="text-hot" onClick={() => setFx((a) => void a.splice(i, 1))}>
              remove
            </button>
          </div>
          <Slider label="Strength" value={f.intensity} min={0} max={1.5} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => setFx((a) => void (a[i].intensity = v), `fi${i}`)} />
          <Slider label="Length" value={f.dur} min={0.05} max={2} format={(v) => `${v.toFixed(2)}s`} onChange={(v) => setFx((a) => void (a[i].dur = v), `fd${i}`)} />
        </div>
      ))}
      {fx.length ? (
        <Button size="sm" variant="ghost" onClick={() => setFx((a) => void a.splice(0, a.length))}>
          Clear all
        </Button>
      ) : null}
    </Section>
  );
}

function TextInspector({ id }: { id: string }) {
  const project = useEditor((s) => s.project)!;
  const { update, select } = useEditor.getState();
  const t = project.texts.find((x) => x.id === id)!;
  const set = (fn: (x: typeof t) => void, key?: string) =>
    update((d) => {
      const x = d.texts.find((y) => y.id === id);
      if (x) fn(x);
    }, key ? `${key}-${id}` : undefined);
  return (
    <>
      <Section
        title={t.role === "hook" ? "Hook text" : "Text"}
        right={
          <Button size="sm" variant="danger" onClick={() => (update((d) => void (d.texts = d.texts.filter((x) => x.id !== id))), select(null))}>
            <Icon name="trash" size={13} />
          </Button>
        }
      >
        <TextArea rows={3} value={t.text} onChange={(e) => set((x) => void (x.text = e.target.value), "txt")} />
        <div className="grid grid-cols-2 gap-2">
          <TextInput label="Start (s)" type="number" step={0.1} value={Number(t.start.toFixed(2))} onChange={(e) => set((x) => void (x.start = Math.max(0, Number(e.target.value))), "ts")} />
          <TextInput label="End (s)" type="number" step={0.1} value={Number(t.end.toFixed(2))} onChange={(e) => set((x) => void (x.end = Math.max(x.start + 0.1, Number(e.target.value))), "te")} />
        </div>
      </Section>
      <Section title="Style">
        <Select label="Font" value={t.fontFamily} options={FONT_FAMILIES.map((f) => ({ value: f, label: f }))} onChange={(v) => set((x) => void (x.fontFamily = v))} />
        <Slider label="Size" value={t.fontSize} min={24} max={200} step={1} format={(v) => `${v}px`} onChange={(v) => set((x) => void (x.fontSize = v), "fs")} />
        <Color label="Colour" value={t.color} onChange={(v) => set((x) => void (x.color = v), "col")} />
        <Color label="Background box" value={t.background} allowNone onChange={(v) => set((x) => void (x.background = v), "bgc")} />
        <Color label="Outline" value={t.stroke} allowNone onChange={(v) => set((x) => void (x.stroke = v), "st")} />
        <Toggle label="UPPERCASE" checked={t.uppercase} onChange={(v) => set((x) => void (x.uppercase = v))} />
        <Select<TextAnimation> label="Animation" value={t.animation} options={ANIMS} onChange={(v) => set((x) => void (x.animation = v))} />
      </Section>
      <Section title="Position">
        <Slider label="Horizontal" value={t.x} min={0} max={1} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => set((x) => void (x.x = v), "x")} />
        <Slider label="Vertical" value={t.y} min={0} max={1} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => set((x) => void (x.y = v), "y")} />
        <Slider label="Max width" value={t.maxWidth} min={0.2} max={1} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => set((x) => void (x.maxWidth = v), "mw")} />
        <div className="text-[11px] text-ink-500">Tip: drag the dashed box on the preview.</div>
      </Section>
    </>
  );
}

function AudioInspector({ id }: { id: string }) {
  const project = useEditor((s) => s.project)!;
  const { update, select } = useEditor.getState();
  const a = project.audio.find((x) => x.id === id)!;
  const m = project.media.find((x) => x.id === a.mediaId);
  const set = (fn: (x: typeof a) => void, key?: string) =>
    update((d) => {
      const x = d.audio.find((y) => y.id === id);
      if (x) fn(x);
    }, key ? `${key}-${id}` : undefined);
  return (
    <>
      <Section
        title="Audio"
        right={
          <Button size="sm" variant="danger" onClick={() => (update((d) => void (d.audio = d.audio.filter((x) => x.id !== id))), select(null))}>
            <Icon name="trash" size={13} />
          </Button>
        }
      >
        <div className="truncate text-sm text-ink-300">{m?.name}</div>
        <Select
          label="Type"
          value={a.kind}
          options={[
            { value: "music", label: "Music" },
            { value: "sfx", label: "Sound effect" },
            { value: "voice", label: "Voice-over" },
          ]}
          onChange={(v) => set((x) => void (x.kind = v))}
        />
        <Slider label="Volume" value={a.volume} min={0} max={2} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => set((x) => void (x.volume = v), "av")} />
        <Toggle label="Auto-duck under speech" checked={a.duck} onChange={(v) => set((x) => void (x.duck = v))} />
        <Slider label="Fade in" value={a.fadeIn} min={0} max={5} format={(v) => `${v.toFixed(1)}s`} onChange={(v) => set((x) => void (x.fadeIn = v), "afi")} />
        <Slider label="Fade out" value={a.fadeOut} min={0} max={5} format={(v) => `${v.toFixed(1)}s`} onChange={(v) => set((x) => void (x.fadeOut = v), "afo")} />
        <Button size="sm" variant="solid" onClick={() => set((x) => void (x.start = usePlayhead.getState().time))}>
          Move to playhead
        </Button>
      </Section>
    </>
  );
}

function WordInspector({ id }: { id: string }) {
  const project = useEditor((s) => s.project)!;
  const { update } = useEditor.getState();
  const [mediaId, idxS] = id.split(":");
  const w = project.media.find((m) => m.id === mediaId)?.transcript?.words[Number(idxS)];
  const meta = project.wordMeta[id] ?? {};
  const set = (patch: Partial<typeof meta>, key?: string) =>
    update((d) => {
      d.wordMeta[id] = { ...d.wordMeta[id], ...patch };
    }, key ? `${key}-${id}` : undefined);
  if (!w) return <ProjectInspector />;
  return (
    <Section title="Caption word">
      <TextInput label="Text" value={meta.text ?? w.text} onChange={(e) => set({ text: e.target.value }, "wt")} />
      <div className="text-[11px] text-ink-500">Heard: “{w.text}” at {fmtTime(w.start, true)}</div>
      <Toggle label="Emphasis (highlight + zoomable)" checked={!!meta.emphasis} onChange={(v) => set({ emphasis: v })} />
      <div>
        <Label hint={meta.emoji ? <button onClick={() => set({ emoji: undefined })}>clear</button> : null}>Emoji</Label>
        <div className="flex flex-wrap gap-1">
          {QUICK_EMOJI.map((e) => (
            <button
              key={e}
              onClick={() => set({ emoji: meta.emoji === e ? undefined : e })}
              className={`h-8 w-8 rounded-md text-lg ${meta.emoji === e ? "bg-volt/30 ring-1 ring-volt" : "bg-ink-800 hover:bg-ink-700"}`}
            >
              {e}
            </button>
          ))}
        </div>
      </div>
      <Toggle label="Hide this word" checked={!!meta.hidden} onChange={(v) => set({ hidden: v })} />
    </Section>
  );
}
