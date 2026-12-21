import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type { CompositionProps, Project, RenderJob } from "../lib/types";
import { DIRS, getJob, newId, saveJob } from "./store";

export async function startRender(project: Project, quality: RenderJob["quality"], baseUrl: string): Promise<RenderJob> {
  const job: RenderJob = { id: newId(), projectId: project.id, status: "queued", progress: 0, createdAt: Date.now(), quality };
  const props: CompositionProps = { project, baseUrl };
  await fsp.writeFile(path.join(DIRS.jobs, `${job.id}.props.json`), JSON.stringify(props));
  await saveJob(job);

  const log = fs.openSync(path.join(DIRS.jobs, `${job.id}.log`), "a");
  const child = spawn(process.execPath, [path.join(/*turbopackIgnore: true*/ process.cwd(), "scripts", "render-worker.mjs"), job.id], {
    cwd: /*turbopackIgnore: true*/ process.cwd(),
    env: process.env,
    stdio: ["ignore", log, log],
    windowsHide: true,
    detached: false,
  });
  child.on("error", async (e) => {
    await saveJob({ ...job, status: "error", error: e.message });
  });
  // If the worker dies without finishing (crash, killed, out of memory), mark the job as failed
  // so the export dialog stops waiting and shows why.
  child.on("exit", async (code) => {
    const cur = await getJob(job.id);
    if (cur && (cur.status === "done" || cur.status === "error")) return;
    let tail = "";
    try {
      const text = await fsp.readFile(path.join(DIRS.jobs, `${job.id}.log`), "utf8");
      const lines = text
        .replace(/\x1b\[[0-9;]*m/g, "")
        .split(/\r?\n/)
        .filter((l) => l.trim() && !/^\s+at /.test(l));
      tail = lines.slice(-6).join("\n").slice(0, 1200);
    } catch {}
    await saveJob({ ...(cur ?? job), status: "error", error: `Export stopped unexpectedly (exit code ${code}).${tail ? "\n" + tail : ""}` });
  });
  return job;
}
