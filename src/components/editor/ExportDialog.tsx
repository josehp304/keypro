"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useEditor } from "@/lib/store";
import type { RenderJob } from "@/lib/types";
import { projectDuration, fmtTime } from "@/lib/timeline";
import { Button, Modal, Select } from "../ui";
import { flushSave } from "./Editor";

export function ExportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const project = useEditor((s) => s.project)!;
  const [quality, setQuality] = useState<RenderJob["quality"]>("1080p");
  const [job, setJob] = useState<RenderJob | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!job || job.status === "done" || job.status === "error") return;
    const t = setInterval(async () => {
      try {
        setJob(await api.job(job.id));
      } catch {
        /* retry */
      }
    }, 800);
    return () => clearInterval(t);
  }, [job]);

  const start = async () => {
    setError(null);
    setJob(null);
    try {
      await flushSave();
      setJob(await api.render(project.id, quality));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const running = job && job.status !== "done" && job.status !== "error";
  const label = { queued: "Starting…", bundling: "Preparing renderer…", rendering: "Rendering frames…", done: "Done!", error: "Failed" };

  return (
    <Modal open={open} onClose={() => !running && onClose()} title="Export video" width={460}>
      <div className="space-y-4">
        <div className="rounded-lg bg-ink-800 p-3 text-sm text-ink-300">
          {project.width}×{project.height} · {project.fps} fps · {fmtTime(projectDuration(project))} · H.264 MP4
        </div>
        <Select
          label="Quality"
          value={quality}
          onChange={setQuality}
          options={[
            { value: "1080p", label: "1080p — full quality (recommended for upload)" },
            { value: "720p", label: "720p — faster" },
            { value: "480p", label: "480p — quick draft" },
          ]}
        />
        {job ? (
          <div>
            <div className="mb-1.5 flex justify-between text-xs text-ink-300">
              <span>{label[job.status]}</span>
              <span className="tabular-nums">{Math.round(job.progress * 100)}%</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-ink-700">
              <div className="h-full bg-volt transition-[width]" style={{ width: `${job.progress * 100}%` }} />
            </div>
            {job.status === "error" ? <pre className="mt-3 max-h-40 overflow-auto whitespace-pre-wrap text-xs text-hot">{job.error}</pre> : null}
            {job.status === "done" && job.output ? (
              <div className="mt-4 space-y-3">
                <video src={`/api/exports/${encodeURIComponent(job.output)}`} controls className="max-h-64 w-full rounded-lg bg-black" />
                <a href={`/api/exports/${encodeURIComponent(job.output)}?download`} className="block">
                  <Button variant="primary" className="w-full">
                    Download MP4
                  </Button>
                </a>
                <div className="text-[11px] text-ink-500">Also saved in keypro/data/exports.</div>
              </div>
            ) : null}
          </div>
        ) : null}
        {error ? <div className="text-sm text-hot">{error}</div> : null}
        {!running && job?.status !== "done" ? (
          <Button variant="primary" className="w-full" onClick={start}>
            Start export
          </Button>
        ) : null}
        <p className="text-[11px] leading-relaxed text-ink-500">
          The first export downloads a headless Chrome (~100 MB) used by the renderer. Rendering uses your CPU; keep this tab open or come back later — the file
          lands in data/exports either way.
        </p>
      </div>
    </Modal>
  );
}
