// File upload rules. Limits are per request, so a dashboard can show them before
// the user picks files.
import path from 'node:path';
import { readFileSync } from 'node:fs';
import multer from 'multer';
import { dataDir } from '../lib/db.mjs';

export const DEFAULT_EXTENSIONS = ['.pdf', '.docx', '.md', '.markdown', '.txt'];
const TEXT_EXTENSIONS = new Set(['.md', '.markdown', '.txt']);

export function uploadLimits(env = process.env) {
  const megabytes = (value, fallback) => Math.max(1, Number(value) || fallback) * 1024 * 1024;
  return {
    maxFileBytes: megabytes(env.LEGAL_PACK_MAX_FILE_MB, 15),
    maxTotalBytes: megabytes(env.LEGAL_PACK_MAX_TOTAL_MB, 50),
    maxFiles: Math.max(1, Number(env.LEGAL_PACK_MAX_FILES) || 20),
    extensions: DEFAULT_EXTENSIONS,
  };
}

export function uploadsRoot(env = process.env) {
  return path.join(dataDir(env), 'uploads');
}

export function uploadDirectory(id, root = uploadsRoot()) {
  return path.join(root, id);
}

export function safeFilename(name) {
  const base = path.basename(name)
    .replace(/[^\w.\-() ]+/g, '_')
    .replace(/^\.+/, '');
  return (base || 'file').slice(0, 120);
}

export class UploadError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function createUploader(limits) {
  const storage = multer.diskStorage({
    destination: (req, _file, done) => done(null, req.uploadDir),
    filename: (req, file, done) => {
      req.uploadSeq = (req.uploadSeq ?? 0) + 1;
      done(null, `${String(req.uploadSeq).padStart(2, '0')}-${safeFilename(file.originalname)}`);
    },
  });
  const uploader = multer({
    storage,
    limits: { fileSize: limits.maxFileBytes, files: limits.maxFiles },
    fileFilter: (_req, file, done) => {
      const ext = path.extname(file.originalname).toLowerCase();
      if (!limits.extensions.includes(ext)) {
        done(
          new UploadError(
            415,
            'unsupported_type',
            `Unsupported file type "${ext || 'none'}". Allowed: ${limits.extensions.join(', ')}.`,
          ),
        );
        return;
      }
      done(null, true);
    },
  });
  return uploader.array('files', limits.maxFiles);
}

/** Check the bytes, not only the name. */
export function fileProblem(file) {
  const bytes = readFileSync(file.path);
  if (!bytes.length) return 'File is empty.';
  const ext = path.extname(file.originalname).toLowerCase();
  const head = bytes.subarray(0, 5);
  if (ext === '.pdf' && head.toString('latin1') !== '%PDF-') {
    return 'File does not start with a PDF header.';
  }
  if (ext === '.docx' && !(head[0] === 0x50 && head[1] === 0x4b)) {
    return 'File does not look like a DOCX archive.';
  }
  if (TEXT_EXTENSIONS.has(ext)) {
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return 'File is not valid UTF-8 text.';
    }
  }
  return null;
}
