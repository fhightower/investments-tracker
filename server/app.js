import express from 'express';
import * as store from './db.js';

const SENTIMENTS = new Set(['bullish', 'neutral', 'bearish']);
const STATUSES = new Set(['watching', 'holding', 'sold', 'researching']);
const ASSET_TYPES = new Set(['stock', 'etf', 'crypto', 'bond', 'fund', 'reit', 'other']);

export function createApp() {
  const app = express();
  app.use(express.json());

  // --- Investments ---

  app.get('/api/investments', (req, res) => {
    res.json(store.getInvestments());
  });

  app.post('/api/investments', (req, res) => {
    const { ticker, name, asset_type = 'stock', status = 'watching' } = req.body || {};
    if (!ticker || !ticker.trim()) {
      return res.status(400).json({ error: 'ticker is required' });
    }
    if (!ASSET_TYPES.has(asset_type)) {
      return res.status(400).json({ error: `asset_type must be one of: ${[...ASSET_TYPES].join(', ')}` });
    }
    if (!STATUSES.has(status)) {
      return res.status(400).json({ error: `status must be one of: ${[...STATUSES].join(', ')}` });
    }
    try {
      const id = store.addInvestment(ticker, name, asset_type, status);
      res.status(201).json(store.getInvestment(id));
    } catch (err) {
      if (err.message?.includes('UNIQUE')) {
        return res.status(409).json({ error: `Ticker ${ticker.toUpperCase().trim()} already exists` });
      }
      throw err;
    }
  });

  app.get('/api/investments/:id', (req, res) => {
    const inv = store.getInvestment(Number(req.params.id));
    if (!inv) return res.status(404).json({ error: 'Investment not found' });
    res.json(inv);
  });

  app.patch('/api/investments/:id', (req, res) => {
    const id = Number(req.params.id);
    const inv = store.getInvestment(id);
    if (!inv) return res.status(404).json({ error: 'Investment not found' });

    const fields = req.body || {};
    if (fields.status !== undefined && !STATUSES.has(fields.status)) {
      return res.status(400).json({ error: `status must be one of: ${[...STATUSES].join(', ')}` });
    }
    if (fields.asset_type !== undefined && !ASSET_TYPES.has(fields.asset_type)) {
      return res.status(400).json({ error: `asset_type must be one of: ${[...ASSET_TYPES].join(', ')}` });
    }

    // tags go through updateInvestmentTags so add/remove entries get logged
    if (fields.tags !== undefined) {
      store.updateInvestmentTags(id, fields.tags);
    }
    const rest = { ...fields };
    delete rest.tags;
    if (Object.keys(rest).length > 0) {
      try {
        store.updateInvestment(id, rest);
      } catch (err) {
        if (err.message?.includes('UNIQUE')) {
          return res.status(409).json({ error: 'Ticker already exists' });
        }
        throw err;
      }
    }
    res.json(store.getInvestment(id));
  });

  app.delete('/api/investments/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!store.getInvestment(id)) return res.status(404).json({ error: 'Investment not found' });
    store.deleteInvestment(id);
    res.status(204).end();
  });

  // --- Entries ---

  app.get('/api/investments/:id/entries', (req, res) => {
    const id = Number(req.params.id);
    if (!store.getInvestment(id)) return res.status(404).json({ error: 'Investment not found' });
    const { search, tag, sentiment } = req.query;
    res.json(store.getEntries(id, { search, tag, sentiment }));
  });

  app.post('/api/investments/:id/entries', (req, res) => {
    const id = Number(req.params.id);
    if (!store.getInvestment(id)) return res.status(404).json({ error: 'Investment not found' });
    const { content, tags = '', sentiment = 'neutral' } = req.body || {};
    if (!content || !content.trim()) {
      return res.status(400).json({ error: 'content is required' });
    }
    if (!SENTIMENTS.has(sentiment)) {
      return res.status(400).json({ error: `sentiment must be one of: ${[...SENTIMENTS].join(', ')}` });
    }
    const entryId = store.addEntry(id, content, tags, sentiment);
    res.status(201).json(store.getEntry(entryId));
  });

  app.get('/api/entries', (req, res) => {
    res.json(store.getAllEntries({ search: req.query.search }));
  });

  app.get('/api/entries/matching-investments', (req, res) => {
    const { search } = req.query;
    if (!search) return res.json([]);
    res.json(store.getInvestmentIdsWithMatchingEntries(search));
  });

  app.patch('/api/entries/:id', (req, res) => {
    const id = Number(req.params.id);
    const entry = store.getEntry(id);
    if (!entry) return res.status(404).json({ error: 'Entry not found' });
    const {
      content = entry.content,
      tags = entry.tags,
      sentiment = entry.sentiment,
    } = req.body || {};
    if (!SENTIMENTS.has(sentiment)) {
      return res.status(400).json({ error: `sentiment must be one of: ${[...SENTIMENTS].join(', ')}` });
    }
    store.updateEntry(id, content, tags, sentiment);
    res.json(store.getEntry(id));
  });

  app.delete('/api/entries/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!store.getEntry(id)) return res.status(404).json({ error: 'Entry not found' });
    store.deleteEntry(id);
    res.status(204).end();
  });

  // --- Misc ---

  app.get('/api/tags', (req, res) => {
    res.json(store.getAllTags());
  });

  app.get('/api/export', (req, res) => {
    res.setHeader('Content-Type', 'application/x-sqlite3');
    res.setHeader('Content-Disposition', 'attachment; filename="investments.db"');
    res.send(store.exportDB());
  });

  app.get('/api/status', (req, res) => {
    res.json({ ok: true, investments: store.countInvestments() });
  });

  app.post('/api/import', express.raw({ type: '*/*', limit: '100mb' }), (req, res) => {
    if (!req.body || req.body.length === 0) {
      return res.status(400).json({ error: 'Request body must be a SQLite database file' });
    }
    try {
      store.importDB(req.body);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
    res.json({ ok: true, investments: store.countInvestments() });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  });

  return app;
}
