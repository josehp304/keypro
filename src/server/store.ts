import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { customAlphabet } from "nanoid";
import type { CopiedTemplate, Project, RenderJob, TrendTemplate } from "../lib/types";
import { BUILT_IN_TEMPLATES } from "../lib/templates";

export const DATA_DIR = process.env.KEYPRO_DATA_DIR || path.join(/*turbopackIgnore: true*/ process.cwd(), "data");
export const DIRS = {
  projects: path.join(DATA_DIR, "projects"),
  media: path.join(DATA_DIR, "media"),
  exports: path.join(DATA_DIR, "exports"),
  jobs: path.join(DATA_DIR, "jobs"),
  tmp: path.join(DATA_DIR, "tmp"),
  copied: path.join(DATA_DIR, "copied"),
};
for (const d of Object.values(DIRS)) fs.mkdirSync(d, { recursive: true });

// Built-in sound effects: copy public/sfx/*.mp3 → data/media/sfx-*.mp3 so they behave like uploaded media.
try {
  const sfxDir = path.join(/*turbopackIgnore: true*/ process.cwd(), "public", "sfx");
  for (const f of fs.readdirSync(sfxDir)) {
    const dest = path.join(DIRS.media, `sfx-${f}`);
    if (f.endsWith(".mp3") && !fs.existsSync(dest)) fs.copyFileSync(path.join(sfxDir, f), dest);
  }
} catch {
  /* no sfx folder */
}

export const newId = customAlphabet("0123456789abcdefghijklmnopqrstuvwxyz", 12);

const safe = (id: string) => {
  if (!/^[a-z0-9_-]+$/i.test(id)) throw new Error("Bad id");
  return id;
};

export const mediaPath = (file: string) => path.join(DIRS.media, path.basename(file));
export const exportPath = (file: string) => path.join(DIRS.exports, path.basename(file));

// ---------- Projects ----------

const projectFile = (id: string) => path.join(DIRS.projects, `${safe(id)}.json`);

async function writeAtomic(file: string, data: string) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fsp.writeFile(tmp, data);
  await fsp.rename(tmp, file);
}

export async function getProject(id: string): Promise<Project | null> {
  try {
    return JSON.parse(await fsp.readFile(projectFile(id), "utf8")) as Project;
  } catch {
    return null;
  }
}

export async function saveProject(p: Project): Promise<Project> {
  p.updatedAt = Date.now();
  await writeAtomic(projectFile(p.id), JSON.stringify(p));
  return p;
}

/** Serialises read-modify-write per project so concurrent AI jobs don't clobber each other. */
const locks = new Map<string, Promise<unknown>>();
export async function updateProject(id: string, fn: (p: Project) => Project | void | Promise<Project | void>): Promise<Project> {
  const prev = locks.get(id) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(async () => {
    const p = await getProject(id);
    if (!p) throw new Error("Project not found");
    const r = (await fn(p)) ?? p;
    return saveProject(r);
  });
  locks.set(id, next);
  return next as Promise<Project>;
}

export async function listProjects() {
  const files = (await fsp.readdir(/*turbopackIgnore: true*/ DIRS.projects)).filter((f) => f.endsWith(".json"));
  const out = [];
  for (const f of files) {
    try {
      const p = JSON.parse(await fsp.readFile(path.join(DIRS.projects, f), "utf8")) as Project;
      const firstVideo = p.media.find((m) => m.kind === "video" && m.thumbs);
      out.push({
        id: p.id,
        name: p.name,
        aspect: p.aspect,
        updatedAt: p.updatedAt,
        clips: p.clips.length,
        thumb: firstVideo?.thumbs ?? null,
      });
    } catch {
      /* skip broken file */
    }
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteProject(id: string) {
  await fsp.rm(projectFile(id), { force: true });
}

// ---------- Render jobs ----------

const jobFile = (id: string) => path.join(DIRS.jobs, `${safe(id)}.json`);
export const jobFilePath = jobFile;

export async function getJob(id: string): Promise<RenderJob | null> {
  // The render worker rewrites this file several times a second; on Windows a read can
  // collide with that (EBUSY / half-written file), so retry briefly before giving up.
  for (let i = 0; i < 6; i++) {
    try {
      return JSON.parse(await fsp.readFile(jobFile(id), "utf8"));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  return null;
}
export async function saveJob(j: RenderJob) {
  await writeAtomic(jobFile(j.id), JSON.stringify(j));
}

// ---------- Trend templates ----------

const trendsFile = path.join(DATA_DIR, "trends.json");

export async function listTemplates(): Promise<TrendTemplate[]> {
  let custom: TrendTemplate[] = [];
  try {
    custom = JSON.parse(await fsp.readFile(trendsFile, "utf8"));
  } catch {
    /* none yet */
  }
  return [...custom, ...BUILT_IN_TEMPLATES];
}

export async function saveCustomTemplate(t: TrendTemplate) {
  const all = (await listTemplates()).filter((x) => !x.builtIn && x.id !== t.id);
  await writeAtomic(trendsFile, JSON.stringify([t, ...all], null, 2));
}

export async function deleteCustomTemplate(id: string) {
  const all = (await listTemplates()).filter((x) => !x.builtIn && x.id !== id);
  await writeAtomic(trendsFile, JSON.stringify(all, null, 2));
}

// ---------- Copied edits ----------

const copiedFile = (id: string) => path.join(DIRS.copied, `${safe(id)}.json`);

export async function listCopied(): Promise<CopiedTemplate[]> {
  const files = (await fsp.readdir(/*turbopackIgnore: true*/ DIRS.copied)).filter((f) => f.endsWith(".json"));
  const out: CopiedTemplate[] = [];
  for (const f of files) {
    try {
      out.push(JSON.parse(await fsp.readFile(path.join(DIRS.copied, f), "utf8")));
    } catch {
      /* skip */
    }
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}
export async function getCopied(id: string): Promise<CopiedTemplate | null> {
  try {
    return JSON.parse(await fsp.readFile(copiedFile(id), "utf8"));
  } catch {
    return null;
  }
}
export async function saveCopied(t: CopiedTemplate) {
  await writeAtomic(copiedFile(t.id), JSON.stringify(t));
}
export async function deleteCopied(id: string) {
  const t = await getCopied(id);
  for (const f of [t?.music?.file, t?.thumb]) if (f) await fsp.rm(mediaPath(f), { force: true }).catch(() => {});
  await fsp.rm(copiedFile(id), { force: true });
}
