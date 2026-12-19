import { useState } from 'react';
import { Card, DataTable } from './ui.jsx';
import { apiJson, fmt } from '../api.js';

function Table({ title, columns, data, renderRow }) {
  return (
    <div style={{ marginBottom: '0.75rem' }}>
      <div className="muted" style={{ marginBottom: '0.3rem' }}>{title}</div>
      <DataTable columns={columns} data={data} empty="—" renderRow={renderRow} />
    </div>
  );
}

export default function AnalyticsPanel({ apiKey }) {
  const [data, setData] = useState(null);

  async function load() {
    if (!apiKey) return;
    try {
      setData(await apiJson('/analytics', { key: apiKey }));
    } catch (err) {
      setData({ error: err.message });
    }
  }

  if (!apiKey) return null;

  return (
    <Card
      title="Analytics"
      actions={<button className="btn-secondary btn-sm" onClick={load}>Refresh</button>}
    >
      {!data ? (
        <div className="muted">Click Refresh to load analytics.</div>
      ) : data.error ? (
        <div className="muted">{data.error}</div>
      ) : (
        <>
          <div style={{ marginBottom: '0.75rem' }}>
            <strong>{data.file_count}</strong> files ·{' '}
            <strong>{fmt(data.total_bytes)}</strong> total ·{' '}
            <strong>{data.total_downloads}</strong> downloads ·{' '}
            <strong>{data.version_groups}</strong> version groups (
            {data.multi_version_files} multi-version)
          </div>

          <Table
            title="By MIME type"
            columns={['Type', 'Count', 'Size']}
            data={data.by_mime}
            renderRow={(m) => (
              <>
                <td>{m.mime_type}</td>
                <td>{m.count}</td>
                <td>{fmt(m.bytes)}</td>
              </>
            )}
          />

          <Table
            title="By visibility"
            columns={['Visibility', 'Count', 'Size']}
            data={data.by_visibility}
            renderRow={(v) => (
              <>
                <td>{v.visibility}</td>
                <td>{v.count}</td>
                <td>{fmt(v.bytes)}</td>
              </>
            )}
          />

          <Table
            title="Top tags"
            columns={['Tag', 'Files']}
            data={data.tags}
            renderRow={(t) => (
              <>
                <td>{t.name}</td>
                <td>{t.file_count}</td>
              </>
            )}
          />

          <Table
            title="Largest files"
            columns={['Name', 'Size', 'Type']}
            data={data.largest}
            renderRow={(f) => (
              <>
                <td>{f.original_name}</td>
                <td>{fmt(f.size_bytes)}</td>
                <td>{f.mime_type}</td>
              </>
            )}
          />
        </>
      )}
    </Card>
  );
}