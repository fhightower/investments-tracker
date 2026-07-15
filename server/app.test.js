import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import Database from 'better-sqlite3';
import { initDB, getDB } from './db.js';
import { createApp } from './app.js';

let app;
let tmpDir;
let dbPath;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'invtracker-test-'));
  dbPath = path.join(tmpDir, 'test.db');
  initDB(dbPath);
  app = createApp();
});

afterEach(() => {
  getDB()?.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function addInvestment(fields = {}) {
  const res = await request(app)
    .post('/api/investments')
    .send({ ticker: 'AAPL', ...fields });
  return res;
}

describe('investments', () => {
  it('creates an investment with defaults and uppercases ticker', async () => {
    const res = await addInvestment({ ticker: 'aapl ' });
    expect(res.status).toBe(201);
    expect(res.body.ticker).toBe('AAPL');
    expect(res.body.asset_type).toBe('stock');
    expect(res.body.status).toBe('watching');
  });

  it('rejects missing ticker', async () => {
    const res = await request(app).post('/api/investments').send({ name: 'Apple' });
    expect(res.status).toBe(400);
  });

  it('rejects duplicate ticker with 409', async () => {
    await addInvestment();
    const res = await addInvestment();
    expect(res.status).toBe(409);
  });

  it('rejects invalid status and asset_type', async () => {
    expect((await addInvestment({ status: 'mooning' })).status).toBe(400);
    expect((await addInvestment({ asset_type: 'nft' })).status).toBe(400);
  });

  it('lists investments with entry_count and last_entry_at', async () => {
    const { body: inv } = await addInvestment();
    await request(app).post(`/api/investments/${inv.id}/entries`).send({ content: 'note 1' });
    await request(app).post(`/api/investments/${inv.id}/entries`).send({ content: 'note 2' });

    const res = await request(app).get('/api/investments');
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].entry_count).toBe(2);
    expect(res.body[0].last_entry_at).toBeTruthy();
  });

  it('updates fields via PATCH and ignores unknown columns', async () => {
    const { body: inv } = await addInvestment();
    const res = await request(app)
      .patch(`/api/investments/${inv.id}`)
      .send({ status: 'holding', name: 'Apple Inc', evil_column: 'x' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('holding');
    expect(res.body.name).toBe('Apple Inc');
    expect(res.body.evil_column).toBeUndefined();
  });

  it('logs tag additions and removals as entries when tags PATCHed', async () => {
    const { body: inv } = await addInvestment();
    await request(app).patch(`/api/investments/${inv.id}`).send({ tags: 'tech, growth' });
    let entries = (await request(app).get(`/api/investments/${inv.id}/entries`)).body;
    const contents = entries.map((e) => e.content).sort();
    expect(contents).toEqual(['Added tag: growth', 'Added tag: tech']);

    await request(app).patch(`/api/investments/${inv.id}`).send({ tags: 'tech' });
    entries = (await request(app).get(`/api/investments/${inv.id}/entries`)).body;
    expect(entries.map((e) => e.content)).toContain('Removed tag: growth');
  });

  it('deletes an investment and its entries', async () => {
    const { body: inv } = await addInvestment();
    await request(app).post(`/api/investments/${inv.id}/entries`).send({ content: 'bye' });
    const res = await request(app).delete(`/api/investments/${inv.id}`);
    expect(res.status).toBe(204);
    expect((await request(app).get(`/api/investments/${inv.id}`)).status).toBe(404);
    expect((await request(app).get('/api/entries')).body).toHaveLength(0);
  });

  it('404s on unknown investment', async () => {
    expect((await request(app).get('/api/investments/999')).status).toBe(404);
    expect((await request(app).patch('/api/investments/999').send({ status: 'sold' })).status).toBe(404);
    expect((await request(app).delete('/api/investments/999')).status).toBe(404);
  });
});

describe('entries', () => {
  let inv;
  beforeEach(async () => {
    inv = (await addInvestment()).body;
  });

  it('creates an entry with defaults', async () => {
    const res = await request(app)
      .post(`/api/investments/${inv.id}/entries`)
      .send({ content: 'Strong earnings' });
    expect(res.status).toBe(201);
    expect(res.body.sentiment).toBe('neutral');
    expect(res.body.investment_id).toBe(inv.id);
  });

  it('rejects empty content and bad sentiment', async () => {
    const empty = await request(app).post(`/api/investments/${inv.id}/entries`).send({ content: '  ' });
    expect(empty.status).toBe(400);
    const bad = await request(app)
      .post(`/api/investments/${inv.id}/entries`)
      .send({ content: 'x', sentiment: 'euphoric' });
    expect(bad.status).toBe(400);
  });

  it('bumps investment updated_at when entry added', async () => {
    const before = (await request(app).get(`/api/investments/${inv.id}`)).body.updated_at;
    getDB().prepare("UPDATE investments SET updated_at = '2020-01-01 00:00:00' WHERE id = ?").run(inv.id);
    await request(app).post(`/api/investments/${inv.id}/entries`).send({ content: 'bump' });
    const after = (await request(app).get(`/api/investments/${inv.id}`)).body.updated_at;
    expect(after >= before).toBe(true);
  });

  it('filters entries by sentiment and search', async () => {
    await request(app).post(`/api/investments/${inv.id}/entries`).send({ content: 'earnings beat', sentiment: 'bullish' });
    await request(app).post(`/api/investments/${inv.id}/entries`).send({ content: 'supply concerns', sentiment: 'bearish' });

    const bullish = (await request(app).get(`/api/investments/${inv.id}/entries?sentiment=bullish`)).body;
    expect(bullish).toHaveLength(1);
    expect(bullish[0].content).toBe('earnings beat');

    const searched = (await request(app).get(`/api/investments/${inv.id}/entries?search=supply`)).body;
    expect(searched).toHaveLength(1);
    expect(searched[0].sentiment).toBe('bearish');
  });

  it('updates and deletes entries, supports partial PATCH', async () => {
    const { body: entry } = await request(app)
      .post(`/api/investments/${inv.id}/entries`)
      .send({ content: 'original', sentiment: 'bullish' });

    const patched = await request(app).patch(`/api/entries/${entry.id}`).send({ content: 'edited' });
    expect(patched.body.content).toBe('edited');
    expect(patched.body.sentiment).toBe('bullish');

    expect((await request(app).delete(`/api/entries/${entry.id}`)).status).toBe(204);
    expect((await request(app).patch(`/api/entries/${entry.id}`).send({ content: 'x' })).status).toBe(404);
  });

  it('searches across all entries with ticker info', async () => {
    await request(app).post(`/api/investments/${inv.id}/entries`).send({ content: 'global note' });
    const res = await request(app).get('/api/entries?search=global');
    expect(res.body).toHaveLength(1);
    expect(res.body[0].ticker).toBe('AAPL');
  });

  it('returns investment ids with matching entries', async () => {
    await request(app).post(`/api/investments/${inv.id}/entries`).send({ content: 'needle here' });
    const res = await request(app).get('/api/entries/matching-investments?search=needle');
    expect(res.body).toEqual([inv.id]);
  });
});

describe('tags endpoint', () => {
  it('aggregates sorted unique tags from investments', async () => {
    const { body: inv } = await addInvestment();
    await request(app).patch(`/api/investments/${inv.id}`).send({ tags: 'tech, growth' });
    const { body: inv2 } = await addInvestment({ ticker: 'MSFT' });
    await request(app).patch(`/api/investments/${inv2.id}`).send({ tags: 'tech, cloud' });

    const res = await request(app).get('/api/tags');
    expect(res.body).toEqual(['cloud', 'growth', 'tech']);
  });
});

describe('import/export', () => {
  it('round-trips export → import', async () => {
    const { body: inv } = await addInvestment();
    await request(app).post(`/api/investments/${inv.id}/entries`).send({ content: 'keep me' });

    const exported = await request(app).get('/api/export').buffer().parse((res, cb) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(exported.status).toBe(200);

    // wipe, then restore from export
    await request(app).delete(`/api/investments/${inv.id}`);
    expect((await request(app).get('/api/investments')).body).toHaveLength(0);

    const imported = await request(app)
      .post('/api/import')
      .set('Content-Type', 'application/octet-stream')
      .send(exported.body);
    expect(imported.status).toBe(200);
    expect(imported.body.investments).toBe(1);

    const after = (await request(app).get('/api/investments')).body;
    expect(after).toHaveLength(1);
    expect(after[0].ticker).toBe('AAPL');
  });

  it('rejects garbage import without destroying current data', async () => {
    await addInvestment();
    const res = await request(app)
      .post('/api/import')
      .set('Content-Type', 'application/octet-stream')
      .send(Buffer.from('not a sqlite file'));
    expect(res.status).toBe(400);
    expect((await request(app).get('/api/investments')).body).toHaveLength(1);
  });

  it('migrates a legacy sql.js db with journal_entries table', async () => {
    // simulate old sql.js schema: journal_entries + no tags column on investments
    const legacyPath = path.join(tmpDir, 'legacy.db');
    const legacy = new Database(legacyPath);
    legacy.exec(`
      CREATE TABLE investments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ticker TEXT NOT NULL UNIQUE,
        name TEXT,
        asset_type TEXT DEFAULT 'stock',
        status TEXT DEFAULT 'watching',
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
      );
      CREATE TABLE journal_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        investment_id INTEGER NOT NULL,
        content TEXT NOT NULL,
        tags TEXT DEFAULT '',
        sentiment TEXT DEFAULT 'neutral',
        created_at TEXT DEFAULT (datetime('now'))
      );
      INSERT INTO investments (ticker) VALUES ('TSLA');
      INSERT INTO journal_entries (investment_id, content, tags) VALUES (1, 'legacy note', 'ev, legacy');
    `);
    const buffer = legacy.serialize();
    legacy.close();

    const res = await request(app)
      .post('/api/import')
      .set('Content-Type', 'application/octet-stream')
      .send(buffer);
    expect(res.status).toBe(200);

    const invs = (await request(app).get('/api/investments')).body;
    expect(invs).toHaveLength(1);
    expect(invs[0].ticker).toBe('TSLA');
    // entry tags migrated up to investment
    expect(invs[0].tags).toContain('ev');

    const entries = (await request(app).get(`/api/investments/${invs[0].id}/entries`)).body;
    expect(entries).toHaveLength(1);
    expect(entries[0].content).toBe('legacy note');
  });
});

describe('status', () => {
  it('reports ok with investment count', async () => {
    await addInvestment();
    const res = await request(app).get('/api/status');
    expect(res.body).toEqual({ ok: true, investments: 1 });
  });
});
