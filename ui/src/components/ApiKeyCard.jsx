import { useState } from 'react';
import { Card } from './ui.jsx';
import { getStoredKey, storeKey } from '../api.js';

export default function ApiKeyCard({ onSaved }) {
  const [value, setValue] = useState(getStoredKey);
  const [saved, setSaved] = useState('');

  function save() {
    const k = value.trim();
    if (!k) return;
    storeKey(k);
    setSaved(`Key saved (${k.slice(0, 12)}...)`);
    onSaved(k);
  }

  return (
    <Card title="API Key">
      <div className="row">
        <input
          type="password"
          placeholder="fs_..."
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <button className="btn-primary row-static" onClick={save}>
          Set
        </button>
      </div>
      <div className="muted" style={{ marginTop: '0.3rem' }}>
        {saved}
      </div>
    </Card>
  );
}