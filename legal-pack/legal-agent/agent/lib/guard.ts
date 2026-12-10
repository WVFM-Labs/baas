const LINK = /\[\[(\d+)\]\]\(([^)]+)\)/g;

export function extractLinks(text: string): Array<{ n: number; url: string }> {
  return [...text.matchAll(LINK)].map((match) => ({ n: Number(match[1]), url: match[2] }));
}

export function bareMarkers(text: string): string[] {
  return text.replace(LINK, "").match(/\[\d+\]/g) ?? [];
}

/**
 * Keep a reply only when every citation link matches the pack's answer_markdown.
 * When the pack has no links (a refusal), keep only the pack's exact answer.
 * Otherwise return the pack's answer, which is authoritative.
 */
export function guardReply(reply: string, packAnswer: string): { reply: string; corrected: boolean } {
  const packLinks = new Map(extractLinks(packAnswer).map((link) => [link.n, link.url]));
  const replyLinks = extractLinks(reply);
  const replacement = { reply: packAnswer, corrected: true };

  if (!reply.trim() || bareMarkers(reply).length > 0) return replacement;
  if (replyLinks.length > 0) {
    const everyLinkMatches = replyLinks.every((link) => packLinks.get(link.n) === link.url);
    return everyLinkMatches ? { reply, corrected: false } : replacement;
  }
  if (packLinks.size === 0 && reply.trim() === packAnswer.trim()) {
    return { reply, corrected: false };
  }
  return replacement;
}
