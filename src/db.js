// API client for the investment tracker server (server/).
// The server owns the SQLite database; this module is fetch wrappers
// plus a one-shot migration of legacy in-browser (IndexedDB) data.

const DB_NAME = 'investment_tracker_db';
const OLD_DB_NAME = 'investment_journal_db';
const DB_STORE = 'sqlitedb';

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `API error ${res.status}`);
  return json;
}

// --- Legacy IndexedDB migration ---

async function loadFromIndexedDB(name) {
  return new Promise((resolve) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(DB_STORE);
    };
    req.onsuccess = () => {
      try {
        const tx = req.result.transaction(DB_STORE, 'readonly');
        const get = tx.objectStore(DB_STORE).get('db');
        get.onsuccess = () => resolve(get.result || null);
        get.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    };
    req.onerror = () => resolve(null);
  });
}

async function migrateLegacyDataIfNeeded() {
  const status = await api('GET', '/api/status');
  if (status.investments > 0) return;
  let saved = await loadFromIndexedDB(DB_NAME);
  if (!saved) saved = await loadFromIndexedDB(OLD_DB_NAME);
  if (!saved) return;
  const res = await fetch('/api/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: saved,
  });
  if (res.ok) {
    console.log('Migrated legacy in-browser database to the server.');
  } else {
    console.warn('Legacy database migration failed:', (await res.json()).error);
  }
}

export async function initDB() {
  await migrateLegacyDataIfNeeded();
}

// --- Investments ---

export function getInvestments() {
  return api('GET', '/api/investments');
}

export async function getInvestment(id) {
  try {
    return await api('GET', `/api/investments/${id}`);
  } catch {
    return null;
  }
}

export async function addInvestment(ticker, name, assetType = 'stock', status = 'watching') {
  const inv = await api('POST', '/api/investments', {
    ticker, name: name || null, asset_type: assetType, status,
  });
  return inv.id;
}

export function updateInvestment(id, fields) {
  return api('PATCH', `/api/investments/${id}`, fields);
}

export function updateInvestmentTags(id, newTagsStr) {
  return api('PATCH', `/api/investments/${id}`, { tags: newTagsStr });
}

export function deleteInvestment(id) {
  return api('DELETE', `/api/investments/${id}`);
}

// --- Entries ---

export function getEntries(investmentId, { search, tag, sentiment } = {}) {
  const params = new URLSearchParams();
  if (search) params.set('search', search);
  if (tag) params.set('tag', tag);
  if (sentiment && sentiment !== 'all') params.set('sentiment', sentiment);
  const qs = params.toString();
  return api('GET', `/api/investments/${investmentId}/entries${qs ? `?${qs}` : ''}`);
}

export function getAllEntries({ search } = {}) {
  const qs = search ? `?search=${encodeURIComponent(search)}` : '';
  return api('GET', `/api/entries${qs}`);
}

export async function getInvestmentIdsWithMatchingEntries(search) {
  const ids = await api('GET', `/api/entries/matching-investments?search=${encodeURIComponent(search)}`);
  return new Set(ids);
}

export function addEntry(investmentId, content, tags = '', sentiment = 'neutral') {
  return api('POST', `/api/investments/${investmentId}/entries`, { content, tags, sentiment });
}

export function updateEntry(id, content, tags, sentiment) {
  return api('PATCH', `/api/entries/${id}`, { content, tags, sentiment });
}

export function deleteEntry(id) {
  return api('DELETE', `/api/entries/${id}`);
}

export function getAllTags() {
  return api('GET', '/api/tags');
}

// --- Backup / restore ---

export async function exportDB() {
  const res = await fetch('/api/export');
  if (!res.ok) return null;
  return res.arrayBuffer();
}

export async function importDB(buffer) {
  const res = await fetch('/api/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: buffer,
  });
  if (!res.ok) {
    const json = await res.json().catch(() => ({}));
    throw new Error(json.error || 'Import failed');
  }
}
