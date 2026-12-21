"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api, fileUrl } from "@/lib/api";
import { uid, useEditor, usePlayhead } from "@/lib/store";
import { audioFromMedia, clipFromMedia, FONT_FAMILIES, newText, TEXT_PRESETS } from "@/lib/defaults";
import { fmtTime } from "@/lib/timeline";
import type { CaptionAnimation, ClipSuggestion, MediaAsset, TrendTemplate } from "@/lib/types";
import { Button, Color, Icon, Label, Modal, Section, Select, Slider, TextArea, Toggle, cx } from "../ui";
import { runServerAction } from "./Editor";
import { StylesPanel } from "./StylesPanel";

type Tab = "styles" | "media" | "ai" | "text" | "captions";
const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: "styles", label: "Styles", icon: "trend" },
  { id: "media", label: "Media", icon: "film" },
  { id: "ai", label: "Tools", icon: "scissors" },
  { id: "text", label: "Text", icon: "text" },
  { id: "captions", label: "Captions", icon: "captions" },
];

const LANGS = [
  { value: "", label: "Auto-detect" },
  { value: "en", label: "English" },
  { value: "ml", label: "Malayalam" },
  { value: "hi", label: "Hindi" },
  { value: "ta", label: "Tamil" },
  { value: "ar", label: "Arabic" },
  { value: "es", label: "Spanish" },
];

export function Sidebar() {
  const project = useEditor((s) => s.project)!;
  // New project → start in Media to upload; otherwise in Styles.
  const [tab, setTab] = useState<Tab>(project.media.length ? "styles" : "media");
  return (
    <div className="flex shrink-0">
      <nav className="flex w-16 flex-col items-center gap-1 border-r border-ink-800 bg-ink-900 py-2">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={cx(
              "flex w-14 flex-col items-center gap-1 rounded-lg py-2 text-[10px] font-medium",
              tab === t.id ? "bg-ink-700 text-volt" : "text-ink-400 hover:bg-ink-800 hover:text-ink-100",
            )}
          >
            <Icon name={t.icon} size={18} />
            {t.label}
          </button>
        ))}
      </nav>
      <div className="w-[300px] overflow-y-auto border-r border-ink-800 bg-ink-900">
        {tab === "media" && <MediaPanel />}
        {tab === "styles" && <StylesPanel />}
        {tab === "ai" && <AIPanel />}
        {tab === "text" && <TextPanel />}
        {tab === "captions" && <CaptionsPanel />}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Media
