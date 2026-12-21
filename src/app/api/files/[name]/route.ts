import { mediaPath } from "@/server/store";
import { serveFile } from "@/server/http";

export const runtime = "nodejs";

export async function GET(req: Request, { params }: { params: Promise<{ name: string }> }) {
  return serveFile(req, mediaPath(decodeURIComponent((await params).name)));
}
