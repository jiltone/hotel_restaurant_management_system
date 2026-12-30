import { useEffect, useState } from 'react';
import type { PrinterConfig, PrinterInfo } from '../../../../preload/api';

/** Choose this terminal's receipt and kitchen-ticket printers. Saved on this PC only. */
export function PrintersDialog({ onClose }: { onClose: () => void }) {
  const [printers, setPrinters] = useState<PrinterInfo[] | null>(null);
  const [cfg, setCfg] = useState<PrinterConfig | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    void window.tev.print.printers().then(setPrinters);
    void window.tev.print.getConfig().then(setCfg);
  }, []);

  async function save() {
    if (!cfg) return;
    setCfg(await window.tev.print.setConfig(cfg));
    onClose();
  }

  async function test(kind: 'receipt' | 'kot') {
    if (!cfg) return;
    await window.tev.print.setConfig(cfg);
    const r = await window.tev.print.html(
      `<!doctype html><html><body style="font-family:Consolas,monospace;font-size:11pt;margin:3mm">Thattagala Ella<br>${kind === 'kot' ? 'Kitchen ticket' : 'Receipt'} printer test<br>${new Date().toLocaleString('en-GB')}</body></html>`,
      kind,
    );
    setMsg(r.ok ? 'Test page sent.' : (r.error ?? 'Printing failed'));
  }

  const select = (key: 'receiptPrinter' | 'kotPrinter') => (
    <select value={cfg?.[key] ?? ''} onChange={(e) => cfg && setCfg({ ...cfg, [key]: e.target.value })}>
      <option value="">Ask each time (print dialog)</option>
      {printers?.map((p) => (
        <option key={p.name} value={p.name}>
          {p.displayName}
          {p.isDefault ? ' (default)' : ''}
        </option>
      ))}
    </select>
  );

  return (
    <div className="overlay" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <h3>Printers on this terminal</h3>
        {!cfg || !printers ? (
          <p className="muted">Loading…</p>
        ) : (
          <div className="form-grid one">
            {!printers.length && <div className="note">No printers are installed on this PC. Install the thermal printer's Windows driver first.</div>}
            <label className="field">
              Bills &amp; receipts
              <div className="row">
                {select('receiptPrinter')}
                <button type="button" className="btn btn-small" onClick={() => void test('receipt')}>Test</button>
              </div>
            </label>
            <label className="field">
              Kitchen tickets
              <div className="row">
                {select('kotPrinter')}
                <button type="button" className="btn btn-small" onClick={() => void test('kot')}>Test</button>
              </div>
            </label>
            <label className="field">
              Paper width
              <select value={cfg.paperWidthMm} onChange={(e) => setCfg({ ...cfg, paperWidthMm: Number(e.target.value) })}>
                <option value={80}>80 mm</option>
                <option value={58}>58 mm</option>
              </select>
            </label>
            <label className="check-row">
              <input type="checkbox" checked={cfg.autoPrintKots} onChange={(e) => setCfg({ ...cfg, autoPrintKots: e.target.checked })} />
              Print new kitchen tickets automatically on this terminal
            </label>
            <div className="muted small">Turn automatic printing on at one terminal only (the one connected to the kitchen printer), or tickets print twice.</div>
            {msg && <div className="note">{msg}</div>}
          </div>
        )}
        <div className="sheet-actions">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={() => void save()} disabled={!cfg}>Save</button>
        </div>
      </div>
    </div>
  );
}
