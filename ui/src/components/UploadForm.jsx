import { useState } from 'react';
import { Card } from './ui.jsx';
import { api } from '../api.js';

export default function UploadForm({ apiKey, onUploaded }) {
  const [files, setFiles] = useState([]);
  const [vis, setVis] = useState('public');
  const [progress, setProgress] = useState('');

  async function submit(e) {
    e.preventDefault();
    if (files.length === 0) return;
    setProgress(`Uploading 1/${files.length}...`);
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      setProgress(`Uploading ${i + 1}/${files.length}: ${file.name}...`);
      const form = new FormData();
      form.append('file', file);
      form.append('visibility', vis);
      try {
        const res = await api('/files/upload', {
          key: apiKey,
          method: 'POST',
          form,
        });
        if (!res.ok) {
          const text = await res.text();
          throw new Error(text);
        }
      } catch (err) {
        setProgress('');
        onUploaded(`Upload failed for ${file.name}: ${err.message}`, false);
        return;
      }
    }
    setProgress('');
    onUploaded(`Uploaded ${files.length} file(s).`, true);
    setFiles([]);
    onUploaded(null, null, true);
  }

  return (
    <Card title="Upload">
      <form onSubmit={submit}>
        <div className="row">
          <div>
            <label>File</label>
            <input
              type="file"
              multiple
              onChange={(e) => setFiles([...e.target.files])}
            />
          </div>
          <div style={{ maxWidth: '120px' }}>
            <label>Visibility</label>
            <select value={vis} onChange={(e) => setVis(e.target.value)}>
              <option value="public">Public</option>
              <option value="private">Private</option>
            </select>
          </div>
          <button className="btn-primary row-static" type="submit">
            Upload
          </button>
        </div>
      </form>
      <div className="muted" style={{ marginTop: '0.3rem' }}>
        {progress}
      </div>
    </Card>
  );
}