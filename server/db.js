import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_DB_PATH = path.join(__dirname, '..', 'investment-journal.db');

let db = null;
let currentPath = null;

export function initDB(dbPath = DEFAULT_DB_PATH) {
  if (db) db.close();
  currentPath = dbPath;
  db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  ensureSchema();
  return db;
}

export function getDB() {
  return db;
}

// Create/migrate schema. Safe on a fresh db, an existing db, or an
// imported .db file (including legacy ones from the sql.js app).
function ensureSchema() {
  const tableNames = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table'")
    .all()
    .map((r) => r.name);
  if (tableNames.includes('journal_entries') && !tableNames.includes('entries')) {
    db.exec('ALTER TABLE journal_entries RENAME TO entries');
  }

  db.exec(`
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

  db.exec(`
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

  const hasTagsCol = db
    .prepare('PRAGMA table_info(investments)')
    .all()
    .some((col) => col.name === 'tags');
  if (!hasTagsCol) {
    db.exec("ALTER TABLE investments ADD COLUMN tags TEXT DEFAULT ''");
  }

  // migrate: copy entry-level tags up to their parent investments
  const invIds = db.prepare('SELECT id FROM investments').all();
  for (const { id: invId } of invIds) {
    const existing = db.prepare('SELECT tags FROM investments WHERE id = ?').get(invId);
    const invTags = new Set(
      (existing?.tags || '').split(',').map((t) => t.trim()).filter(Boolean)
    );
    const entryRows = db
      .prepare("SELECT tags FROM entries WHERE investment_id = ? AND tags != ''")
      .all(invId);
    for (const { tags } of entryRows) {
      tags.split(',').map((t) => t.trim()).filter(Boolean).forEach((t) => invTags.add(t));
    }
    if (invTags.size > 0) {
      db.prepare('UPDATE investments SET tags = ? WHERE id = ?').run([...invTags].join(', '), invId);
    }
  }

  db.exec('CREATE INDEX IF NOT EXISTS idx_entries_investment ON entries(investment_id)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_entries_created ON entries(created_at)');
}

// Replace the current database with an imported sqlite image (raw bytes).
// Writes to a temp file, validates it opens, then adopts it.
export function importDB(buffer) {
  const dbPath = currentPath;
  const tmpPath = `${dbPath}.import-tmp`;
  fs.writeFileSync(tmpPath, buffer);
  let candidate;
  try {
    candidate = new Database(tmpPath);
    candidate.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
    candidate.close();
  } catch (err) {
    if (candidate) try { candidate.close(); } catch { /* already closed */ }
    fs.unlinkSync(tmpPath);
    throw new Error(`Invalid SQLite database: ${err.message}`);
  }
  db.close();
  db = null;
  // remove WAL sidecar files so they don't shadow the new image
  for (const suffix of ['-wal', '-shm']) {
    try { fs.unlinkSync(dbPath + suffix); } catch { /* may not exist */ }
  }
  fs.renameSync(tmpPath, dbPath);
  initDB(dbPath);
}

// --- Investment CRUD ---

export function getInvestments() {
  return db.prepare(`
    SELECT i.*, COUNT(j.id) as entry_count,
           MAX(j.created_at) as last_entry_at
    FROM investments i
    LEFT JOIN entries j ON j.investment_id = i.id
    GROUP BY i.id
    ORDER BY i.updated_at DESC
  `).all();
}

export function getInvestment(id) {
  return db.prepare('SELECT * FROM investments WHERE id = ?').get(id) || null;
}

export function getInvestmentByTicker(ticker) {
  return db.prepare('SELECT * FROM investments WHERE ticker = ?').get(ticker.toUpperCase().trim()) || null;
}

export function addInvestment(ticker, name, assetType = 'stock', status = 'watching') {
  const result = db.prepare(
    'INSERT INTO investments (ticker, name, asset_type, status) VALUES (?, ?, ?, ?)'
  ).run(ticker.toUpperCase().trim(), name || null, assetType, status);
  return Number(result.lastInsertRowid);
}

const INVESTMENT_COLUMNS = new Set(['ticker', 'name', 'asset_type', 'status', 'tags']);

export function updateInvestment(id, fields) {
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
  db.prepare(`UPDATE investments SET ${sets.join(', ')} WHERE id = ?`).run(vals);
}

export function updateInvestmentTags(id, newTagsStr) {
  const inv = getInvestment(id);
  if (!inv) return;
  const oldTags = new Set((inv.tags || '').split(',').map((t) => t.trim()).filter(Boolean));
  const newTags = new Set(newTagsStr.split(',').map((t) => t.trim()).filter(Boolean));

  const added = [...newTags].filter((t) => !oldTags.has(t));
  const removed = [...oldTags].filter((t) => !newTags.has(t));

  const applyTagUpdate = db.transaction(() => {
    db.prepare('UPDATE investments SET tags = ? WHERE id = ?').run([...newTags].join(', '), id);
    const insertEntry = db.prepare(
      "INSERT INTO entries (investment_id, content, tags, sentiment) VALUES (?, ?, '', 'neutral')"
    );
    for (const tag of added) insertEntry.run(id, `Added tag: ${tag}`);
    for (const tag of removed) insertEntry.run(id, `Removed tag: ${tag}`);
    if (added.length || removed.length) {
      db.prepare("UPDATE investments SET updated_at = datetime('now') WHERE id = ?").run(id);
    }
  });
  applyTagUpdate();
}

export function deleteInvestment(id) {
  const remove = db.transaction(() => {
    db.prepare('DELETE FROM entries WHERE investment_id = ?').run(id);
    db.prepare('DELETE FROM investments WHERE id = ?').run(id);
  });
  remove();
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
  return db.prepare(query).all(params);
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
  return db.prepare(query).all(params);
}

export function getInvestmentIdsWithMatchingEntries(search) {
  const rows = db
    .prepare('SELECT DISTINCT investment_id FROM entries WHERE content LIKE ?')
    .all(`%${search}%`);
  return rows.map((r) => r.investment_id);
}

export function addEntry(investmentId, content, tags = '', sentiment = 'neutral') {
  const insert = db.transaction(() => {
    const result = db.prepare(
      'INSERT INTO entries (investment_id, content, tags, sentiment) VALUES (?, ?, ?, ?)'
    ).run(investmentId, content, tags, sentiment);
    db.prepare("UPDATE investments SET updated_at = datetime('now') WHERE id = ?").run(investmentId);
    return Number(result.lastInsertRowid);
  });
  return insert();
}

export function getEntry(id) {
  return db.prepare('SELECT * FROM entries WHERE id = ?').get(id) || null;
}

export function updateEntry(id, content, tags, sentiment) {
  db.prepare('UPDATE entries SET content = ?, tags = ?, sentiment = ? WHERE id = ?')
    .run(content, tags, sentiment, id);
}

export function deleteEntry(id) {
  db.prepare('DELETE FROM entries WHERE id = ?').run(id);
}

export function getAllTags() {
  const tagSet = new Set();
  const rows = db.prepare("SELECT tags FROM investments WHERE tags != ''").all();
  for (const row of rows) {
    row.tags.split(',').map((t) => t.trim()).filter(Boolean).forEach((t) => tagSet.add(t));
  }
  return [...tagSet].sort();
}

export function exportDB() {
  return db.serialize();
}

export function countInvestments() {
  return db.prepare('SELECT COUNT(*) as n FROM investments').get().n;
}
