function pageLabel(passage) {
  if (!passage.pageStart) return 'no page map';
  if (passage.pageEnd && passage.pageEnd !== passage.pageStart) return `pp. ${passage.pageStart}–${passage.pageEnd}`;
  return `p. ${passage.pageStart}`;
}

export default function Passages({ result, onOpenChunk }) {
  if (!result) {
    return (
      <div className="panel-empty">
        <h3>Retrieved passages</h3>
        <p>
          Every answer is built from numbered passages. Ask a question and the exact chunks used for the answer appear
          here, with the document, section and page.
        </p>
        <p className="muted">Nothing is retrieved until you ask.</p>
      </div>
    );
  }

  const numbers = new Map((result.citations ?? []).map((citation) => [citation.chunkId, citation.n]));
  const passages = result.passages ?? [];

  return (
    <div className="passages">
      <div className="panel-head">
        <h3>Retrieved passages</h3>
        <span className="muted small">
          {passages.length} of {result.coverage != null ? `${Math.round(result.coverage * 100)}% term coverage` : 'the corpus'}
        </span>
      </div>

      {passages.length === 0 && <p className="muted">No passages retrieved.</p>}

      {passages.map((passage, index) => {
        const cited = numbers.get(passage.chunkId);
        return (
          <article key={passage.chunkId} className={`passage${cited ? ' passage--cited' : ''}`}>
            <header>
              <div className="passage-title">
                {cited && <span className="cite-chip cite-chip--static">{cited}</span>}
                <strong>{passage.documentTitle}</strong>
              </div>
              <span className="muted small">
                {passage.clauseNumber ? `§ ${passage.clauseNumber} · ` : ''}
                {passage.section || 'body'} · {pageLabel(passage)}
                {passage.via === 'citation-graph' && <em className="via"> · linked by citation</em>}
              </span>
            </header>
            <p className="passage-text">{passage.text}</p>
            <footer>
              <span className="score" title={`lexical ${passage.lexical} · vector ${passage.vectorScore}`}>
                score {passage.score.toFixed(2)}
              </span>
              <button type="button" className="link" onClick={() => onOpenChunk(passage.chunkId)}>
                Open source →
              </button>
            </footer>
          </article>
        );
      })}
    </div>
  );
}
