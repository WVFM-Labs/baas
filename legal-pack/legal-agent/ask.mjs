// Ask the running agent one question through the guarded route. Start the
// agent with `npm run dev` in this folder, then:
// npm run ask -- "what are the termination notice requirements?"

const baseUrl = (process.env.EVE_URL || "http://127.0.0.1:2001").replace(/\/$/, "");
const question = process.argv.slice(2).join(" ") || "what are the termination notice requirements in these contracts?";

const response = await fetch(`${baseUrl}/eve/v1/legal/ask`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ message: question }),
});
const payload = await response.json().catch(() => ({}));
if (!response.ok) throw new Error(payload.error || `request failed (${response.status})`);

console.log(payload.reply);
if (payload.corrected) {
  console.error("note: the model's reply did not match the pack, so the guarded answer was used.");
}