// ---------------------------------------------------------------------------
function MediaPanel() {
  const project = useEditor((s) => s.project)!;
  const { update, notify } = useEditor.getState();
  const input = useRef<HTMLInputElement>(null);
  const [uploads, setUploads] = useState<{ name: string; p: number }[]>([]);
  const [drag, setDrag] = useState(false);
  const [finder, setFinder] = useState<MediaAsset | null>(null);

  const addToTimeline = (m: MediaAsset) => {
    if (m.kind === "audio") {
      const a = audioFromMedia(uid(), m, usePlayhead.getState().time);
      update((d) => void d.audio.push(a));
    } else {
      update((d) => void d.clips.push(clipFromMedia(uid(), m)));
    }
  };

  const upload = async (files: FileList | File[]) => {
    for (const f of Array.from(files)) {
      setUploads((u) => [...u, { name: f.name, p: 0 }]);
      try {
        const asset = await api.upload(project.id, f, (p) => setUploads((u) => u.map((x) => (x.name === f.name ? { ...x, p } : x))));
        // Server already appended it to the project; mirror locally without an undo step.
        const cur = useEditor.getState();
        const wasEmpty = cur.project!.clips.length === 0;
        cur.update((d) => {
          if (!d.media.some((m) => m.id === asset.id)) d.media.push(asset);
          if (wasEmpty && asset.kind !== "audio") d.clips.push(clipFromMedia(uid(), asset));
        });
      } catch (e) {
        notify(`${f.name}: ${(e as Error).message}`, "error");
      } finally {
        setUploads((u) => u.filter((x) => x.name !== f.name));
      }
    }
  };

  return (
    <div>
      <Section title="Media">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            upload(e.dataTransfer.files);
          }}
          onClick={() => input.current?.click()}
          className={cx(
            "flex cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed px-3 py-6 text-center text-xs transition",
            drag ? "border-volt bg-volt/10 text-ink-100" : "border-ink-600 text-ink-400 hover:border-ink-500 hover:text-ink-300",
          )}
        >
          <Icon name="upload" size={20} />
          <span className="font-medium">Drop videos, images or music</span>
          <span className="text-ink-500">MP4 · MOV · HEVC · MP3 · WAV · PNG · JPG</span>
        </div>
        <input ref={input} type="file" multiple accept="video/*,audio/*,image/*" className="hidden" onChange={(e) => e.target.files && upload(e.target.files)} />
        {uploads.map((u) => (
          <div key={u.name} className="text-xs text-ink-300">
            <div className="flex justify-between">
              <span className="truncate">{u.name}</span>
              <span>{u.p < 1 ? `${Math.round(u.p * 100)}%` : "processing…"}</span>
            </div>
            <div className="mt-1 h-1 overflow-hidden rounded bg-ink-700">
              <div className={cx("h-full", u.p < 1 ? "bg-volt" : "kp-busy-bar")} style={{ width: `${u.p < 1 ? u.p * 100 : 100}%` }} />
            </div>
          </div>
        ))}
      </Section>
      <div className="space-y-2 p-3">
        {project.media.length === 0 ? <div className="px-1 text-xs text-ink-500">Nothing uploaded yet.</div> : null}
        {project.media.map((m) => (
          <div key={m.id} className="group rounded-lg border border-ink-700 bg-ink-850 p-2 hover:border-ink-500">
            <div className="flex gap-2">
              <div
                className="h-12 w-20 shrink-0 rounded bg-ink-700 bg-cover bg-left"
                style={
                  m.thumbs
                    ? { backgroundImage: `url(${fileUrl(m.thumbs)})`, backgroundSize: "auto 100%" }
                    : m.kind === "image"
                      ? { backgroundImage: `url(${fileUrl(m.file)})`, backgroundSize: "cover" }
                      : m.waveform
                        ? { backgroundImage: `url(${fileUrl(m.waveform)})`, backgroundSize: "cover" }
                        : undefined
                }
              />
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-medium" title={m.name}>
                  {m.name}
                </div>
                <div className="text-[11px] text-ink-400">
                  {m.kind} · {m.kind === "image" ? "still" : fmtTime(m.duration)}
                  {m.width ? ` · ${m.width}×${m.height}` : ""}
                </div>
                <div className="text-[10px] text-ink-500">{m.transcript ? `✓ ${m.transcript.words.length} words transcribed` : ""}</div>
              </div>
            </div>
            <div className="mt-2 flex flex-wrap gap-1">
              <Button size="sm" variant="solid" onClick={() => addToTimeline(m)}>
                <Icon name="plus" size={12} /> {m.kind === "audio" ? "Add as music" : "Add to timeline"}
              </Button>
              {m.kind === "video" && m.duration > 45 ? (
                <Button size="sm" variant="ghost" onClick={() => setFinder(m)} title="Find the best moments for Shorts/Reels">
                  <Icon name="wand" size={12} /> Find viral clips
                </Button>
              ) : null}
            </div>
          </div>
        ))}
      </div>
      {finder ? <ClipFinder media={finder} onClose={() => setFinder(null)} /> : null}
    </div>
  );
}

