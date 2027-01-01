import type { ReactElement } from 'react';

/** Small SF-Symbols-like line icons for the sidebar. */
const P = (d: string) => <path d={d} />;

const PATHS: Record<string, ReactElement> = {
  home: P('M3 10.5 12 3l9 7.5M5.5 8.5V20h13V8.5M10 20v-5.5h4V20'),
  'front-desk': P('M3 11h18v9H3zM6 11V8a6 6 0 0 1 12 0v3M12 4V2.5M9.5 15.5h5'),
  calendar: P('M4 6h16v14H4zM4 10h16M8.5 3.5V7M15.5 3.5V7M8 14h2M14 14h2M8 17h2'),
  reservations: P('M7 3.5h10v17l-5-3.5-5 3.5zM10 8h4M10 11h4'),
  guests: P('M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.3a3.5 3.5 0 0 1 0 6.4M18 14.2a6.5 6.5 0 0 1 3.5 5.8'),
  housekeeping: P('M14 3l7 7M17 6l-9 9M4 20l4-1 1-4-4 1zM10.5 12.5l1 1'),
  pos: P('M4 3.5v6a3 3 0 0 0 6 0v-6M7 3.5V20M17 3.5c-2 2-2.5 5-2.5 8h2.5V20'),
  kitchen: P('M6 11h12v8a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1zM4 11h16M9 4c0 2 1.5 2 1.5 4M13.5 4c0 2 1.5 2 1.5 4'),
  bills: P('M6 3h12v18l-2-1.5L14 21l-2-1.5L10 21l-2-1.5L6 21zM9 8h6M9 11.5h6M9 15h3.5'),
  'menu-setup': P('M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11M9 8h6'),
  inventory: P('M3 7.5 12 3l9 4.5v9L12 21l-9-4.5zM3 7.5 12 12l9-4.5M12 12v9'),
  'purchase-orders': P('M3 4h2.5l2.2 11h10.8l2-8H7M9.5 19.5a1 1 0 1 0 0-.01M17 19.5a1 1 0 1 0 0-.01'),
  'stock-counts': P('M8 4h8v3H8zM6 5.5H4.5V21h15V5.5H18M8 12l2 2 4-4M8 17.5h8'),
  suppliers: P('M2.5 6h11v10h-11zM13.5 9.5h4l3 3.5v3h-7M6 18.5a1.5 1.5 0 1 0 0-.01M17 18.5a1.5 1.5 0 1 0 0-.01'),
  recipes: P('M6 4h10a2 2 0 0 1 2 2v14H8a2 2 0 0 1-2-2zM6 17a2 2 0 0 1 2-2h10M10 8h4M10 11h4'),
  staff: P('M12 11.5a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 21a7.5 7.5 0 0 1 15 0'),
  'time-clock': P('M12 21a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17zM12 8v4.5l3 2M9.5 2.5h5'),
  rota: P('M4 5.5h16V20H4zM4 9.5h16M8.5 3v4M15.5 3v4M7 13h4M7 16.5h4M13.5 13H17'),
  attendance: P('M5 4h14v16H5zM8.5 9l1.5 1.5L13 7.5M8.5 15l1.5 1.5 3-3M15 9.5h1.5M15 15.5h1.5'),
  payroll: P('M3 6.5h18v11H3zM12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM6 9.5v5M18 9.5v5'),
  reports: P('M4 20h16M7 16.5V11M12 16.5V6M17 16.5v-8'),
  'room-setup': P('M4 20V9l8-5.5L20 9v11zM9.5 20v-6h5v6M4 20h16'),
  users: P('M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 21a7.5 7.5 0 0 1 15 0M18.5 3.5l2 2'),
  devices: P('M3 5h14v10H3zM7 19h6M10 15v4M19 9h2.5v11H17v-3'),
  settings: P('M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 13.5l1.6 1.2-2 3.4-1.9-.7a7 7 0 0 1-1.9 1.1L15 20.5h-4l-.3-2a7 7 0 0 1-1.9-1.1l-1.9.7-2-3.4 1.6-1.2a7 7 0 0 1 0-3l-1.6-1.2 2-3.4 1.9.7a7 7 0 0 1 1.9-1.1l.3-2h4l.3 2a7 7 0 0 1 1.9 1.1l1.9-.7 2 3.4-1.6 1.2a7 7 0 0 1 0 3z'),
  audit: P('M6 3.5h9l4 4V20.5H6zM14.5 3.5V8H19M9 12h7M9 15h7M9 18h4'),
  lock: P('M6 11h12v9.5H6zM8.5 11V7.5a3.5 3.5 0 0 1 7 0V11M12 15v2'),
  switch: P('M9 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3.5 19a5.5 5.5 0 0 1 11 0M16 8h5M19 5.5 21.5 8 19 10.5M21 15h-5M18 12.5 15.5 15l2.5 2.5'),
  signout: P('M14 4H5v16h9M10 12h11M17.5 8.5 21 12l-3.5 3.5'),
  arrow: P('M5 12h14M13 6l6 6-6 6'),
};

export function Icon({ name, className }: { name: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      {PATHS[name] ?? PATHS.home}
    </svg>
  );
}
