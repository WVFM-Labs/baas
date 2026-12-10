import { randomUUID } from "node:crypto";
import { defineChannel, POST } from "eve/channels";
import { guardReply } from "../lib/guard.js";

// The stream gives the structured MCP result; ask_corpus is the only pack
// tool that returns answer_markdown.
function packAnswerFrom(output: unknown): string | undefined {
  if (!output || typeof output !== "object") return undefined;
  const value = (output as { answer_markdown?: unknown }).answer_markdown;
  return typeof value === "string" ? value : undefined;
}

// The default eve HTTP channel is disabled in agent/channels/eve.ts. This
// route is the only ask path; it asks the agent, reads the pack answer from
// the same turn, and returns a reply whose links cannot differ from it.
export default defineChannel({
  routes: [
    POST("/eve/v1/legal/ask", async (request, { from }) => {
      const body = (await request.json().catch(() => null)) as { message?: unknown } | null;
      const message = body?.message;
      if (typeof message !== "string" || !message.trim()) {
        return Response.json({ error: "message is required" }, { status: 400 });
      }

      const delivery = await from(`legal-guard:${randomUUID()}`).send(message, { auth: null });
      let packAnswer: string | undefined;
      for await (const event of delivery.stream()) {
        if (event.type === "call.settled") {
          packAnswer = packAnswerFrom(event.data.output) ?? packAnswer;
        }
      }
      const result = await delivery.result();
      if (!packAnswer) {
        return Response.json({ error: "the turn returned no pack answer_markdown" }, { status: 502 });
      }

      return Response.json({ ...guardReply(result.reply ?? "", packAnswer), expected: packAnswer });
    }),
  ],
});
