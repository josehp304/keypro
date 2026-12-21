import { generateTemplate } from "@/server/autoedit";
import { saveCustomTemplate } from "@/server/store";
import { fail, json } from "@/server/http";

export const runtime = "nodejs";

/** Describe a trend in words → the AI turns it into a reusable template. */
export async function POST(req: Request) {
  try {
    const { description } = await req.json();
    if (!description || String(description).length < 8) return fail("Describe the trend in a sentence or two", 400);
    const t = await generateTemplate(String(description).slice(0, 2000));
    await saveCustomTemplate(t);
    return json(t);
  } catch (e) {
    return fail(e);
  }
}
