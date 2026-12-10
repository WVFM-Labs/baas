// Optional model access. OpenAI-compatible chat completions only; if no key is
// present the app stays useful in retrieval-only mode.
//
// Two ways to set a key:
//   OPENAI_API_KEY      - OpenAI, or any endpoint in OPENAI_BASE_URL
//   AI_GATEWAY_API_KEY  - Vercel AI Gateway (base URL has a default)

const GATEWAY_URL = 'https://ai-gateway.vercel.sh/v1';

function modelConfig() {
  const gatewayKey = process.env.AI_GATEWAY_API_KEY || '';
  const key = gatewayKey || process.env.OPENAI_API_KEY || '';
  const baseUrl = process.env.OPENAI_BASE_URL || (gatewayKey ? GATEWAY_URL : 'https://api.openai.com/v1');
  // Gateway model ids are "provider/model", so there is no safe default.
  const model = process.env.LEGAL_PACK_MODEL || (gatewayKey ? '' : 'gpt-4.1-mini');

  let reason = '';
  if ((process.env.LEGAL_PACK_LLM || '').toLowerCase() === 'none') reason = 'LEGAL_PACK_LLM=none';
  else if (!key) reason = 'No model key set';
  else if (!model) reason = 'No LEGAL_PACK_MODEL set';
  return { enabled: !reason, reason, model, baseUrl, key };
}

export function llmInfo() {
  const { enabled, model, baseUrl, reason } = modelConfig();
  if (!enabled) return { enabled: false, model: null, reason };
  return { enabled: true, model, baseUrl };
}

export async function chat({ system, user, maxTokens = 600 }) {
  const info = modelConfig();
  if (!info.enabled) throw new Error(info.reason);
  const response = await fetch(`${info.baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${info.key}`,
    },
    body: JSON.stringify({
      model: info.model,
      temperature: 0.1,
      max_tokens: maxTokens,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) {
    throw new Error(`Model request failed (${response.status}): ${(await response.text()).slice(0, 300)}`);
  }
  const payload = await response.json();
  const text = payload.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error('Model returned an empty answer');
  return { text, model: payload.model || info.model, usage: payload.usage ?? null };
}
