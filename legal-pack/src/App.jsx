import { useEffect, useRef, useState } from 'react';
import { api, getToken } from './api.js';
import AnswerBody from './components/AnswerBody.jsx';
import ApiView from './components/ApiView.jsx';
import CorpusView from './components/CorpusView.jsx';
import Passages from './components/Passages.jsx';
import SourceDrawer from './components/SourceDrawer.jsx';

const CORPUS_KEY = 'legal-pack.corpus';

const TABS = ['ask', 'corpus', 'api'];

// Read the first view once. An explicit link wins over the saved corpus.
function readLocation() {
  const params = new URLSearchParams(window.location.search);
  const linked = params.get('corpus') || '';
  let corpus = linked;
  if (!corpus) {
    try {
      corpus = localStorage.getItem(CORPUS_KEY) || '';
    } catch {
      corpus = '';
    }
  }
  const tab = params.get('tab');
  const chunk = params.get('chunk') || null;
  return { corpus, tab: TABS.includes(tab) ? tab : 'ask', linked, chunk };
}

const EXAMPLES = [
  'what are the termination notice requirements in these contracts?',
  'what is the liability cap, and did the amendment change it?',
  'how long do confidentiality obligations last?',
  'when must a controller notify the attorney general after a breach?',
  'what are the patent licensing royalties for cryptocurrency mining?',
];

function ModeBadge({ result }) {
  if (result.notFound) return <span className="badge badge--warn">not in corpus</span>;
  if (result.mode === 'llm') return <span className="badge badge--model">model answer · {result.model}</span>;
  return <span className="badge badge--quoted">quoted from corpus</span>;
}

