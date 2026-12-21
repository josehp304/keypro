import { json } from "@/server/http";
import { llmConfigured } from "@/server/llm";
import { transcribeConfigured } from "@/server/transcribe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return json({ transcribe: transcribeConfigured(), llm: llmConfigured() });
}
