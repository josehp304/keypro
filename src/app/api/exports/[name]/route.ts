import { exportPath } from "@/server/store";
import { serveFile } from "@/server/http";

export const runtime = "nodejs";

export async function GET(req: Request, { params }: { params: Promise<{ name: string }> }) {
  const name = decodeURIComponent((await params).name);
  const dl = new URL(req.url).searchParams.has("download") ? name : undefined;
  return serveFile(req, exportPath(name), dl);
}
