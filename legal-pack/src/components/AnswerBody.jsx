import { Fragment } from 'react';

const PATTERN = /(\[\d+\])|(\*\*[^*]+\*\*)/g;

/** Render answer text with clickable [n] citation chips and **bold**. */
function Inline({ text, citationByNumber, onOpenChunk }) {
  const nodes = [];
  let cursor = 0;
  let match;
  PATTERN.lastIndex = 0;
  while ((match = PATTERN.exec(text))) {
    if (match.index > cursor) nodes.push(text.slice(cursor, match.index));
    if (match[1]) {
      const number = Number(match[1].replace(/[[\]]/g, ''));
      const citation = citationByNumber.get(number);
      if (citation) {
        nodes.push(
          <button
            key={`c-${match.index}`}
            type="button"
            className="cite-chip"
            title={`${citation.documentTitle}${citation.clauseNumber ? ` § ${citation.clauseNumber}` : ''}`}
            onClick={() => onOpenChunk(citation.chunkId)}
          >
            {number}
          </button>,
        );
      } else {
        nodes.push(match[1]);
      }
    } else {
      nodes.push(<strong key={`b-${match.index}`}>{match[2].replace(/\*\*/g, '')}</strong>);
    }
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length) nodes.push(text.slice(cursor));
  return <>{nodes.map((node, index) => (typeof node === 'string' ? <Fragment key={index}>{node}</Fragment> : node))}</>;
}

export default function AnswerBody({ result, onOpenChunk }) {
  const citationByNumber = new Map((result.citations ?? []).map((citation) => [citation.n, citation]));
  const paragraphs = result.answer.split(/\n{2,}/).filter(Boolean);

  return (
    <div className={`answer-body${result.notFound ? ' answer-body--empty' : ''}`}>
      {paragraphs.map((paragraph, index) => (
        <p key={index}>
          <Inline text={paragraph} citationByNumber={citationByNumber} onOpenChunk={onOpenChunk} />
        </p>
      ))}
    </div>
  );
}
