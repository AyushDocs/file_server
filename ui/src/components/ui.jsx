export function Card({ title, actions, children }) {
  return (
    <div className="card">
      <div className="row" style={{ marginBottom: '0.5rem', alignItems: 'center' }}>
        <h2 style={{ margin: 0 }}>{title}</h2>
        {actions && <div className="row-static">{actions}</div>}
      </div>
      {children}
    </div>
  );
}

export function StatusBadge({ value }) {
  return <span className={`status status-${value}`}>{value}</span>;
}

export function DataTable({ columns, data, renderRow, empty }) {
  if (data.length === 0) {
    return <div className="empty">{empty ?? 'Nothing here yet.'}</div>;
  }
  return (
    <table>
      <thead>
        <tr>
          {columns.map((col) => (
            <th key={col}>{col}</th>
          ))}
        </tr>
      </thead>
      <tbody>{data.map((item, i) => (
        <tr key={item.id ?? i}>{renderRow(item)}</tr>
      ))}</tbody>
    </table>
  );
}

export function Message({ message }) {
  if (!message || !message.text) return null;
  return <div className={`msg ${message.ok ? 'ok' : 'err'}`}>{message.text}</div>;
}

export function TinyLoader({ children }) {
  return <div className="muted">{children}</div>;
}