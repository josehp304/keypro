"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { useEditor, usePlayhead } from "@/lib/store";
import type { ChatMessage } from "@/lib/types";
import { Icon, cx } from "../ui";
import { flushSave } from "./Editor";

const STARTERS = [
  "Make a phonk car edit from my clips, 20 seconds, title “GT3 RS”",
  "Turn this into a viral talking-head reel with captions",
  "Remove all the silences and the “um”s",
  "Slow-mo the first 2 seconds",
  "Add shake on every beat after the drop",
  "Teal & orange grade with cinema bars",
  "Add “Follow for part 2 👉” in the last 3 seconds",
  "Make it under 30 seconds, keep the best part",
  "Copy my latest copied edit with my clips and the original sound",
];

/** Cursor-style AI editing chat. */
export function ChatPanel() {
  const project = useEditor((s) => s.project)!;
  const aiWorking = useEditor((s) => s.busy !== null || s.aiWorking);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; hint?: string } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const chat = project.chat ?? [];

  useEffect(() => {
    api.aiStatus().then((s) => setStatus(s.llm)).catch(() => {});
  }, []);
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: "smooth" });
  }, [chat.length, pending]);

  const send = async (text: string) => {
    const msg = text.trim();
    if (!msg || aiWorking) return;
    setInput("");
    setPending(msg);
    const ed = useEditor.getState();
    ed.setAiWorking(true);
    try {
      await flushSave();
      const sel = ed.selection;
      const selection =
        sel?.type === "clip"
          ? `clip #${ed.project!.clips.findIndex((c) => c.id === sel.id)}`
          : sel?.type === "text"
            ? `text #${ed.project!.texts.findIndex((t) => t.id === sel.id)}`
            : sel?.type === "audio"
              ? `audio #${ed.project!.audio.findIndex((a) => a.id === sel.id)}`
              : null;
      const r = await api.chat({ projectId: project.id, message: msg, playhead: usePlayhead.getState().time, selection });
      ed.replace(r.project);
    } catch (e) {
      ed.notify((e as Error).message, "error");
      setInput(msg);
    } finally {
      setPending(null);
      useEditor.getState().setAiWorking(false);
      box.current?.focus();
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div ref={list} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3">
        {chat.length === 0 && !pending ? (
          <div className="space-y-3">
            <div className="rounded-xl border border-ink-700 bg-gradient-to-br from-ink-800 to-ink-850 p-4">
              <div className="mb-1 flex items-center gap-2 font-display text-sm">
                <span className="text-volt">
                  <Icon name="sparkle" />
                </span>
                Tell me the edit you want
              </div>
              <p className="text-xs leading-relaxed text-ink-400">
                I can see your clips, music beats, captions and transcript. I cut, speed-ramp, add effects, text, captions and music, or rebuild the whole video in a
                trending style. Every change can be undone with Ctrl+Z.
              </p>
            </div>
            {status && !status.ok ? (
              <div className="rounded-md border border-[#e8b800]/40 bg-[#e8b800]/10 p-2 text-[11px] leading-relaxed text-[#ffe680]">
                No AI key yet, so I only understand simple commands. Add <code>ANTHROPIC_API_KEY</code> (or a Groq/Ollama LLM) to <code>.env.local</code> and restart
                for full chat editing.
              </div>
            ) : null}
            <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-500">Try</div>
            <div className="flex flex-col gap-1.5">
              {STARTERS.map((s) => (
                <button
                  key={s}
                  onClick={() => send(s)}
                  className="rounded-lg border border-ink-700 bg-ink-850 px-3 py-2 text-left text-xs text-ink-300 transition hover:border-volt/50 hover:text-ink-100"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {chat.map((m, i) => (
          <Bubble key={m.id} m={m} last={i === chat.length - 1} />
        ))}
        {pending ? (
          <>
            <Bubble m={{ id: "p", role: "user", content: pending, at: Date.now() }} last={false} />
            <div className="flex items-center gap-2 px-1 text-xs text-ink-400">
              <span className="flex gap-1">
                {[0, 1, 2].map((d) => (
                  <span key={d} className="h-1.5 w-1.5 animate-bounce rounded-full bg-volt" style={{ animationDelay: `${d * 120}ms` }} />
                ))}
              </span>
              Editing your video…
            </div>
          </>
        ) : null}
      </div>

      <div className="border-t border-ink-800 p-3">
        <div className="rounded-xl border border-ink-600 bg-ink-850 focus-within:border-volt/70">
          <textarea
            ref={box}
            value={input}
            rows={3}
            disabled={aiWorking}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send(input);
              }
            }}
            placeholder="Describe the edit… e.g. “cut the intro, speed ramp at the drop, add a red title”"
            className="block w-full resize-none bg-transparent px-3 pt-2.5 text-sm text-ink-100 outline-none placeholder:text-ink-500"
          />
          <div className="flex items-center justify-between px-2 pb-2">
            <span className="text-[10px] text-ink-500">Enter to send · Shift+Enter for a new line</span>
            <button
              onClick={() => send(input)}
              disabled={aiWorking || !input.trim()}
              className="grid h-7 w-7 place-items-center rounded-lg bg-volt text-ink-950 disabled:opacity-30"
              title="Send"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 19V5M5 12l7-7 7 7" />
              </svg>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function Bubble({ m, last }: { m: ChatMessage; last: boolean }) {
  const canUndo = useEditor((s) => s.past.length > 0);
  if (m.role === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-ink-700 px-3 py-2 text-sm text-ink-100">{m.content}</div>
      </div>
    );
  }
  return (
    <div className="space-y-1.5">
      <div className={cx("whitespace-pre-wrap text-sm leading-relaxed", m.error ? "text-[#ffc2d4]" : "text-ink-200")}>{m.content}</div>
      {m.changes?.length ? (
        <div className="flex flex-wrap gap-1">
          {m.changes.map((c, i) => (
            <span key={i} className="rounded-md border border-volt/25 bg-volt/10 px-1.5 py-0.5 text-[10px] text-volt">
              ✓ {c}
            </span>
          ))}
        </div>
      ) : null}
      {last && m.changes?.length && canUndo ? (
        <button onClick={() => useEditor.getState().undo()} className="text-[11px] text-ink-400 underline-offset-2 hover:text-ink-100 hover:underline">
          ↶ Undo this edit
        </button>
      ) : null}
    </div>
  );
}
