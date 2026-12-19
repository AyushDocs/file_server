import { useEffect, useState } from 'react';
import { Card, DataTable, StatusBadge } from './ui.jsx';
import FileVersions from './FileVersions.jsx';
import { api, apiJson, fmt, triggerDownload } from '../api.js';

export default function FileTable({
  apiKey,
  onMessage,
  selectedIds,
  setSelectedIds,
  tagFilter,
  setTagFilter,
  reloadNonce,
}) {
  const [files, setFiles] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [openVersions, setOpenVersions] = useState(null);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!apiKey) return;
    let url = '/files?limit=200';
    if (tagFilter) url += '&tag=' + encodeURIComponent(tagFilter);
    apiJson(url, { key: apiKey })
      .then((data) => {
        setFiles(data.files);
        setLoaded(true);
      })
      .catch((err) => onMessage('Failed to load files: ' + err.message, false));
  }, [apiKey, tagFilter, reloadNonce, refresh]);

  function toggle(id) {
    setSelectedIds((ids) =>
      ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]
    );
  }

  function toggleAll(checked) {
    setSelectedIds(checked ? files.map((f) => f.id) : []);
  }

  const allChecked = files.length > 0 && selectedIds.length === files.length;

  async function batchDownload() {
    if (selectedIds.length === 0) return onMessage('Select files first.', false);
    try {
      const res = await api('/download', {
        key: apiKey,
        method: 'POST',
        body: { file_ids: selectedIds },
      });
      if (!res.ok) throw new Error(await res.text());
      triggerDownload(await res.blob(), 'files.zip');
    } catch (err) {
      onMessage('Batch download failed: ' + err.message, false);
    }
  }

  const versionFile = openVersions
    ? files.find((f) => f.group_id === openVersions || f.id === openVersions)
    : null;

  const headerCheck = (
    <input
      type="checkbox"
      className="file-check"
      checked={allChecked}
      onChange={(e) => toggleAll(e.target.checked)}
    />
  );

  return (
    <Card
      title="Files"
      actions={
        <>
          <button className="btn-secondary btn-sm" onClick={() => setRefresh((n) => n + 1)}>
            Refresh
          </button>
          <button className="btn-primary btn-sm" onClick={batchDownload}>
            Download Selected ({selectedIds.length})
          </button>
          {selectedIds.length > 0 && (
            <button className="btn-secondary btn-sm" onClick={() => setSelectedIds([])}>
              Clear
            </button>
          )}
        </>
      }
    >
      {!apiKey ? (
        <div className="muted">Set your API key first.</div>
      ) : (
        <>
          <div className="row" style={{ marginBottom: '0.5rem' }}>
            <input
              placeholder="Filter by tag"
              value={tagFilter}
              onChange={(e) => setTagFilter(e.target.value)}
            />
            {tagFilter && (
              <button className="btn-secondary btn-sm" onClick={() => setTagFilter('')}>
                Clear filter
              </button>
            )}
          </div>
          <table>
            <thead>
              <tr>
                <th>{headerCheck}</th>
                <th>Name</th>
                <th>Type</th>
                <th>Size</th>
                <th>Status</th>
                <th>Visibility</th>
                <th>Versions</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {loaded && files.length === 0 && (
                <tr>
                  <td colSpan={8} className="empty">
                    No files uploaded yet.
                  </td>
                </tr>
              )}
              {!loaded && (
                <tr>
                  <td colSpan={8} className="empty">
                    Loading...
                  </td>
                </tr>
              )}
              {files.map((f) => (
                <tr key={f.id}>
                  <td>
                    <input
                      type="checkbox"
                      className="file-check"
                      checked={selectedIds.includes(f.id)}
                      onChange={() => toggle(f.id)}
                    />
                  </td>
                  <td>{f.original_name}</td>
                  <td className="muted">{f.mime_type}</td>
                  <td>{fmt(f.size_bytes)}</td>
                  <td><StatusBadge value={f.status} /></td>
                  <td><StatusBadge value={f.visibility} /></td>
                  <td>
                    <button
                      className="btn-secondary btn-sm"
                      onClick={() =>
                        setOpenVersions(openVersions === f.group_id ? null : f.group_id)
                      }
                    >
                      v{f.version || 1}
                    </button>
                  </td>
                  <td>
                    <a
                      href={`/v1/files/${f.id}`}
                      target="_blank"
                      rel="noreferrer"
                      className="btn-secondary btn-sm"
                      style={{ textDecoration: 'none', color: '#fff' }}
                    >
                      Open
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {versionFile && (
        <FileVersions
          apiKey={apiKey}
          fileId={versionFile.group_id || versionFile.id}
          onClose={() => setOpenVersions(null)}
        />
      )}
    </Card>
  );
}