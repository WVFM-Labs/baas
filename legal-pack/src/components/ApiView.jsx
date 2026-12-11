import { useState } from 'react';
import { getToken, setToken } from '../api.js';

const ASK_BODY = '{"question":"what are the termination notice requirements in these contracts?","k":6}';

export default function ApiView({ health }) {
  const [token, setTokenState] = useState(getToken());
  const [copied, setCopied] = useState('');
  const origin = typeof window === 'undefined' ? 'http://localhost:3000' : window.location.origin;
  const auth = health?.auth?.enabled ? ` \\\n  -H "Authorization: Bearer $TOKEN"` : '';

  const copy = async (id, text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(id);
      setTimeout(() => setCopied(''), 1500);
    } catch {
      setCopied('failed');
    }
  };

  const snippets = [
    {
      id: 'ask',
      title: 'Ask a question',
      code: `curl -s ${origin}/api/ask \\\n  -H 'content-type: application/json'${auth} \\\n  -d '${ASK_BODY}'`,
    },
    {
      id: 'search',
      title: 'Search passages only',
      code: `curl -s ${origin}/api/search \\\n  -H 'content-type: application/json'${auth} \\\n  -d '{"query":"confidentiality survives termination"}'`,
    },
    {
      id: 'corpus',
      title: 'Corpus and citation graph',
      code: `curl -s ${origin}/api/corpus${auth}`,
    },
    {
      id: 'mcp',
      title: 'MCP tools/list',
      code: `curl -s ${origin}/api/mcp \\\n  -H 'content-type: application/json'${auth} \\\n  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`,
    },
  ];

  return (
    <div className="api-view">
      <section className="block">
        <h2>LocalSync bridge</h2>
        <p className="lede">
          The dashboard can read this corpus today. Three plain JSON endpoints and one MCP-shaped endpoint share the same
          retrieval and citation code. The full shapes are in <code>legal-pack/CONTRACT.md</code>.
        </p>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Endpoint</th>
                <th>Method</th>
                <th>Purpose</th>
              </tr>
            </thead>
            <tbody>
              <tr><td><code>/api/corpus</code></td><td>GET</td><td>Corpus, documents, chunk counts, citation edges</td></tr>
              <tr><td><code>/api/search</code></td><td>POST</td><td>Ranked passages with section and page</td></tr>
              <tr><td><code>/api/ask</code></td><td>POST</td><td>Answer with numbered citations, or an explicit not-found</td></tr>
              <tr><td><code>/api/documents</code></td><td>POST</td><td>Upload files; returns a job to poll</td></tr>
              <tr><td><code>/api/jobs/:id</code></td><td>GET</td><td>Job status, stage and progress</td></tr>
              <tr><td><code>/api/mcp</code></td><td>POST</td><td>JSON-RPC 2.0 MCP server: tools/list, tools/call</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      {snippets.map((snippet) => (
        <section className="block" key={snippet.id}>
          <div className="block-head">
            <h2>{snippet.title}</h2>
            <button type="button" className="link" onClick={() => copy(snippet.id, snippet.code)}>
              {copied === snippet.id ? 'copied' : 'copy'}
            </button>
          </div>
          <pre className="snippet">{snippet.code}</pre>
        </section>
      ))}

      <section className="block">
        <h2>Auth</h2>
        <p className="muted">
          Bearer token is {health?.auth?.enabled ? <strong>on</strong> : <strong>off</strong>}. Set{' '}
          <code>LEGAL_PACK_TOKEN</code> in the environment to require{' '}
          <code>Authorization: Bearer &lt;token&gt;</code> on every <code>/api</code> route except{' '}
          <code>/api/health</code> and the public corpus reads. Local demo runs leave it off.
          {health?.auth?.publicRead && (
            <>
              {' '}The public corpus is <code>{health.auth.publicRead}</code>; citation links open it without a
              token.
            </>
          )}
        </p>
        <div className="token-row">
          <input
            type="password"
            value={token}
            placeholder="Bearer token (stored in this browser only)"
            onChange={(event) => setTokenState(event.target.value)}
          />
          <button
            type="button"
            className="button button--small"
            onClick={() => {
              setToken(token.trim());
              window.location.reload();
            }}
          >
            Save
          </button>
        </div>
      </section>
    </div>
  );
}
