import { getProject } from "@/server/store";
import { startRender } from "@/server/render";
import { fail, json } from "@/server/http";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const { projectId, quality = "1080p" } = await req.json();
    const p = await getProject(projectId);
    if (!p) return fail("Project not found", 404);
    if (!p.clips.length && !p.texts.length) return fail("Nothing to export yet", 400);
    // The renderer fetches media from this same server.
    const port = process.env.PORT || new URL(req.url).port || (req.headers.get("host") ?? "").split(":")[1] || "3000";
    const baseUrl = process.env.KEYPRO_RENDER_BASE_URL || `http://127.0.0.1:${port}`;
    const job = await startRender(p, quality, baseUrl);
    return json(job);
  } catch (e) {
    return fail(e);
  }
}
