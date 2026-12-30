import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import {
  addDays,
  nightsBetween,
  RESERVATION_SOURCES,
  SOURCE_LABELS,
  type AvailabilityDto,
  type GuestDto,
  type ReservationDto,
  type ReservationSource,
} from '@tev/shared';
import { errorText, get, send } from '../../api';
import { useNav } from '../../nav';
import { Money, pmsKey, useSettings, useToday } from './common';

interface Line {
  key: string;
  roomTypeId: string;
  ratePlanId: string | null;
  nightlyRate: string;
  roomId: string | null;
}

const EMPTY_GUEST = { fullName: '', phone: '', email: '', country: '', passportOrNic: '', notes: '' };

export function NewReservation() {
  const nav = useNav();
  const qc = useQueryClient();
  const today = useToday();
  const settings = useSettings();
  const p = nav.params;

  const [arrival, setArrival] = useState(p.arrival ?? today);
  const [departure, setDeparture] = useState(addDays(p.arrival ?? today, 1));
  const [adults, setAdults] = useState(2);
  const [children, setChildren] = useState(0);
  const [lines, setLines] = useState<Line[]>([]);
  const [guestMode, setGuestMode] = useState<'search' | 'new'>('search');
  const [guestQuery, setGuestQuery] = useState('');
  const [guest, setGuest] = useState<GuestDto | null>(null);
  const [newGuest, setNewGuest] = useState(EMPTY_GUEST);
  const [source, setSource] = useState<ReservationSource>('walk_in');
  const [externalRef, setExternalRef] = useState('');
  const [tentative, setTentative] = useState(false);
  const [requests, setRequests] = useState('');

  const nights = departure > arrival ? nightsBetween(arrival, departure) : 0;
  const avail = useQuery({
    queryKey: pmsKey('availability', arrival, departure),
    queryFn: () => get<AvailabilityDto>('/availability', { from: arrival, to: departure }),
    enabled: nights > 0,
  });
  const guests = useQuery({
    queryKey: pmsKey('guests', guestQuery),
    queryFn: () => get<GuestDto[]>('/guests', { q: guestQuery }),
    enabled: guestMode === 'search' && guestQuery.trim().length >= 2,
  });

  // Coming from the calendar with a room picked: pre-select it once availability loads.
  useEffect(() => {
    if (!p.roomId || !p.roomTypeId || lines.length || !avail.data) return;
    const t = avail.data.roomTypes.find((x) => x.roomTypeId === p.roomTypeId);
    if (t && t.freeRooms.some((r) => r.id === p.roomId)) {
      setLines([{ key: crypto.randomUUID(), roomTypeId: t.roomTypeId, ratePlanId: null, nightlyRate: t.rates[0].nightlyRate, roomId: p.roomId }]);
    }
  }, [avail.data, p.roomId, p.roomTypeId, lines.length]);

  // Drop lines whose room type has no space any more after a date change.
  const usedOf = (typeId: string) => lines.filter((l) => l.roomTypeId === typeId).length;

  const create = useMutation({
    mutationFn: () =>
      send<ReservationDto>('POST', '/reservations', {
        ...(guestMode === 'search' && guest
          ? { guestId: guest.id }
          : {
              guest: {
                fullName: newGuest.fullName,
                phone: newGuest.phone || null,
                email: newGuest.email || null,
                country: newGuest.country || null,
                passportOrNic: newGuest.passportOrNic || null,
                notes: newGuest.notes || null,
              },
            }),
        source,
        externalRef: externalRef || null,
        status: tentative ? 'tentative' : 'confirmed',
        arrival,
        departure,
        adults,
        children,
        specialRequests: requests || null,
        rooms: lines.map((l) => ({ roomTypeId: l.roomTypeId, ratePlanId: l.ratePlanId, nightlyRate: Number(l.nightlyRate), roomId: l.roomId })),
      }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['pms'] });
      nav.go('reservation', { id: r.id });
    },
  });

  const total = lines.reduce((s, l) => s + Number(l.nightlyRate || 0) * nights, 0);
  const capacity = lines.reduce(
    (s, l) => {
      const t = avail.data?.roomTypes.find((x) => x.roomTypeId === l.roomTypeId);
      return { adults: s.adults + (t?.maxAdults ?? 0), children: s.children + (t?.maxChildren ?? 0) };
    },
    { adults: 0, children: 0 },
  );
  const overCapacity = lines.length > 0 && (adults > capacity.adults || adults + children > capacity.adults + capacity.children);
  const guestReady = guestMode === 'search' ? !!guest : newGuest.fullName.trim().length > 0;
  const canSave = nights > 0 && lines.length > 0 && guestReady && !create.isPending;

  return (
    <div className="wizard">
      <div className="page-head">
        <h2>New reservation</h2>
        <button className="btn btn-ghost" onClick={() => nav.go('front-desk')}>Cancel</button>
      </div>

      <section className="panel">
        <h3>1. Dates & guests</h3>
        <div className="inline-form">
          <label className="field">
            Arrival
            <input
              type="date"
              value={arrival}
              onChange={(e) => {
                const v = e.target.value;
                setArrival(v);
                if (departure <= v) setDeparture(addDays(v, 1));
              }}
            />
          </label>
          <label className="field">
            Departure
            <input type="date" value={departure} min={addDays(arrival, 1)} onChange={(e) => setDeparture(e.target.value)} />
          </label>
          <label className="field">
            Nights
            <input type="number" min={1} value={nights || ''} onChange={(e) => setDeparture(addDays(arrival, Math.max(1, Number(e.target.value))))} />
          </label>
          <label className="field">
            Adults
            <input type="number" min={1} value={adults} onChange={(e) => setAdults(Math.max(1, Number(e.target.value)))} />
          </label>
          <label className="field">
            Children
            <input type="number" min={0} value={children} onChange={(e) => setChildren(Math.max(0, Number(e.target.value)))} />
          </label>
        </div>
      </section>

      <section className="panel">
        <h3>2. Rooms</h3>
        {avail.error && <div className="error">{errorText(avail.error)}</div>}
        {avail.data && avail.data.roomTypes.length === 0 && <div className="muted">No room types set up yet.</div>}
        {avail.data && avail.data.roomTypes.length > 0 && (
          <table className="table">
            <thead>
              <tr>
                <th>Room type</th>
                <th>Sleeps</th>
                <th>Free</th>
                <th>Rates (per night)</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {avail.data.roomTypes.map((t) => {
                const left = t.available - usedOf(t.roomTypeId);
                return (
                  <tr key={t.roomTypeId} className={left <= 0 ? 'inactive' : ''}>
                    <td>
                      <strong>{t.name}</strong>
                    </td>
                    <td>
                      {t.maxAdults} adults{t.maxChildren ? ` + ${t.maxChildren} children` : ''}
                    </td>
                    <td>
                      {left} of {t.totalRooms}
                    </td>
                    <td>
                      {t.rates.map((r) => (
                        <div key={r.ratePlanId ?? 'base'} className="small">
                          {r.name}
                          {r.mealPlan ? ` (${r.mealPlan})` : ''}: <Money value={r.nightlyRate} />
                        </div>
                      ))}
                    </td>
                    <td className="right">
                      <button
                        className="btn btn-small"
                        disabled={left <= 0}
                        onClick={() =>
                          setLines([
                            ...lines,
                            { key: crypto.randomUUID(), roomTypeId: t.roomTypeId, ratePlanId: t.rates[0].ratePlanId, nightlyRate: t.rates[0].nightlyRate, roomId: null },
                          ])
                        }
                      >
                        + Add
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        {lines.length > 0 && avail.data && (
          <div className="lines">
            {lines.map((l) => {
              const t = avail.data!.roomTypes.find((x) => x.roomTypeId === l.roomTypeId);
              if (!t) return null;
              const takenByOthers = new Set(lines.filter((o) => o.key !== l.key && o.roomId).map((o) => o.roomId));
              return (
                <div key={l.key} className="line">
                  <strong>{t.name}</strong>
                  <select
                    value={l.ratePlanId ?? ''}
                    onChange={(e) => {
                      const rate = t.rates.find((r) => (r.ratePlanId ?? '') === e.target.value)!;
                      setLines(lines.map((x) => (x.key === l.key ? { ...x, ratePlanId: rate.ratePlanId, nightlyRate: rate.nightlyRate } : x)));
                    }}
                  >
                    {t.rates.map((r) => (
                      <option key={r.ratePlanId ?? 'base'} value={r.ratePlanId ?? ''}>
                        {r.name}
                        {r.mealPlan ? ` (${r.mealPlan})` : ''}
                      </option>
                    ))}
                  </select>
                  <label className="row small">
                    Rate
                    <input
                      className="num-input"
                      type="number"
                      min={0}
                      value={l.nightlyRate}
                      onChange={(e) => setLines(lines.map((x) => (x.key === l.key ? { ...x, nightlyRate: e.target.value } : x)))}
                    />
                  </label>
                  <select value={l.roomId ?? ''} onChange={(e) => setLines(lines.map((x) => (x.key === l.key ? { ...x, roomId: e.target.value || null } : x)))}>
                    <option value="">Assign room later</option>
                    {t.freeRooms
                      .filter((r) => !takenByOthers.has(r.id))
                      .map((r) => (
                        <option key={r.id} value={r.id}>
                          Room {r.number} ({r.housekeepingStatus.replace('_', ' ')})
                        </option>
                      ))}
                  </select>
                  <button className="btn btn-small btn-danger" onClick={() => setLines(lines.filter((x) => x.key !== l.key))}>Remove</button>
                </div>
              );
            })}
            {overCapacity && <div className="warn-text">These rooms sleep {capacity.adults} adults{capacity.children ? ` + ${capacity.children} children` : ''} — check the guest count.</div>}
          </div>
        )}
      </section>

      <section className="panel">
        <h3>3. Guest</h3>
        <div className="row" style={{ marginBottom: 10 }}>
          <button className={`btn btn-small ${guestMode === 'search' ? 'btn-primary' : ''}`} onClick={() => setGuestMode('search')}>Returning guest</button>
          <button className={`btn btn-small ${guestMode === 'new' ? 'btn-primary' : ''}`} onClick={() => { setGuestMode('new'); setGuest(null); }}>New guest</button>
        </div>
        {guestMode === 'search' ? (
          <div>
            {guest ? (
              <div className="list-row">
                <div>
                  <strong>{guest.fullName}</strong>
                  <div className="muted small">{[guest.phone, guest.email, guest.country].filter(Boolean).join(' · ')}</div>
                </div>
                <button className="btn btn-small" onClick={() => setGuest(null)}>Change</button>
              </div>
            ) : (
              <>
                <input placeholder="Search name, phone, email or passport…" value={guestQuery} onChange={(e) => setGuestQuery(e.target.value)} style={{ width: 360 }} />
                <div className="search-results">
                  {guests.data?.map((g) => (
                    <button key={g.id} className="list-row as-button" onClick={() => setGuest(g)}>
                      <span>
                        <strong>{g.fullName}</strong> <span className="muted small">{[g.phone, g.country].filter(Boolean).join(' · ')}</span>
                      </span>
                      <span className="muted small">{g.stayCount ?? 0} stay(s)</span>
                    </button>
                  ))}
                  {guests.data?.length === 0 && (
                    <div className="muted small">
                      No match. <button className="link" onClick={() => { setGuestMode('new'); setNewGuest({ ...EMPTY_GUEST, fullName: guestQuery }); }}>Create “{guestQuery}”</button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="form-grid">
            <label className="field">Full name *<input value={newGuest.fullName} onChange={(e) => setNewGuest({ ...newGuest, fullName: e.target.value })} /></label>
            <label className="field">Phone<input value={newGuest.phone} onChange={(e) => setNewGuest({ ...newGuest, phone: e.target.value })} /></label>
            <label className="field">Email<input type="email" value={newGuest.email} onChange={(e) => setNewGuest({ ...newGuest, email: e.target.value })} /></label>
            <label className="field">Country<input value={newGuest.country} onChange={(e) => setNewGuest({ ...newGuest, country: e.target.value })} /></label>
            <label className="field">Passport / NIC<input value={newGuest.passportOrNic} onChange={(e) => setNewGuest({ ...newGuest, passportOrNic: e.target.value })} /></label>
            <label className="field">Notes (preferences, allergies)<input value={newGuest.notes} onChange={(e) => setNewGuest({ ...newGuest, notes: e.target.value })} /></label>
          </div>
        )}
      </section>

      <section className="panel">
        <h3>4. Booking details</h3>
        <div className="form-grid">
          <label className="field">
            Source
            <select value={source} onChange={(e) => setSource(e.target.value as ReservationSource)}>
              {RESERVATION_SOURCES.map((s) => (
                <option key={s} value={s}>{SOURCE_LABELS[s]}</option>
              ))}
            </select>
          </label>
          <label className="field">OTA / external reference<input value={externalRef} onChange={(e) => setExternalRef(e.target.value)} placeholder="e.g. Booking.com number" /></label>
          <label className="field wide">Special requests<input value={requests} onChange={(e) => setRequests(e.target.value)} /></label>
          <label className="check-row">
            <input type="checkbox" checked={tentative} onChange={(e) => setTentative(e.target.checked)} /> Tentative (not yet confirmed)
          </label>
        </div>
      </section>

      <div className="summary-bar">
        <div>
          {nights} night(s) · {lines.length} room(s) · Room total <Money value={total} currency={settings.data?.currency} />
          {settings.data && !settings.data.prices_tax_inclusive && settings.data.service_charge_pct > 0 && (
            <span className="muted small"> + {settings.data.service_charge_pct}% service charge</span>
          )}
        </div>
        <button className="btn btn-primary" disabled={!canSave} onClick={() => create.mutate()}>
          {create.isPending ? 'Saving…' : 'Create reservation'}
        </button>
      </div>
      {create.error && <div className="error">{errorText(create.error)}</div>}
    </div>
  );
}
