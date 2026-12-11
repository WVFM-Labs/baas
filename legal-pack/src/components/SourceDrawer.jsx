import { useEffect, useRef, useState } from 'react';
import { api, setToken } from '../api.js';

function pageLabel(chunk) {
  if (!chunk.page_start) return 'No page map (format has no fixed pages)';
  if (chunk.page_end && chunk.page_end !== chunk.page_start) return `Pages ${chunk.page_start}–${chunk.page_end}`;
  return `Page ${chunk.page_start}`;
}

export default function SourceDrawer({ chunkId, readOnly = false, onClose, onOpenChunk }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [needsToken, setNeedsToken] = useState(false);
  const [tokenInput, setTokenInput] = useState('');
  const [retry, setRetry] = useState(0);
  const [note, setNote] = useState('');
  const [noteState, setNoteState] = useState('');
  const highlightRef = useRef(null);

  useEffect(() => {
    if (!chunkId) return undefined;
    let live = true;
    setData(null);
    setError('');
    setNeedsToken(false);
    setNoteState('');
    api
      .chunk(chunkId)
      .then((payload) => {
        if (live) setData(payload);
      })
      .catch((fetchError) => {
        if (!live) return;
        setError(fetchError.message);
        setNeedsToken(fetchError.status === 401);
      });
    return () => {
      live = false;
    };
  }, [chunkId, retry]);

  useEffect(() => {
    if (data && highlightRef.current) highlightRef.current.scrollIntoView({ block: 'center' });
  }, [data]);

  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (!chunkId) return null;

  const addNote = async (event) => {
    event.preventDefault();
    if (!note.trim() || !data) return;
    setNoteState('saving');
    try {
      await api.addAnnotation(data.chunk.id, note.trim());
      const fresh = await api.chunk(data.chunk.id);
      setData(fresh);
      setNote('');
      setNoteState('saved');
    } catch (annotationError) {
      setNoteState(annotationError.message);
    }
  };

  const chunk = data?.chunk;
  const document = data?.document;

  return (
    <div className="drawer-scrim" onClick={onClose} role="presentation">
      <aside className="drawer" onClick={(event) => event.stopPropagation()} aria-label="Source passage">
        <header className="drawer-head">
          <div>
            <p className="eyebrow">Source</p>
            <h2>{document?.title ?? 'Loading…'}</h2>
            {chunk && (
              <p className="muted small">
                {chunk.clause_number ? `§ ${chunk.clause_number} · ` : ''}
                {chunk.section_label || 'body'} · {pageLabel(chunk)}
              </p>
            )}
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>

        {error && (
          <div className="pad">
            <p className="error">{error}</p>
            {needsToken && (
              <form
                className="token-row"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!tokenInput.trim()) return;
                  setToken(tokenInput.trim());
                  setTokenInput('');
                  setRetry((count) => count + 1);
                }}
              >
                <input
                  type="password"
                  value={tokenInput}
                  onChange={(event) => setTokenInput(event.target.value)}
                  placeholder="Bearer token"
                  aria-label="Bearer token"
                />
                <button type="submit" className="button button--small" disabled={!tokenInput.trim()}>
                  Use token
                </button>
              </form>
            )}
          </div>
        )}
        {!data && !error && <p className="muted pad">Loading passage…</p>}

        {data && (
          <div className="drawer-body">
            <section>
              <h3 className="section-title">Document text</h3>
              <pre className="doc-text">
                {document.text.slice(0, chunk.char_start)}
                <mark ref={highlightRef}>{document.text.slice(chunk.char_start, chunk.char_end)}</mark>
                {document.text.slice(chunk.char_end)}
              </pre>
            </section>

            <section>
              <h3 className="section-title">Citation graph</h3>
              <div className="edge-group">
                <p className="muted small">This passage cites</p>
                {data.outgoing.length === 0 && <p className="muted small">No outgoing citations detected.</p>}
                <ul className="edge-list">
                  {data.outgoing.map((edge) => (
                    <li key={edge.id}>
                      <span className={`kind kind--${edge.kind}`}>{edge.kind.replace('_', ' ')}</span>
                      <span>{edge.label}</span>
                      {edge.target_chunk_id ? (
                        <button type="button" className="link" onClick={() => onOpenChunk(edge.target_chunk_id)}>
                          open →
                        </button>
                      ) : (
                        <span className="muted small">unresolved</span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="edge-group">
                <p className="muted small">Cited by</p>
                {data.incoming.length === 0 && <p className="muted small">No incoming citations detected.</p>}
                <ul className="edge-list">
                  {data.incoming.map((edge) => (
                    <li key={edge.id}>
                      <span className={`kind kind--${edge.kind}`}>{edge.kind.replace('_', ' ')}</span>
                      <span>
                        {edge.source_title}
                        {edge.source_clause
                          ? ` · § ${edge.source_clause}`
                          : edge.source_section && edge.source_section !== edge.source_title
                            ? ` · ${edge.source_section}`
                            : ''}
                      </span>
                      <button type="button" className="link" onClick={() => onOpenChunk(edge.source_chunk_id)}>
                        open →
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </section>

            <section>
              <h3 className="section-title">Annotations</h3>
              {data.annotations.length === 0 && <p className="muted small">No annotations on this passage yet.</p>}
              <ul className="annotation-list">
                {data.annotations.map((annotation) => (
                  <li key={annotation.id}>
                    <span className="muted small">
                      {annotation.author} · {new Date(annotation.created_at).toLocaleString()}
                    </span>
                    <p>{annotation.body}</p>
                  </li>
                ))}
              </ul>
              {!readOnly && (
                <form className="annotation-form" onSubmit={addNote}>
                  <input
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    placeholder="Add a note to this passage"
                    aria-label="Annotation text"
                  />
                  <button type="submit" className="button button--small" disabled={!note.trim() || noteState === 'saving'}>
                    {noteState === 'saving' ? 'Saving…' : 'Add note'}
                  </button>
                </form>
              )}
              {!readOnly && noteState === 'saved' && <p className="muted small">Note saved.</p>}
            </section>
          </div>
        )}
      </aside>
    </div>
  );
}
