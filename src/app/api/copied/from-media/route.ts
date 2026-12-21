import { getProject, saveCopied } from "@/server/store";
import { analyseReference } from "@/server/reference";
import { fail, json } from "@/server/http";

export const runtime = "nodejs";
export const maxDuration = 3600;

/** Use a video that's already uploaded in a project as the reference. */
export async function POST(req: Request) {
  try {
    const { projectId, mediaId } = await req.json();
    const p = await getProject(projectId);
    const m = p?.media.find((x) => x.id === mediaId);
    if (!m) return fail("Video not found", 404);
    const t = await analyseReference(m);
    await saveCopied(t);
    return json(t);
  } catch (e) {
    return fail(e);
  }
}
