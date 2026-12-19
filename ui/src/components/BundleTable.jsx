import { useState } from 'react';
import { Card, DataTable } from './ui.jsx';
import { api, apiJson, fmt, triggerDownload } from '../api.js';

export default function BundleTable({ apiKey, selectedFileIds, onMessage }) {
  const [bundles, setBundles] = useState([]);
  const [name, setName] = useState('');

  async function load() {
    if (!apiKey) return;
    try {
      const data = await apiJson('/bundles', { key: apiKey });
      setBundles(data.bundles);
    } catch (err) {
      onMessage('Failed to load bundles: ' + err.message, false);
    }
  }

  async function create() {
    if (!name.trim()) return onMessage('Enter a bundle name.', false);
    try {
      await apiJson('/bundles', { key: apiKey, method: 'POST', body: { name: name.trim() } });
      setName('');
      onMessage('Bundle created.', true);
      load();
    } catch (err) {
      onMessage('Failed: ' + err.message, false);
    }
  }

  async function download(id) {
    try {
      const res = await api(`/bundles/${id}/download`, { key: apiKey });
      if (!res.ok) throw new Error(await res.text());
      triggerDownload(await res.blob(), 'bundle.zip');
    } catch (err) {
      onMessage('Download failed: ' + err.message, false);
    }
  }

  async function manage(id) {
    if (selectedFileIds.length === 0)
      return onMessage('Select files on the Files card first, then click Add Files.', false);
    try {
      const data = await apiJson(`/bundles/${id}/files`, {
        key: apiKey,
        method: 'POST',
        body: { file_ids: selectedFileIds },
      });
      onMessage(`Added ${data.added} file(s) to bundle.`, true);
      load();
    } catch (err) {
      onMessage('Failed: ' + err.message, false);
    }
  }

  async function remove(bundleId, fileId) {
    try {
      const data = await apiJson(`/bundles/${bundleId}/files`, {
        key: apiKey,
        method: 'DELETE',
        body: { file_ids: [fileId] },
      });
      onMessage(`Removed ${data.removed} file(s).`, true);
      load();
    } catch (err) {
      onMessage('Failed: ' + err.message, false);
    }
  }

  async function removeBundle(id) {
    if (!window.confirm('Delete this bundle?')) return;
    try {
      const res = await api(`/bundles/${id}`, { key: apiKey, method: 'DELETE' });
      if (!res.ok) throw new Error(await res.text());
      onMessage('Bundle deleted.', true);
      load();
    } catch (err) {
      onMessage('Failed: ' + err.message, false);
    }
  }

  return (
    <Card
      title="Bundles"
      actions={
        <>
          <input
            placeholder="Bundle name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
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
      ) : (
        <DataTable
          columns={['Name', 'Files', 'Total Size', '']}
          data={bundles}
          empty="No bundles yet."
          renderRow={(b) => (
            <>
              <td>
                <strong>{b.name}</strong>
                {b.description && (
                  <>
                    <br />
                    <span className="muted">{b.description}</span>
                  </>
                )}
              </td>
              <td>{b.file_count}</td>
              <td>{fmt(b.total_bytes)}</td>
              <td>
                <button className="btn-primary btn-sm" onClick={() => download(b.id)}>
                  Download
                </button>{' '}
                <button className="btn-secondary btn-sm" onClick={() => manage(b.id)}>
                  Add Files
                </button>{' '}
                <button className="btn-danger btn-sm" onClick={() => removeBundle(b.id)}>
                  Delete
                </button>
              </td>
            </>
          )}
        />
      )}
    </Card>
  );
}