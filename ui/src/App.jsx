import { useState } from 'react';
import ApiKeyCard from './components/ApiKeyCard.jsx';
import UploadForm from './components/UploadForm.jsx';
import FileTable from './components/FileTable.jsx';
import BundleTable from './components/BundleTable.jsx';
import TagsPanel from './components/TagsPanel.jsx';
import AnalyticsPanel from './components/AnalyticsPanel.jsx';
import AuditLog from './components/AuditLog.jsx';
import { Message } from './components/ui.jsx';
import { getStoredKey } from './api.js';

export default function App() {
  const [apiKey, setApiKey] = useState(getStoredKey);
  const [message, setMessage] = useState(null);
  const [selectedIds, setSelectedIds] = useState([]);
  const [tagFilter, setTagFilter] = useState('');
  const [reloadNonce, setReloadNonce] = useState(0);

  function onMessage(text, ok = true, reload = false) {
    setMessage({ text, ok });
    if (reload) setReloadNonce((n) => n + 1);
  }

  function onSaved(key) {
    setApiKey(key);
    setReloadNonce((n) => n + 1);
  }

  return (
    <div className="container">
      <h1>File Server</h1>
      <Message message={message} />
      <ApiKeyCard onSaved={onSaved} />
      <UploadForm apiKey={apiKey} onUploaded={onMessage} />
      <FileTable
        apiKey={apiKey}
        onMessage={onMessage}
        selectedIds={selectedIds}
        setSelectedIds={setSelectedIds}
        tagFilter={tagFilter}
        setTagFilter={setTagFilter}
        reloadNonce={reloadNonce}
      />
      <TagsPanel apiKey={apiKey} onSelectTag={setTagFilter} onMessage={onMessage} />
      <BundleTable apiKey={apiKey} selectedFileIds={selectedIds} onMessage={onMessage} />
      <AnalyticsPanel apiKey={apiKey} />
      <AuditLog apiKey={apiKey} />
    </div>
  );
}