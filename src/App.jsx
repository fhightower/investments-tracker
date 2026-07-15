import { useState, useEffect, useCallback, useRef } from 'react';
import {
  initDB, getInvestments, getInvestment, addInvestment, updateInvestment,
  deleteInvestment, getEntries, addEntry, deleteEntry, getInvestmentIdsWithMatchingEntries,
  exportDB, importDB, getAllTags, updateEntry, updateInvestmentTags,
} from './db.js';

const SENTIMENTS = ['bullish', 'neutral', 'bearish'];
const STATUSES = ['watching', 'holding', 'sold', 'researching'];
const ASSET_TYPES = ['stock', 'etf', 'crypto', 'bond', 'fund', 'reit', 'other'];

function parseDate(d) {
  if (!d) return null;
  return new Date(d.includes('T') ? d : d.replace(' ', 'T'));
}

function formatDate(d) {
  const dt = parseDate(d);
  if (!dt) return '';
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatTime(d) {
  const dt = parseDate(d);
  if (!dt) return '';
  return dt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

function SentimentDot({ sentiment }) {
  const colors = { bullish: '#4ade80', neutral: '#64748b', bearish: '#f87171' };
  return (
    <span style={{
      display: 'inline-block', width: 8, height: 8, borderRadius: '50%',
      background: colors[sentiment] || colors.neutral, marginRight: 6,
    }} title={sentiment} />
  );
}

function Tag({ label }) {
  return (
    <span style={{
      display: 'inline-block', padding: '2px 8px', borderRadius: 3,
      background: 'var(--tag-bg)', color: 'var(--tag-fg)',
      fontSize: 11, fontFamily: 'var(--mono)', marginRight: 4, marginBottom: 2,
    }}>
      {label}
    </span>
  );
}

function AddInvestmentModal({ onClose, onAdd }) {
  const [ticker, setTicker] = useState('');
  const [type, setType] = useState('stock');
  const [status, setStatus] = useState('watching');
  const ref = useRef();
  useEffect(() => { ref.current?.focus(); }, []);

  const submit = async () => {
    if (!ticker.trim()) return;
    try {
      await onAdd(ticker, '', type, status);
    } catch (e) {
      alert(e.message?.includes('UNIQUE') ? 'Ticker already exists' : e.message);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Add Investment</h3>
        <label>Ticker *</label>
        <input ref={ref} value={ticker} onChange={(e) => setTicker(e.target.value.toUpperCase())}
          placeholder="e.g. AAPL" onKeyDown={(e) => e.key === 'Enter' && submit()} />
        <div style={{ display: 'flex', gap: 12 }}>
          <div style={{ flex: 1 }}>
            <label>Type</label>
            <select value={type} onChange={(e) => setType(e.target.value)}>
              {ASSET_TYPES.map((t) => <option key={t}>{t}</option>)}
            </select>
          </div>
          <div style={{ flex: 1 }}>
            <label>Status</label>
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              {STATUSES.map((s) => <option key={s}>{s}</option>)}
            </select>
          </div>
        </div>
        <div className="modal-actions">
          <button className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-primary" onClick={submit}>Add</button>
        </div>
      </div>
    </div>
  );
}

function TagInput({ value, onChange }) {
  const [suggestions, setSuggestions] = useState([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const wrapperRef = useRef();

  const getCurrentToken = () => {
    const parts = value.split(',');
    return parts[parts.length - 1].trim().toLowerCase();
  };

  const updateSuggestions = async (val) => {
    const token = val.split(',').pop().trim().toLowerCase();
    if (token.length > 0) {
      const allTags = await getAllTags();
      const existing = new Set(val.split(',').slice(0, -1).map((t) => t.trim().toLowerCase()));
      const matches = allTags.filter((t) => t.toLowerCase().includes(token) && !existing.has(t.toLowerCase()));
      setSuggestions(matches);
      setShowSuggestions(matches.length > 0);
      setActiveIdx(-1);
    } else {
      setShowSuggestions(false);
    }
  };

  const handleChange = (e) => {
    onChange(e.target.value);
    updateSuggestions(e.target.value);
  };

  const selectTag = (tag) => {
    const parts = value.split(',').slice(0, -1);
    parts.push(tag);
    onChange(parts.join(', ') + ', ');
    setShowSuggestions(false);
    setActiveIdx(-1);
  };

  const handleKeyDown = (e) => {
    if (!showSuggestions) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => (i + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
    } else if (e.key === 'Enter' && activeIdx >= 0) {
      e.preventDefault();
      selectTag(suggestions[activeIdx]);
    } else if (e.key === 'Escape') {
      setShowSuggestions(false);
      setActiveIdx(-1);
    }
  };

  useEffect(() => {
    const handleClick = (e) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) setShowSuggestions(false);
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  return (
    <div className="tag-input-wrapper" ref={wrapperRef}>
      <input value={value} onChange={handleChange} onKeyDown={handleKeyDown}
        onFocus={() => { const token = getCurrentToken(); if (token) updateSuggestions(value); }}
        placeholder="tags (comma-separated)" className="tags-input" />
      {showSuggestions && (
        <div className="tag-suggestions">
          {suggestions.map((t, i) => (
            <button key={t} className={`tag-suggestion ${i === activeIdx ? 'active' : ''}`}
              onMouseDown={() => selectTag(t)}>{t}</button>
          ))}
        </div>
      )}
    </div>
  );
}

function EntryForm({ investmentId, onAdded }) {
  const [content, setContent] = useState('');
  const [sentiment, setSentiment] = useState('neutral');
  const ref = useRef();

  const submit = async () => {
    if (!content.trim()) return;
    await addEntry(investmentId, content.trim(), '', sentiment);
    setContent(''); setSentiment('neutral');
    onAdded();
    ref.current?.focus();
  };

  return (
    <div className="entry-form">
      <textarea ref={ref} value={content} onChange={(e) => setContent(e.target.value)}
        placeholder="What's on your mind about this investment?" rows={3}
        onKeyDown={(e) => { if (e.key === 'Enter' && e.metaKey) submit(); }} />
      <div className="entry-form-row">
        <div className="sentiment-picker">
          {SENTIMENTS.map((s) => (
            <button key={s}
              className={`sentiment-btn ${sentiment === s ? 'active' : ''} sentiment-${s}`}
              onClick={() => setSentiment(s)} title={s}>
              {s === 'bullish' ? '↑' : s === 'bearish' ? '↓' : '—'}
            </button>
          ))}
        </div>
        <button className="btn-primary" onClick={submit}>
          Save <span style={{ opacity: 0.5, fontSize: 11 }}>⌘↵</span>
        </button>
      </div>
    </div>
  );
}

function InlineTagEditor({ tags, onSave }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(tags);

  const open = () => { setValue(tags ? tags + ', ' : ''); setEditing(true); };
  const save = () => { onSave(value); setEditing(false); };
  const cancel = () => { setValue(tags); setEditing(false); };

  if (!editing) {
    return <button className="btn-ghost btn-sm" onClick={open} title="Edit tags">+ tag</button>;
  }

  return (
    <div className="inline-tag-edit">
      <TagInput value={value} onChange={setValue} />
      <button className="btn-primary btn-sm" onClick={save}>Save</button>
      <button className="btn-ghost btn-sm" onClick={cancel}>Cancel</button>
    </div>
  );
}

function EntryCard({ entry: e, onDelete, onSave }) {
  const [editing, setEditing] = useState(false);
  const [content, setContent] = useState(e.content);
  const [sentiment, setSentiment] = useState(e.sentiment || 'neutral');

  const save = async () => {
    await onSave(content.trim(), sentiment);
    setEditing(false);
  };

  const cancel = () => {
    setContent(e.content);
    setSentiment(e.sentiment || 'neutral');
    setEditing(false);
  };

  if (editing) {
    return (
      <div className="entry-card editing">
        <div className="entry-header">
          <div>
            <span className="entry-date">{formatDate(e.created_at)}</span>
            <span className="entry-time">{formatTime(e.created_at)}</span>
          </div>
        </div>
        <textarea className="entry-edit-textarea" value={content} onChange={(ev) => setContent(ev.target.value)}
          onKeyDown={(ev) => { if (ev.key === 'Enter' && ev.metaKey) save(); if (ev.key === 'Escape') cancel(); }}
          autoFocus rows={3} />
        <div className="entry-edit-row">
          <div className="sentiment-picker">
            {SENTIMENTS.map((s) => (
              <button key={s}
                className={`sentiment-btn ${sentiment === s ? 'active' : ''} sentiment-${s}`}
                onClick={() => setSentiment(s)} title={s}>
                {s === 'bullish' ? '↑' : s === 'bearish' ? '↓' : '—'}
              </button>
            ))}
          </div>
        </div>
        <div className="entry-edit-actions">
          <button className="btn-ghost btn-sm" onClick={cancel}>Cancel</button>
          <button className="btn-primary btn-sm" onClick={save}>Save</button>
        </div>
      </div>
    );
  }

  return (
    <div className="entry-card" onDoubleClick={() => setEditing(true)}>
      <div className="entry-header">
        <div>
          <SentimentDot sentiment={e.sentiment} />
          <span className="entry-date">{formatDate(e.created_at)}</span>
          <span className="entry-time">{formatTime(e.created_at)}</span>
        </div>
        <div style={{ display: 'flex', gap: 4 }}>
          <button className="btn-ghost btn-sm" onClick={() => setEditing(true)} title="Edit">✎</button>
          <button className="btn-ghost btn-sm btn-danger" onClick={onDelete}>✕</button>
        </div>
      </div>
      <p className="entry-content">{e.content}</p>
    </div>
  );
}

function InvestmentDetail({ investmentId, onBack, onDeleted, onReload }) {
  const [inv, setInv] = useState(null);
  const [entries, setEntries] = useState([]);
  const [search, setSearch] = useState('');
  const [filterSentiment, setFilterSentiment] = useState('all');
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    const i = await getInvestment(investmentId);
    setInv(i);
    if (i) setEntries(await getEntries(investmentId, { search, sentiment: filterSentiment }));
  }, [investmentId, search, filterSentiment]);

  useEffect(() => { load(); }, [load]);
  if (!inv) return null;

  const handleStatusChange = async (s) => {
    const oldStatus = inv.status;
    await updateInvestment(inv.id, { status: s });
    await addEntry(inv.id, `Status changed: ${oldStatus} → ${s}`, '', 'neutral');
    setEditing(false);
    load();
    onReload();
  };

  const handleDelete = async () => {
    if (!confirm(`Delete ${inv.ticker} and all its entries?`)) return;
    await deleteInvestment(inv.id);
    onDeleted();
  };

  const handleDeleteEntry = async (id) => {
    if (!confirm('Delete this entry?')) return;
    await deleteEntry(id);
    load();
    onReload();
  };

  const handleTagsChange = async (newTags) => {
    await updateInvestmentTags(inv.id, newTags);
    load();
    onReload();
  };

  const currentTags = (inv.tags || '').split(',').map((t) => t.trim()).filter(Boolean);

  return (
    <div className="detail-view">
      <button className="btn-ghost back-btn" onClick={onBack}>← back</button>
      <div className="detail-header">
        <div>
          <h2>{inv.ticker}</h2>
          {inv.name && <span className="detail-name">{inv.name}</span>}
        </div>
        <div className="detail-meta">
          <span className="asset-type">{inv.asset_type}</span>
          {editing ? (
            <select value={inv.status} onChange={(e) => handleStatusChange(e.target.value)}
              onBlur={() => setEditing(false)} autoFocus>
              {STATUSES.map((s) => <option key={s}>{s}</option>)}
            </select>
          ) : (
            <span className={`status status-${inv.status}`} onClick={() => setEditing(true)}
              title="Click to change">{inv.status}</span>
          )}
          <button className="btn-ghost btn-danger" onClick={handleDelete} title="Delete investment">✕</button>
        </div>
      </div>
      <div className="investment-tags">
        {currentTags.map((t, i) => <Tag key={i} label={t} />)}
        <InlineTagEditor tags={inv.tags || ''} onSave={handleTagsChange} />
      </div>

      <EntryForm investmentId={inv.id} onAdded={() => { load(); onReload(); }} />

      <div className="entries-toolbar">
        <input value={search} onChange={(e) => setSearch(e.target.value)}
          placeholder="Search entries…" className="search-input" />
        <div className="sentiment-picker">
          <button className={`sentiment-btn ${filterSentiment === 'all' ? 'active' : ''}`}
            onClick={() => setFilterSentiment('all')}>all</button>
          {SENTIMENTS.map((s) => (
            <button key={s}
              className={`sentiment-btn ${filterSentiment === s ? 'active' : ''} sentiment-${s}`}
              onClick={() => setFilterSentiment(s)}>
              {s === 'bullish' ? '↑' : s === 'bearish' ? '↓' : '—'}
            </button>
          ))}
        </div>
      </div>

      <div className="entries-list">
        {entries.length === 0 && <p className="empty-state">No entries yet. Start tracking above.</p>}
        {entries.map((e) => (
          <EntryCard key={e.id} entry={e} onDelete={() => handleDeleteEntry(e.id)}
            onSave={async (content, sentiment) => { await updateEntry(e.id, content, e.tags || '', sentiment); load(); onReload(); }} />
        ))}
      </div>
    </div>
  );
}



const SORT_OPTIONS = [
  { key: 'recent', label: 'Recent' },
  { key: 'alpha', label: 'A–Z' },
  { key: 'entries', label: 'Entries' },
];

function sortInvestments(list, sortKey) {
  const sorted = [...list];
  if (sortKey === 'alpha') sorted.sort((a, b) => a.ticker.localeCompare(b.ticker));
  else if (sortKey === 'entries') sorted.sort((a, b) => b.entry_count - a.entry_count);
  // 'recent' is the default order from the DB (updated_at DESC)
  return sorted;
}

function Sidebar({ investments, selected, onSelect, onAdd, onReload, globalSearch, setGlobalSearch }) {
  const [showAdd, setShowAdd] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [filterStatus, setFilterStatus] = useState('all');
  const [filterType, setFilterType] = useState('all');
  const [sortKey, setSortKey] = useState('recent');
  const fileInputRef = useRef();
  const [entryMatchIds, setEntryMatchIds] = useState(new Set());

  useEffect(() => {
    let cancelled = false;
    if (!globalSearch) {
      setEntryMatchIds(new Set());
      return;
    }
    getInvestmentIdsWithMatchingEntries(globalSearch).then((ids) => {
      if (!cancelled) setEntryMatchIds(ids);
    });
    return () => { cancelled = true; };
  }, [globalSearch]);

  const filtered = sortInvestments(
    investments.filter((inv) => {
      if (filterStatus !== 'all' && inv.status !== filterStatus) return false;
      if (filterType !== 'all' && inv.asset_type !== filterType) return false;
      if (globalSearch) {
        const q = globalSearch.toLowerCase();
        const matchesMeta = inv.ticker.toLowerCase().includes(q) || (inv.name || '').toLowerCase().includes(q) || (inv.tags || '').toLowerCase().includes(q);
        if (!matchesMeta && !entryMatchIds.has(inv.id)) return false;
      }
      return true;
    }),
    sortKey,
  );

  const activeTypes = [...new Set(investments.map((inv) => inv.asset_type))];

  const downloadDB = async () => {
    const data = await exportDB();
    if (!data) return;
    const blob = new Blob([data], { type: 'application/x-sqlite3' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'investments.db';
    a.click();
  };

  const handleImport = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!confirm('This will replace all current data. Continue?')) {
      e.target.value = '';
      return;
    }
    const buffer = await file.arrayBuffer();
    await importDB(buffer);
    onReload();
    e.target.value = '';
  };

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <h1>Tracker</h1>
        <div style={{ display: 'flex', gap: 4 }}>
          <button className="btn-icon" onClick={() => setShowExport(!showExport)} title="Backup">⇅</button>
          <button className="btn-add" onClick={() => setShowAdd(true)} title="Add investment">+</button>
        </div>
      </div>
      {showExport && (
        <div className="export-panel">
          <button className="btn-ghost" onClick={downloadDB}>↓ Download</button>
          <button className="btn-ghost" onClick={() => fileInputRef.current?.click()}>↑ Restore</button>
          <input ref={fileInputRef} type="file" accept=".db,.sqlite,.sqlite3"
            style={{ display: 'none' }} onChange={handleImport} />
        </div>
      )}
      <input className="sidebar-search" value={globalSearch}
        onChange={(e) => setGlobalSearch(e.target.value)} placeholder="Search all entries…" />
      <div className="sidebar-filters">
        <div className="filter-row">
          <button className={`filter-pill ${filterStatus === 'all' ? 'active' : ''}`}
            onClick={() => setFilterStatus('all')}>all</button>
          {STATUSES.map((s) => (
            <button key={s} className={`filter-pill ${filterStatus === s ? 'active' : ''}`}
              onClick={() => setFilterStatus(filterStatus === s ? 'all' : s)}>{s}</button>
          ))}
        </div>
        {activeTypes.length > 1 && (
          <div className="filter-row">
            <button className={`filter-pill ${filterType === 'all' ? 'active' : ''}`}
              onClick={() => setFilterType('all')}>all</button>
            {activeTypes.sort().map((t) => (
              <button key={t} className={`filter-pill ${filterType === t ? 'active' : ''}`}
                onClick={() => setFilterType(filterType === t ? 'all' : t)}>{t}</button>
            ))}
          </div>
        )}
        <div className="filter-row filter-sort">
          {SORT_OPTIONS.map((o) => (
            <button key={o.key} className={`filter-pill ${sortKey === o.key ? 'active' : ''}`}
              onClick={() => setSortKey(o.key)}>{o.label}</button>
          ))}
        </div>
      </div>
      <div className="sidebar-list">
        {filtered.map((inv) => (
          <button key={inv.id}
            className={`sidebar-item ${selected === inv.id ? 'active' : ''}`}
            onClick={() => onSelect(inv.id)}>
            <div className="sidebar-item-top">
              <span className="sidebar-ticker">{inv.ticker}</span>
              <span className={`status-dot status-${inv.status}`} title={inv.status} />
            </div>
            {inv.name && <span className="sidebar-name">{inv.name}</span>}
            <span className="sidebar-count">{inv.entry_count} entries</span>
          </button>
        ))}
        {investments.length > 0 && filtered.length === 0 && (
          <p className="empty-state">No matches for current filters.</p>
        )}
        {investments.length === 0 && (
          <p className="empty-state">No investments yet.<br />Click + to add one.</p>
        )}
      </div>
      {showAdd && (
        <AddInvestmentModal
          onClose={() => setShowAdd(false)}
          onAdd={async (t, n, at, s) => { await onAdd(t, n, at, s); setShowAdd(false); }}
        />
      )}
    </aside>
  );
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [investments, setInvestments] = useState([]);
  const [selected, setSelected] = useState(null);
  const [globalSearch, setGlobalSearch] = useState('');

  useEffect(() => {
    initDB()
      .then(() => { setReady(true); reload(); })
      .catch(() => setLoadError('Cannot reach the API server. Start it with `npm run server` (or `npm run dev`).'));
  }, []);

  const reload = async () => setInvestments(await getInvestments());

  const lookupName = async (id, ticker) => {
    try {
      const res = await fetch(`/api/yahoo/v7/finance/quote?symbols=${encodeURIComponent(ticker)}`);
      const json = await res.json();
      const name = json?.quoteResponse?.result?.[0]?.shortName || json?.quoteResponse?.result?.[0]?.longName;
      if (name) {
        await updateInvestment(id, { name });
        reload();
      }
    } catch { /* lookup is best-effort */ }
  };

  const handleAdd = async (ticker, name, assetType, status) => {
    const id = await addInvestment(ticker, name, assetType, status);
    reload();
    setSelected(id);
    if (!name.trim()) lookupName(id, ticker.toUpperCase().trim());
  };

  if (!ready) return (
    <>
      <style>{CSS}</style>
      <div className="loading">{loadError || 'Loading database…'}</div>
    </>
  );

  return (
    <>
      <style>{CSS}</style>
      <div className="app">
        <Sidebar
          investments={investments} selected={selected}
          onSelect={setSelected}
          onAdd={handleAdd}
          onReload={() => { reload(); setSelected(null); }}
          globalSearch={globalSearch}
          setGlobalSearch={setGlobalSearch}
        />
        <main className="main">
          {selected ? (
            <InvestmentDetail
              investmentId={selected}
              onBack={() => setSelected(null)}
              onDeleted={() => { setSelected(null); reload(); }}
              onReload={reload}
            />
          ) : (
            <div className="welcome">
              <div className="welcome-inner">
                <h2>Investment Tracker</h2>
                <p>Track your thesis, observations, and sentiment for every position in your portfolio.</p>
                <p className="hint">Select an investment from the sidebar, or add a new one with <strong>+</strong></p>
              </div>
            </div>
          )}
        </main>
      </div>
    </>
  );
}

const CSS = `
:root {
  --bg: #0e1117;
  --surface: #161b22;
  --surface2: #1c2129;
  --border: #282e38;
  --fg: #c9d1d9;
  --fg-dim: #6b7280;
  --fg-bright: #e6edf3;
  --accent: #58a6ff;
  --accent-dim: rgba(88,166,255,0.12);
  --green: #4ade80;
  --red: #f87171;
  --orange: #fb923c;
  --tag-bg: rgba(88,166,255,0.1);
  --tag-fg: #79b8ff;
  --mono: 'DM Mono', 'SF Mono', 'Fira Code', monospace;
  --serif: 'Instrument Serif', Georgia, serif;
  --sans: 'DM Mono', -apple-system, sans-serif;
  --radius: 6px;
}

* { box-sizing: border-box; margin: 0; padding: 0; }

html, body, #root {
  height: 100%; background: var(--bg); color: var(--fg);
  font-family: var(--sans); font-size: 13px; line-height: 1.6;
}

.loading {
  display: flex; align-items: center; justify-content: center;
  height: 100%; color: var(--fg-dim); font-family: var(--mono);
}

.app {
  display: flex; height: 100vh; overflow: hidden;
}

/* ── Sidebar ── */
.sidebar {
  width: 260px; min-width: 260px; background: var(--surface);
  border-right: 1px solid var(--border); display: flex; flex-direction: column;
  overflow: hidden;
}
.sidebar-header {
  display: flex; align-items: center; justify-content: space-between;
  padding: 16px 16px 8px;
}
.sidebar-header h1 {
  font-family: var(--serif); font-size: 22px; font-weight: 400;
  color: var(--fg-bright); letter-spacing: -0.02em;
}
.btn-add, .btn-icon {
  width: 28px; height: 28px; border-radius: var(--radius);
  border: 1px solid var(--border); background: transparent;
  color: var(--fg-dim); font-size: 16px; cursor: pointer;
  display: flex; align-items: center; justify-content: center;
  transition: all 0.15s;
}
.btn-add:hover, .btn-icon:hover {
  background: var(--accent-dim); color: var(--accent); border-color: var(--accent);
}
.sidebar-search {
  margin: 8px 12px; padding: 6px 10px; border-radius: var(--radius);
  border: 1px solid var(--border); background: var(--bg);
  color: var(--fg); font-family: var(--mono); font-size: 12px;
  outline: none; transition: border-color 0.15s;
}
.sidebar-search:focus { border-color: var(--accent); }
.sidebar-filters { padding: 4px 12px; }
.filter-row {
  display: flex; flex-wrap: wrap; gap: 3px; margin-bottom: 4px;
}
.filter-pill {
  padding: 2px 7px; border-radius: 3px; border: 1px solid var(--border);
  background: transparent; color: var(--fg-dim); font-family: var(--mono);
  font-size: 10px; cursor: pointer; transition: all 0.15s; text-transform: uppercase;
}
.filter-pill:hover { border-color: var(--fg-dim); color: var(--fg); }
.filter-pill.active { background: var(--accent-dim); border-color: var(--accent); color: var(--accent); }
.filter-sort { margin-top: 4px; padding-top: 6px; border-top: 1px solid var(--border); }
.sidebar-list {
  flex: 1; overflow-y: auto; padding: 4px 8px 12px;
}
.sidebar-item {
  display: block; width: 100%; text-align: left; padding: 10px 12px;
  border-radius: var(--radius); border: 1px solid transparent;
  background: transparent; color: var(--fg); cursor: pointer;
  margin-bottom: 2px; transition: all 0.15s;
}
.sidebar-item:hover { background: var(--surface2); }
.sidebar-item.active {
  background: var(--accent-dim); border-color: rgba(88,166,255,0.2);
}
.sidebar-item-top {
  display: flex; align-items: center; justify-content: space-between;
}
.sidebar-ticker {
  font-family: var(--mono); font-weight: 500; font-size: 13px;
  color: var(--fg-bright);
}
.sidebar-name {
  display: block; font-size: 11px; color: var(--fg-dim);
  margin-top: 1px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.sidebar-count {
  font-size: 10px; color: var(--fg-dim); font-family: var(--mono);
}
.status-dot {
  width: 7px; height: 7px; border-radius: 50%; display: inline-block;
}
.status-dot.status-holding { background: var(--green); }
.status-dot.status-watching { background: var(--accent); }
.status-dot.status-sold { background: var(--fg-dim); }
.status-dot.status-researching { background: var(--orange); }

.export-panel {
  display: flex; flex-wrap: wrap; gap: 4px; padding: 4px 12px;
}
.export-panel .btn-ghost { font-size: 11px; padding: 3px 8px; }

/* ── Main ── */
.main { flex: 1; overflow-y: auto; padding: 24px 32px; }

.welcome {
  display: flex; align-items: center; justify-content: center;
  height: 100%; text-align: center;
}
.welcome-inner h2 {
  font-family: var(--serif); font-size: 28px; font-weight: 400;
  color: var(--fg-bright); margin-bottom: 8px;
}
.welcome-inner p { color: var(--fg-dim); max-width: 400px; margin: 0 auto 4px; }
.hint { font-size: 12px; }

/* ── Detail ── */
.back-btn { margin-bottom: 16px; font-size: 12px; }
.detail-header {
  display: flex; align-items: flex-start; justify-content: space-between;
  margin-bottom: 24px; padding-bottom: 16px; border-bottom: 1px solid var(--border);
}
.detail-header h2 {
  font-family: var(--mono); font-size: 28px; font-weight: 500;
  color: var(--fg-bright); letter-spacing: -0.02em;
}
.detail-name { color: var(--fg-dim); font-size: 14px; }
.investment-tags {
  display: flex; flex-wrap: wrap; align-items: center; gap: 4px;
  margin-bottom: 16px;
}
.inline-tag-edit {
  display: flex; align-items: center; gap: 6px; flex: 1; min-width: 200px;
}
.detail-meta { display: flex; align-items: center; gap: 8px; }
.asset-type {
  font-family: var(--mono); font-size: 11px; color: var(--fg-dim);
  padding: 2px 8px; border: 1px solid var(--border); border-radius: 3px;
  text-transform: uppercase;
}
.status {
  font-family: var(--mono); font-size: 11px; padding: 2px 10px;
  border-radius: 3px; cursor: pointer; transition: all 0.15s;
  text-transform: uppercase;
}
.status-holding { background: rgba(74,222,128,0.12); color: var(--green); }
.status-watching { background: var(--accent-dim); color: var(--accent); }
.status-sold { background: rgba(107,114,128,0.15); color: var(--fg-dim); }
.status-researching { background: rgba(251,146,60,0.12); color: var(--orange); }

/* ── Entry Form ── */
.entry-form {
  background: var(--surface); border: 1px solid var(--border);
  border-radius: var(--radius); padding: 12px; margin-bottom: 24px;
}
.entry-form textarea {
  width: 100%; background: transparent; border: none; color: var(--fg);
  font-family: var(--sans); font-size: 13px; line-height: 1.6;
  resize: vertical; outline: none; min-height: 60px;
}
.entry-form textarea::placeholder { color: var(--fg-dim); }
.entry-form-row {
  display: flex; align-items: center; gap: 8px; margin-top: 8px;
  padding-top: 8px; border-top: 1px solid var(--border);
}
.tag-input-wrapper { position: relative; flex: 1; }
.tags-input {
  width: 100%; padding: 4px 8px; border-radius: 4px;
  border: 1px solid var(--border); background: var(--bg);
  color: var(--fg); font-family: var(--mono); font-size: 11px; outline: none;
}
.tags-input:focus { border-color: var(--accent); }
.tag-suggestions {
  position: absolute; left: 0; right: 0; top: 100%; margin-top: 2px;
  background: var(--surface); border: 1px solid var(--border);
  border-radius: var(--radius); z-index: 10; max-height: 120px; overflow-y: auto;
}
.tag-suggestion {
  display: block; width: 100%; text-align: left; padding: 4px 8px;
  background: transparent; border: none; color: var(--fg);
  font-family: var(--mono); font-size: 11px; cursor: pointer;
}
.tag-suggestion:hover, .tag-suggestion.active { background: var(--accent-dim); color: var(--accent); }

/* ── Sentiment Picker ── */
.sentiment-picker { display: flex; gap: 2px; }
.sentiment-btn {
  width: 28px; height: 28px; border-radius: 4px;
  border: 1px solid var(--border); background: transparent;
  color: var(--fg-dim); font-size: 14px; cursor: pointer;
  display: flex; align-items: center; justify-content: center;
  transition: all 0.15s; font-weight: 500;
}
.sentiment-btn:hover { background: var(--surface2); }
.sentiment-btn.active.sentiment-bullish { background: rgba(74,222,128,0.15); color: var(--green); border-color: var(--green); }
.sentiment-btn.active.sentiment-neutral { background: rgba(100,116,139,0.2); color: var(--fg); border-color: var(--fg-dim); }
.sentiment-btn.active.sentiment-bearish { background: rgba(248,113,113,0.15); color: var(--red); border-color: var(--red); }
.sentiment-btn.active { font-weight: 700; }

/* ── Entries ── */
.entries-toolbar {
  display: flex; align-items: center; gap: 12px; margin-bottom: 16px;
}
.search-input {
  flex: 1; padding: 6px 10px; border-radius: var(--radius);
  border: 1px solid var(--border); background: var(--surface);
  color: var(--fg); font-family: var(--mono); font-size: 12px; outline: none;
}
.search-input:focus { border-color: var(--accent); }
.entries-list { display: flex; flex-direction: column; gap: 8px; }
.entry-card {
  background: var(--surface); border: 1px solid var(--border);
  border-radius: var(--radius); padding: 14px 16px;
  transition: border-color 0.15s;
}
.entry-card:hover { border-color: rgba(88,166,255,0.25); }
.entry-card.editing { border-color: var(--accent); }
.entry-edit-textarea {
  width: 100%; background: var(--bg); border: 1px solid var(--border);
  border-radius: 4px; color: var(--fg); font-family: var(--sans);
  font-size: 13px; line-height: 1.6; padding: 8px; resize: vertical;
  outline: none; margin-bottom: 8px;
}
.entry-edit-textarea:focus { border-color: var(--accent); }
.entry-edit-row {
  display: flex; align-items: center; gap: 8px;
}
.entry-edit-actions {
  display: flex; justify-content: flex-end; gap: 6px; margin-top: 8px;
}
.entry-header {
  display: flex; align-items: center; justify-content: space-between;
  margin-bottom: 6px;
}
.entry-date { font-family: var(--mono); font-size: 11px; color: var(--fg-dim); }
.entry-time { font-family: var(--mono); font-size: 11px; color: var(--fg-dim); margin-left: 6px; opacity: 0.6; }
.entry-ticker {
  font-family: var(--mono); font-size: 12px; font-weight: 500;
  color: var(--accent); margin-right: 8px;
}
.entry-ticker.clickable { cursor: pointer; }
.entry-ticker.clickable:hover { text-decoration: underline; }
.entry-content {
  color: var(--fg); line-height: 1.65; white-space: pre-wrap;
  font-size: 13px;
}
.entry-tags { margin-top: 8px; }

/* ── Feed ── */
.feed-view h2 {
  font-family: var(--serif); font-size: 22px; font-weight: 400;
  color: var(--fg-bright); margin-bottom: 16px;
}
.search-label { font-size: 14px; color: var(--fg-dim); font-family: var(--sans); }

/* ── Buttons ── */
.btn-primary {
  padding: 6px 16px; border-radius: var(--radius);
  border: none; background: var(--accent); color: #0e1117;
  font-family: var(--mono); font-size: 12px; font-weight: 500;
  cursor: pointer; transition: opacity 0.15s; white-space: nowrap;
}
.btn-primary:hover { opacity: 0.85; }
.btn-ghost {
  padding: 4px 10px; border-radius: var(--radius);
  border: 1px solid var(--border); background: transparent;
  color: var(--fg-dim); font-family: var(--mono); font-size: 12px;
  cursor: pointer; transition: all 0.15s;
}
.btn-ghost:hover { color: var(--fg); border-color: var(--fg-dim); }
.btn-sm { padding: 2px 6px; font-size: 11px; }
.btn-danger:hover { color: var(--red); border-color: var(--red); }

/* ── Modal ── */
.modal-overlay {
  position: fixed; inset: 0; background: rgba(0,0,0,0.6);
  display: flex; align-items: center; justify-content: center; z-index: 100;
}
.modal {
  background: var(--surface); border: 1px solid var(--border);
  border-radius: 8px; padding: 24px; width: 380px; max-width: 90vw;
}
.modal h3 {
  font-family: var(--serif); font-size: 18px; font-weight: 400;
  color: var(--fg-bright); margin-bottom: 16px;
}
.modal label {
  display: block; font-family: var(--mono); font-size: 11px;
  color: var(--fg-dim); margin-bottom: 4px; margin-top: 12px;
  text-transform: uppercase; letter-spacing: 0.04em;
}
.modal input, .modal select {
  width: 100%; padding: 8px 10px; border-radius: var(--radius);
  border: 1px solid var(--border); background: var(--bg);
  color: var(--fg); font-family: var(--mono); font-size: 13px;
  outline: none;
}
.modal input:focus, .modal select:focus { border-color: var(--accent); }
.modal-actions {
  display: flex; justify-content: flex-end; gap: 8px; margin-top: 20px;
}

.detail-meta select {
  padding: 2px 8px; border-radius: 3px; border: 1px solid var(--accent);
  background: var(--bg); color: var(--fg); font-family: var(--mono);
  font-size: 11px; outline: none;
}

.empty-state {
  text-align: center; color: var(--fg-dim); padding: 24px;
  font-size: 13px; line-height: 1.6;
}

/* ── Scrollbar ── */
::-webkit-scrollbar { width: 6px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: var(--border); border-radius: 3px; }
::-webkit-scrollbar-thumb:hover { background: var(--fg-dim); }
`;
