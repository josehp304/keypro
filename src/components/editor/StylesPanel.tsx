"use client";
import { useEffect, useState } from "react";
import { api, fileUrl } from "@/lib/api";
import { useEditor } from "@/lib/store";
import { BEAT_PRESETS, type BeatEditPreset } from "@/lib/beatedit";
import type { CopiedTemplate, TrendTemplate } from "@/lib/types";
import { Button, Icon, Modal, Section, TextArea, cx } from "../ui";
import { BeatStyleForm } from "./BeatEditPanel";
import { ApplyTemplate } from "./Sidebar";
import { CopiedTemplateForm, CopyEditDialog, TemplateSummary } from "./CopyEdit";

type Cat = "all" | "copied" | "cars" | "montage" | "instagram" | "talking";
const CATS: { id: Cat; label: string }[] = [
  { id: "all", label: "All" },
  { id: "copied", label: "My copied edits" },
  { id: "cars", label: "Car edits" },
  { id: "instagram", label: "Instagram" },
  { id: "montage", label: "Montage" },
  { id: "talking", label: "Talking / reels" },
];

const GRADE_COLORS: Record<string, [string, string]> = {
  none: ["#3a3a48", "#1a1a22"],
  vivid: ["#ff4d6d", "#ffb703"],
  warm: ["#ff9a3c", "#7a2e0e"],
  cool: ["#3c8dff", "#0b1f4a"],
  "teal-orange": ["#00b3b3", "#ff8a3d"],
  film: ["#b59b7a", "#2a2440"],
  bw: ["#e0e0e0", "#202020"],
  moody: ["#0f3b4a", "#05080c"],
};

