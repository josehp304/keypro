import { getProject, mediaPath, updateProject } from "@/server/store";
import { analyseBeats } from "@/server/analysis";
import { fail, json } from "@/server/http";

export const runtime = "nodejs";
export const maxDuration = 600;

/** Detect BPM / beats / drop for one media file (used for beat markers + snapping). */
export async function POST(req: Request) {
  try {
    const { projectId, mediaId } = await req.json();
    const p = await getProject(projectId);
    const m = p?.media.find((x) => x.id === mediaId);
    if (!p || !m) return fail("Not found", 404);
    const beats = await analyseBeats(mediaPath(m.file));
    const saved = await updateProject(projectId, (latest) => {
      const lm = latest.media.find((x) => x.id === mediaId);
      if (lm) lm.beats = beats;
    });
    return json(saved);
  } catch (e) {
    return fail(e);
  }
}
