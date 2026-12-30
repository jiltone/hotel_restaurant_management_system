import { useEffect, useState } from 'react';

/**
 * macOS-style close / minimise / zoom buttons. On a Mac the real ones are drawn by the
 * OS (titleBarStyle 'hiddenInset'), so we only leave space for them there.
 */
export function TrafficLights() {
  const [platform, setPlatform] = useState<string | null>(null);
  const [focused, setFocused] = useState(true);

  useEffect(() => {
    void window.tev.window.info().then((i) => {
      setPlatform(i.platform);
      setFocused(i.focused);
    });
    return window.tev.window.onState((s) => setFocused(s.focused));
  }, []);

  if (platform === null) return <div style={{ width: 86 }} />;
  if (platform === 'darwin') return <div style={{ width: 60 }} />;

  return (
    <div className={`traffic ${focused ? '' : 'blurred'}`}>
      <button className="tl-close" aria-label="Close" title="Close" onClick={() => void window.tev.window.control('close')}>
        <svg viewBox="0 0 8 8"><path d="M1.5 1.5l5 5M6.5 1.5l-5 5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" /></svg>
      </button>
      <button className="tl-min" aria-label="Minimise" title="Minimise" onClick={() => void window.tev.window.control('minimize')}>
        <svg viewBox="0 0 8 8"><path d="M1.2 4h5.6" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" /></svg>
      </button>
      <button className="tl-max" aria-label="Zoom" title="Zoom" onClick={() => void window.tev.window.control('toggle-maximize')}>
        <svg viewBox="0 0 8 8"><path d="M2 2h3L2 5zM6 6H3l3-3z" fill="currentColor" /></svg>
      </button>
    </div>
  );
}