export default function App() {
  const [health, setHealth] = useState(null);
  const [healthError, setHealthError] = useState('');
  const [start] = useState(readLocation);
  const [corpusSlug, setCorpusSlug] = useState(start.corpus);
  const [view, setView] = useState(start.tab);
  const [thread, setThread] = useState([]);
  const [selected, setSelected] = useState(null);
  const [pending, setPending] = useState(false);
  const [question, setQuestion] = useState('');
  const [drawerChunk, setDrawerChunk] = useState(start.chunk);
  const [linkDismissed, setLinkDismissed] = useState(false);
  const transcriptRef = useRef(null);
  const activeTabRef = useRef(null);

  const corpora = health?.corpora ?? [];
  const fallbackCorpus = health ? health.corpus ?? health.corpora[0] ?? null : null;
  const fallbackSlug = fallbackCorpus?.slug ?? '';

  // The note follows the same fallback the app actually opened.
  const missingCorpus =
    !linkDismissed && start.linked && fallbackCorpus && !corpora.some((corpus) => corpus.slug === start.linked)
      ? start.linked
      : '';

  // Only a pick or an upload changes the saved corpus. A shared link changes
  // the view, not the visitor's own choice.
  const chooseCorpus = (slug) => {
    setLinkDismissed(true);
    setCorpusSlug(slug);
    try {
      localStorage.setItem(CORPUS_KEY, slug);
    } catch {
      /* storage can be blocked; the picker still works for this visit */
    }
  };

  const refreshHealth = () =>
    api
      .health()
      .then(setHealth)
      .catch((error) => setHealthError(error.message));

  useEffect(() => {
    refreshHealth();
  }, []);

  // Keep the Ask corpus valid: fall back to the server default when the
  // selected corpus is gone.
  useEffect(() => {
    if (!health) return;
    const known = health.corpora.some((corpus) => corpus.slug === corpusSlug);
    if (!corpusSlug || !known) setCorpusSlug(fallbackSlug);
  }, [health, corpusSlug, fallbackSlug]);

  // Keep the corpus, the tab and the open passage in the URL, so a refresh, a
  // bookmark or a citation link opens the same view. A fixed order keeps links
  // stable: corpus, tab, chunk.
  useEffect(() => {
    const params = new URLSearchParams();
    if (corpusSlug) params.set('corpus', corpusSlug);
    params.set('tab', view);
    if (drawerChunk) params.set('chunk', drawerChunk);
    const search = `?${params}`;
    if (search !== window.location.search) window.history.replaceState(null, '', search);
  }, [corpusSlug, view, drawerChunk]);

  // Wait for the health list before selecting the new corpus, otherwise the
  // validity check below resets the slug to the old corpus.
  const onCorpusUploaded = async (job) => {
    if (!job?.corpus) return;
    try {
      const next = await api.health();
      setHealth(next);
      chooseCorpus(job.corpus);
    } catch (error) {
      setHealthError(error.message);
    }
  };

  useEffect(() => {
    if (transcriptRef.current) transcriptRef.current.scrollTop = transcriptRef.current.scrollHeight;
  }, [thread, pending]);

  const ask = async (raw) => {
    const text = (raw ?? question).trim();
    if (!text || pending) return;
    const id = `turn-${Date.now()}`;
    setQuestion('');
    setPending(true);
    setThread((current) => [...current, { id, question: text, result: null }]);
    try {
      const result = await api.ask(text, 8, corpusSlug);
      setThread((current) => current.map((turn) => (turn.id === id ? { ...turn, result } : turn)));
      setSelected(result);
    } catch (error) {
      setThread((current) => current.map((turn) => (turn.id === id ? { ...turn, error: error.message } : turn)));
    } finally {
      setPending(false);
    }
  };

  const onKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      ask();
    }
  };

  const retrievalOnly = health && !health.llm.enabled;
  const readOnly = Boolean(health?.auth?.enabled) && !getToken();
  const selectedCorpus = corpora.find((corpus) => corpus.slug === corpusSlug);
  const onDemoCorpus = health?.corpus?.slug === corpusSlug;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">LP</span>
          <div className="brand-text">
            <h1>Legal Pack</h1>
            <p>Vertical pack demo · cited answers over a firm&rsquo;s documents</p>
          </div>
        </div>
        <div className="topbar-meta">
          {health && (
            <span className={`badge ${retrievalOnly ? 'badge--quiet' : 'badge--model'}`}>
              {retrievalOnly ? 'retrieval only' : health.llm.model}
            </span>
          )}
          {health?.auth?.enabled && <span className="badge badge--quiet">bearer auth on</span>}
        </div>
      </header>

      <nav className="tabs" aria-label="Sections">
        <button
          type="button"
          ref={view === 'ask' ? activeTabRef : undefined}
          className={view === 'ask' ? 'tab tab--on' : 'tab'}
          onClick={() => setView('ask')}
        >
          Ask
        </button>
        <button
          type="button"
          ref={view === 'corpus' ? activeTabRef : undefined}
          className={view === 'corpus' ? 'tab tab--on' : 'tab'}
          onClick={() => setView('corpus')}
        >
          Corpus &amp; citations
        </button>
        <button
          type="button"
          ref={view === 'api' ? activeTabRef : undefined}
          className={view === 'api' ? 'tab tab--on' : 'tab'}
          onClick={() => setView('api')}
        >
          API
        </button>
        <span className="tabs-spacer" />
        {corpora.length > 1 && view !== 'api' && (
          <label className="corpus-pick">
            <span className="muted small">Corpus</span>
            <select value={corpusSlug} onChange={(event) => chooseCorpus(event.target.value)}>
              {corpora.map((corpus) => (
                <option key={corpus.slug} value={corpus.slug}>
                  {corpus.name} · {corpus.slug}
                </option>
              ))}
            </select>
          </label>
        )}
        {health && (
          <span className="muted small tab-meta">
            {health.embedder.name} · {health.embedder.dims}d
          </span>
        )}
      </nav>

      {missingCorpus && (
        <div className="notice-bar">
          <p className="notice">
            <span role="status">
              The link asked for corpus <code>{missingCorpus}</code>, which does not exist. Opened{' '}
              <strong>{fallbackCorpus.name}</strong> instead.
            </span>{' '}
            <button
              type="button"
              className="link notice-dismiss"
              onClick={() => {
                setLinkDismissed(true);
                activeTabRef.current?.focus();
              }}
            >
              Dismiss
            </button>
          </p>
        </div>
      )}

      {healthError && <p className="error pad">Cannot reach the API: {healthError}</p>}

      {view === 'ask' && (
        <div className="workspace">
          <div className="chat-col">
            {readOnly && (
              <div className="notice">
                <strong>Read-only view.</strong> Ask questions on the firm&rsquo;s website. Every cited passage still
                opens here.
              </div>
            )}
            <div className="transcript" ref={transcriptRef}>
              {retrievalOnly && (
                <div className="notice">
                  <strong>{health.llm.reason ?? 'No model is configured'}.</strong> Answers are quoted word for
                  word from the retrieved passages. Search, citations and the citation graph work exactly the
                  same; only the wording differs.
                </div>
              )}

              {thread.length === 0 && readOnly && (
                <section className="empty">
                  <h2>Cited answers, quoted from the corpus.</h2>
                  <p>
                    Open a document to read its passages and the citations between them. Each citation opens the
                    exact document, section and page it came from.
                  </p>
                  <div className="examples">
                    <button type="button" className="example" onClick={() => setView('corpus')}>
                      Browse the corpus and citation graph
                      <span aria-hidden="true">→</span>
                    </button>
                  </div>
                </section>
              )}

              {thread.length === 0 && !readOnly && (
                <section className="empty">
                  <h2>Ask a legal question. Get the passage it came from.</h2>
                  <p>
                    {onDemoCorpus
                      ? 'This corpus holds an MSA, a mutual NDA, a commercial lease, a statute excerpt and an amendment. Each answer cites the document, section and page, and the passage sits beside it. When the corpus does not contain the answer, the app says so instead of guessing.'
                      : `Ask a question about the documents in ${selectedCorpus?.name ?? 'this corpus'}. Each answer cites the document and section, and the passage sits beside it. When the corpus does not contain the answer, the app says so instead of guessing.`}
                  </p>
                  <div className="examples">
                    {EXAMPLES.map((example) => (
                      <button key={example} type="button" className="example" onClick={() => ask(example)}>
                        {example}
                        <span aria-hidden="true">→</span>
                      </button>
                    ))}
                  </div>
                  <p className="muted small">
                    {selectedCorpus?.name ?? 'Corpus'} (<code>{selectedCorpus?.slug}</code>) · clause-aware chunks ·
                    citation edges between documents. Everything runs on this machine.
                  </p>
                </section>
              )}

              {thread.map((turn) => (
                <article className="turn" key={turn.id}>
                  <div className="question">
                    <span className="eyebrow">You</span>
                    <p>{turn.question}</p>
                  </div>

                  {!turn.result && !turn.error && (
                    <div className="answer-card">
                      <p className="muted">Retrieving passages and checking citations…</p>
                    </div>
                  )}

                  {turn.error && (
                    <div className="answer-card answer-card--error">
                      <p>{turn.error}</p>
                      <p className="muted small">
                        If the server has <code>LEGAL_PACK_TOKEN</code> set, add the token in the API tab.
                      </p>
                    </div>
                  )}

                  {turn.result && (
                    <div
                      className={`answer-card${turn.result.notFound ? ' answer-card--empty' : ''}${
                        selected === turn.result ? ' answer-card--active' : ''
                      }`}
                      onClick={() => setSelected(turn.result)}
                      role="presentation"
                    >
                      <div className="answer-head">
                        <ModeBadge result={turn.result} />
                        <span className="badge badge--quiet">
                          {turn.result.corpus.name} · {turn.result.corpus.slug}
                        </span>
                        <span className="muted small">
                          {turn.result.citations.length} citation{turn.result.citations.length === 1 ? '' : 's'} ·{' '}
                          {turn.result.confidence.toFixed(2)} confidence · {turn.result.timings.totalMs} ms
                        </span>
                        <span className="head-spacer" />
                        <button
                          type="button"
                          className="link"
                          onClick={(event) => {
                            event.stopPropagation();
                            setSelected(turn.result);
                          }}
                        >
                          show passages
                        </button>
                      </div>

                      <AnswerBody result={turn.result} onOpenChunk={setDrawerChunk} />

                      {turn.result.notes.length > 0 && (
                        <ul className="notes">
                          {turn.result.notes.map((note) => (
                            <li key={note}>{note}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </article>
              ))}
            </div>

            {!readOnly && (
              <form
                className="composer"
                onSubmit={(event) => {
                  event.preventDefault();
                  ask();
                }}
              >
                <textarea
                  value={question}
                  onChange={(event) => setQuestion(event.target.value)}
                  onKeyDown={onKeyDown}
                  rows={1}
                  placeholder="Ask about termination, confidentiality, liability, notices…"
                  aria-label="Question"
                />
                <button type="submit" className="button" disabled={pending || !question.trim()}>
                  {pending ? 'Working…' : 'Ask'}
                </button>
              </form>
            )}
          </div>

          <aside className="aside">
            <Passages result={selected} onOpenChunk={setDrawerChunk} />
          </aside>
        </div>
      )}

      {view === 'corpus' && (
        <main className="page">
          <CorpusView
            slug={corpusSlug}
            readOnly={readOnly}
            onOpenChunk={setDrawerChunk}
            limits={health?.upload}
            onUploaded={onCorpusUploaded}
          />
        </main>
      )}

      {view === 'api' && (
        <main className="page">
          <ApiView health={health} />
        </main>
      )}

      <SourceDrawer
        chunkId={drawerChunk}
        readOnly={readOnly}
        onClose={() => setDrawerChunk(null)}
        onOpenChunk={setDrawerChunk}
      />
    </div>
  );
}
