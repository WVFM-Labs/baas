// MCP-shaped HTTP endpoint: JSON-RPC 2.0 over POST /api/mcp, with the standard
// initialize / tools/list / tools/call methods. Enough for LocalSync to mount
// this corpus as an MCP server later; see CONTRACT.md.

import { DEFAULT_CORPUS_SLUG, getCorpus } from '../lib/db.mjs';
import { askQuestion } from '../lib/answer.mjs';
import { searchCorpus } from '../lib/search.mjs';
import { linkCitationMarkers } from '../lib/text.mjs';

const PROTOCOL_VERSION = '2024-11-05';

const TOOLS = [
  {
    name: 'list_corpora',
    description: 'List the document corpora available on this server.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'search_corpus',
    description: 'Search the legal corpus. Returns passages with document, section, page and score.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Plain-English query.' },
        corpus: { type: 'string', description: 'Corpus slug. Defaults to the demo corpus.' },
        limit: { type: 'integer', minimum: 1, maximum: 12, default: 6 },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'ask_corpus',
    description:
      'Ask a question about the corpus. Returns an answer whose inline [n] markers map to citations, plus answer_markdown with every marker already linked to its passage. Use answer_markdown as the answer text. Reports not_found instead of guessing.',
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string' },
        corpus: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 12, default: 6 },
      },
      required: ['question'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_document',
    description: 'Fetch one document with its chunks, page ranges and citation edges.',
    inputSchema: {
      type: 'object',
      properties: { document_id: { type: 'string' } },
      required: ['document_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_citations',
    description: 'List citation edges in a corpus, optionally filtered by source document.',
    inputSchema: {
      type: 'object',
      properties: {
        corpus: { type: 'string' },
        document_id: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
      },
      additionalProperties: false,
    },
  },
];

function pickCorpus(db, slug) {
  return slug ? getCorpus(db, slug) : getCorpus(db, DEFAULT_CORPUS_SLUG) ?? getCorpus(db, null);
}

export function createMcpHandlers(db, { uiUrl = `http://localhost:${process.env.PORT || 3000}` } = {}) {
  const base = uiUrl.replace(/\/+$/, '');
  const card = {
    name: 'legal-pack',
    version: '0.1.0',
    protocolVersion: PROTOCOL_VERSION,
    transport: 'http-jsonrpc',
    endpoint: '/api/mcp',
    tools: TOOLS.map((tool) => tool.name),
  };

  const callTool = async (name, args = {}) => {
    const requested = typeof args.corpus === 'string' ? args.corpus.trim() : '';
    const corpus = pickCorpus(db, requested);
    if (!corpus) {
      throw new Error(requested ? `No corpus with slug "${requested}".` : 'No corpus is loaded. Run npm run ingest.');
    }

    switch (name) {
      case 'list_corpora':
        return {
          corpora: db.prepare('SELECT slug, name, description FROM corpora ORDER BY created_at').all(),
        };
      case 'search_corpus': {
        if (!args.query) throw new Error('query is required');
        const result = await searchCorpus({ db, corpus, query: String(args.query), k: Number(args.limit) || 6 });
        return {
          query: args.query,
          corpus: corpus.slug,
          abstained: result.abstained,
          coverage: result.coverage,
          passages: result.passages.map((passage) => ({
            chunk_id: passage.chunkId,
            document_id: passage.documentId,
            document_title: passage.documentTitle,
            section: passage.section,
            section_number: passage.sectionNumber,
            page_start: passage.pageStart,
            page_end: passage.pageEnd,
            score: passage.score,
            text: passage.text,
          })),
        };
      }
      case 'ask_corpus': {
        if (!args.question) throw new Error('question is required');
        const result = await askQuestion({ db, corpus, question: String(args.question), k: Number(args.limit) || 6 });
        const citations = result.citations.map((citation) => ({
          n: citation.n,
          chunk_id: citation.chunkId,
          document_id: citation.documentId,
          document_title: citation.documentTitle,
          section: citation.section,
          page: citation.pageStart,
          quote: citation.quote,
          url: `${base}/?corpus=${encodeURIComponent(corpus.slug)}&chunk=${encodeURIComponent(citation.chunkId)}`,
        }));
        return {
          question: result.question,
          corpus: corpus.slug,
          mode: result.mode,
          not_found: result.notFound,
          answer: result.answer,
          answer_markdown: linkCitationMarkers(result.answer, citations),
          citations,
          confidence: result.confidence,
          notes: result.notes,
        };
      }
      case 'get_document': {
        const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(String(args.document_id || ''));
        if (!doc) throw new Error('document not found');
        const chunks = db
          .prepare('SELECT id, ord, section_label, section_number, page_start, page_end, char_start, char_end, text FROM chunks WHERE document_id = ? ORDER BY ord')
          .all(doc.id);
        const edges = db
          .prepare('SELECT kind, raw, label, resolved, target_document_id, target_chunk_id FROM citation_edges WHERE source_document_id = ? ORDER BY char_start')
          .all(doc.id);
        return { document: { id: doc.id, title: doc.title, filename: doc.filename, page_count: doc.page_count }, chunks, citations: edges };
      }
      case 'get_citations': {
        const rows = args.document_id
          ? db
              .prepare(
                `SELECT e.kind, e.raw, e.label, e.resolved, sd.title AS source_title, td.title AS target_title
                 FROM citation_edges e JOIN documents sd ON sd.id = e.source_document_id
                 LEFT JOIN documents td ON td.id = e.target_document_id
                 WHERE e.source_document_id = ? ORDER BY e.char_start LIMIT ?`,
              )
              .all(String(args.document_id), Number(args.limit) || 50)
          : db
              .prepare(
                `SELECT e.kind, e.raw, e.label, e.resolved, sd.title AS source_title, td.title AS target_title
                 FROM citation_edges e JOIN documents sd ON sd.id = e.source_document_id
                 LEFT JOIN documents td ON td.id = e.target_document_id
                 WHERE e.corpus_id = ? ORDER BY sd.ord, e.char_start LIMIT ?`,
              )
              .all(corpus.id, Number(args.limit) || 50);
        return { citations: rows };
      }
      default:
        throw new Error(`unknown tool: ${name}`);
    }
  };

  async function handle(message) {
    if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      return { jsonrpc: '2.0', id: message?.id ?? null, error: { code: -32600, message: 'Invalid Request' } };
    }
    const { id, method, params } = message;

    if (method === 'notifications/initialized' || method.startsWith('notifications/')) return null;
    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: card.name, version: card.version },
        },
      };
    }
    if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
    if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
    if (method === 'tools/call') {
      const name = params?.name;
      try {
        const result = await callTool(name, params?.arguments ?? {});
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
            structuredContent: result,
            isError: false,
          },
        };
      } catch (error) {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: `Error: ${error.message}` }],
            isError: true,
          },
        };
      }
    }
    return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
  }

  return { card, handle, tools: TOOLS };
}
