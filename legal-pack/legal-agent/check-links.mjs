import { bareMarkers, extractLinks } from "./agent/lib/guard.ts";

const QUESTION = "what are the termination notice requirements?";
const BASE_URL = (process.env.EVE_URL || "http://127.0.0.1:2001").replace(/\/$/, "");

function compareLinks(reply, answerMarkdown) {
  const packLinks = new Map(extractLinks(answerMarkdown).map((link) => [link.n, link.url]));
  const replyLinks = extractLinks(reply);
  const errors = [];
  if (!packLinks.size) errors.push("the pack answer has no citation links");
  if (!replyLinks.length) errors.push("the reply has no citation links");
  for (const link of replyLinks) {
    const expected = packLinks.get(link.n);
    if (!expected) errors.push(`[${link.n}] is not in the pack answer`);
    else if (expected !== link.url) errors.push(`[${link.n}] opens ${link.url} but the pack links ${expected}`);
  }
  for (const marker of bareMarkers(reply)) errors.push(`the reply leaves ${marker} unlinked`);
  return { ok: errors.length === 0, errors, packLinks, replyLinks };
}

async function main() {
  const response = await fetch(`${BASE_URL}/eve/v1/legal/ask`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: QUESTION }),
    signal: AbortSignal.timeout(120_000),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `request failed (${response.status})`);
  if (!payload.expected) throw new Error("the guarded route returned no pack answer");

  const check = compareLinks(payload.reply, payload.expected);
  const allowCorrected = process.env.CHECK_LINKS_ALLOW_CORRECTED === "1";
  const replyNumbers = new Set(check.replyLinks.map((link) => link.n));
  console.log(`question: ${QUESTION}`);
  console.log(
    `pack links: ${check.packLinks.size}, reply links: ${replyNumbers.size} unique (${check.replyLinks.length} markers)`,
  );
  if (payload.corrected) {
    if (allowCorrected) {
      console.warn("note: the guard replaced the model's reply; the returned answer matches the pack");
    } else {
      console.error("FAIL: the model's reply did not match the pack, so the guard replaced it");
    }
  }
  if (!check.ok) {
    console.error("FAIL: the guarded reply does not match the pack answer");
    for (const error of check.errors) console.error(`- ${error}`);
  }
  if ((payload.corrected && !allowCorrected) || !check.ok) {
    process.exitCode = 1;
    return;
  }
  console.log("ok: every reply link matches the pack answer_markdown");
  if (replyNumbers.size < check.packLinks.size) {
    console.warn(
      `note: the reply uses ${replyNumbers.size} of ${check.packLinks.size} pack links; a shorter answer is allowed`,
    );
  }
}

try {
  await main();
} catch (error) {
  console.error(`check-links failed: ${error.message}`);
  console.error(`Is the agent running? Start it with: npm run dev (EVE_URL=${BASE_URL})`);
  process.exitCode = 1;
}
