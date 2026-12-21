import { deleteCopied, listCopied, saveCopied } from "@/server/store";
import { ingestUpload } from "@/server/media";
import { analyseReference } from "@/server/reference";
import { fail, json } from "@/server/http";
import { mediaPath } from "@/server/store";
import { rmQuiet } from "@/server/ffmpeg";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 3600;

export async function GET() {
  return json(await listCopied());
}

/**
 * Upload a reference video (raw body, ?name=&rights=1) → analyse it → save as a copied-edit template.
 * Kept: the edit's structure (timings, effects, beat grid, text) and its soundtrack (extracted mp3).
 * The uploaded video itself is deleted right after analysis.
 */
export async function POST(req: Request) {
  try {
    if (!req.body) return fail("Empty body", 400);
    const url = new URL(req.url);
    if (url.searchParams.get("rights") !== "1") return fail("Please confirm you have the right to use this video as a reference", 400);
    const asset = await ingestUpload(req.body, url.searchParams.get("name") || "reference.mp4");
    const cleanup = async () => {
      for (const f of [asset.file, asset.thumbs, asset.waveform]) if (f) await rmQuiet(mediaPath(f));
    };
    if (asset.kind !== "video") {
      await cleanup();
      return fail("Please upload a video", 400);
    }
    let t;
    try {
      t = await analyseReference(asset);
    } finally {
      await cleanup();
    }
    const name = url.searchParams.get("title");
    if (name) t.name = name.slice(0, 60);
    await saveCopied(t);
    return json(t);
  } catch (e) {
    return fail(e);
  }
}

export async function PATCH(req: Request) {
  try {
    const { id, name } = await req.json();
    const { getCopied } = await import("@/server/store");
    const t = await getCopied(id);
    if (!t) return fail("Not found", 404);
    t.name = String(name || t.name).slice(0, 60);
    await saveCopied(t);
    return json(t);
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return fail("id required", 400);
  await deleteCopied(id);
  return json({ ok: true });
}
