import { getProject, listTemplates, updateProject } from "@/server/store";
import { analyseMedia } from "@/server/media";
import { applyTemplate, planEdit, type EditPlan } from "@/server/autoedit";
import { llmConfigured } from "@/server/llm";
import { transcribeConfigured } from "@/server/transcribe";
import { timelineWords } from "@/lib/timeline";
import { fail, json } from "@/server/http";

export const runtime = "nodejs";
export const maxDuration = 3600;

/**
 * One-click viral edit: transcribe → AI decides cuts/hook/emphasis → apply a
 * trend template (captions, pacing, zooms, grade, transitions).
 */
export async function POST(req: Request) {
  try {
    const { projectId, templateId, useAI = true, prompt = "", language } = await req.json();
    const template = (await listTemplates()).find((t) => t.id === templateId);
    if (!template) return fail("Template not found", 404);
    const p = await getProject(projectId);
    if (!p) return fail("Project not found", 404);
    if (!p.clips.length) return fail("Add a video to the timeline first", 400);

    const notes: string[] = [];
    const canTranscribe = transcribeConfigured().ok;
    if (!canTranscribe) notes.push("No transcription key — captions & word-level cuts skipped (silence cuts still applied).");
    const errors = await analyseMedia(p, { transcribe: canTranscribe, language, force: false });
    notes.push(...errors);

    let plan: EditPlan | null = null;
    const words = timelineWords(p);
    if (useAI && words.length) {
      if (llmConfigured().ok) {
        try {
          plan = await planEdit(words, template, prompt);
          notes.push(`AI cut ${plan.cuts.length} section(s), marked ${plan.emphasis.length} key words.`);
        } catch (e) {
          notes.push(`AI planner failed, used heuristics: ${(e as Error).message}`);
        }
      } else notes.push("No LLM key — used built-in heuristics for hook & emphasis.");
    }

    const saved = await updateProject(projectId, (latest) => {
      for (const m of latest.media) {
        const a = p.media.find((x) => x.id === m.id);
        if (a?.transcript && !m.transcript) m.transcript = a.transcript;
        if (a?.silences) m.silences = a.silences;
      }
      return applyTemplate(latest, template, plan);
    });
    return json({ project: saved, notes, title: plan?.title });
  } catch (e) {
    return fail(e);
  }
}
