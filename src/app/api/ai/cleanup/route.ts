import { getProject, updateProject } from "@/server/store";
import { analyseMedia } from "@/server/media";
import { cutClips } from "@/server/autoedit";
import { transcribeConfigured } from "@/server/transcribe";
import { fail, json } from "@/server/http";

export const runtime = "nodejs";
export const maxDuration = 3600;

/** Quick actions: remove silences and/or filler words ("um", "uh"). */
export async function POST(req: Request) {
  try {
    const { projectId, silences = true, fillers = false, minSilence = 0.4, padding = 0.08, language } = await req.json();
    const p = await getProject(projectId);
    if (!p) return fail("Project not found", 404);
    const needWords = fillers && transcribeConfigured().ok;
    await analyseMedia(p, { transcribe: needWords, language, force: false });
    const saved = await updateProject(projectId, (latest) => {
      for (const m of latest.media) {
        const a = p.media.find((x) => x.id === m.id);
        if (a?.transcript && !m.transcript) m.transcript = a.transcript;
        if (a?.silences) m.silences = a.silences;
      }
      latest.clips = cutClips(latest, { removeSilences: !!silences, removeFillers: !!fillers, minSilence, padding }, null);
    });
    return json(saved);
  } catch (e) {
    return fail(e);
  }
}
