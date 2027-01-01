import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import type { Settings } from '@tev/shared';
import { errorText, get, send } from '../../api';

type Field = { key: keyof Settings; label: string; type: 'number' | 'time' | 'text' | 'bool'; hint?: string };

const FIELDS: Field[] = [
  { key: 'property_name', label: 'Property name', type: 'text' },
  { key: 'service_charge_pct', label: 'Service charge %', type: 'number' },
  { key: 'vat_pct', label: 'VAT %', type: 'number', hint: 'Set to 0 if not VAT-registered' },
  { key: 'sscl_pct', label: 'SSCL %', type: 'number' },
  { key: 'prices_tax_inclusive', label: 'Menu prices include tax', type: 'bool' },
  { key: 'discount_limit_pct', label: 'Discount limit % (above needs approval)', type: 'number' },
  { key: 'stock_count_tolerance_pct', label: 'Stock count tolerance %', type: 'number', hint: 'Count lines further off than this are flagged' },
  { key: 'overtime_daily_hours', label: 'Overtime after (hours a day)', type: 'number', hint: 'Used by the payroll summary' },
  { key: 'check_in_time', label: 'Check-in time', type: 'time' },
  { key: 'check_out_time', label: 'Check-out time', type: 'time' },
  { key: 'night_audit_time', label: 'Night audit time', type: 'time' },
  { key: 'currency', label: 'Currency', type: 'text' },
  { key: 'timezone', label: 'Time zone', type: 'text' },
];

export function SettingsPage() {
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => get<Settings>('/settings') });
  const [draft, setDraft] = useState<Settings | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (settings.data) setDraft(settings.data);
  }, [settings.data]);

  const save = useMutation({
    mutationFn: (patch: Partial<Settings>) => send<Settings>('PATCH', '/settings', patch),
    onSuccess: (data) => {
      qc.setQueryData(['settings'], data);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    },
  });

  if (!draft) return <div className="muted">Loading…</div>;

  function submit(e: FormEvent) {
    e.preventDefault();
    const changed = Object.fromEntries(
      Object.entries(draft!).filter(([k, v]) => settings.data?.[k as keyof Settings] !== v),
    ) as Partial<Settings>;
    if (Object.keys(changed).length) save.mutate(changed);
  }

  return (
    <div>
      <h2>Settings</h2>
      <form className="settings-form" onSubmit={submit}>
        {FIELDS.map((f) => (
          <label key={f.key} className={f.type === 'bool' ? 'check' : ''}>
            <span>
              {f.label}
              {f.hint && <span className="muted small"> — {f.hint}</span>}
            </span>
            {f.type === 'bool' ? (
              <input type="checkbox" checked={draft[f.key] as boolean} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.checked })} />
            ) : (
              <input
                type={f.type}
                step={f.type === 'number' ? '0.01' : undefined}
                value={String(draft[f.key])}
                onChange={(e) => setDraft({ ...draft, [f.key]: f.type === 'number' ? Number(e.target.value) : e.target.value })}
              />
            )}
          </label>
        ))}
        <div className="row">
          <button className="btn btn-primary" disabled={save.isPending}>Save changes</button>
          {saved && <span className="ok">Saved</span>}
        </div>
        {save.error && <div className="error">{errorText(save.error)}</div>}
      </form>
    </div>
  );
}
