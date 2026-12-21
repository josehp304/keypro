import { getCopied, getProject, mediaPath, newId, updateProject } from "@/server/store";
import { analyseBeats } from "@/server/analysis";
import { applyFootageUpdates, prepareFootage } from "@/server/footage";
import { applyCopiedTemplate, type CopyEditOptions } from "@/server/copyedit";
import { makeMuffled } from "@/server/ffmpeg";
import { fail, json } from "@/server/http";

export const runtime = "nodejs";
export const maxDuration = 3600;

/** Re-make a copied edit with this project's clips. */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as CopyEditOptions & { projectId: string };
    const t = await getCopied(body.templateId);
    if (!t) return fail("Template not found", 404);
    const p = await getProject(body.projectId);
    if (!p) return fail("Project not found", 404);

    // Understand the footage: motion, quality (sharp / exposed / steady) and what each moment shows.
    const pool = p.media.filter(
      (m) => (m.kind === "video" || m.kind === "image") && m.file !== t.referenceFile && (!body.footageIds?.length || body.footageIds.includes(m.id)),
    );
    const prep = await prepareFootage(pool, { labels: t.slots.some((s) => s.label) });
    const song = body.music === "mine" ? p.media.find((m) => m.id === body.musicMediaId) : undefined;
    const songBeats = song && !song.beats ? await analyseBeats(mediaPath(song.file)).catch(() => undefined) : undefined;
    const hasSlowmo = t.slots.some((s) => s.speedPhases?.some((ph) => ph.speed < 0.6));
    const muffled = song && hasSlowmo && !song.muffledFile ? await makeMuffled(song.file).catch(() => undefined) : undefined;

    let summary = "";
    let warnings: string[] = [];
    const saved = await updateProject(body.projectId, (latest) => {
      applyFootageUpdates(latest.media, prep.updates);
      for (const m of latest.media) {
        if (song && m.id === song.id && songBeats) m.beats = songBeats;
        if (song && m.id === song.id && muffled) m.muffledFile = muffled;
      }
      const r = applyCopiedTemplate(latest, t, { ...body, seed: body.seed || Math.floor(Math.random() * 1e6) + 1 });
      summary = r.summary;
      warnings = [...prep.warnings, ...r.warnings];
      // Leave the report in the AI chat so the tips stay visible after the toast fades.
      if (warnings.length) {
        r.project.chat = [
          ...(r.project.chat ?? []),
          { id: newId(), role: "assistant", content: `${summary}\n\nTo make the copy closer to the reference:`, changes: warnings, at: Date.now() },
        ];
      }
      return r.project;
    });
    return json({ project: saved, summary, warnings });
  } catch (e) {
    return fail(e, 400);
  }
}
