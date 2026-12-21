"use client";
import { useEffect, useRef } from "react";
import { api } from "@/lib/api";
import { deleteSelection, splitAtPlayhead, useEditor, usePlayhead } from "@/lib/store";
import { TopBar } from "./TopBar";
import { Sidebar } from "./Sidebar";
import { PlayerPanel } from "./PlayerPanel";
import { Timeline } from "./Timeline";
import { RightPanel } from "./RightPanel";
import { cx } from "../ui";

export function Editor({ id }: { id: string }) {
  const project = useEditor((s) => s.project);
  const busy = useEditor((s) => s.busy);
  const aiWorking = useEditor((s) => s.aiWorking);
  const toast = useEditor((s) => s.toast);

  // Load project + templates.
  useEffect(() => {
    let alive = true;
    api
      .getProject(id)
      .then((p) => alive && useEditor.getState().load(p))
      .catch((e) => useEditor.getState().notify(e.message, "error"));
    api.templates().then((t) => useEditor.getState().setTemplates(t)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [id]);

  // Debounced autosave.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return useEditor.subscribe((s, prev) => {
      if (s.project === prev.project || s.saveState !== "dirty") return;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => flushSave(), 900);
    });
  }, []);

  // Warn before leaving with unsaved changes.
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      const st = useEditor.getState().saveState;
      if (st === "dirty" || st === "saving") e.preventDefault();
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, []);

  // Keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target as HTMLElement)?.isContentEditable) return;
      const ed = useEditor.getState();
      if (ed.aiWorking || ed.busy) return;
      const ph = usePlayhead.getState();
      const mod = e.ctrlKey || e.metaKey;
      if (e.code === "Space") {
        e.preventDefault();
        ph.toggle();
      } else if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) ed.redo();
        else ed.undo();
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        ed.redo();
      } else if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        flushSave();
      } else if (e.key.toLowerCase() === "s" || e.key.toLowerCase() === "b") {
        splitAtPlayhead();
      } else if (e.key === "Delete" || e.key === "Backspace") {
        deleteSelection();
      } else if (e.key === "ArrowLeft") {
        ph.seek(ph.time - (e.shiftKey ? 1 : 1 / ph.fps));
      } else if (e.key === "ArrowRight") {
        ph.seek(ph.time + (e.shiftKey ? 1 : 1 / ph.fps));
      } else if (e.key === "Escape") {
        ed.select(null);
      } else if (e.key === "Home") {
        ph.seek(0);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!project) {
    return <div className="grid h-screen place-items-center text-ink-400">Loading project…</div>;
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden no-select">
      <TopBar />
      <div className="flex min-h-0 flex-1">
        <div className="relative flex min-w-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1">
            <Sidebar />
            <div className="flex min-w-0 flex-1 flex-col">
              <PlayerPanel />
            </div>
          </div>
          <Timeline />
          {aiWorking ? (
            <div className="absolute inset-0 z-30 flex items-start justify-center bg-ink-950/50 pt-6 backdrop-blur-[1px]">
              <div className="flex items-center gap-2 rounded-full border border-volt/40 bg-ink-850 px-4 py-2 text-xs text-ink-100 shadow-xl">
                <span className="h-2 w-2 animate-pulse rounded-full bg-volt" /> AI is editing your video…
              </div>
            </div>
          ) : null}
        </div>
        <RightPanel />
      </div>

      {busy ? (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 backdrop-blur-[2px]">
          <div className="w-[360px] rounded-xl border border-ink-600 bg-ink-850 p-5 shadow-2xl">
            <div className="mb-3 text-sm font-medium">{busy}</div>
            <div className="h-1.5 overflow-hidden rounded-full bg-ink-700">
              <div className="kp-busy-bar h-full w-full" />
            </div>
            <div className="mt-3 text-xs text-ink-400">Long videos can take a minute — transcription and AI planning run on the server.</div>
          </div>
        </div>
      ) : null}

      {toast ? (
        <div
          className={cx(
            "fixed bottom-6 left-1/2 z-50 -translate-x-1/2 max-w-[560px] rounded-lg border px-4 py-2.5 text-sm shadow-xl",
            toast.kind === "error" ? "border-hot/50 bg-[#2a0d17] text-[#ffc2d4]" : "border-ink-600 bg-ink-800 text-ink-100",
          )}
        >
          {toast.msg}
        </div>
      ) : null}
    </div>
  );
}

let saving: Promise<void> | null = null;
export async function flushSave() {
  if (saving) await saving;
  const st = useEditor.getState();
  if (!st.project || st.saveState === "saved") return;
  const snapshot = st.project;
  st.setSaveState("saving");
  saving = api
    .saveProject(snapshot)
    .then(() => {
      // Only mark saved if nothing changed meanwhile.
      if (useEditor.getState().project === snapshot) useEditor.getState().setSaveState("saved");
      else useEditor.getState().setSaveState("dirty");
    })
    .catch(() => useEditor.getState().setSaveState("error"))
    .finally(() => {
      saving = null;
    });
  await saving;
}

/** Saves, runs a server-side AI action with the busy overlay, then loads the result. */
export async function runServerAction<T>(label: string, fn: () => Promise<T>): Promise<T | null> {
  const ed = useEditor.getState();
  await flushSave();
  ed.setBusy(label);
  try {
    return await fn();
  } catch (e) {
    ed.notify((e as Error).message, "error");
    return null;
  } finally {
    ed.setBusy(null);
  }
}
