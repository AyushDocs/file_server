import { useState } from 'react';
import { Card } from './ui.jsx';
import { api, apiJson } from '../api.js';

export default function TagsPanel({ apiKey, onSelectTag, onMessage }) {
  const [tags, setTags] = useState([]);
  const [name, setName] = useState('');

  async function load() {
    if (!apiKey) return;
    try {
      const data = await apiJson('/files/tags', { key: apiKey });
      setTags(data.tags);
    } catch (err) {
      onMessage('Failed to load tags: ' + err.message, false);
    }
  }

  async function create() {
    if (!name.trim()) return onMessage('Enter a tag name.', false);
    try {
      await apiJson('/files/tags', { key: apiKey, method: 'POST', body: { name: name.trim() } });
      setName('');
      onMessage('Tag created.', true);
      load();
    } catch (err) {
      onMessage('Failed: ' + err.message, false);
    }
  }

  async function remove(id) {
    try {
      const res = await api(`/files/tags/${id}`, { key: apiKey, method: 'DELETE' });
      if (!res.ok) throw new Error(await res.text());
      load();
    } catch (err) {
      onMessage('Failed: ' + err.message, false);
    }
  }

  return (
    <Card
      title="Tags"
      actions={
        <>
          <input placeholder="Tag name" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn-primary btn-sm" onClick={create}>
            Create
          </button>
          <button className="btn-secondary btn-sm" onClick={load}>
            Refresh
          </button>
        </>
      }
    >
      {!apiKey ? (
        <div className="muted">Set your API key first.</div>
      ) : tags.length === 0 ? (
        <div className="muted">No tags yet. (Tag files via the API.)</div>
      ) : (
        tags.map((t) => (
          <span key={t.id} className="tag-chip" title="Filter files" onClick={() => onSelectTag(t.name)}>
            {t.name} ({t.file_count})
            <button onClick={(e) => { e.stopPropagation(); remove(t.id); }}>
              ×
            </button>
          </span>
        ))
      )}
    </Card>
  );
}