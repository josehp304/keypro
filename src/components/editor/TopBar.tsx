"use client";
import Link from "next/link";
import { useState } from "react";
import { useEditor } from "@/lib/store";
import { ASPECTS } from "@/lib/defaults";
import type { Aspect } from "@/lib/types";
import { Button, Icon, cx } from "../ui";
import { ExportDialog } from "./ExportDialog";

export function TopBar() {
  const project = useEditor((s) => s.project)!;
  const saveState = useEditor((s) => s.saveState);
  const canUndo = useEditor((s) => s.past.length > 0);
  const canRedo = useEditor((s) => s.future.length > 0);
  const { update, undo, redo } = useEditor.getState();
  const [exporting, setExporting] = useState(false);

  const setAspect = (a: Aspect) =>
    update((d) => {
      d.aspect = a;
      d.width = ASPECTS[a].width;
      d.height = ASPECTS[a].height;
      if (a === "16:9" && d.captions.y < 0.75) d.captions.y = 0.82;
      if (a !== "16:9" && d.captions.y > 0.8) d.captions.y = 0.68;
    });

  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-ink-800 bg-ink-900 px-3">
      <Link href="/" className="flex items-center gap-1.5 text-ink-400 hover:text-ink-100">
        <Icon name="back" />
        <div className="grid h-6 w-6 place-items-center rounded bg-volt text-ink-950 font-display text-xs">k</div>
      </Link>
      <input
        value={project.name}
        onChange={(e) => update((d) => void (d.name = e.target.value), "name")}
        className="w-56 rounded-md bg-transparent px-2 py-1 text-sm font-semibold outline-none hover:bg-ink-800 focus:bg-ink-800"
      />
      <div className="flex items-center gap-0.5 rounded-md bg-ink-800 p-0.5">
        {(Object.keys(ASPECTS) as Aspect[]).map((a) => (
          <button
            key={a}
            title={ASPECTS[a].hint}
            onClick={() => setAspect(a)}
            className={cx("rounded px-2 py-1 text-xs font-medium", project.aspect === a ? "bg-ink-600 text-ink-100" : "text-ink-400 hover:text-ink-100")}
          >
            {a}
          </button>
        ))}
      </div>
      <div className="flex items-center">
        <Button size="sm" onClick={undo} disabled={!canUndo} title="Undo (Ctrl+Z)">
          <Icon name="undo" />
        </Button>
        <Button size="sm" onClick={redo} disabled={!canRedo} title="Redo (Ctrl+Shift+Z)">
          <Icon name="redo" />
        </Button>
      </div>
      <span className="text-xs text-ink-500">
        {saveState === "saving" ? "Saving…" : saveState === "dirty" ? "Unsaved" : saveState === "error" ? <span className="text-hot">Save failed</span> : "Saved"}
      </span>
      <div className="flex-1" />
      <span className="hidden text-[11px] text-ink-500 lg:block">Space play · S split · Del delete · ←/→ frame</span>
      <Button variant="primary" onClick={() => setExporting(true)}>
        <Icon name="export" /> Export
      </Button>
      <ExportDialog open={exporting} onClose={() => setExporting(false)} />
    </header>
  );
}