function ClipFinder({ media, onClose }: { media: MediaAsset; onClose: () => void }) {
  const project = useEditor((s) => s.project)!;
  const templates = useEditor((s) => s.templates);
  const router = useRouter();
  const [count, setCount] = useState(5);
  const [minDur, setMinDur] = useState(20);
  const [maxDur, setMaxDur] = useState(60);
  const [lang, setLang] = useState("");
  const [loading, setLoading] = useState(false);
  const [res, setRes] = useState<{ clips: ClipSuggestion[]; mode: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tpl, setTpl] = useState("hormozi");
  const [making, setMaking] = useState<number | null>(null);

  const run = async () => {
    setLoading(true);
    setErr(null);
    try {
      setRes(await api.findClips({ projectId: project.id, mediaId: media.id, count, minDur, maxDur, language: lang || undefined }));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const make = async (c: ClipSuggestion, i: number) => {
    setMaking(i);
    try {
      const p = await api.createProject({
        name: c.title.slice(0, 60) || `${media.name} short`,
        aspect: "9:16",
        fromClip: { projectId: project.id, mediaId: media.id, start: c.start, end: c.end },
      });
      if (tpl) await api.autoEdit({ projectId: p.id, templateId: tpl, useAI: true, prompt: c.hook ? `Use this hook: "${c.hook}"` : "" });
      window.open(`/editor/${p.id}`, "_blank");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setMaking(null);
    }
  };

  return (
    <Modal open onClose={onClose} title={`Find viral clips — ${media.name}`} width={640}>
      <div className="space-y-4">
        <div className="grid grid-cols-4 gap-3">
          <Select label="How many" value={String(count)} options={[3, 5, 8, 10].map((n) => ({ value: String(n), label: String(n) }))} onChange={(v) => setCount(Number(v))} />
          <Select label="Min length" value={String(minDur)} options={[10, 15, 20, 30].map((n) => ({ value: String(n), label: `${n}s` }))} onChange={(v) => setMinDur(Number(v))} />
          <Select label="Max length" value={String(maxDur)} options={[30, 45, 60, 90].map((n) => ({ value: String(n), label: `${n}s` }))} onChange={(v) => setMaxDur(Number(v))} />
          <Select label="Language" value={lang} options={LANGS} onChange={setLang} />
        </div>
        <Button variant="primary" className="w-full" onClick={run} disabled={loading}>
          {loading ? "Transcribing & scoring…" : res ? "Search again" : "Find clips"}
        </Button>
        {err ? <div className="text-sm text-hot">{err}</div> : null}
        {res ? (
          <>
            <div className="flex items-end justify-between gap-3">
              <div className="text-xs text-ink-400">{res.mode === "ai" ? "Picked by AI." : "Picked by heuristics (add an LLM key for smarter picks)."}</div>
              <div className="w-56">
                <Select
                  label="Style for new shorts"
                  value={tpl}
                  options={[{ value: "", label: "No template" }, ...templates.map((t) => ({ value: t.id, label: `${t.emoji} ${t.name}` }))]}
                  onChange={setTpl}
                />
              </div>
            </div>
            <div className="space-y-2">
              {res.clips.map((c, i) => (
                <div key={i} className="rounded-lg border border-ink-700 bg-ink-800 p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-medium">{c.title}</div>
                      <div className="text-xs text-volt">“{c.hook}”</div>
                      <div className="mt-1 text-xs text-ink-400">{c.reason}</div>
                      <div className="mt-1 font-mono text-[11px] text-ink-500">
                        {fmtTime(c.start)} – {fmtTime(c.end)} · {Math.round(c.end - c.start)}s
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-display text-2xl text-volt">{c.score}</div>
                      <div className="text-[10px] uppercase tracking-wider text-ink-500">score</div>
                    </div>
                  </div>
                  <div className="mt-2 flex gap-2">
                    <Button size="sm" variant="primary" disabled={making !== null} onClick={() => make(c, i)}>
                      {making === i ? "Creating…" : "Create short ↗"}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </>
        ) : null}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Trends (templates)
// ---------------------------------------------------------------------------
function TrendsPanel() {
  const templates = useEditor((s) => s.templates);
  const project = useEditor((s) => s.project)!;
  const [apply, setApply] = useState<TrendTemplate | null>(null);
  const [desc, setDesc] = useState("");
  const [gen, setGen] = useState(false);
  const { notify, setTemplates } = useEditor.getState();

  const generate = async () => {
    setGen(true);
    try {
      const t = await api.generateTemplate(desc);
      setTemplates(await api.templates());
      setDesc("");
      notify(`Template “${t.name}” created`);
    } catch (e) {
      notify((e as Error).message, "error");
    } finally {
      setGen(false);
    }
  };

  const saveCurrent = async () => {
    const name = prompt("Name for this style?");
    if (!name) return;
    const c = project.clips[0];
    const t: TrendTemplate = {
      id: "",
      name,
      emoji: "⭐",
      description: "Saved from a project.",
      tags: ["custom"],
      captions: { ...project.captions },
      pacing: { removeSilences: true, minSilence: 0.4, padding: 0.08, removeFillers: true },
      zoom: { mode: project.clips.some((x) => x.zooms.length) ? "emphasis" : "none", interval: 4, scale: c?.zooms[0]?.scale ?? 1.15 },
      grade: c?.grade ?? { preset: "none", brightness: 1, contrast: 1, saturation: 1, vignette: 0 },
      transition: project.clips[1]?.transition ?? { type: "none", dur: 0.2 },
      hook: { enabled: project.texts.some((x) => x.role === "hook"), style: project.texts.find((x) => x.role === "hook") ?? {} },
      aiInstructions: "",
    };
    try {
      await api.saveTemplate(t);
      setTemplates(await api.templates());
      notify("Style saved as a template");
    } catch (e) {
      notify((e as Error).message, "error");
    }
  };

  const remove = async (id: string) => {
    if (!confirm("Delete this template?")) return;
    await api.deleteTemplate(id);
    setTemplates(await api.templates());
  };

  return (
    <div>
      <Section title="Trend templates">
        <p className="text-xs leading-relaxed text-ink-400">
          One click: transcribe, cut silences & fillers, let AI trim the weak parts, then add trending captions, zooms, hook text, colour and transitions.
        </p>
      </Section>
      <div className="space-y-2 p-3">
        {templates.map((t) => (
          <div key={t.id} className={cx("group rounded-lg border p-3 transition", project.templateId === t.id ? "border-volt/70 bg-volt/5" : "border-ink-700 bg-ink-850 hover:border-ink-500")}>
            <div className="flex items-start gap-2">
              <div className="text-xl leading-none">{t.emoji}</div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-sm font-semibold">{t.name}</span>
                  {!t.builtIn ? <span className="rounded bg-ink-700 px-1 text-[9px] uppercase text-ink-300">custom</span> : null}
                </div>
                <div className="mt-0.5 text-[11px] leading-snug text-ink-400">{t.description}</div>
              </div>
            </div>
            <CaptionSwatch t={t} />
            <div className="mt-2 flex gap-1">
              <Button size="sm" variant="primary" onClick={() => setApply(t)}>
                <Icon name="sparkle" size={12} /> Apply
              </Button>
              {!t.builtIn ? (
                <Button size="sm" variant="danger" onClick={() => remove(t.id)}>
                  Delete
                </Button>
              ) : null}
            </div>
          </div>
        ))}
      </div>
      <Section title="New trend → template">
        <TextArea
          rows={4}
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
          placeholder="e.g. Green bold captions one word at a time, fast jump cuts, camera shake zoom on punchlines, dark moody grade, glitch transitions"
        />
        <Button variant="solid" className="w-full" disabled={gen || desc.length < 8} onClick={generate}>
          <Icon name="wand" size={14} /> {gen ? "Designing…" : "Create template with AI"}
        </Button>
        <Button variant="ghost" className="w-full" onClick={saveCurrent}>
          Save this project’s style as template
        </Button>
      </Section>
      {apply ? <ApplyTemplate t={apply} onClose={() => setApply(null)} /> : null}
    </div>
  );
}

function CaptionSwatch({ t }: { t: TrendTemplate }) {
  const c = t.captions;
  const word = (s: string, hl: boolean) => (
    <span
      style={{
        color: hl ? (c.highlightBg ? c.highlightColor : c.highlightColor) : c.color,
        background: hl && c.highlightBg ? c.highlightBg : undefined,
        padding: hl && c.highlightBg ? "0 4px" : undefined,
        borderRadius: 4,
        WebkitTextStroke: c.strokeWidth ? `${Math.min(4, (c.strokeWidth ?? 0) / 3)}px ${c.strokeColor}` : undefined,
        paintOrder: "stroke fill",
      }}
    >
      {c.uppercase ? s.toUpperCase() : s}
    </span>
  );
  return (
    <div
      className="mt-2 flex h-11 items-center justify-center gap-1.5 overflow-hidden rounded-md bg-gradient-to-br from-ink-700 to-ink-800"
      style={{ fontFamily: `"${c.fontFamily}", sans-serif`, fontSize: 14, fontWeight: 900 }}
    >
      {word("this", false)}
      {word("changes", true)}
      {word("it", false)}
    </div>
  );
}

export function ApplyTemplate({ t, onClose }: { t: TrendTemplate; onClose: () => void }) {
  const project = useEditor((s) => s.project)!;
  const [useAI, setUseAI] = useState(true);
  const [prompt, setPrompt] = useState("");
  const [lang, setLang] = useState(t.id === "malayalam" ? "ml" : "");
  const [status, setStatus] = useState<Awaited<ReturnType<typeof api.aiStatus>> | null>(null);
  useEffect(() => {
    api.aiStatus().then(setStatus).catch(() => {});
  }, []);

  const go = async () => {
    onClose();
    const r = await runServerAction(`Applying “${t.name}”… transcribing, cutting and styling`, () =>
      api.autoEdit({ projectId: project.id, templateId: t.id, useAI, prompt, language: lang || undefined }),
    );
    if (r) {
      useEditor.getState().replace(r.project);
      useEditor.getState().notify(r.notes.join(" ") || `Applied ${t.name}`);
    }
  };

  return (
    <Modal open onClose={onClose} title={`${t.emoji} Apply “${t.name}”`} width={480}>
      <div className="space-y-4">
        <ul className="space-y-1 text-xs text-ink-300">
          <li>• Captions: {t.captions.fontFamily}, {t.captions.wordsPerPage} word(s) per line, {t.captions.animation}</li>
          <li>• Pacing: {t.pacing.removeSilences ? `cut pauses > ${t.pacing.minSilence}s` : "keep pauses"}{t.pacing.removeFillers ? ", remove um/uh" : ""}</li>
          <li>• Zooms: {t.zoom.mode === "none" ? "none" : t.zoom.mode === "emphasis" ? "on key words" : `every ${t.zoom.interval}s`}</li>
          <li>• Look: {t.grade.preset} grade, {t.transition.type} transitions{t.hook.enabled ? ", hook text" : ""}</li>
        </ul>
        {status && !status.transcribe.ok ? (
          <div className="rounded-md border border-[#e8b800]/40 bg-[#e8b800]/10 p-2 text-xs text-[#ffe680]">Transcription not set up — {status.transcribe.hint}. Only silence cuts & styling will apply.</div>
        ) : null}
        <Toggle label="Let AI choose cuts, hook & key words" checked={useAI} onChange={setUseAI} />
        {useAI && status && !status.llm.ok ? <div className="text-xs text-ink-400">No LLM key ({status.llm.hint}) — built-in heuristics will be used.</div> : null}
        <TextArea label="Extra instructions (optional)" rows={2} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="e.g. Keep it under 45 seconds, start with the money part" />
        <Select label="Spoken language" value={lang} options={LANGS} onChange={setLang} />
        <div className="text-[11px] text-ink-500">This rebuilds your clips from the originals’ cut points. You can undo with Ctrl+Z.</div>
        <Button variant="primary" className="w-full" onClick={go} disabled={!project.clips.length}>
          {project.clips.length ? "Edit my video" : "Add a video first"}
        </Button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// AI tools
// ---------------------------------------------------------------------------
function AIPanel() {
  const project = useEditor((s) => s.project)!;
  const [status, setStatus] = useState<Awaited<ReturnType<typeof api.aiStatus>> | null>(null);
  const [lang, setLang] = useState("");
  const [minSilence, setMinSilence] = useState(0.4);
  const [padding, setPadding] = useState(0.08);
  const { replace, notify } = useEditor.getState();
  useEffect(() => {
    api.aiStatus().then(setStatus).catch(() => {});
  }, []);

  const transcribe = async () => {
    const p = await runServerAction("Transcribing speech…", () => api.transcribe(project.id, undefined, lang || undefined));
    if (p) {
      replace(p);
      const n = p.media.reduce((s, m) => s + (m.transcript?.words.length ?? 0), 0);
      notify(`Captions ready — ${n} words`);
    }
  };
  const cleanup = async (silences: boolean, fillers: boolean) => {
    const before = project.clips.length;
    const p = await runServerAction(fillers ? "Removing filler words…" : "Detecting and cutting silences…", () =>
      api.cleanup({ projectId: project.id, silences, fillers, minSilence, padding, language: lang || undefined }),
    );
    if (p) {
      replace(p);
      notify(`Done — ${p.clips.length - before} cut(s) made`);
    }
  };

  return (
    <div>
      <Section title="Status">
        <StatusRow label="Transcription" s={status?.transcribe} />
        <StatusRow label="AI editor (LLM)" s={status?.llm} />
        {status && (!status.transcribe.ok || !status.llm.ok) ? (
          <div className="text-[11px] leading-relaxed text-ink-500">Add keys to <code className="text-ink-300">.env.local</code> and restart (see README).</div>
        ) : null}
      </Section>
      <Section title="Auto captions">
        <Select label="Spoken language" value={lang} options={LANGS} onChange={setLang} />
        <Button variant="primary" className="w-full" onClick={transcribe} disabled={!project.clips.length}>
          <Icon name="captions" size={14} /> Transcribe & add captions
        </Button>
      </Section>
      <Section title="Clean up">
        <Slider label="Cut pauses longer than" value={minSilence} min={0.2} max={1.5} format={(v) => `${v.toFixed(2)}s`} onChange={setMinSilence} />
        <Slider label="Breathing room" value={padding} min={0} max={0.3} format={(v) => `${v.toFixed(2)}s`} onChange={setPadding} />
        <Button variant="solid" className="w-full" onClick={() => cleanup(true, false)} disabled={!project.clips.length}>
          <Icon name="scissors" size={14} /> Remove silences
        </Button>
        <Button variant="solid" className="w-full" onClick={() => cleanup(false, true)} disabled={!project.clips.length}>
          <Icon name="scissors" size={14} /> Remove “um”, “uh”
        </Button>
      </Section>
      <Section title="More">
        <p className="text-xs leading-relaxed text-ink-400">
          <b className="text-ink-200">Viral clip finder:</b> upload a long video (podcast, stream, YouTube video) and press “Find viral clips” on it in the Media tab.
          <br />
          <b className="text-ink-200">Full auto edit:</b> pick a style in the Trends tab.
        </p>
      </Section>
    </div>
  );
}

function StatusRow({ label, s }: { label: string; s?: { ok: boolean; provider: string; hint?: string } }) {
  return (
    <div className="flex items-center justify-between text-xs">
      <span className="text-ink-300">{label}</span>
      {!s ? (
        <span className="text-ink-500">…</span>
      ) : s.ok ? (
        <span className="text-volt">● {s.provider}</span>
      ) : (
        <span className="text-[#e8b800]" title={s.hint}>
          ● not set
        </span>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------
function TextPanel() {
  const { update, select } = useEditor.getState();
  const add = (patch: Parameters<typeof newText>[2]) => {
    const t = newText(uid(), usePlayhead.getState().time, patch);
    update((d) => void d.texts.push(t));
    select({ type: "text", id: t.id });
  };
  return (
    <div>
      <Section title="Add text">
        <p className="text-xs text-ink-400">Added at the playhead. Select it to edit and drag it on the preview.</p>
      </Section>
      <div className="space-y-2 p-3">
        {TEXT_PRESETS.map((p) => (
          <button key={p.name} onClick={() => add(p.patch)} className="block w-full rounded-lg border border-ink-700 bg-ink-850 p-3 text-left hover:border-volt/60">
            <div className="mb-1 text-[10px] uppercase tracking-wider text-ink-500">{p.name}</div>
            <div
              className="truncate"
              style={{
                fontFamily: `"${p.patch.fontFamily}", sans-serif`,
                fontWeight: 900,
                fontSize: 18,
                color: p.patch.color,
                background: p.patch.background || undefined,
                padding: p.patch.background ? "2px 8px" : undefined,
                borderRadius: 6,
                display: "inline-block",
                textTransform: p.patch.uppercase ? "uppercase" : "none",
                WebkitTextStroke: p.patch.stroke ? `3px ${p.patch.stroke}` : undefined,
                paintOrder: "stroke fill",
              }}
            >
              {p.patch.text}
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Captions style
// ---------------------------------------------------------------------------
function CaptionsPanel() {
  const project = useEditor((s) => s.project)!;
  const { update } = useEditor.getState();
  const c = project.captions;
  const words = project.media.reduce((s, m) => s + (m.transcript?.words.length ?? 0), 0);
  const hidden = Object.values(project.wordMeta).filter((m) => m.hidden).length;
  const set = (fn: (x: typeof c) => void, key?: string) => update((d) => fn(d.captions), key ? `cap-${key}` : undefined);
  return (
    <div>
      <Section title="Captions" right={<Toggle label="" checked={c.enabled} onChange={(v) => set((x) => void (x.enabled = v))} />}>
        <div className="text-xs text-ink-400">
          {words ? `${words} words transcribed. Click words in the timeline to fix text, add emojis or emphasis.` : "No transcript yet — use AI tools → Transcribe."}
        </div>
        {hidden ? (
          <Button
            size="sm"
            variant="solid"
            onClick={() =>
              update((d) => {
                for (const k of Object.keys(d.wordMeta)) if (d.wordMeta[k].hidden) d.wordMeta[k].hidden = false;
              })
            }
          >
            Show {hidden} hidden word(s)
          </Button>
        ) : null}
      </Section>
      <Section title="Look">
        <Select label="Font" value={c.fontFamily} options={FONT_FAMILIES.map((f) => ({ value: f, label: f }))} onChange={(v) => set((x) => void (x.fontFamily = v))} />
        <Slider label="Size" value={c.fontSize} min={30} max={160} step={1} format={(v) => `${v}px`} onChange={(v) => set((x) => void (x.fontSize = v), "fs")} />
        <Slider label="Words per line" value={c.wordsPerPage} min={1} max={10} step={1} format={(v) => String(v)} onChange={(v) => set((x) => void (x.wordsPerPage = v), "wpp")} />
        <Select<CaptionAnimation>
          label="Animation"
          value={c.animation}
          options={[
            { value: "pop", label: "Pop" },
            { value: "bounce", label: "Bounce" },
            { value: "karaoke", label: "Karaoke (fill as spoken)" },
            { value: "slide", label: "Slide up" },
            { value: "fade", label: "Fade" },
            { value: "none", label: "None" },
          ]}
          onChange={(v) => set((x) => void (x.animation = v))}
        />
        <Toggle label="UPPERCASE" checked={c.uppercase} onChange={(v) => set((x) => void (x.uppercase = v))} />
        <Toggle label="Emojis on key words" checked={c.emojis} onChange={(v) => set((x) => void (x.emojis = v))} />
        <Toggle label="Drop shadow" checked={c.shadow} onChange={(v) => set((x) => void (x.shadow = v))} />
      </Section>
      <Section title="Colours">
        <Color label="Text" value={c.color} onChange={(v) => set((x) => void (x.color = v), "c")} />
        <Color label="Active word" value={c.highlightColor} onChange={(v) => set((x) => void (x.highlightColor = v), "hc")} />
        <Color label="Active word box" value={c.highlightBg} allowNone onChange={(v) => set((x) => void (x.highlightBg = v), "hb")} />
        <Color label="Outline" value={c.strokeColor} onChange={(v) => set((x) => void (x.strokeColor = v), "sc")} />
        <Slider label="Outline width" value={c.strokeWidth} min={0} max={20} step={1} format={(v) => `${v}px`} onChange={(v) => set((x) => void (x.strokeWidth = v), "sw")} />
      </Section>
      <Section title="Position">
        <Slider label="Vertical" value={c.y} min={0.1} max={0.95} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => set((x) => void (x.y = v), "y")} />
        <Slider label="Max width" value={c.maxWidth} min={0.4} max={1} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => set((x) => void (x.maxWidth = v), "mw")} />
        <Label>Safe zones</Label>
        <div className="text-[11px] leading-relaxed text-ink-500">Reels/TikTok UI covers the bottom ~20% and the right edge — keep captions between 55% and 75%.</div>
      </Section>
    </div>
  );
}
