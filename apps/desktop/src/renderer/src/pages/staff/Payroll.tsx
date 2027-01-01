import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { formatHours, formatMoney, type PayrollSummaryDto } from '@tev/shared';
import { errorText, get } from '../../api';
import { useNav } from '../../nav';
import { csvCell, download, staffKey, useLocalToday } from './common';

/** The month's hours, overtime and service-charge shares — what the accountant needs to run pay. */
export function Payroll() {
  const today = useLocalToday();
  const nav = useNav();
  const [month, setMonth] = useState(today.slice(0, 7));
  const q = useQuery({ queryKey: staffKey('payroll', month), queryFn: () => get<PayrollSummaryDto>('/payroll/summary', { month }), enabled: /^\d{4}-\d{2}$/.test(month) });
  const d = q.data;
  const open = d?.rows.reduce((t, r) => t + r.openRecords, 0) ?? 0;

  const exportCsv = () => {
    if (!d) return;
    const head = ['Name', 'Position', 'Pay basis', 'Monthly salary', 'Hourly rate', 'Days worked', 'Hours worked', 'Regular hours', 'Overtime hours', 'Scheduled hours', 'Late starts', 'Open records', 'Service charge share'];
    const lines = d.rows.map((r) =>
      [r.fullName, r.position, r.payBasis, r.monthlySalary, r.hourlyRate, r.daysWorked, r.hoursWorked, r.regularHours, r.overtimeHours, r.scheduledHours, r.lateCount, r.openRecords, r.serviceChargeShare].map(csvCell).join(','),
    );
    download(`payroll-${d.month}.csv`, [head.join(','), ...lines].join('\r\n') + '\r\n');
  };

  return (
    <div className="p5">
      <div className="page-head">
        <div>
          <h2>Payroll summary</h2>
          <div className="muted">Hours, overtime and each person’s share of the service charge for the month. Pay itself is worked out by your accountant.</div>
        </div>
        <div className="row">
          <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
          <button className="btn" disabled={!d?.rows.length} onClick={exportCsv}>Export CSV</button>
        </div>
      </div>
      {q.error && <div className="error">{errorText(q.error)}</div>}
      {open > 0 && (
        <div className="error">
          {open} clock record{open === 1 ? ' is' : 's are'} still open this month. Fix {open === 1 ? 'it' : 'them'} on the <a href="#" onClick={(e) => (e.preventDefault(), nav.go('attendance'))}>Attendance</a> page before paying.
        </div>
      )}

      {d && (
        <div className="stat-row">
          <div><div className="muted small">Service charge pool</div><div className="stat">LKR {formatMoney(d.serviceChargePool)}</div></div>
          <div><div className="muted small">From rooms</div><div className="stat">{formatMoney(d.serviceChargeRooms)}</div></div>
          <div><div className="muted small">From restaurant</div><div className="stat">{formatMoney(d.serviceChargeRestaurant)}</div></div>
          <div><div className="muted small">Days worked (all staff)</div><div className="stat">{d.totalDaysWorked}</div></div>
        </div>
      )}

      {d && !d.rows.length ? (
        <div className="placeholder" style={{ marginTop: 14 }}>No staff or clock records for this month.</div>
      ) : (
        <table className="table" style={{ marginTop: 14 }}>
          <thead>
            <tr>
              <th>Staff</th>
              <th>Pay</th>
              <th className="right">Days</th>
              <th className="right">Hours</th>
              <th className="right">Overtime</th>
              <th className="right">Scheduled</th>
              <th className="right">Late</th>
              <th className="right">Service charge</th>
            </tr>
          </thead>
          <tbody>
            {d?.rows.map((r) => (
              <tr key={r.staffId}>
                <td>
                  <b>{r.fullName}</b> {r.openRecords > 0 && <span className="badge room-out_of_order">{r.openRecords} open</span>}
                  <div className="small muted">{r.position ?? ''}</div>
                </td>
                <td className="small">{r.payBasis === 'monthly' ? `${formatMoney(r.monthlySalary)} / month` : r.payBasis === 'hourly' ? `${formatMoney(r.hourlyRate)} / hour` : '—'}</td>
                <td className="right">{r.daysWorked}</td>
                <td className="right money">{formatHours(r.hoursWorked)}</td>
                <td className="right money">{r.overtimeHours ? formatHours(r.overtimeHours) : '—'}</td>
                <td className="right money">{formatHours(r.scheduledHours)}</td>
                <td className="right">{r.lateCount || '—'}</td>
                <td className="right money">{formatMoney(r.serviceChargeShare)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {d && <div className="muted small" style={{ marginTop: 10 }}>Overtime is time past {d.overtimeDailyHours} h in a day (change it in Settings). The service charge is shared by days worked.</div>}
    </div>
  );
}
