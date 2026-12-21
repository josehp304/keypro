import { deleteCustomTemplate, listTemplates, saveCustomTemplate, newId } from "@/server/store";
import { fail, json } from "@/server/http";
import type { TrendTemplate } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return json(await listTemplates());
}

/** Save the current look of a project as a template (body = TrendTemplate without id). */
export async function POST(req: Request) {
  try {
    const t = (await req.json()) as TrendTemplate;
    const saved = { ...t, id: t.id?.startsWith("custom-") ? t.id : `custom-${newId()}`, builtIn: false };
    await saveCustomTemplate(saved);
    return json(saved);
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return fail("id required", 400);
  await deleteCustomTemplate(id);
  return json({ ok: true });
}
