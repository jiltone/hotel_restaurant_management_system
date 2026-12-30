import { app, BrowserWindow } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Per-terminal printer choices (kept beside the app config in userData). */
export interface PrinterConfig {
  /** Printer for bills/receipts; '' = show the print dialog each time. */
  receiptPrinter: string;
  /** Printer for kitchen tickets; '' = show the print dialog each time. */
  kotPrinter: string;
  /** Print every new kitchen ticket as it arrives (for the terminal next to the kitchen printer). */
  autoPrintKots: boolean;
  /** Roll width in mm (80 or 58). */
  paperWidthMm: number;
}

const DEFAULTS: PrinterConfig = { receiptPrinter: '', kotPrinter: '', autoPrintKots: false, paperWidthMm: 80 };
const file = () => join(app.getPath('userData'), 'printers.json');

export function getPrinterConfig(): PrinterConfig {
  try {
    return { ...DEFAULTS, ...(JSON.parse(readFileSync(file(), 'utf8')) as Partial<PrinterConfig>) };
  } catch {
    return { ...DEFAULTS };
  }
}

export function setPrinterConfig(patch: unknown): PrinterConfig {
  const p = (patch ?? {}) as Record<string, unknown>;
  const next = getPrinterConfig();
  if (typeof p.receiptPrinter === 'string') next.receiptPrinter = p.receiptPrinter.slice(0, 200);
  if (typeof p.kotPrinter === 'string') next.kotPrinter = p.kotPrinter.slice(0, 200);
  if (typeof p.autoPrintKots === 'boolean') next.autoPrintKots = p.autoPrintKots;
  if (p.paperWidthMm === 58 || p.paperWidthMm === 80) next.paperWidthMm = p.paperWidthMm;
  writeFileSync(file(), JSON.stringify(next, null, 2));
  return next;
}

export async function listPrinters(win: BrowserWindow | null) {
  if (!win) return [];
  const printers = await win.webContents.getPrintersAsync();
  return printers.map((p) => ({ name: p.name, displayName: p.displayName || p.name, isDefault: !!(p as { isDefault?: boolean }).isDefault }));
}

/**
 * Prints an HTML document built by the renderer. It is loaded into a hidden window
 * with JavaScript disabled, so it can only lay out text.
 */
export async function printHtml(html: unknown, kind: unknown): Promise<{ ok: boolean; error?: string }> {
  if (typeof html !== 'string' || html.length > 500_000) return { ok: false, error: 'Nothing to print' };
  const cfg = getPrinterConfig();
  const deviceName = kind === 'kot' ? cfg.kotPrinter : cfg.receiptPrinter;
  const w = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true, contextIsolation: true } });
  try {
    await w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    return await new Promise((resolve) => {
      w.webContents.print(
        { silent: !!deviceName, deviceName: deviceName || undefined, printBackground: false, margins: { marginType: 'none' } },
        (success, failureReason) => resolve(success ? { ok: true } : { ok: false, error: failureReason || 'Printing was cancelled' }),
      );
    });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  } finally {
    w.destroy();
  }
}
