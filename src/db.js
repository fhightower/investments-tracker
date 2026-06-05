import initSqlJs from 'sql.js';

const DB_NAME = 'investment_tracker_db';
const OLD_DB_NAME = 'investment_journal_db';
const DB_STORE = 'sqlitedb';

let db = null;
let SQL = null;

async function loadFromIndexedDB(name = DB_NAME) {
  return new Promise((resolve) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(DB_STORE);
    };
    req.onsuccess = () => {
      const tx = req.result.transaction(DB_STORE, 'readonly');
      const store = tx.objectStore(DB_STORE);
      const get = store.get('db');
      get.onsuccess = () => {
        resolve(get.result || null);
      };
      get.onerror = () => resolve(null);
    };
    req.onerror = () => resolve(null);
  });
}

async function saveToIndexedDB(data) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(DB_STORE);
    };
    req.onsuccess = () => {
      const tx = req.result.transaction(DB_STORE, 'readwrite');
      const store = tx.objectStore(DB_STORE);
      store.put(data, 'db');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    };
  });
}

export async function initDB() {
  SQL = await initSqlJs({
    locateFile: () => '/sql-wasm.wasm',
  });

  // load from new store, falling back to the legacy investment_journal_db store
  let saved = await loadFromIndexedDB(DB_NAME);
  if (!saved) saved = await loadFromIndexedDB(OLD_DB_NAME);
  if (saved) {
    db = new SQL.Database(new Uint8Array(saved));
  } else {
    db = new SQL.Database();
  }

  ensureSchema();
  await persist();
  return db;
}

// Create/migrate schema on the current `db`. Safe to call on a fresh db, a
// persisted db, or a freshly-imported .db file (including legacy ones).
function ensureSchema() {
  // migrate: rename legacy journal_entries table to entries
  const tbls = db.exec("SELECT name FROM sqlite_master WHERE type='table'");
  const tableNames = tbls.length ? tbls[0].values.map((r) => r[0]) : [];
  if (tableNames.includes('journal_entries') && !tableNames.includes('entries')) {
    db.run('ALTER TABLE journal_entries RENAME TO entries');
  }

  db.run(`
    CREATE TABLE IF NOT EXISTS investments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticker TEXT NOT NULL UNIQUE,
      name TEXT,
      asset_type TEXT DEFAULT 'stock',
      status TEXT DEFAULT 'watching',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      investment_id INTEGER NOT NULL,
      content TEXT NOT NULL,
      tags TEXT DEFAULT '',
      sentiment TEXT DEFAULT 'neutral',
      created_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (investment_id) REFERENCES investments(id) ON DELETE CASCADE
    )
  `);

  // migrate: add tags column to investments if missing
  const cols = db.exec("PRAGMA table_info(investments)");
  const hasTagsCol = cols[0]?.values.some((row) => row[1] === 'tags');
  if (!hasTagsCol) {
    db.run("ALTER TABLE investments ADD COLUMN tags TEXT DEFAULT ''");
  }

  // migrate: copy entry-level tags up to their parent investments
  const invRows = db.exec("SELECT id FROM investments");
  if (invRows.length) {
    for (const [invId] of invRows[0].values) {
      const existing = db.exec("SELECT tags FROM investments WHERE id = ?", [invId]);
      const invTags = new Set((existing[0]?.values[0]?.[0] || '').split(',').map(t => t.trim()).filter(Boolean));
      const entryRows = db.exec("SELECT tags FROM entries WHERE investment_id = ? AND tags != ''", [invId]);
      if (entryRows.length) {
        for (const [entryTags] of entryRows[0].values) {
          entryTags.split(',').map(t => t.trim()).filter(Boolean).forEach(t => invTags.add(t));
        }
      }
      if (invTags.size > 0) {
        db.run("UPDATE investments SET tags = ? WHERE id = ?", [[...invTags].join(', '), invId]);
      }
    }
  }

  db.run(`CREATE INDEX IF NOT EXISTS idx_entries_investment ON entries(investment_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_entries_created ON entries(created_at)`);
}

export async function persist() {
  if (!db) return;
  const data = db.export();
  await saveToIndexedDB(data.buffer);
}

export function exportDB() {
  if (!db) return null;
  return db.export();
}

export async function importDB(buffer) {
  db = new SQL.Database(new Uint8Array(buffer));
  ensureSchema();
  await persist();
}

// --- Investment CRUD ---

export function getInvestments() {
  const stmt = db.prepare(`
    SELECT i.*, COUNT(j.id) as entry_count,
           MAX(j.created_at) as last_entry_at
    FROM investments i
    LEFT JOIN entries j ON j.investment_id = i.id
    GROUP BY i.id
    ORDER BY i.updated_at DESC
  `);
  const results = [];
  while (stmt.step()) results.push(stmt.getAsObject());
  stmt.free();
  return results;
}

export function getInvestment(id) {
  const stmt = db.prepare('SELECT * FROM investments WHERE id = ?');
  stmt.bind([id]);
  let result = null;
  if (stmt.step()) result = stmt.getAsObject();
  stmt.free();
  return result;
}

