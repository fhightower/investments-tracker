#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const API_BASE = process.env.INVESTMENT_TRACKER_API || 'http://127.0.0.1:8787';

const SENTIMENTS = ['bullish', 'neutral', 'bearish'];
const STATUSES = ['watching', 'holding', 'sold', 'researching'];
const ASSET_TYPES = ['stock', 'etf', 'crypto', 'bond', 'fund', 'reit', 'other'];

async function api(method, path, body) {
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    throw new Error(
      `Cannot reach investment tracker API at ${API_BASE} (${err.message}). ` +
      'Start it with `npm run server` in the investment-tracker repo.'
    );
  }
  if (res.status === 204) return null;
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || `API error ${res.status}`);
  return json;
}

async function findInvestmentByTicker(ticker) {
  const investments = await api('GET', '/api/investments');
  return investments.find((i) => i.ticker === ticker.toUpperCase().trim()) || null;
}

function ok(data) {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

const server = new McpServer({ name: 'investment-tracker', version: '1.0.0' });

server.registerTool('add_entry', {
  title: 'Add entry',
  description:
    'Add a dated note/entry to an investment by ticker. Creates the investment automatically if the ticker is not tracked yet.',
  inputSchema: {
    ticker: z.string().describe('Ticker symbol, e.g. AAPL'),
    content: z.string().describe('The entry text: observation, thesis, news, etc.'),
    tags: z.string().optional().describe('Comma-separated tags, e.g. "earnings, ai"'),
    sentiment: z.enum(SENTIMENTS).optional().describe('Sentiment of this entry (default neutral)'),
  },
}, async ({ ticker, content, tags = '', sentiment = 'neutral' }) => {
  let inv = await findInvestmentByTicker(ticker);
  let created = false;
  if (!inv) {
    inv = await api('POST', '/api/investments', { ticker });
    created = true;
  }
  const entry = await api('POST', `/api/investments/${inv.id}/entries`, { content, tags, sentiment });
  return ok({ investment_created: created, ticker: inv.ticker, entry });
});

server.registerTool('add_investment', {
  title: 'Add investment',
  description: 'Start tracking a new investment by ticker.',
  inputSchema: {
    ticker: z.string().describe('Ticker symbol, e.g. AAPL'),
    name: z.string().optional().describe('Company/asset name'),
    asset_type: z.enum(ASSET_TYPES).optional().describe('Asset type (default stock)'),
    status: z.enum(STATUSES).optional().describe('Tracking status (default watching)'),
  },
}, async ({ ticker, name, asset_type = 'stock', status = 'watching' }) => {
  const inv = await api('POST', '/api/investments', { ticker, name, asset_type, status });
  return ok(inv);
});

server.registerTool('update_investment', {
  title: 'Update investment',
  description:
    'Update an investment by ticker: name, status, asset type, or tags. Tag changes are logged as entries.',
  inputSchema: {
    ticker: z.string().describe('Ticker of the investment to update'),
    name: z.string().optional(),
    status: z.enum(STATUSES).optional(),
    asset_type: z.enum(ASSET_TYPES).optional(),
    tags: z.string().optional().describe('Full replacement comma-separated tag list'),
  },
}, async ({ ticker, ...fields }) => {
  const inv = await findInvestmentByTicker(ticker);
  if (!inv) throw new Error(`No investment with ticker ${ticker.toUpperCase().trim()}`);
  const updated = await api('PATCH', `/api/investments/${inv.id}`, fields);
  return ok(updated);
});

server.registerTool('list_investments', {
  title: 'List investments',
  description:
    'List all tracked investments with status, tags, entry counts, and last entry date.',
  inputSchema: {},
}, async () => {
  return ok(await api('GET', '/api/investments'));
});

server.registerTool('get_entries', {
  title: 'Get entries',
  description: 'Get entries for one investment by ticker, optionally filtered.',
  inputSchema: {
    ticker: z.string().describe('Ticker symbol'),
    search: z.string().optional().describe('Text to search within entries'),
    sentiment: z.enum(SENTIMENTS).optional().describe('Only entries with this sentiment'),
  },
}, async ({ ticker, search, sentiment }) => {
  const inv = await findInvestmentByTicker(ticker);
  if (!inv) throw new Error(`No investment with ticker ${ticker.toUpperCase().trim()}`);
  const params = new URLSearchParams();
  if (search) params.set('search', search);
  if (sentiment) params.set('sentiment', sentiment);
  const qs = params.toString();
  const entries = await api('GET', `/api/investments/${inv.id}/entries${qs ? `?${qs}` : ''}`);
  return ok({ ticker: inv.ticker, status: inv.status, tags: inv.tags, entries });
});

server.registerTool('search', {
  title: 'Search entries',
  description: 'Full-text search across all entries in all investments (most recent 50 matches).',
  inputSchema: {
    query: z.string().describe('Text to search for'),
  },
}, async ({ query }) => {
  return ok(await api('GET', `/api/entries?search=${encodeURIComponent(query)}`));
});

const transport = new StdioServerTransport();
await server.connect(transport);
