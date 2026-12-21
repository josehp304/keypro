"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { BEAT_PRESETS, type Pace } from "@/lib/beatedit";
import { useEditor } from "@/lib/store";
import { fmtTime } from "@/lib/timeline";
import { Button, Icon, Section, Select, Slider, TextInput, Toggle } from "../ui";
import { runServerAction } from "./Editor";

/** Options + run button for one music-driven style (car edits, montages, Instagram trends). */
export function BeatStyleForm({ presetId, onDone }: { presetId: string; onDone?: () => void }) {
  const project = useEditor((s) => s.project)!;
  const { replace, notify } = useEditor.getState();
  const songs = useMemo(() => project.media.filter((m) => m.hasAudio && m.kind === "audio" && !m.id.startsWith("sfx-")), [project.media]);
  const videos = useMemo(() => project.media.filter((m) => m.kind === "video" || m.kind === "image"), [project.media]);

  const [musicId, setMusicId] = useState<string>("");
  const [length, setLength] = useState(20);
  const [startAtDrop, setStartAtDrop] = useState(true);
  const [pace, setPace] = useState<"" | Pace>("");
  const [fx, setFx] = useState(1);
  const [engine, setEngine] = useState(false);
  const [sfx, setSfx] = useState(true);
  const [title, setTitle] = useState("");
  const [footage, setFootage] = useState<string[]>([]);
  const lastSeed = useRef(1);

  // Defaults: newest song, all footage.
  useEffect(() => {
    if (!musicId || !project.media.some((m) => m.id === musicId)) setMusicId(songs[songs.length - 1]?.id ?? "");
  }, [songs, musicId, project.media]);
  useEffect(() => {
    setFootage((f) => {
      const ids = videos.map((v) => v.id);
      const kept = f.filter((id) => ids.includes(id));
      const added = ids.filter((id) => !f.includes(id));
      return [...kept, ...added];
    });
  }, [videos]);

  const music = project.media.find((m) => m.id === musicId);
  const preset = BEAT_PRESETS.find((p) => p.id === presetId)!;

  const run = async (newSeed: boolean) => {
    if (!music) return notify("Upload a song first (MP3/WAV in the Media tab)", "error");
    if (!footage.length) return notify("Upload some clips or photos first", "error");
    onDone?.();
    const seed = newSeed ? Math.floor(Math.random() * 1e6) + 1 : lastSeed.current;
    lastSeed.current = seed;
    const r = await runServerAction("Finding the beat, scanning footage for action, cutting…", () =>
      api.beatEdit({
        projectId: project.id,
        presetId,
        musicMediaId: music.id,
        length,
        startAtDrop,
        pace: pace || undefined,
        fxIntensity: fx,
        keepEngineSound: engine,
        title,
        seed,
        footageIds: footage,
        sfx,
      }),
    );
    if (r) {
      replace(r.project);
      notify(r.summary);
    }
  };

  return (
    <div className="-mx-5 -my-2">
      <div className="px-5 pb-1 text-xs leading-relaxed text-ink-400">{preset.description}</div>
      <Section title="Song">
        {songs.length ? (
          <Select value={musicId} options={songs.map((s) => ({ value: s.id, label: s.name }))} onChange={setMusicId} />
        ) : (
          <div className="text-xs text-[#ffe680]">Upload a song (MP3 / WAV) in the Media tab — phonk, drill, EDM… anything with drums.</div>
        )}
        {music?.beats ? (
          <div className="grid grid-cols-3 gap-2 text-center">
            <Stat label="BPM" value={String(Math.round(music.beats.bpm))} />
            <Stat label="Beats" value={String(music.beats.beats.length)} />
            <Stat label="Drop" value={music.beats.drop !== null ? fmtTime(music.beats.drop) : "—"} />
          </div>
        ) : music ? (
          <Button
            size="sm"
            variant="solid"
            onClick={async () => {
              const p = await runServerAction("Detecting beats…", () => api.detectBeats(project.id, music.id));
              if (p) replace(p);
            }}
          >
            Detect beats
          </Button>
        ) : null}
        <Slider label="Edit length" value={length} min={8} max={90} step={1} format={(v) => `${v}s`} onChange={setLength} />
        <Toggle label="Start 2 bars before the drop" checked={startAtDrop} onChange={setStartAtDrop} />
      </Section>

      <Section title={`Clips & photos (${footage.length}/${videos.length})`}>
        {videos.length === 0 ? <div className="text-xs text-ink-500">Upload your clips (or photos) in the Media tab.</div> : null}
        <div className="space-y-1">
          {videos.map((v) => (
            <label key={v.id} className="flex cursor-pointer items-center gap-2 text-xs text-ink-300">
              <input
                type="checkbox"
                className="accent-[var(--color-volt)]"
                checked={footage.includes(v.id)}
                onChange={(e) => setFootage((f) => (e.target.checked ? [...f, v.id] : f.filter((x) => x !== v.id)))}
              />
              <span className="truncate">{v.name}</span>
              <span className="ml-auto text-ink-500">{v.kind === "image" ? "photo" : fmtTime(v.duration)}</span>
            </label>
          ))}
        </div>
        <div className="text-[11px] text-ink-500">More (and longer) clips = fewer repeated shots. Mix rollers, close-ups, launches and drifts.</div>
      </Section>

      <Section title="Style">
        <Select<"" | Pace>
          label="Cut speed"
          value={pace}
          options={[
            { value: "", label: `Preset default (${preset.pace})` },
            { value: "chill", label: "Chill — every bar" },
            { value: "normal", label: "Normal — mixed beats" },
            { value: "insane", label: "Insane — every beat + half beats" },
          ]}
          onChange={setPace}
        />
        <Slider label="Effects strength" value={fx} min={0} max={1.5} step={0.05} format={(v) => (v === 0 ? "off" : `${Math.round(v * 100)}%`)} onChange={setFx} />
        <Toggle label="Keep engine sound under music" checked={engine} onChange={setEngine} />
        {preset.sfx ? <Toggle label={`Sound effects (${Object.keys(preset.sfx).join(", ").replace("pops", "exhaust pops")})`} checked={sfx} onChange={setSfx} /> : null}
        {preset.muffleSlowmo ? <div className="text-[11px] text-ink-500">Music muffles automatically during slow-mo.</div> : null}
        <TextInput label="Title on the drop (optional)" value={title} placeholder="e.g. M4 COMPETITION" onChange={(e) => setTitle(e.target.value)} />
      </Section>

      <div className="space-y-2 p-4">
        <Button variant="primary" className="w-full" onClick={() => run(true)} disabled={!music || !footage.length}>
          <Icon name="bolt" size={14} /> Recreate this style
        </Button>
        <Button variant="solid" className="w-full" onClick={() => run(true)} disabled={!music || !footage.length || project.templateId !== `beat:${presetId}`}>
          🎲 Shuffle shots (new version)
        </Button>
        <p className="text-[11px] leading-relaxed text-ink-500">
          Replaces the clips on your timeline (Ctrl+Z to go back). Then fine-tune by chatting with the AI editor, or click any clip to adjust it.
        </p>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md bg-ink-800 py-1.5">
      <div className="font-display text-base text-volt">{value}</div>
      <div className="text-[10px] uppercase tracking-wider text-ink-400">{label}</div>
    </div>
  );
}
