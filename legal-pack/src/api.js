// Thin API client. The bearer token is optional locally and stored only in this
// browser when the server has LEGAL_PACK_TOKEN set.

const TOKEN_KEY = 'legal-pack-token';

export function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* storage can be blocked; the app still works */
  }
}

async function request(path, options = {}) {
  const token = getToken();
  const headers = { ...(typeof options.body === 'string' ? { 'content-type': 'application/json' } : {}), ...(options.headers || {}) };
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await fetch(path, { ...options, headers });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = payload?.error?.message || `Request failed (${response.status})`;
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  return payload;
}

export const api = {
  health: () => request('/api/health'),
  corpus: (slug) => request(`/api/corpus${slug ? `?corpus=${encodeURIComponent(slug)}` : ''}`),
  ask: (question, k = 8, corpus) =>
    request('/api/ask', { method: 'POST', body: JSON.stringify({ question, k, ...(corpus ? { corpus } : {}) }) }),
  search: (query, k = 6) =>
    request('/api/search', { method: 'POST', body: JSON.stringify({ query, k }) }),
  chunk: (id) => request(`/api/chunks/${encodeURIComponent(id)}`),
  document: (id) => request(`/api/documents/${encodeURIComponent(id)}`),
  addAnnotation: (chunkId, body) =>
    request('/api/annotations', { method: 'POST', body: JSON.stringify({ chunkId, body }) }),
  uploadDocuments: (files, { slug, name } = {}) => {
    const body = new FormData();
    if (slug) body.append('slug', slug);
    if (name) body.append('name', name);
    for (const file of files) body.append('files', file);
    return request('/api/documents', { method: 'POST', body });
  },
  job: (id) => request(`/api/jobs/${encodeURIComponent(id)}`),
};
