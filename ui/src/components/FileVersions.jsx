import { useEffect, useState } from 'react';
import { DataTable } from './ui.jsx';
import { apiJson, fmt } from '../api.js';

export default function FileVersions({ apiKey, fileId, onClose }) {
  const [versions, setVersions] = useState([]);

  useEffect(() => {
    if (!apiKey) return;
    apiJson(`/files/${fileId}/versions`, { key: apiKey })
      .then((data) => setVersions(data.versions ?? []))
      .catch(() => setVersions([]));
  }, [apiKey, fileId]);

  return (
    <div className="version-panel">
      <strong>Versions</strong>
      <DataTable
        columns={['#', 'Name', 'Type', 'Size', '']}
        data={versions}
        empty="No versions."
        renderRow={(v) => (
          <>
            <td>{v.version}</td>
            <td>{v.original_name}</td>
            <td className="muted">{v.mime_type}</td>
            <td>{fmt(v.size_bytes)}</td>
            <td>
              <a
                href={`/v1/files/${v.id}`}
                target="_blank"
                rel="noreferrer"
                className="btn-secondary btn-sm"
                style={{ textDecoration: 'none', color: '#fff' }}
              >
                Open
              </a>
            </td>
          </>
        )}
      />
      <div className="row-static" style={{ marginTop: '0.3rem' }}>
        <button className="btn-secondary btn-sm" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}