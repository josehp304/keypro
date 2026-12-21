import { updateProject } from "@/server/store";
import { ingestUpload } from "@/server/media";
import { fail, json } from "@/server/http";

export const runtime = "nodejs";
export const maxDuration = 3600;
type Ctx = { params: Promise<{ id: string }> };

/** Raw-body upload (streams to disk, so multi-GB files are fine). ?name=<original file name> */
export async function POST(req: Request, { params }: Ctx) {
  try {
    const id = (await params).id;
    if (!req.body) return fail("Empty body", 400);
    const name = new URL(req.url).searchParams.get("name") || "upload";
    const asset = await ingestUpload(req.body, name);
    await updateProject(id, (p) => {
      p.media.push(asset);
    });
    return json(asset);
  } catch (e) {
    return fail(e);
  }
}
