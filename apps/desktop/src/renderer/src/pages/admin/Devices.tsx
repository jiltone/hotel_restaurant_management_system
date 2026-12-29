import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { DeviceDto } from '@tev/shared';
import { errorText, get, send } from '../../api';

export function Devices() {
  const qc = useQueryClient();
  const devices = useQuery({ queryKey: ['devices'], queryFn: () => get<DeviceDto[]>('/devices') });
  const [thisDevice, setThisDevice] = useState<string | null>(null);
  useEffect(() => {
    void window.tev.config.get().then((c) => setThisDevice(c.deviceId));
  }, []);
  const revoke = useMutation({
    mutationFn: (id: string) => send<DeviceDto>('DELETE', `/devices/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['devices'] }),
  });

  return (
    <div>
      <h2>Devices</h2>
      <p className="muted">
        Terminals register themselves the first time someone signs in with a password. Revoking a device signs it out
        immediately and blocks it from signing in again.
      </p>
      {revoke.error && <div className="error">{errorText(revoke.error)}</div>}
      <table className="table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Type</th>
            <th>Last seen</th>
            <th>Status</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {devices.data?.map((d) => (
            <tr key={d.id} className={d.revokedAt ? 'inactive' : ''}>
              <td>{d.name}{d.id === thisDevice && <span className="tag">this terminal</span>}</td>
              <td>{d.kind}</td>
              <td>{d.lastSeenAt ? new Date(d.lastSeenAt).toLocaleString() : '—'}</td>
              <td>{d.revokedAt ? `Revoked ${new Date(d.revokedAt).toLocaleDateString()}` : 'Active'}</td>
              <td className="right">
                {!d.revokedAt && d.id !== thisDevice && (
                  <button
                    className="btn btn-small btn-danger"
                    onClick={() => {
                      if (confirm(`Revoke "${d.name}"? It will be signed out immediately.`)) revoke.mutate(d.id);
                    }}
                  >
                    Revoke
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {devices.error && <div className="error">{errorText(devices.error)}</div>}
    </div>
  );
}
