import { getJob } from "@/server/store";
import { fail, json } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const j = await getJob((await params).id);
  return j ? json(j) : fail("Not found", 404);
}
