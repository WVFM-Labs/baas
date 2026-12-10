// Checks how the model settings are read. No key and no network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { llmInfo } from '../lib/llm.mjs';

const KEYS = ['AI_GATEWAY_API_KEY', 'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'LEGAL_PACK_MODEL', 'LEGAL_PACK_LLM'];

/** Run the callback with a clean model environment. */
function withEnv(vars, callback) {
  const saved = new Map(KEYS.map((key) => [key, process.env[key]]));
  for (const key of KEYS) delete process.env[key];
  Object.assign(process.env, vars);
  try {
    return callback();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('no key means retrieval only', () => {
  withEnv({}, () => {
    const info = llmInfo();
    assert.equal(info.enabled, false);
    assert.equal(info.reason, 'No model key set');
  });
});

test('a gateway key uses the gateway URL and the chosen model', () => {
  withEnv({ AI_GATEWAY_API_KEY: 'gw-test', LEGAL_PACK_MODEL: 'openai/gpt-6-astra' }, () => {
    const info = llmInfo();
    assert.equal(info.enabled, true);
    assert.equal(info.model, 'openai/gpt-6-astra');
    assert.equal(info.baseUrl, 'https://ai-gateway.vercel.sh/v1');
    assert.equal('key' in info, false, 'the key is not part of the public info');
  });
});

test('a gateway key needs an explicit model id', () => {
  withEnv({ AI_GATEWAY_API_KEY: 'gw-test' }, () => {
    const info = llmInfo();
    assert.equal(info.enabled, false);
    assert.equal(info.reason, 'No LEGAL_PACK_MODEL set');
  });
});

test('an OpenAI key keeps the old defaults', () => {
  withEnv({ OPENAI_API_KEY: 'sk-test' }, () => {
    const info = llmInfo();
    assert.equal(info.enabled, true);
    assert.equal(info.model, 'gpt-4.1-mini');
    assert.equal(info.baseUrl, 'https://api.openai.com/v1');
  });
});

test('the base URL overrides the gateway default', () => {
  withEnv(
    { AI_GATEWAY_API_KEY: 'gw-test', LEGAL_PACK_MODEL: 'openai/gpt-6-astra', OPENAI_BASE_URL: 'http://127.0.0.1:9/v1' },
    () => {
      assert.equal(llmInfo().baseUrl, 'http://127.0.0.1:9/v1');
    },
  );
});

test('LEGAL_PACK_LLM=none wins over a key', () => {
  withEnv({ AI_GATEWAY_API_KEY: 'gw-test', LEGAL_PACK_MODEL: 'openai/gpt-6-astra', LEGAL_PACK_LLM: 'none' }, () => {
    const info = llmInfo();
    assert.equal(info.enabled, false);
    assert.equal(info.reason, 'LEGAL_PACK_LLM=none');
  });
});
