import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatDate, ROOM_STATUSES, type FrontDeskDto, type RoomStatus } from '@tev/shared';
import { errorText, get, send } from '../../api';
import { pmsKey, ROOM_STATUS_LABEL, useToday } from './common';

interface Task {
  id: string;
  roomNumber: string;
  task: string;
  status: string;
  dueDate: string;
  assigneeName: string | null;
}

const TASK_LABEL: Record<string, string> = {
  checkout_clean: 'Check-out clean',
  stayover_service: 'Stay-over service',
  deep_clean: 'Deep clean',
  repair: 'Repair',
};

export function Housekeeping() {
  const qc = useQueryClient();
  const today = useToday();
  const board = useQuery({ queryKey: pmsKey('front-desk'), queryFn: () => get<FrontDeskDto>('/front-desk') });
  const tasks = useQuery({ queryKey: pmsKey('hk-tasks'), queryFn: () => get<Task[]>('/housekeeping-tasks', { openOnly: 'true', date: today }) });
  const done = () => void qc.invalidateQueries({ queryKey: ['pms'] });
  const setStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: RoomStatus }) => send('PATCH', `/rooms/${id}/housekeeping`, { status }),
    onSuccess: done,
  });
  const setTask = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) => send('PATCH', `/housekeeping-tasks/${id}`, { status }),
    onSuccess: done,
  });

  return (
    <div>
      <h2>Housekeeping</h2>
      {(board.error || setStatus.error || setTask.error) && <div className="error">{errorText(board.error ?? setStatus.error ?? setTask.error)}</div>}

      <div className="panel">
        <h3>Open tasks ({tasks.data?.length ?? 0})</h3>
        {tasks.data?.length === 0 && <div className="muted small">Nothing to do. Tasks appear here when guests check out.</div>}
        {tasks.data?.map((t) => (
          <div key={t.id} className="list-row">
            <div>
              <strong>Room {t.roomNumber}</strong> · {TASK_LABEL[t.task] ?? t.task}
              <div className="muted small">
                Due {formatDate(t.dueDate)}
                {t.dueDate < today ? ' (overdue)' : ''} · {t.status.replace('_', ' ')}
                {t.assigneeName ? ` · ${t.assigneeName}` : ''}
              </div>
            </div>
            <span className="row">
              {t.status === 'pending' && <button className="btn btn-small" onClick={() => setTask.mutate({ id: t.id, status: 'in_progress' })}>Start</button>}
              <button className="btn btn-small" onClick={() => setTask.mutate({ id: t.id, status: 'done' })}>Done (clean)</button>
              <button className="btn btn-small btn-primary" onClick={() => setTask.mutate({ id: t.id, status: 'inspected' })}>Inspected</button>
            </span>
          </div>
        ))}
      </div>

      <h3>Rooms</h3>
      <div className="room-board">
        {board.data?.rooms.map((r) => (
          <div key={r.id} className={`room-tile room-${r.housekeepingStatus} ${r.occupiedBy ? 'occupied' : ''}`}>
            <div className="room-no">{r.number}</div>
            <div className="room-type">{r.roomTypeName}</div>
            <div className="room-guest">{r.occupiedBy ? `Occupied — ${r.occupiedBy.guestName}` : 'Vacant'}</div>
            <select value={r.housekeepingStatus} onChange={(e) => setStatus.mutate({ id: r.id, status: e.target.value as RoomStatus })}>
              {ROOM_STATUSES.map((s) => (
                <option key={s} value={s}>{ROOM_STATUS_LABEL[s]}</option>
              ))}
            </select>
          </div>
        ))}
      </div>
      {board.data?.rooms.length === 0 && <div className="muted">No rooms set up yet.</div>}
    </div>
  );
}
