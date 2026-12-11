import { defineMcpClientConnection } from "eve/connections";

// The local legal pack. Start it first with `npm run dev` in the folder above.
// Set LEGAL_PACK_TOKEN when the pack runs with that token.
const token = process.env.LEGAL_PACK_TOKEN;

export default defineMcpClientConnection({
  url: process.env.LEGAL_PACK_MCP_URL || "http://localhost:3000/api/mcp",
  description:
    "Legal pack: a firm's private document corpus. Tools: ask_corpus (cited answer or not_found), search_corpus (passages), list_corpora, get_document, get_citations.",
  headers: token ? { authorization: `Bearer ${token}` } : {},
});
