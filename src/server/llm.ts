// Minimal LLM client: Anthropic Messages API or any OpenAI-compatible chat API.

export function llmConfigured(): { ok: boolean; provider: string; hint?: string } {
  const provider = (process.env.LLM_PROVIDER || "anthropic").toLowerCase();
  if (provider === "anthropic") {
    return process.env.ANTHROPIC_API_KEY
      ? { ok: true, provider }
      : { ok: false, provider, hint: "Set ANTHROPIC_API_KEY in .env.local (or LLM_PROVIDER=openai with LLM_BASE_URL/LLM_API_KEY)" };
  }
  const local = /localhost|127\.0\.0\.1/.test(process.env.LLM_BASE_URL || "");
  return process.env.LLM_API_KEY || local
    ? { ok: true, provider: "openai" }
    : { ok: false, provider: "openai", hint: "Set LLM_API_KEY and LLM_BASE_URL in .env.local" };
}

/** Models to try in order: the configured one, then a fallback (Gemini gets one by default). */
function openaiModels(primary: string): string[] {
  const base = process.env.LLM_BASE_URL || "";
  const fallbacks = process.env.LLM_FALLBACK_MODEL
    ? process.env.LLM_FALLBACK_MODEL.split(",").map((x) => x.trim())
    : /generativelanguage\.googleapis/.test(base)
      ? ["gemini-flash-lite-latest", "gemini-2.5-flash"]
      : [];
  return [primary, ...fallbacks.filter((f) => f && f !== primary)];
}

/** POST with retries on overload/rate-limit (429/500/503), trying fallback models. */
async function postWithRetry(url: string, headers: Record<string, string>, makeBody: (model: string) => unknown, models: string[]): Promise<any> {
  let lastErr = "";
  for (let mi = 0; mi < models.length; mi++) {
    const model = models[mi];
    for (let attempt = 0; attempt < 2; attempt++) {
      let res: Response;
      try {
        res = await fetch(url, { method: "POST", headers, body: JSON.stringify(makeBody(model)), signal: AbortSignal.timeout(60_000) });
      } catch (e) {
        lastErr = `timeout/network: ${(e as Error).message}`;
        break; // try the next model
      }
      if (res.ok) return res.json();
      lastErr = `${res.status}: ${(await res.text()).slice(0, 300)}`;
      const retryable = [429, 500, 502, 503, 504].includes(res.status);
      if (!retryable) {
        if (mi === 0) throw new Error(`LLM API error (${lastErr})`);
        break; // a fallback model isn't available for this key — try the next one
      }
      await new Promise((r) => setTimeout(r, 800 * 2 ** attempt));
    }
  }
  throw new Error(`The AI service is overloaded right now, please try again in a minute (${lastErr.slice(0, 120)})`);
}

export type ChatMsg = { role: "user" | "assistant"; content: string };

export async function chatJSON<T>(system: string, user: string | ChatMsg[], maxTokens = 4000): Promise<T> {
  const cfg = llmConfigured();
  if (!cfg.ok) throw new Error(`AI editor is not configured. ${cfg.hint}`);
  const msgs: ChatMsg[] = typeof user === "string" ? [{ role: "user", content: user }] : user;
  const text = cfg.provider === "anthropic" ? await anthropic(system, msgs, maxTokens) : await openai(system, msgs, maxTokens);
  return parseJSON<T>(text);
}

async function anthropic(system: string, messages: ChatMsg[], maxTokens: number) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": process.env.ANTHROPIC_API_KEY!,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5",
      max_tokens: maxTokens,
      system,
      messages,
    }),
  });
  if (!res.ok) throw new Error(`Claude API error (${res.status}): ${(await res.text()).slice(0, 400)}`);
  const j: any = await res.json();
  return (j.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
}

async function openai(system: string, messages: ChatMsg[], maxTokens: number) {
  const base = (process.env.LLM_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
  const j = await postWithRetry(
    `${base}/chat/completions`,
    { "content-type": "application/json", ...(process.env.LLM_API_KEY ? { Authorization: `Bearer ${process.env.LLM_API_KEY}` } : {}) },
    (model) => ({ model, max_tokens: maxTokens, temperature: 0.4, messages: [{ role: "system", content: system }, ...messages] }),
    openaiModels(process.env.LLM_MODEL || "gpt-4o-mini"),
  );
  return String(j.choices?.[0]?.message?.content ?? "");
}

export function parseJSON<T>(text: string): T {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : text;
  const start = body.search(/[[{]/);
  const end = Math.max(body.lastIndexOf("}"), body.lastIndexOf("]"));
  if (start < 0 || end < start) throw new Error("AI did not return JSON");
  return JSON.parse(body.slice(start, end + 1)) as T;
}

/** One user turn with images (JPEG, base64) + text → JSON. Works with Claude and OpenAI-compatible APIs (Gemini, OpenAI). */
export async function chatVisionJSON<T>(system: string, text: string, imagesB64: string[], maxTokens = 3000): Promise<T> {
  const cfg = llmConfigured();
  if (!cfg.ok) throw new Error(`AI is not configured. ${cfg.hint}`);
  let out: string;
  if (cfg.provider === "anthropic") {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": process.env.ANTHROPIC_API_KEY!, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5",
        max_tokens: maxTokens,
        system,
        messages: [
          {
            role: "user",
            content: [
              ...imagesB64.map((data) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data } })),
              { type: "text", text },
            ],
          },
        ],
      }),
    });
    if (!res.ok) throw new Error(`Claude API error (${res.status}): ${(await res.text()).slice(0, 300)}`);
    const j: any = await res.json();
    out = (j.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
  } else {
    const base = (process.env.LLM_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
    const j = await postWithRetry(
      `${base}/chat/completions`,
      { "content-type": "application/json", ...(process.env.LLM_API_KEY ? { Authorization: `Bearer ${process.env.LLM_API_KEY}` } : {}) },
      (model) => ({
        model,
        max_tokens: maxTokens,
        temperature: 0.2,
        messages: [
          { role: "system", content: system },
          { role: "user", content: [{ type: "text", text }, ...imagesB64.map((d) => ({ type: "image_url", image_url: { url: `data:image/jpeg;base64,${d}` } }))] },
        ],
      }),
      openaiModels(process.env.LLM_VISION_MODEL || process.env.LLM_MODEL || "gpt-4o-mini"),
    );
    out = String(j.choices?.[0]?.message?.content ?? "");
  }
  return parseJSON<T>(out);
}
