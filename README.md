# Investment Tracker

A lightweight investment tracking app. A local API server owns a SQLite database; the React UI, agents, and an MCP server all write through the same HTTP API.

## Setup

```bash
npm install
npm run dev     # starts API server (port 8787) + Vite dev server
```

Then open http://localhost:5173

To run the API alone (e.g. so agents can write while the app is closed):

```bash
npm run server
```

## Features

- **Per-investment log**: Add investments by ticker, write dated entries
- **Sentiment tracking**: Tag each entry as bullish / neutral / bearish
- **Tags**: Comma-separated tags for categorization
- **Status tracking**: Mark investments as watching / holding / sold / researching
- **Search**: Full-text search across all entries, or within a single investment
- **Filter**: Filter entries by sentiment
- **Export / restore**: Download or restore the SQLite database from the UI
- **Agent-writable**: Any agent can write via the REST API or the bundled MCP server

## Architecture

```
React app (browser) ──fetch──▶ ┌──────────────┐
MCP server (stdio)  ──HTTP───▶ │  API server  │──▶ investment-journal.db
curl / any agent    ──HTTP───▶ │  :8787       │     (better-sqlite3, WAL)
                               └──────────────┘
```

- `server/` — Express + better-sqlite3 API server, sole owner of the database.
  Binds to 127.0.0.1 only. `DB_PATH` and `PORT` env vars override defaults.
- `src/` — React UI (Vite). All data access goes through `/api` (proxied to 8787 in dev).
- `mcp/` — MCP server exposing typed tools over stdio; each tool calls the REST API.

Legacy note: earlier versions stored data in the browser (sql.js + IndexedDB). On first
load the app automatically migrates that data to the server if the server DB is empty.

## REST API

| Method & path | Purpose |
|---|---|
| `GET /api/investments` | List investments (with entry counts) |
| `POST /api/investments` | Create `{ticker, name?, asset_type?, status?}` |
| `GET/PATCH/DELETE /api/investments/:id` | Read / update / delete one |
| `GET /api/investments/:id/entries` | List entries (`?search=&tag=&sentiment=`) |
| `POST /api/investments/:id/entries` | Add entry `{content, tags?, sentiment?}` |
| `PATCH/DELETE /api/entries/:id` | Update / delete an entry |
| `GET /api/entries?search=` | Search all entries |
| `GET /api/tags` | All tags |
| `GET /api/export` | Download the SQLite database |
| `POST /api/import` | Replace database (raw SQLite bytes) |
| `GET /api/status` | Health check + investment count |

Example:

```bash
curl -X POST http://127.0.0.1:8787/api/investments/1/entries \
  -H 'Content-Type: application/json' \
  -d '{"content": "Earnings beat expectations", "sentiment": "bullish"}'
```

## MCP server

`mcp/server.js` exposes tools for AI agents: `add_entry` (auto-creates unknown
tickers), `add_investment`, `update_investment`, `list_investments`, `get_entries`,
`search`. Registered in `.mcp.json` for Claude Code. The API server must be running.

## Data Model

**investments**: id, ticker, name, asset_type, status, tags, created_at, updated_at
**entries**: id, investment_id, content, tags, sentiment, created_at

## Tests

```bash
npm test
```

## Stack

- React + Vite
- Express + better-sqlite3 (Node API server)
- @modelcontextprotocol/sdk (MCP server)
- No external UI libraries — minimal custom CSS
