import { getProject, updateProject } from "@/server/store";
import { pushChat, runChatTurn } from "@/server/agent";
import { fail, json } from "@/server/http";

export const runtime = "nodejs";
export const maxDuration = 3600;

/** One chat turn: the AI reads the project, edits it, and replies. */
export async function POST(req: Request) {
  try {
    const { projectId, message, playhead, selection } = await req.json();
    if (!message || !String(message).trim()) return fail("Empty message", 400);
    const p = await getProject(projectId);
    if (!p) return fail("Project not found", 404);
    const text = String(message).slice(0, 4000);

    let result;
    try {
      result = await runChatTurn(p, text, { playhead, selection });
    } catch (e) {
      const saved = await updateProject(projectId, (latest) => {
        let n = pushChat(latest, { role: "user", content: text });
        n = pushChat(n, { role: "assistant", content: `Something went wrong: ${(e as Error).message}`, error: true });
        return n;
      });
      return json({ project: saved, reply: (e as Error).message, changes: [], errors: [(e as Error).message] });
    }

    const saved = await updateProject(projectId, (latest) => {
      // Keep anything the user changed meanwhile only where the AI didn't touch it.
      let n = { ...result.project, name: latest.name };
      n = pushChat({ ...n, chat: latest.chat }, { role: "user", content: text });
      n = pushChat(n, {
        role: "assistant",
        content: result.reply + (result.errors.length ? `\n\n⚠️ ${result.errors.join("\n⚠️ ")}` : ""),
        changes: result.changes,
        error: !result.changes.length && result.errors.length > 0,
      });
      return n;
    });
    return json({ project: saved, reply: result.reply, changes: result.changes, errors: result.errors });
  } catch (e) {
    return fail(e);
  }
}
