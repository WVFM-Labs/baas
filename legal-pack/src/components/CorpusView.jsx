import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import UploadPanel from './UploadPanel.jsx';

function pageLabel(doc) {
  return doc.page_count ? `${doc.page_count} pages` : 'no fixed pages';
}

// A public reader gets no filesystem path, so name the source plainly.
function sourceLabel(corpus) {
  if (!corpus.sourcePath) return 'reviewed public documents';
  if (/[\\/]data[\\/]uploads[\\/]/.test(corpus.sourcePath)) return 'uploaded files';
  return `${corpus.sourcePath.split('/').slice(-1)[0]}/`;
}

export default function CorpusView({ slug, readOnly = false, onOpenChunk, limits, onUploaded }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState(null);
  const [docDetail, setDocDetail] = useState(null);
  const [filter, setFilter] = useState('all');

  const load = useCallback(() => {
    setError('');
    api
      .corpus(slug)
      .then(setData)
      .catch((fetchError) => setError(fetchError.message));
  }, [slug]);

  useEffect(load, [load]);

  // The app refreshes the corpus list and selects the new slug; a change of
  // the slug prop reloads this view.
  const handleUploaded = (job) => {
    onUploaded?.(job);
    if (job.corpus === (slug || data?.corpus.slug)) load();
  };

  const toggle = async (doc) => {
    if (expanded === doc.id) {
      setExpanded(null);
      setDocDetail(null);
      return;
    }
    setExpanded(doc.id);
    setDocDetail(null);
    try {
      setDocDetail(await api.document(doc.id));
    } catch (fetchError) {
      setError(fetchError.message);
    }
  };

  if (error) return <p className="error pad">{error}</p>;
  if (!data) return <p className="muted pad">Loading corpus…</p>;

  const edges = data.edges.filter((edge) => filter === 'all' || edge.kind === filter);
  const edgeTotal = filter === 'all' ? data.stats.citations : (data.stats.byKind[filter] ?? 0);
  const kinds = Object.keys(data.stats.byKind);

  return (
    <div className="corpus-view">
      {!readOnly && (
        <UploadPanel corpusSlug={slug || data.corpus.slug} limits={limits} onDone={handleUploaded} />
      )}

      <div className="stat-row">
        <div className="stat">
          <span className="stat-value">{data.stats.documents}</span>
          <span className="stat-label">documents</span>
        </div>
        <div className="stat">
          <span className="stat-value">{data.stats.chunks}</span>
          <span className="stat-label">chunks</span>
        </div>
        <div className="stat">
          <span className="stat-value">{data.stats.citations}</span>
          <span className="stat-label">citation edges</span>
        </div>
        <div className="stat">
          <span className="stat-value">{data.stats.resolved}</span>
          <span className="stat-label">resolved targets</span>
        </div>
        <div className="stat">
          <span className="stat-value">{data.stats.pages}</span>
          <span className="stat-label">PDF pages</span>
        </div>
      </div>

      <section className="block">
        <div className="block-head">
          <h2>Documents</h2>
          <p className="muted small">
            Corpus <code>{data.corpus.slug}</code> · source{' '}
            <code>{sourceLabel(data.corpus)}</code>
          </p>
        </div>
        <table className="table">
          <thead>
            <tr>
              <th>Document</th>
              <th>Format</th>
              <th className="num">Chunks</th>
              <th className="num">Cites out</th>
              <th className="num">Cited in</th>
            </tr>
          </thead>
          <tbody>
            {data.documents.map((doc) => (
              <DocumentRow
                key={doc.id}
                doc={doc}
                open={expanded === doc.id}
                detail={expanded === doc.id ? docDetail : null}
                onToggle={() => toggle(doc)}
                onOpenChunk={onOpenChunk}
              />
            ))}
          </tbody>
        </table>
      </section>

      <section className="block">
        <div className="block-head">
          <h2>Citation edges</h2>
          <div className="filters">
            <button type="button" className={filter === 'all' ? 'filter filter--on' : 'filter'} onClick={() => setFilter('all')}>
              all {data.stats.citations}
            </button>
            {kinds.map((kind) => (
              <button
                key={kind}
                type="button"
                className={filter === kind ? 'filter filter--on' : 'filter'}
                onClick={() => setFilter(kind)}
              >
                {kind.replace('_', ' ')} {data.stats.byKind[kind]}
              </button>
            ))}
          </div>
        </div>
        <table className="table table--edges">
          <thead>
            <tr>
              <th>From</th>
              <th>Mention</th>
              <th>Points to</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {edges.slice(0, 200).map((edge) => (
              <tr key={edge.id}>
                <td>
                  <button type="button" className="link" onClick={() => onOpenChunk(edge.source_chunk_id)}>
                    {edge.source_title}
                  </button>
                  <div className="muted small">{edge.source_section || 'body'}</div>
                </td>
                <td>
                  <code>{edge.raw}</code>
                  <span className={`kind kind--${edge.kind}`}>{edge.kind.replace('_', ' ')}</span>
                </td>
                <td>{edge.label}</td>
                <td>
                  {edge.resolved ? (
                    <span className="badge badge--ok">resolved</span>
                  ) : (
                    <span className="badge badge--warn">outside corpus</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {edgeTotal > 200 && <p className="muted small">Showing the first 200 of {edgeTotal} edges.</p>}
      </section>
    </div>
  );
}

function DocumentRow({ doc, open, detail, onToggle, onOpenChunk }) {
  return (
    <>
      <tr className={open ? 'row row--open' : 'row'} onClick={onToggle}>
        <td>
          <strong>{doc.title}</strong>
          <div className="muted small">{doc.filename}</div>
        </td>
        <td className="muted small">{doc.mime.split('/').pop().replace('vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx')}</td>
        <td className="num">{doc.chunks}</td>
        <td className="num">{doc.citations_out}</td>
        <td className="num">{doc.citations_in}</td>
      </tr>
      {open && (
        <tr className="row-detail">
          <td colSpan={5}>
            {!detail && <p className="muted small">Loading chunks…</p>}
            {detail && (
              <div className="chunk-list">
                {detail.chunks.map((chunk) => (
                  <button key={chunk.id} type="button" className="chunk-item" onClick={() => onOpenChunk(chunk.id)}>
                    <span className="chunk-meta">
                      {chunk.clause_number ? `§ ${chunk.clause_number}` : chunk.section_label || 'body'}
                      {chunk.page_start ? ` · p. ${chunk.page_start}` : ''}
                    </span>
                    <span className="chunk-text">{chunk.text.slice(0, 160)}…</span>
                  </button>
                ))}
              </div>
            )}
          </td>
        </tr>
      )}
    </>
  );
}