/** Gallery of trending styles that rebuild the video from the uploaded clips + music. */
export function StylesPanel() {
  const templates = useEditor((s) => s.templates);
  const project = useEditor((s) => s.project)!;
  const [cat, setCat] = useState<Cat>("all");
  const [beat, setBeat] = useState<BeatEditPreset | null>(null);
  const [talk, setTalk] = useState<TrendTemplate | null>(null);
  const [copied, setCopied] = useState<CopiedTemplate[]>([]);
  const [copyOpen, setCopyOpen] = useState(false);
  const [useCopied, setUseCopied] = useState<CopiedTemplate | null>(null);
  useEffect(() => {
    api.copiedList().then(setCopied).catch(() => {});
  }, []);
  const [desc, setDesc] = useState("");
  const [gen, setGen] = useState(false);
  const { notify, setTemplates } = useEditor.getState();

  const beatList = BEAT_PRESETS.filter((b) => cat === "all" || b.category === cat);
  const talkList = cat === "all" || cat === "talking" ? templates : [];
  const copiedList = cat === "all" || cat === "copied" ? copied : [];
  const songs = project.media.filter((m) => m.kind === "audio" && !m.id.startsWith("sfx-")).length;
  const clips = project.media.filter((m) => m.kind === "video" || m.kind === "image").length;

  const generate = async () => {
    setGen(true);
    try {
      const t = await api.generateTemplate(desc);
      setTemplates(await api.templates());
      setDesc("");
      notify(`Style “${t.name}” created — find it under Talking / reels`);
    } catch (e) {
      notify((e as Error).message, "error");
    } finally {
      setGen(false);
    }
  };

  return (
    <div>
      <Section title="Trending styles">
        <p className="text-xs leading-relaxed text-ink-400">Pick a trend — keypro recreates it from your uploaded clips and music.</p>
        <div className="flex gap-2 text-[11px]">
          <span className={cx("rounded-md px-2 py-1", clips ? "bg-volt/10 text-volt" : "bg-ink-800 text-ink-400")}>{clips} clip/photo{clips === 1 ? "" : "s"}</span>
          <span className={cx("rounded-md px-2 py-1", songs ? "bg-volt/10 text-volt" : "bg-ink-800 text-ink-400")}>{songs} song{songs === 1 ? "" : "s"}</span>
        </div>
        <div className="flex flex-wrap gap-1">
          {CATS.map((c) => (
            <button
              key={c.id}
              onClick={() => setCat(c.id)}
              className={cx("rounded-full px-2.5 py-1 text-[11px] font-medium", cat === c.id ? "bg-ink-100 text-ink-950" : "bg-ink-800 text-ink-300 hover:bg-ink-700")}
            >
              {c.label}
            </button>
          ))}
        </div>
      </Section>

      <div className="px-3 pt-3">
        <button
          onClick={() => setCopyOpen(true)}
          className="group relative w-full overflow-hidden rounded-xl border border-volt/40 bg-gradient-to-br from-volt/15 via-ink-850 to-ink-850 p-3 text-left transition hover:border-volt"
        >
          <div className="flex items-center gap-2 font-display text-sm">
            <span className="text-lg">🪄</span> Copy an edit
          </div>
          <div className="mt-1 text-[11px] leading-snug text-ink-300">
            Upload any Reel or TikTok. keypro learns its cuts, beat timing, effects and text, then re-makes it with your clips.
          </div>
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2 p-3">
        {copiedList.map((c) => (
          <div
            key={c.id}
            className={cx("group relative overflow-hidden rounded-lg border text-left transition", project.templateId === c.id ? "border-volt/70" : "border-ink-700 hover:border-ink-500")}
          >
            <button onClick={() => setUseCopied(c)} className="block w-full text-left">
              <div className="relative h-24 bg-ink-800 bg-cover bg-center" style={c.thumb ? { backgroundImage: `url(${fileUrl(c.thumb)})` } : undefined}>
                <span className="absolute left-1.5 top-1.5 rounded bg-black/70 px-1 text-[9px] font-semibold uppercase tracking-wider text-volt">copied</span>
              </div>
              <div className="p-2">
                <div className="truncate text-xs font-semibold">{c.name}</div>
                <div className="mt-0.5 text-[10px] text-ink-500">
                  {c.stats.cuts} cuts · {c.duration.toFixed(0)}s{c.bpm ? ` · ${Math.round(c.bpm)} BPM` : ""}
                </div>
              </div>
            </button>
            <button
              title="Delete"
              onClick={async () => {
                if (!confirm(`Delete “${c.name}”?`)) return;
                await api.copiedDelete(c.id);
                setCopied((x) => x.filter((y) => y.id !== c.id));
              }}
              className="absolute right-1 top-1 hidden h-5 w-5 place-items-center rounded bg-black/70 text-xs text-ink-300 hover:text-hot group-hover:grid"
            >
              ×
            </button>
          </div>
        ))}
        {cat === "copied" && !copied.length ? <div className="col-span-2 py-4 text-center text-xs text-ink-500">No copied edits yet.</div> : null}
        {beatList.map((b) => (
          <button
            key={b.id}
            onClick={() => setBeat(b)}
            className={cx(
              "group overflow-hidden rounded-lg border text-left transition",
              project.templateId === `beat:${b.id}` ? "border-volt/70" : "border-ink-700 hover:border-ink-500",
            )}
          >
            <BeatPreview preset={b} />
            <div className="p-2">
              <div className="truncate text-xs font-semibold">
                {b.emoji} {b.name}
              </div>
              <div className="mt-0.5 text-[10px] text-ink-500">♪ music · {b.pace}</div>
            </div>
          </button>
        ))}
        {talkList.map((t) => (
          <button
            key={t.id}
            onClick={() => setTalk(t)}
            className={cx(
              "group overflow-hidden rounded-lg border text-left transition",
              project.templateId === t.id ? "border-volt/70" : "border-ink-700 hover:border-ink-500",
            )}
          >
            <TalkPreview t={t} />
            <div className="p-2">
              <div className="truncate text-xs font-semibold">
                {t.emoji} {t.name}
              </div>
              <div className="mt-0.5 text-[10px] text-ink-500">🎙 speech{t.builtIn ? "" : " · custom"}</div>
            </div>
          </button>
        ))}
      </div>

      <Section title="Saw a new trend?">
        <TextArea
          rows={3}
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
          placeholder="Describe it: “green one-word captions, glitch cuts on every sentence, zoom on punchlines, dark grade”"
        />
        <Button variant="solid" className="w-full" disabled={gen || desc.length < 8} onClick={generate}>
          <Icon name="wand" size={14} /> {gen ? "Designing…" : "Turn it into a style"}
        </Button>
        <p className="text-[11px] text-ink-500">Or just ask the AI editor on the right: “make it like the velocity edits on Instagram”.</p>
      </Section>

      {beat ? (
        <Modal open onClose={() => setBeat(null)} title={`${beat.emoji} ${beat.name}`} width={440}>
          <BeatStyleForm presetId={beat.id} onDone={() => setBeat(null)} />
        </Modal>
      ) : null}
      {talk ? <ApplyTemplate t={talk} onClose={() => setTalk(null)} /> : null}
      {copyOpen ? <CopyEditDialog onClose={() => setCopyOpen(false)} onCreated={(t) => setCopied((x) => [t, ...x])} /> : null}
      {useCopied ? (
        <Modal open onClose={() => setUseCopied(null)} title={`🪄 ${useCopied.name}`} width={500}>
          <div className="space-y-4">
            <TemplateSummary t={useCopied} />
            <div className="border-t border-ink-700 pt-3">
              <CopiedTemplateForm t={useCopied} onDone={() => setUseCopied(null)} />
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

/** A tiny looping animation hinting at the style's look and pace. */
function BeatPreview({ preset }: { preset: BeatEditPreset }) {
  const [a, b] = GRADE_COLORS[preset.grade.preset] ?? GRADE_COLORS.none;
  const speed = preset.pace === "insane" ? 0.45 : preset.pace === "normal" ? 0.8 : 1.6;
  return (
    <div className="relative h-24 overflow-hidden" style={{ background: `linear-gradient(135deg, ${a}, ${b})` }}>
      <div className="absolute inset-0 kp-cuts" style={{ animationDuration: `${speed * 4}s`, background: `linear-gradient(45deg, ${b}aa, transparent 60%)` }} />
      <div className="absolute inset-0 kp-zoom" style={{ animationDuration: `${speed}s` }}>
        <div className="absolute left-1/2 top-1/2 h-8 w-16 -translate-x-1/2 -translate-y-1/2 rounded-md border-2 border-white/60" />
      </div>
      {preset.beatFx.some((f) => f.type === "flash") || preset.dropFx.includes("flash") ? (
        <div className="absolute inset-0 bg-white kp-flash" style={{ animationDuration: `${speed * 4}s` }} />
      ) : null}
      {preset.look.letterbox ? (
        <>
          <div className="absolute inset-x-0 top-0 h-[12%] bg-black" />
          <div className="absolute inset-x-0 bottom-0 h-[12%] bg-black" />
        </>
      ) : null}
      <div className="absolute bottom-1.5 left-1.5 flex gap-0.5">
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className="h-1.5 w-1.5 rounded-full bg-white/80 kp-beat" style={{ animationDuration: `${speed * 4}s`, animationDelay: `${i * speed}s` }} />
        ))}
      </div>
    </div>
  );
}

function TalkPreview({ t }: { t: TrendTemplate }) {
  const c = t.captions;
  const [a, b] = GRADE_COLORS[t.grade.preset] ?? GRADE_COLORS.none;
  const word = (s: string, hl: boolean) => (
    <span
      style={{
        color: hl ? c.highlightColor : c.color,
        background: hl && c.highlightBg ? c.highlightBg : undefined,
        padding: hl && c.highlightBg ? "0 3px" : undefined,
        borderRadius: 3,
        WebkitTextStroke: c.strokeWidth ? `${Math.min(3, (c.strokeWidth ?? 0) / 4)}px ${c.strokeColor}` : undefined,
        paintOrder: "stroke fill",
      }}
    >
      {c.uppercase ? s.toUpperCase() : s}
    </span>
  );
  return (
    <div className="relative flex h-24 items-center justify-center overflow-hidden" style={{ background: `linear-gradient(160deg, ${a}66, ${b})` }}>
      <div className="absolute left-1/2 top-3 h-10 w-10 -translate-x-1/2 rounded-full bg-white/15" />
      <div className="absolute left-1/2 top-12 h-10 w-16 -translate-x-1/2 rounded-t-full bg-white/10" />
      <div className="relative mt-8 flex gap-1" style={{ fontFamily: `"${c.fontFamily}", sans-serif`, fontSize: 12, fontWeight: 900 }}>
        {word("this", false)}
        {word("works", true)}
      </div>
    </div>
  );
}
