import { getProject, updateProject } from "@/server/store";
import { analyseMedia } from "@/server/media";
import { fail, json } from "@/server/http";

export const runtime = "nodejs";
export const maxDuration = 3600;

/** Transcribe (or re-transcribe) media → word-level captions. */
export async function POST(req: Request) {
  try {
    const { projectId, mediaId, language, force } = await req.json();
    const p = await getProject(projectId);
    if (!p) return fail("Project not found", 404);
    const errors = await analyseMedia(p, { transcribe: true, language, force: force ?? true, onlyMediaId: mediaId });
    if (errors.length) return fail(errors[0], 400);
    const saved = await updateProject(projectId, (latest) => {
      for (const m of latest.media) {
        const a = p.media.find((x) => x.id === m.id);
        if (a?.transcript) m.transcript = a.transcript;
        if (a?.silences) m.silences = a.silences;
      }
      // Old per-word edits no longer line up with a new transcript.
      if (force !== false) {
        const ids = new Set(p.media.filter((m) => !mediaId || m.id === mediaId).map((m) => m.id));
        for (const k of Object.keys(latest.wordMeta)) if (ids.has(k.split(":")[0])) delete latest.wordMeta[k];
      }
      latest.captions.enabled = true;
    });
    return json(saved);
  } catch (e) {
    return fail(e);
  }
}
