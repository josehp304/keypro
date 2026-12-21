import { getProject, listProjects, newId, saveProject } from "@/server/store";
import { fail, json } from "@/server/http";
import { clipFromMedia, newProject, newText } from "@/lib/defaults";
import type { Aspect } from "@/lib/types";

export const runtime = "nodejs";

export async function GET() {
  return json(await listProjects());
}

/** Create a project. With `fromClip`, creates a short from a section of another project's media. */
export async function POST(req: Request) {
  try {
    const body = await req.json();
    const aspect: Aspect = ["9:16", "16:9", "1:1", "4:5"].includes(body.aspect) ? body.aspect : "9:16";
    const p = newProject(newId(), String(body.name || "Untitled edit").slice(0, 80), aspect);
    if (body.fromClip) {
      const { projectId, mediaId, start, end, hook } = body.fromClip;
      const src = await getProject(projectId);
      const m = src?.media.find((x) => x.id === mediaId);
      if (!src || !m) return fail("Source media not found", 404);
      p.media.push(m);
      p.clips.push({ ...clipFromMedia(newId(), m), in: Math.max(0, start), out: Math.min(m.duration, end) });
      // Carry over word fixes.
      for (const [k, v] of Object.entries(src.wordMeta)) if (k.startsWith(`${m.id}:`)) p.wordMeta[k] = { text: v.text, hidden: v.hidden };
      if (hook) p.texts.push(newText(newId(), 0, { text: hook, y: 0.18, fontSize: 84, uppercase: true, stroke: "#000000", role: "hook", end: 3 }));
    }
    await saveProject(p);
    return json(p);
  } catch (e) {
    return fail(e);
  }
}
