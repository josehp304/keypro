import { deleteProject, getProject, saveProject } from "@/server/store";
import { fail, json } from "@/server/http";
import type { Project } from "@/lib/types";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const p = await getProject((await params).id);
  return p ? json(p) : fail("Not found", 404);
}

export async function PUT(req: Request, { params }: Ctx) {
  try {
    const id = (await params).id;
    const body = (await req.json()) as Project;
    if (body.id !== id) return fail("id mismatch", 400);
    const existing = await getProject(id);
    if (!existing) return fail("Not found", 404);
    // Server-owned media analysis (transcripts etc.) is kept if the client copy is older.
    const merged: Project = {
      ...body,
      media: body.media.map((m) => {
        const s = existing.media.find((x) => x.id === m.id);
        return s ? { ...s, ...m, transcript: m.transcript ?? s.transcript, silences: m.silences ?? s.silences } : m;
      }),
      createdAt: existing.createdAt,
    };
    return json(await saveProject(merged));
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(_req: Request, { params }: Ctx) {
  await deleteProject((await params).id);
  return json({ ok: true });
}
