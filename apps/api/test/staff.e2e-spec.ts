import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import {
  addDays,
  localDate,
  zonedInstant,
  type AttendanceDto,
  type ClockResultDto,
  type HousekeepingTaskDto,
  type PayrollSummaryDto,
  type ShiftDto,
  type StaffDto,
  type TimeClockStaffDto,
} from '@tev/shared';
import { createUser, login, prisma, resetDb, startApp } from './helpers';

const TZ = 'Asia/Colombo';

describe('Staff, shifts, attendance, housekeeping and payroll (Phase 5)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let owner: string;
  let manager: string;
  let reception: string;
  let waiter: string;
  let waiterUserId: string;

  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const post = (t: string, path: string, body: object = {}) => request(http).post(`/v1${path}`).set(auth(t)).send(body);
  const patch = (t: string, path: string, body: object) => request(http).patch(`/v1${path}`).set(auth(t)).send(body);
  const del = (t: string, path: string, body: object = {}) => request(http).delete(`/v1${path}`).set(auth(t)).send(body);
  const get = (t: string, path: string) => request(http).get(`/v1${path}`).set(auth(t));
  const addStaff = async (fullName: string, extra: object = {}) =>
    (await post(owner, '/staff', { fullName, position: 'Housekeeping', ...extra }).expect(201)).body as StaffDto;

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
  });
  beforeEach(async () => {
    await resetDb();
    const tok = async (role: 'owner' | 'manager' | 'reception' | 'waiter') => {
      const u = await createUser(role);
      return { token: (await login(app, u.username, u.password)).accessToken, id: u.user.id };
    };
    owner = (await tok('owner')).token;
    manager = (await tok('manager')).token;
    reception = (await tok('reception')).token;
    const w = await tok('waiter');
    waiter = w.token;
    waiterUserId = w.id;
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('keeps staff records, PINs and payroll to managers; everyone sees the time clock', async () => {
    const nimal = await addStaff('Nimal Perera', { clockPin: '1234', monthlySalary: 60000 });
    expect(nimal.hasClockPin).toBe(true);
    expect(JSON.stringify(nimal)).not.toContain('argon2');

    await post(waiter, '/staff', { fullName: 'X' }).expect(403);
    await get(waiter, '/payroll/summary?month=2026-11').expect(403);
    expect((await get(waiter, '/staff').expect(200)).body).toEqual([]); // login not linked to a person yet
    const board = (await get(waiter, '/time-clock').expect(200)).body as TimeClockStaffDto[];
    expect(board.map((b) => b.fullName)).toEqual(['Nimal Perera']);

    // Linked to a staff record, the waiter sees only their own.
    const kasun = await addStaff('Kasun Silva', { position: 'Waiter' });
    await prisma.user.update({ where: { id: waiterUserId }, data: { staffId: kasun.id } });
    const waiterAgain = (await login(app, (await prisma.user.findUniqueOrThrow({ where: { id: waiterUserId } })).username, 'correct-horse-battery')).accessToken;
    const own = (await get(waiterAgain, '/staff').expect(200)).body as StaffDto[];
    expect(own.map((s) => s.fullName)).toEqual(['Kasun Silva']);
    expect(own[0].usernames).toHaveLength(1);

    // The audit log records that a PIN changed, never the PIN or its hash.
    await patch(manager, `/staff/${nimal.id}`, { clockPin: '4321' }).expect(200);
    const entry = await prisma.auditLog.findFirstOrThrow({ where: { action: 'staff.clock_pin' } });
    expect(JSON.stringify(entry)).not.toMatch(/4321|argon2/);
  });

  it('clocks people in and out by PIN, and pauses after repeated wrong PINs', async () => {
    const noPin = await addStaff('No Pin');
    await post(reception, '/time-clock', { staffId: noPin.id, pin: '1111' }).expect(400);

    const sunil = await addStaff('Sunil Fernando', { clockPin: '2468' });
    const wrong = await post(reception, '/time-clock', { staffId: sunil.id, pin: '0000' }).expect(403); // not 401: the terminal stays signed in
    expect(wrong.body.message).toBe('Wrong PIN');

    const clockIn = (await post(reception, '/time-clock', { staffId: sunil.id, pin: '2468' }).expect(200)).body as ClockResultDto;
    expect(clockIn.action).toBe('in');
    const board = (await get(waiter, '/time-clock').expect(200)).body as TimeClockStaffDto[];
    expect(board.find((b) => b.id === sunil.id)?.onDutySince).toBe(clockIn.at);

    const clockOut = (await post(reception, '/time-clock', { staffId: sunil.id, pin: '2468' }).expect(200)).body as ClockResultDto;
    expect(clockOut.action).toBe('out');
    expect(clockOut.hours).toBeGreaterThanOrEqual(0);
    expect(await prisma.attendance.count({ where: { staffId: sunil.id, clockOut: { not: null } } })).toBe(1);

    // Five wrong PINs → even the right one is refused for a while.
    const priya = await addStaff('Priya', { clockPin: '1357' });
    for (let i = 0; i < 5; i++) await post(reception, '/time-clock', { staffId: priya.id, pin: '9999' }).expect(403);
    await post(reception, '/time-clock', { staffId: priya.id, pin: '1357' }).expect(429);
  });

  it('never opens two records when two terminals clock the same person at once', async () => {
    const s = await addStaff('Ruwan', { clockPin: '8642' });
    const [a, b] = await Promise.all([
      post(reception, '/time-clock', { staffId: s.id, pin: '8642' }),
      post(manager, '/time-clock', { staffId: s.id, pin: '8642' }),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect([a.body.action, b.body.action].sort()).toEqual(['in', 'out']);
    expect(await prisma.attendance.count({ where: { staffId: s.id } })).toBe(1);
  });

  it('refuses to clock in over a forgotten clock-out until a manager fixes it', async () => {
    const s = await addStaff('Dilani', { clockPin: '5555' });
    const yesterday = new Date(Date.now() - 20 * 3_600_000);
    await prisma.attendance.create({ data: { id: randomUUID(), staffId: s.id, clockIn: yesterday } });
    const blocked = await post(reception, '/time-clock', { staffId: s.id, pin: '5555' }).expect(409);
    expect(blocked.body.message).toContain('never clocked out');

    const [rec] = (await get(manager, `/attendance?from=${localDate(TZ, yesterday)}&to=${localDate(TZ)}`).expect(200)).body as AttendanceDto[];
    expect(rec.missingClockOut).toBe(true);
    await patch(manager, `/attendance/${rec.id}`, { clockOut: new Date(yesterday.getTime() + 8 * 3_600_000).toISOString() }).expect(400); // reason required
    await patch(reception, `/attendance/${rec.id}`, { clockOut: new Date(yesterday.getTime() + 8 * 3_600_000).toISOString(), note: 'Forgot' }).expect(403);
    const fixed = (await patch(manager, `/attendance/${rec.id}`, { clockOut: new Date(yesterday.getTime() + 8 * 3_600_000).toISOString(), note: 'Forgot to clock out' }).expect(200)).body as AttendanceDto;
    expect(fixed).toMatchObject({ hours: 8, edited: true, missingClockOut: false, note: 'Forgot to clock out' });
    expect((await post(reception, '/time-clock', { staffId: s.id, pin: '5555' }).expect(200)).body.action).toBe('in');
  });

  it('lets managers add and remove records by hand, without overlaps', async () => {
    const s = await addStaff('Chamara');
    const day = addDays(localDate(TZ), -3);
    const at = (t: string) => zonedInstant(day, t, TZ).toISOString();
    await post(manager, '/attendance', { staffId: s.id, clockIn: at('09:00'), clockOut: at('17:00') }).expect(400); // note required
    const rec = (await post(manager, '/attendance', { staffId: s.id, clockIn: at('09:00'), clockOut: at('17:00'), note: 'Paper timesheet' }).expect(201)).body as AttendanceDto;
    expect(rec).toMatchObject({ source: 'manual', hours: 8, date: day });

    const overlap = await post(manager, '/attendance', { staffId: s.id, clockIn: at('16:00'), clockOut: at('18:00'), note: 'Duplicate' }).expect(409);
    expect(overlap.body.message).toContain('overlaps another attendance record');

    await del(manager, `/attendance/${rec.id}`, {}).expect(400); // reason required
    await del(manager, `/attendance/${rec.id}`, { reason: 'Entered twice' }).expect(204);
    const gone = await prisma.auditLog.findFirstOrThrow({ where: { action: 'attendance.delete', entityId: rec.id } });
    expect(JSON.stringify(gone.after)).toContain('Entered twice');
  });

  it('plans shifts: overnight shifts, no double-rostering, copy a week', async () => {
    const s = await addStaff('Night Guard');
    const monday = '2027-01-04';
    const night = (await post(manager, '/shifts', { staffId: s.id, date: monday, start: '22:00', end: '06:00', roleNote: 'Security' }).expect(201)).body as ShiftDto;
    expect(night).toMatchObject({ date: monday, start: '22:00', end: '06:00', hours: 8 });
    expect(night.endsAt).toBe(zonedInstant(addDays(monday, 1), '06:00', TZ).toISOString());

    const clash = await post(manager, '/shifts', { staffId: s.id, date: addDays(monday, 1), start: '05:00', end: '09:00' }).expect(409);
    expect(clash.body.message).toBe('That person already has a shift at that time');
    await post(reception, '/shifts', { staffId: s.id, date: monday, start: '09:00', end: '17:00' }).expect(403);

    await post(manager, '/shifts', { staffId: s.id, date: addDays(monday, 2), start: '22:00', end: '06:00' }).expect(201);
    await post(manager, '/shifts/copy-week', { fromWeek: addDays(monday, 1), toWeek: addDays(monday, 7) }).expect(400); // not a Monday
    // Already one shift in the target week that clashes with the copy of Monday's.
    await post(manager, '/shifts', { staffId: s.id, date: addDays(monday, 7), start: '23:00', end: '02:00' }).expect(201);
    const copy = await post(manager, '/shifts/copy-week', { fromWeek: monday, toWeek: addDays(monday, 7) }).expect(200);
    expect(copy.body).toEqual({ copied: 1, skipped: 1 });

    const week2 = (await get(reception, `/shifts?from=${addDays(monday, 7)}&to=${addDays(monday, 13)}`).expect(200)).body as ShiftDto[];
    expect(week2).toEqual([]); // reception's login is not linked to this person — they see only their own
    const all = (await get(manager, `/shifts?from=${addDays(monday, 7)}&to=${addDays(monday, 13)}`).expect(200)).body as ShiftDto[];
    expect(all.map((x) => `${x.date} ${x.start}-${x.end}`)).toEqual(['2027-01-11 23:00-02:00', '2027-01-13 22:00-06:00']);
  });

  it('adds up one month of attendance: hours, overtime, lateness and the service-charge share', async () => {
    const month = '2026-11';
    const anura = await addStaff('Anura (monthly)', { monthlySalary: 75000 });
    const malini = await addStaff('Malini (hourly)', { hourlyRate: 450 });
    const gone = await addStaff('Left in October');
    await patch(owner, `/staff/${gone.id}`, { archived: true }).expect(200);

    const rows: { id: string; staffId: string; clockIn: Date; clockOut: Date | null; source: string }[] = [];
    const rec = (staffId: string, day: string, from: string, to: string | null) =>
      rows.push({ id: randomUUID(), staffId, clockIn: zonedInstant(day, from, TZ), clockOut: to ? zonedInstant(day, to, TZ) : null, source: 'manual' });
    // Anura: 20 normal days, 2 long days (2h overtime each), 1 day 20 minutes late for his 09:00 shift.
    const days = Array.from({ length: 30 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`);
    days.slice(0, 20).forEach((d) => rec(anura.id, d, '09:00', '17:00'));
    rec(anura.id, days[20], '09:00', '19:00');
    rec(anura.id, days[21], '09:00', '19:00');
    rec(anura.id, days[22], '09:20', '17:00');
    // Malini: 10 mornings of 4 hours, plus a record left open (not counted, flagged).
    days.slice(0, 10).forEach((d) => rec(malini.id, d, '08:00', '12:00'));
    rec(malini.id, days[28], '08:00', null);
    // Outside the month: ignored.
    rec(anura.id, '2026-12-01', '09:00', '17:00');
    await prisma.attendance.createMany({ data: rows });
    await prisma.shift.createMany({
      data: days.slice(0, 23).map((d) => ({ id: randomUUID(), staffId: anura.id, startsAt: zonedInstant(d, '09:00', TZ), endsAt: zonedInstant(d, '17:00', TZ) })),
    });
    // Service charge collected in the month: one paid restaurant bill.
    await prisma.bill.create({
      data: { id: randomUUID(), number: 'B-TEST-1', subtotal: 3300, serviceCharge: 330, total: 3630, status: 'paid', businessDate: new Date('2026-11-15T00:00:00Z'), closedAt: zonedInstant('2026-11-15', '20:00', TZ) },
    });

    const sum = (await get(manager, `/payroll/summary?month=${month}`).expect(200)).body as PayrollSummaryDto;
    expect(sum).toMatchObject({ from: '2026-11-01', to: '2026-12-01', overtimeDailyHours: 8, serviceChargePool: '330.00', totalDaysWorked: 33 });
    expect(sum.rows.map((r) => r.fullName)).toEqual(['Anura (monthly)', 'Malini (hourly)']); // archived, no hours → left out
    const a = sum.rows[0];
    const m = sum.rows[1];
    expect(a).toMatchObject({ payBasis: 'monthly', daysWorked: 23, hoursWorked: 187.67, overtimeHours: 4, regularHours: 183.67, scheduledHours: 184, lateCount: 1, openRecords: 0, serviceChargeShare: '230.00' });
    expect(m).toMatchObject({ payBasis: 'hourly', hourlyRate: '450.00', daysWorked: 10, hoursWorked: 40, overtimeHours: 0, openRecords: 1, serviceChargeShare: '100.00' });
  });

  it('creates, assigns and finishes housekeeping tasks; stay-over tasks once per room per day', async () => {
    const today = localDate(TZ);
    const type = (await post(owner, '/room-types', { name: 'Cabana', maxAdults: 2, baseRate: 18000 }).expect(201)).body;
    const room101 = (await post(owner, '/rooms', { number: '101', roomTypeId: type.id }).expect(201)).body.id as string;
    const room102 = (await post(owner, '/rooms', { number: '102', roomTypeId: type.id }).expect(201)).body.id as string;
    const maid = await addStaff('Kamala');

    await post(waiter, '/housekeeping-tasks', { roomId: room102, task: 'deep_clean', dueDate: today }).expect(403);
    const repair = (await post(reception, '/housekeeping-tasks', { roomId: room102, task: 'repair', dueDate: today, notes: 'AC leaking', assignedTo: maid.id }).expect(201)).body as HousekeepingTaskDto;
    expect(repair).toMatchObject({ roomNumber: '102', status: 'pending', assigneeName: 'Kamala' });
    expect((await prisma.room.findUniqueOrThrow({ where: { id: room102 } })).housekeepingStatus).toBe('out_of_order');
    const done = (await patch(reception, `/housekeeping-tasks/${repair.id}`, { status: 'done' }).expect(200)).body as HousekeepingTaskDto;
    expect(done.completedAt).not.toBeNull();
    expect((await prisma.room.findUniqueOrThrow({ where: { id: room102 } })).housekeepingStatus).toBe('clean');

    // A guest staying two nights in 101 → one stay-over task for the middle day, however often it is asked for.
    const r = (await post(reception, '/reservations', {
      guest: { fullName: 'Anna Schmidt' }, source: 'walk_in', arrival: today, departure: addDays(today, 2), adults: 2, rooms: [{ roomTypeId: type.id }],
    }).expect(201)).body;
    await post(reception, `/reservations/${r.id}/assign-room`, { reservationRoomId: r.rooms[0].id, roomId: room101 }).expect(200);
    await post(reception, `/reservations/${r.id}/check-in`).expect(200);
    expect((await post(reception, '/housekeeping-tasks/stayover', { date: today }).expect(200)).body.created).toBe(0); // arrival day
    expect((await post(reception, '/housekeeping-tasks/stayover', { date: addDays(today, 1) }).expect(200)).body).toEqual({ created: 1, alreadyThere: 0 });
    expect((await post(reception, '/housekeeping-tasks/stayover', { date: addDays(today, 1) }).expect(200)).body).toEqual({ created: 0, alreadyThere: 1 });
    await post(reception, '/housekeeping-tasks', { roomId: room101, task: 'stayover_service', dueDate: addDays(today, 1) }).expect(400);

    const mine = (await get(reception, `/housekeeping-tasks?assignedTo=${maid.id}`).expect(200)).body as HousekeepingTaskDto[];
    expect(mine.map((t) => t.task)).toEqual(['repair']);
  });
});
