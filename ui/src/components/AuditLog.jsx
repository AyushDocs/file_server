import { useState } from 'react';
import { Card, DataTable } from './ui.jsx';
import { apiJson } from '../api.js';

export default function AuditLog({ apiKey }) {
  const [entries, setEntries] = useState([]);

  async function load() {
    if (!apiKey) return;
    try {
      const data = await apiJson('/audit?limit=50', { key: apiKey });
      setEntries(data.entries);
    } catch (err) {
      setEntries([]);
    }
  }

  if (!apiKey) return null;

  return (
    <Card
      title="Audit Log"
      actions={<button className="btn-secondary btn-sm" onClick={load}>Refresh</button>}
    >
      <DataTable
        columns={['Action', 'File', 'Time']}
        data={entries}
        empty="No audit entries yet."
        renderRow={(e) => (
          <>
            <td>{e.action}</td>
            <td className="muted">{e.file_id ?? '-'}</td>
            <td className="muted">{new Date(e.created_at).toLocaleString()}</td>
          </>
        )}
      />
    </Card>
  );
}