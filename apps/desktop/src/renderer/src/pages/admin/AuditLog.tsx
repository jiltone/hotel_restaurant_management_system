import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { AuditEntryDto, Paged } from '@tev/shared';
import { errorText, get } from '../../api';

export function AuditLog() {
  const [entity, setEntity] = useState('');
  const q = useInfiniteQuery({
    queryKey: ['audit', entity],
    queryFn: ({ pageParam }) => get<Paged<AuditEntryDto>>('/audit-log', { entity: entity || undefined, cursor: pageParam, limit: 50 }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div>
      <h2>Audit log</h2>
      <div className="inline-form">
        <select value={entity} onChange={(e) => setEntity(e.target.value)}>
          <option value="">All records</option>
          <option value="users">Users</option>
          <option value="devices">Devices</option>
          <option value="settings">Settings</option>
          <option value="staff">Staff</option>
        </select>
      </div>
      <table className="table">
        <thead>
          <tr>
            <th>When</th>
            <th>Who</th>
            <th>Action</th>
            <th>Change</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="nowrap">{new Date(r.at).toLocaleString()}</td>
              <td>{r.username ?? '—'}</td>
              <td><code>{r.action}</code></td>
              <td className="diff">
                {r.before != null && <div><span className="muted">before </span><code>{JSON.stringify(r.before)}</code></div>}
                {r.after != null && <div><span className="muted">after </span><code>{JSON.stringify(r.after)}</code></div>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {q.hasNextPage && (
        <button className="btn" onClick={() => void q.fetchNextPage()} disabled={q.isFetchingNextPage}>Load more</button>
      )}
      {q.error && <div className="error">{errorText(q.error)}</div>}
    </div>
  );
}
