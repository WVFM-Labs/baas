import { defineAgent } from "eve";

export default defineAgent({
  // The legal MCP connection is the only tool this agent needs. Removing the
  // optional defaults removes bash, the file tools and the web tools.
  defaultTools: false,
  model: "openai/gpt-5.4-nano",
});