export async function addInvestment(ticker, name, assetType = 'stock', status = 'watching') {
  db.run(
    'INSERT INTO investments (ticker, name, asset_type, status) VALUES (?, ?, ?, ?)',
    [ticker.toUpperCase().trim(), name || null, assetType, status]
  );
  await persist();
  return db.exec('SELECT last_insert_rowid() as id')[0].values[0][0];
}

const INVESTMENT_COLUMNS = new Set(['ticker', 'name', 'asset_type', 'status', 'tags']);

export async function updateInvestment(id, fields) {
  const sets = [];
  const vals = [];
  for (const [k, v] of Object.entries(fields)) {
    if (!INVESTMENT_COLUMNS.has(k)) continue;
    sets.push(`${k} = ?`);
    vals.push(v);
  }
  if (sets.length === 0) return;
  sets.push("updated_at = datetime('now')");
  vals.push(id);
  db.run(`UPDATE investments SET ${sets.join(', ')} WHERE id = ?`, vals);
  await persist();
}

export async function updateInvestmentTags(id, newTagsStr) {
  const inv = getInvestment(id);
  if (!inv) return;
  const oldTags = new Set((inv.tags || '').split(',').map((t) => t.trim()).filter(Boolean));
  const newTags = new Set(newTagsStr.split(',').map((t) => t.trim()).filter(Boolean));

  const added = [...newTags].filter((t) => !oldTags.has(t));
  const removed = [...oldTags].filter((t) => !newTags.has(t));

  db.run('UPDATE investments SET tags = ? WHERE id = ?', [[...newTags].join(', '), id]);

  for (const tag of added) {
    db.run(
      "INSERT INTO entries (investment_id, content, tags, sentiment) VALUES (?, ?, '', 'neutral')",
      [id, `Added tag: ${tag}`]
    );
  }
  for (const tag of removed) {
    db.run(
      "INSERT INTO entries (investment_id, content, tags, sentiment) VALUES (?, ?, '', 'neutral')",
      [id, `Removed tag: ${tag}`]
    );
  }

  if (added.length || removed.length) {
    db.run("UPDATE investments SET updated_at = datetime('now') WHERE id = ?", [id]);
  }
  await persist();
}

export async function deleteInvestment(id) {
  db.run('DELETE FROM entries WHERE investment_id = ?', [id]);
  db.run('DELETE FROM investments WHERE id = ?', [id]);
  await persist();
}

// --- Entry CRUD ---

export function getEntries(investmentId, { search, tag, sentiment } = {}) {
  let query = 'SELECT * FROM entries WHERE investment_id = ?';
  const params = [investmentId];

  if (search) {
    query += ' AND (content LIKE ? OR tags LIKE ?)';
    params.push(`%${search}%`, `%${search}%`);
  }
  if (tag) {
    query += ' AND ("," || tags || ",") LIKE ?';
    params.push(`%,${tag},%`);
  }
  if (sentiment && sentiment !== 'all') {
    query += ' AND sentiment = ?';
    params.push(sentiment);
  }

  query += ' ORDER BY created_at DESC';

  const stmt = db.prepare(query);
  stmt.bind(params);
  const results = [];
  while (stmt.step()) results.push(stmt.getAsObject());
  stmt.free();
  return results;
}

export function getAllEntries({ search } = {}) {
  let query = `
    SELECT j.*, i.ticker, i.name as investment_name
    FROM entries j
    JOIN investments i ON i.id = j.investment_id
  `;
  const params = [];
  if (search) {
    query += ' WHERE (j.content LIKE ? OR i.ticker LIKE ? OR i.name LIKE ? OR i.tags LIKE ?)';
    params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
  }
  query += ' ORDER BY j.created_at DESC LIMIT 50';
  const stmt = db.prepare(query);
  if (params.length) stmt.bind(params);
  const results = [];
  while (stmt.step()) results.push(stmt.getAsObject());
  stmt.free();
  return results;
}

export function getInvestmentIdsWithMatchingEntries(search) {
  const stmt = db.prepare('SELECT DISTINCT investment_id FROM entries WHERE content LIKE ?');
  stmt.bind([`%${search}%`]);
  const ids = new Set();
  while (stmt.step()) ids.add(stmt.getAsObject().investment_id);
  stmt.free();
  return ids;
}

export async function addEntry(investmentId, content, tags = '', sentiment = 'neutral') {
  db.run(
    'INSERT INTO entries (investment_id, content, tags, sentiment) VALUES (?, ?, ?, ?)',
    [investmentId, content, tags, sentiment]
  );
  db.run("UPDATE investments SET updated_at = datetime('now') WHERE id = ?", [investmentId]);
  await persist();
}

export async function updateEntry(id, content, tags, sentiment) {
  db.run('UPDATE entries SET content = ?, tags = ?, sentiment = ? WHERE id = ?', [content, tags, sentiment, id]);
  await persist();
}

export async function deleteEntry(id) {
  db.run('DELETE FROM entries WHERE id = ?', [id]);
  await persist();
}

export function getAllTags() {
  const tagSet = new Set();
  const stmt = db.prepare("SELECT tags FROM investments WHERE tags != ''");
  while (stmt.step()) {
    const row = stmt.getAsObject();
    row.tags.split(',').map((t) => t.trim()).filter(Boolean).forEach((t) => tagSet.add(t));
  }
  stmt.free();
  return [...tagSet].sort();
}

