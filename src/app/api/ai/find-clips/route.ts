import { getProject, updateProject } from "@/server/store";
import { analyseMedia } from "@/server/media";
import { findClipsAI, findClipsHeuristic } from "@/server/autoedit";
import { llmConfigured } from "@/server/llm";
import { fail, json } from "@/server/http";

export const runtime = "nodejs";
export const maxDuration = 3600;

/** Long video → best moments for Shorts/Reels. */
export async function POST(req: Request) {
  try {
    const { projectId, mediaId, count = 5, minDur = 20, maxDur = 60, language } = await req.json();
    const p = await getProject(projectId);
    if (!p) return fail("Project not found", 404);
    const m = p.media.find((x) => x.id === mediaId);
    if (!m) return fail("Media not found", 404);
    if (!m.transcript) {
      const errors = await analyseMedia(p, { transcribe: true, language, onlyMediaId: mediaId });
      if (errors.length) return fail(errors[0], 400);
      await updateProject(projectId, (latest) => {
        const lm = latest.media.find((x) => x.id === mediaId);
        if (lm && m.transcript) lm.transcript = m.transcript;
      });
    }
    const words = m.transcript?.words ?? [];
    if (!words.length) return fail("No speech found in this video", 400);
    let clips;
    let mode = "ai";
    if (llmConfigured().ok) {
      try {
        clips = await findClipsAI(words, count, minDur, maxDur);
      } catch {
        clips = findClipsHeuristic(words, count, minDur, maxDur);
        mode = "heuristic";
      }
    } else {
      clips = findClipsHeuristic(words, count, minDur, maxDur);
      mode = "heuristic";
    }
    return json({ clips, mode });
  } catch (e) {
    return fail(e);
  }
}
