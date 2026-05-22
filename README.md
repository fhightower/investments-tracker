# Investment Journal

A lightweight investment journaling app backed by SQLite (sql.js) with persistence to IndexedDB.

## Setup

```bash
npm install
npm run dev
```

Then open http://localhost:5173

## Features

- **Per-investment journal**: Add investments by ticker, write dated journal entries
- **Sentiment tracking**: Tag each entry as bullish / neutral / bearish
- **Tags**: Comma-separated tags on each entry for categorization
- **Status tracking**: Mark investments as watching / holding / sold / researching
- **Search**: Full-text search across all entries, or within a single investment
- **Filter**: Filter entries by sentiment
- **Export**: Download your full journal as Markdown or JSON
- **Persistent**: SQLite database persisted to IndexedDB (survives page reloads)
- **Zero backend**: Everything runs in the browser

## Stack

- React + Vite
- sql.js (SQLite compiled to WASM)
- IndexedDB for persistence
- No external UI libraries — minimal custom CSS

## Data Model

**investments**: id, ticker, name, asset_type, status, created_at, updated_at
**journal_entries**: id, investment_id, content, tags, sentiment, created_at
