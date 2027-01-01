import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  formatDate,
  HK_STATUS_LABELS,
  HK_TASK_LABELS,
  HK_TASKS,
  ROOM_STATUSES,
  type FrontDeskDto,
  type HkTask,
  type HousekeepingTaskDto,
  type RoomStatus,
  type TimeClockStaffDto,
} from '@tev/shared';
import { errorText, get, send } from '../../api';
import { pmsKey, ROOM_STATUS_LABEL, useToday } from './common';

export function Housekeeping() {
  const qc = useQueryClient();
  const today = useToday();
  const [who, setWho] = useState('');
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const board = useQuery({ queryKey: pmsKey('front-desk'), queryFn: () => get<FrontDeskDto>('/front-desk') });
  const tasks = useQuery({
    queryKey: pmsKey('hk-tasks', today, who),
    queryFn: () => get<HousekeepingTaskDto[]>('/housekeeping-tasks', { openOnly: 'true', date: today, ...(who ? { assignedTo: who } : {}) }),
  });
  // Everyone who works here (the time-clock list is open to every role).
  const people = useQuery({ queryKey: ['staff', 'time-clock'], queryFn: () => get<TimeClockStaffDto[]>('/time-clock') });
  const done = () => {
    void qc.invalidateQueries({ queryKey: ['pms'] });
  };
  const setStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: RoomStatus }) => send('PATCH', `/rooms/${id}/housekeeping`, { status }),
    onSuccess: done,
  });
  const setTask = useMutation({
    mutationFn: ({ id, ...body }: { id: string; status?: string; assignedTo?: string | null }) => send('PATCH', `/housekeeping-tasks/${id}`, body),
    onSuccess: done,
  });
  const stayover = useMutation({
    mutationFn: () => send<{ created: number; alreadyThere: number }>('POST', '/housekeeping-tasks/stayover', { date: today }),
    onSuccess: (r) => {
      setNote(r.created ? `Added ${r.created} stay-over task${r.created === 1 ? '' : 's'}.` : r.alreadyThere ? 'Every occupied room already has its stay-over task today.' : 'No rooms have guests staying over tonight.');
      done();
    },
  });
  const err = board.error ?? tasks.error ?? setStatus.error ?? setTask.error ?? stayover.error;

  return (
    <div className="p5">
      <div className="page-head">
        <div>
          <h2>Housekeeping</h2>
          <div className="muted">Check-out cleans appear when guests leave. Add stay-over service each morning, or any task by hand.</div>
        </div>
        <div className="row">
          <button className="btn" disabled={stayover.isPending} onClick={() => (setNote(null), stayover.mutate())}>Create stay-over tasks</button>
          <button className="btn btn-primary" onClick={() => setAdding(true)}>New task</button>
        </div>
      </div>
      {err && <div className="error">{errorText(err)}</div>}
      {note && <div className="notice">{note}</div>}

      <div className="panel">
        <div className="page-head" style={{ marginBottom: 4 }}>
          <h3>Open tasks ({tasks.data?.length ?? 0})</h3>
          <select value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">Everyone’s tasks</option>
            {people.data?.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
          </select>
        </div>
        {tasks.data?.length === 0 && <div className="muted small">Nothing to do.</div>}
        {tasks.data?.map((t) => (
          <div key={t.id} className="list-row">
            <div>
              <strong>Room {t.roomNumber}</strong> · {HK_TASK_LABELS[t.task]} <span className={`badge hk-${t.status}`}>{HK_STATUS_LABELS[t.status]}</span>
              <div className="muted small">
                Due {formatDate(t.dueDate)}
                {t.dueDate < today ? ' (overdue)' : ''}
                {t.notes ? ` · ${t.notes}` : ''}
              </div>
            </div>
            <span className="row">
              <select value={t.assignedTo ?? ''} onChange={(e) => setTask.mutate({ id: t.id, assignedTo: e.target.value || null })}>
                <option value="">Not assigned</option>
                {people.data?.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
                {t.assignedTo && !people.data?.some((p) => p.id === t.assignedTo) && <option value={t.assignedTo}>{t.assigneeName}</option>}
              </select>
              {t.status === 'pending' && <button className="btn btn-small" onClick={() => setTask.mutate({ id: t.id, status: 'in_progress' })}>Start</button>}
              <button className="btn btn-small" onClick={() => setTask.mutate({ id: t.id, status: 'done' })}>{t.task === 'repair' ? 'Fixed' : 'Done (clean)'}</button>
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
      {adding && board.data && <NewTaskSheet rooms={board.data.rooms} people={people.data ?? []} today={today} onClose={() => setAdding(false)} />}
    </div>
  );
}

function NewTaskSheet({ rooms, people, today, onClose }: { rooms: FrontDeskDto['rooms']; people: TimeClockStaffDto[]; today: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [roomId, setRoomId] = useState('');
  const [task, setTask] = useState<HkTask>('deep_clean');
  const [dueDate, setDueDate] = useState(today);
  const [assignedTo, setAssignedTo] = useState('');
  const [notes, setNotes] = useState('');
  const create = useMutation({
    mutationFn: () => send('POST', '/housekeeping-tasks', { roomId, task, dueDate, assignedTo: assignedTo || null, notes: notes.trim() || null }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['pms'] });
      onClose();
    },
  });
  return (
    <div className="overlay" onClick={onClose}>
      <form className="sheet small-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => (e.preventDefault(), roomId && create.mutate())}>
        <h3>New housekeeping task</h3>
        <div className="form-grid one">
          <label className="field">Room
            <select value={roomId} onChange={(e) => setRoomId(e.target.value)} autoFocus>
              <option value="">Choose…</option>
              {rooms.map((r) => <option key={r.id} value={r.id}>{r.number} — {r.roomTypeName}</option>)}
            </select>
          </label>
          <label className="field">Task
            <select value={task} onChange={(e) => setTask(e.target.value as HkTask)}>
              {HK_TASKS.map((t) => <option key={t} value={t}>{HK_TASK_LABELS[t]}</option>)}
            </select>
          </label>
          {task === 'repair' && <div className="muted small">The room is marked out of order until the repair is done.</div>}
          <label className="field">Due<input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></label>
          <label className="field">Assign to
            <select value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)}>
              <option value="">Not assigned</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
            </select>
          </label>
          <label className="field">Notes<textarea className="textarea" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={task === 'repair' ? 'What is broken?' : ''} /></label>
        </div>
        {create.error && <div className="error">{errorText(create.error)}</div>}
        <div className="sheet-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={create.isPending || !roomId}>Add task</button>
        </div>
      </form>
    </div>
  );
}
