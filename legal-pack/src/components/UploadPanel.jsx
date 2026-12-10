import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';

// Remember the running job so a tab switch does not lose the progress view.
const JOB_KEY = 'legal-pack.upload-job';

const STAGE_LABEL = {
  queued: 'waiting for the queue',
  extract: 'reading files',
  index: 'building the index',
  done: 'done',
  failed: 'failed',
};

export default function UploadPanel({ corpusSlug, limits, onDone }) {
  const [slug, setSlug] = useState(corpusSlug);
  const [files, setFiles] = useState([]);
  const [job, setJob] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileInput = useRef(null);

  const running = busy || job?.status === 'queued' || job?.status === 'running';

  // Follow the corpus the page shows, so the field never points at a corpus
  // that the picker has moved away from.
  useEffect(() => {
    setSlug(corpusSlug);
  }, [corpusSlug]);

  useEffect(() => {
    let id = null;
    try {
      id = sessionStorage.getItem(JOB_KEY);
    } catch {
      /* storage can be blocked */
    }
    if (!id) return;
    api
      .job(id)
      .then(({ job: restored }) => {
        if (restored.status === 'queued' || restored.status === 'running') {
          setJob(restored);
          return;
        }
        try {
          sessionStorage.removeItem(JOB_KEY);
        } catch {
          /* storage can be blocked */
        }
      })
      .catch(() => {});
  }, []);

  // Poll the job every 600 ms until it finishes. The server runs one job at a time.
  useEffect(() => {
    if (!job || (job.status !== 'queued' && job.status !== 'running')) return undefined;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const { job: next } = await api.job(job.id);
        if (cancelled) return;
        setJob(next);
        if (next.status === 'done') onDone?.(next);
      } catch (pollError) {
        if (!cancelled) setError(pollError.message);
      }
    }, 600);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [job, onDone]);

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    if (!files.length) {
      setError('Pick one or more files.');
      return;
    }
    if (limits) {
      if (files.length > limits.maxFiles) {
        setError(`Send at most ${limits.maxFiles} files.`);
        return;
      }
      const tooBig = files.find((file) => file.size > limits.maxFileMb * 1024 * 1024);
      if (tooBig) {
        setError(`${tooBig.name} is larger than ${limits.maxFileMb} MB.`);
        return;
      }
    }

    setBusy(true);
    try {
      const created = await api.uploadDocuments(files, { slug: slug.trim() });
      try {
        sessionStorage.setItem(JOB_KEY, created.job.id);
      } catch {
        /* storage can be blocked */
      }
      setJob(created.job);
      setFiles([]);
      if (fileInput.current) fileInput.current.value = '';
    } catch (uploadError) {
      setError(uploadError.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="block upload-panel">
      <div className="block-head">
        <h2>Add documents</h2>
        <p className="muted small">
          PDF, DOCX, Markdown or text. If the corpus slug already exists, its documents are replaced.
        </p>
      </div>

      <form className="upload-form" onSubmit={submit}>
        <input
          ref={fileInput}
          type="file"
          multiple
          accept=".pdf,.docx,.md,.markdown,.txt"
          onChange={(event) => setFiles([...event.target.files])}
          aria-label="Files to upload"
          disabled={running}
        />
        <label className="upload-slug">
          <span className="muted small">Corpus slug</span>
          <input
            type="text"
            value={slug}
            onChange={(event) => setSlug(event.target.value)}
            disabled={running}
            spellCheck={false}
          />
        </label>
        <button type="submit" className="button" disabled={running || !files.length}>
          {running ? 'Uploading…' : 'Upload'}
        </button>
      </form>

      {files.length > 0 && !running && (
        <p className="muted small">
          {files.length} file{files.length === 1 ? '' : 's'} ready: {files.slice(0, 3).map((file) => file.name).join(', ')}
          {files.length > 3 ? '…' : ''}
        </p>
      )}

      {job && (
        <div className="upload-job">
          <div className="upload-job-head">
            <span className="muted small">
              {STAGE_LABEL[job.stage] ?? job.stage} · {job.processed} of {job.files} files
            </span>
            <span className="muted small">{job.progress}%</span>
          </div>
          <progress className="upload-progress" max="100" value={job.progress} aria-label="Ingest progress" />
          {job.status === 'queued' || job.status === 'running' ? (
            <p className="muted small">The job keeps running on the server if you switch tabs.</p>
          ) : null}
          {job.status === 'done' && (
            <p className="small">
              Added {job.result?.documents ?? 0} documents · {job.result?.chunks ?? 0} chunks ·{' '}
              {job.result?.citations ?? 0} citation edges to <code>{job.corpus}</code>.
            </p>
          )}
          {job.status === 'failed' && <p className="error small">{job.error}</p>}
          {job.status === 'done' && job.result?.notes?.length > 0 && (
            <ul className="notes">
              {job.result.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {error && <p className="error small">{error}</p>}

      {limits && (
        <p className="muted small upload-limits">
          Up to {limits.maxFiles} files · {limits.maxFileMb} MB each · {limits.maxTotalMb} MB total.
        </p>
      )}
    </section>
  );
}
