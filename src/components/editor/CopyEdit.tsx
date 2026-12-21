"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, fileUrl } from "@/lib/api";
import { useEditor } from "@/lib/store";
import { fmtTime } from "@/lib/timeline";
import type { CopiedTemplate } from "@/lib/types";
import { Button, Icon, Modal, Section, Select, Slider, TextInput, Toggle, cx } from "../ui";
import { runServerAction } from "./Editor";

/** Upload a reference edit → analyse → template → re-make with your clips. */
export function CopyEditDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (t: CopiedTemplate) => void }) {
  const project = useEditor((s) => s.project)!;
  const [stage, setStage] = useState<"choose" | "upload" | "analyse" | "done">("choose");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [tpl, setTpl] = useState<CopiedTemplate | null>(null);
  const [drag, setDrag] = useState(false);
  const [rights, setRights] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const videos = project.media.filter((m) => m.kind === "video");

  const fromFile = async (f: File) => {
    if (!rights) {
      setError("Please confirm you have the right to use this video first.");
      return;
    }
    setError(null);
    setStage("upload");
    try {
      const t = await api.copiedUpload(f, (p) => {
        setProgress(p);
        if (p >= 1) setStage("analyse");
      });
      setTpl(t);
      setStage("done");
      onCreated(t);
    } catch (e) {
      setError((e as Error).message);
      setStage("choose");
    }
  };
  const fromMedia = async (mediaId: string) => {
    setError(null);
    setStage("analyse");
    try {
      const t = await api.copiedFromMedia(project.id, mediaId);
      setTpl(t);
      setStage("done");
      onCreated(t);
    } catch (e) {
      setError((e as Error).message);
      setStage("choose");
    }
  };

  return (
    <Modal open onClose={() => stage !== "upload" && stage !== "analyse" && onClose()} title="🪄 Copy an edit" width={520}>
      {stage === "choose" ? (
        <div className="space-y-4">
          <p className="text-sm leading-relaxed text-ink-300">
            Upload a Reel, TikTok or Short whose edit you like. keypro works out its cuts (including stutters) and how they sit on the beat, speed ramps, zoom
            punches, shake, flashes, B&amp;W hits, colour, cinema bars and on-screen text, then saves that as a template for your own clips and music.
          </p>
          <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-ink-700 bg-ink-800 p-2.5 text-xs text-ink-300">
            <input type="checkbox" className="mt-0.5 accent-[var(--color-volt)]" checked={rights} onChange={(e) => setRights(e.target.checked)} />
            <span>
              I made this video or have permission to use it as a reference. <span className="text-ink-500">keypro keeps only the edit&apos;s structure (timings, effects,
              beat grid, text) — the uploaded video and its audio are deleted right after analysis.</span>
            </span>
          </label>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              const f = e.dataTransfer.files[0];
              if (f) fromFile(f);
            }}
            onClick={() => (rights ? input.current?.click() : setError("Please confirm you have the right to use this video first."))}
            className={cx(
              "flex cursor-pointer flex-col items-center gap-1 rounded-xl border-2 border-dashed px-4 py-8 text-center transition",
              !rights && "opacity-50",
              drag ? "border-volt bg-volt/10" : "border-ink-600 hover:border-ink-500",
            )}
          >
            <Icon name="upload" size={22} />
            <div className="text-sm font-medium">Drop the reference video</div>
            <div className="text-xs text-ink-500">MP4 / MOV from your phone or computer</div>
          </div>
          <input ref={input} type="file" accept="video/*" className="hidden" onChange={(e) => e.target.files?.[0] && fromFile(e.target.files[0])} />
          {videos.length ? (
            <div>
              <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-400">…or use a video already in this project</div>
              <div className="max-h-36 space-y-1 overflow-y-auto">
                {videos.map((v) => (
                  <button
                    key={v.id}
                    onClick={() => fromMedia(v.id)}
                    className="flex w-full items-center gap-2 rounded-md bg-ink-800 px-2 py-1.5 text-left text-xs hover:bg-ink-700"
                  >
                    <span
                      className="h-7 w-12 shrink-0 rounded bg-ink-700 bg-cover"
                      style={v.thumbs ? { backgroundImage: `url(${fileUrl(v.thumbs)})`, backgroundSize: "auto 100%" } : undefined}
                    />
                    <span className="truncate">{v.name}</span>
                    <span className="ml-auto text-ink-500">{fmtTime(v.duration)}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {error ? <div className="text-sm text-hot">{error}</div> : null}
        </div>
      ) : stage === "upload" || stage === "analyse" ? (
        <div className="space-y-3 py-4">
          <div className="text-sm font-medium">{stage === "upload" ? `Uploading… ${Math.round(progress * 100)}%` : "Studying the edit…"}</div>
          <div className="h-1.5 overflow-hidden rounded-full bg-ink-700">
            {stage === "upload" ? <div className="h-full bg-volt" style={{ width: `${progress * 100}%` }} /> : <div className="kp-busy-bar h-full w-full" />}
          </div>
          {stage === "analyse" ? (
            <ul className="space-y-1 text-xs text-ink-400">
              <li>• Finding every cut (AI shot detection) and how it lines up with the beat</li>
              <li>• Tracking zoom punches, push-ins, shake and speed ramps</li>
              <li>• Spotting flashes, black &amp; white hits, strobes and fades</li>
              <li>• Measuring the colour grade and cinema bars</li>
              <li>• Reading on-screen text with AI vision</li>
            </ul>
          ) : null}
        </div>
      ) : tpl ? (
        <div className="space-y-4">
          <TemplateSummary t={tpl} editable />
          <div className="border-t border-ink-700 pt-4">
            <div className="mb-2 font-display text-sm">Now make it with your clips</div>
            <CopiedTemplateForm t={tpl} onDone={onClose} />
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

export function TemplateSummary({ t, editable }: { t: CopiedTemplate; editable?: boolean }) {
  const [name, setName] = useState(t.name);
  const chips = [
    `${t.stats.cuts} cuts`,
    `${t.stats.avgShot.toFixed(2)}s avg shot`,
    t.bpm ? `${Math.round(t.bpm)} BPM` : null,
    t.beatSynced ? `cut on the beat (${Math.round(t.syncScore * 100)}%)` : "free-timed cuts",
    t.stats.flashes ? `${t.stats.flashes} flashes` : null,
    t.stats.stutters ? `${t.stats.stutters} stutters` : null,
    t.stats.ramps ? `${t.stats.ramps} speed ramps` : null,
    t.stats.zooms ? `${t.stats.zooms} zoom punches` : null,
    t.stats.pushes ? `${t.stats.pushes} push-ins` : null,
    t.stats.shakes ? `${t.stats.shakes} shakes` : null,
    t.stats.bw ? `${t.stats.bw} B&W hits` : null,
    t.stats.strobes ? `${t.stats.strobes} strobes` : null,
    t.stats.fades ? `${t.stats.fades} fades` : null,
    t.look.letterbox ? "cinema bars" : null,
    t.grade.preset !== "none" ? `${t.grade.preset} grade` : null,
    t.texts.length ? `${t.texts.length} text${t.texts.length === 1 ? "" : "s"}` : null,
    t.slots.some((s) => s.label) ? "shots labelled by AI" : null,
  ].filter(Boolean) as string[];
  return (
    <div className="flex gap-3">
      {t.thumb ? <img src={fileUrl(t.thumb)} alt="" className="h-36 w-auto shrink-0 rounded-lg border border-ink-700 object-cover" style={{ maxWidth: 110 }} /> : null}
      <div className="min-w-0 flex-1 space-y-2">
        {editable ? (
          <TextInput
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => name !== t.name && api.copiedRename(t.id, name).catch(() => {})}
            className="font-semibold"
          />
        ) : (
          <div className="font-semibold">{t.name}</div>
        )}
        <div className="text-xs leading-relaxed text-ink-400">{t.description}</div>
        <div className="flex flex-wrap gap-1">
          {chips.map((c) => (
            <span key={c} className="rounded-md bg-ink-800 px-1.5 py-0.5 text-[10px] text-ink-200">
              {c}
            </span>
          ))}
        </div>
        {t.texts.length ? <div className="truncate text-[11px] text-ink-500">Text: {t.texts.map((x) => `“${x.text}”`).join(", ")}</div> : null}
        {t.notes?.length ? <div className="text-[11px] text-[#ffe680]">{t.notes.join(" · ")}</div> : null}
      </div>
    </div>
  );
}

/** Options + run for re-making a copied edit with this project's clips. */
export function CopiedTemplateForm({ t, onDone }: { t: CopiedTemplate; onDone?: () => void }) {
  const project = useEditor((s) => s.project)!;
  const { replace, notify } = useEditor.getState();
  const songs = useMemo(() => project.media.filter((m) => m.kind === "audio" && !m.file.startsWith("refaudio-") && !m.id.startsWith("sfx-")), [project.media]);
  const footage = useMemo(() => project.media.filter((m) => (m.kind === "video" || m.kind === "image") && m.file !== t.referenceFile), [project.media, t.referenceFile]);
  const [music, setMusic] = useState<"original" | "mine" | "none">(t.music ? "original" : songs.length ? "mine" : "none");
  const [songId, setSongId] = useState(songs[songs.length - 1]?.id ?? "");
  const [picked, setPicked] = useState<string[]>(footage.map((f) => f.id));
  const [keepTexts, setKeepTexts] = useState(true);
  const [matchAspect, setMatchAspect] = useState(true);
  const [fx, setFx] = useState(1);
  const [clipAudio, setClipAudio] = useState(false);

  // How much source footage the edit uses vs what's picked (photos count as ~1.5 s each).
  const need = useMemo(
    () => t.slots.reduce((acc, s) => acc + (s.speedPhases?.length ? s.speedPhases.reduce((a, ph) => a + ph.dur * ph.speed, 0) : (s.end - s.start) * s.speed), 0),
    [t.slots],
  );
  const have = useMemo(() => footage.filter((f) => picked.includes(f.id)).reduce((acc, f) => acc + (f.kind === "video" ? f.duration : 1.5), 0), [footage, picked]);
  const labelled = t.slots.some((s) => s.label);

  useEffect(() => {
    setPicked((p) => [...p.filter((id) => footage.some((f) => f.id === id)), ...footage.filter((f) => !p.includes(f.id)).map((f) => f.id)]);
  }, [footage]);

  const run = async () => {
    if (!picked.length) return notify("Upload your clips (Media tab) first", "error");
    onDone?.();
    const r = await runServerAction(`Re-making “${t.name}” with your clips…`, () =>
      api.copyEdit({
        projectId: project.id,
        templateId: t.id,
        footageIds: picked,
        music,
        musicMediaId: music === "mine" ? songId : undefined,
        keepTexts,
        matchAspect,
        fxIntensity: fx,
        keepClipAudio: clipAudio,
        seed: Math.floor(Math.random() * 1e6) + 1,
      }),
    );
    if (r) {
      replace(r.project);
      notify(r.warnings?.length ? `${r.summary} Tips to get closer are in the AI chat.` : r.summary);
    }
  };

  return (
    <div className="-mx-5 space-y-0">
      <Section title="Music">
        <Select<"original" | "mine" | "none">
          value={music}
          onChange={setMusic}
          options={[
            ...(t.music ? [{ value: "original" as const, label: "Original song from the reference" }] : []),
            ...(songs.length ? [{ value: "mine" as const, label: t.beatSynced ? "My song — re-time the cuts to its beat" : "My song" }] : []),
            { value: "none" as const, label: "No music" },
          ]}
        />
        {music === "mine" ? <Select value={songId} onChange={setSongId} options={songs.map((s) => ({ value: s.id, label: s.name }))} /> : null}
        {!songs.length ? (
          <div className="text-[11px] text-[#ffe680]">Upload a song in the Media tab — the cuts will be re-timed to its beat{t.bpm ? ` (the reference was ${Math.round(t.bpm)} BPM)` : ""}.</div>
        ) : null}
      </Section>
      <Section title={`Your clips & photos (${picked.length}/${footage.length})`}>
        {footage.length === 0 ? <div className="text-xs text-[#ffe680]">Upload your clips in the Media tab first.</div> : null}
        <div className="max-h-32 space-y-1 overflow-y-auto">
          {footage.map((v) => (
            <label key={v.id} className="flex cursor-pointer items-center gap-2 text-xs text-ink-300">
              <input
                type="checkbox"
                className="accent-[var(--color-volt)]"
                checked={picked.includes(v.id)}
                onChange={(e) => setPicked((f) => (e.target.checked ? [...f, v.id] : f.filter((x) => x !== v.id)))}
              />
              <span className="truncate">{v.name}</span>
              <span className="ml-auto text-ink-500">{v.kind === "image" ? "photo" : fmtTime(v.duration)}</span>
            </label>
          ))}
        </div>
        <div className="text-[11px] text-ink-500">
          {t.slots.length} shots to fill — keypro picks the best moment for each:{" "}
          {labelled ? "what it shows (matched to the reference shot), " : ""}how much it moves, and how sharp, well-lit and steady it is.
        </div>
        {picked.length ? (
          <div className={`text-[11px] ${have < need * 1.1 ? "text-[#ffe680]" : have < need * 2 ? "text-ink-300" : "text-[#b6f5a8]"}`}>
            Footage: {have.toFixed(0)}s picked, this edit uses about {need.toFixed(0)}s.{" "}
            {have < need * 1.1
              ? `Some shots will reuse footage (with a different crop). Add about ${Math.max(3, Math.ceil(need * 1.5 - have))}s more for a cleaner copy.`
              : have < need * 2
                ? "Enough to fill it; 2–3× more gives keypro better choices."
                : "Plenty to choose from."}
          </div>
        ) : null}
      </Section>
      <Section title="Options">
        {t.texts.length ? <Toggle label="Keep the reference's on-screen text" checked={keepTexts} onChange={setKeepTexts} /> : null}
        {t.aspect !== project.aspect ? <Toggle label={`Switch to ${t.aspect} like the reference`} checked={matchAspect} onChange={setMatchAspect} /> : null}
        <Slider label="Effects strength" value={fx} min={0} max={1.5} step={0.05} format={(v) => (v ? `${Math.round(v * 100)}%` : "off")} onChange={setFx} />
        <Toggle label="Keep my clips' own sound" checked={clipAudio} onChange={setClipAudio} />
      </Section>
      <div className="px-5 pt-3">
        <Button variant="primary" className="w-full" onClick={run} disabled={!picked.length}>
          <Icon name="wand" size={14} /> Create my edit
        </Button>
        <p className="mt-2 text-[11px] text-ink-500">Replaces the timeline (Ctrl+Z to undo). Run it again for a different shot selection.</p>
      </div>
    </div>
  );
}
