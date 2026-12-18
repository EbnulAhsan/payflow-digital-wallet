import type { ReactNode } from 'react';

// Duotone line icons on a 24px grid (Lucide-style geometry): the main shape
// carries a soft fill, every stroke is drawn on top. Decorative by default.

const D = (d: string) => <path d={d} />;
const F = (d: string) => (
  <path d={d} fill="currentColor" fillOpacity={0.2} stroke="none" />
);

const ICONS = {
  home: (
    <>
      {F('M4 10.5 12 4l8 6.5V20H4z')}
      {D('M3 11 12 3.5 21 11')}
      {D('M5 9.5V20h14V9.5')}
      {D('M10 20v-5h4v5')}
    </>
  ),
  wallet: (
    <>
      {F('M3 7h17a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z')}
      {D(
        'M19 7V5a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H5a2 2 0 0 1-2-2V6',
      )}
      {D('M16 13.5h.01')}
    </>
  ),
  send: (
    <>
      {F('M21 3 3 10.5l7 3 3 7z')}
      {D('M21 3 3 10.5l7 3 3 7z')}
      {D('m10 13.5 4.5-4.5')}
    </>
  ),
  'add-money': (
    <>
      {F('M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18')}
      <circle cx="12" cy="12" r="9" />
      {D('M12 8v8M8 12h8')}
    </>
  ),
  receipt: (
    <>
      {F('M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2z')}
      {D('M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2z')}
      {D('M9 8h6M9 12h6')}
    </>
  ),
  'phone-bolt': (
    <>
      {F(
        'M7 2h10a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1',
      )}
      <rect x="6" y="2" width="12" height="20" rx="2" />
      {D('m12.5 7-2 4h3l-2 4')}
    </>
  ),
  history: (
    <>
      {F('M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18')}
      {D('M3 12a9 9 0 1 0 3-6.7L3 8')}
      {D('M3 3v5h5')}
      {D('M12 7v5l3 2')}
    </>
  ),
  user: (
    <>
      {F('M12 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8')}
      <circle cx="12" cy="7" r="4" />
      {D('M4 21a8 8 0 0 1 16 0')}
    </>
  ),
  'user-plus': (
    <>
      {F('M9 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8')}
      <circle cx="9" cy="7" r="4" />
      {D('M2 21a7 7 0 0 1 14 0')}
      {D('M19 8v6M16 11h6')}
    </>
  ),
  users: (
    <>
      {F('M9 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8')}
      <circle cx="9" cy="7" r="4" />
      {D('M2 21a7 7 0 0 1 14 0')}
      {D('M16 3.5a4 4 0 0 1 0 7.5M22 21a7 7 0 0 0-4-6.3')}
    </>
  ),
  'sign-in': (
    <>
      {F('M14 3h5a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-5z')}
      {D('M14 3h5a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-5')}
      {D('m10 17 5-5-5-5M15 12H3')}
    </>
  ),
  logout: (
    <>
      {F('M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h5z')}
      {D('M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h5')}
      {D('m16 17 5-5-5-5M21 12H9')}
    </>
  ),
  'shield-check': (
    <>
      {F('M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z')}
      {D('M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z')}
      {D('m9 12 2 2 4-4')}
    </>
  ),
  bell: (
    <>
      {F('M6 9a6 6 0 0 1 12 0c0 6 3 8 3 8H3s3-2 3-8')}
      {D('M6 9a6 6 0 0 1 12 0c0 6 3 8 3 8H3s3-2 3-8')}
      {D('M10.3 21a2 2 0 0 0 3.4 0')}
    </>
  ),
  sun: (
    <>
      {F('M12 7a5 5 0 1 1 0 10 5 5 0 0 1 0-10')}
      <circle cx="12" cy="12" r="4.5" />
      {D(
        'M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
      )}
    </>
  ),
  moon: (
    <>
      {F('M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8')}
      {D('M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z')}
    </>
  ),
  eye: (
    <>
      {F('M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12')}
      {D('M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z')}
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  'eye-off': (
    <>
      {F('M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12')}
      {D(
        'M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-2.2 3.1M6.6 6.6C3.7 8.4 2 12 2 12s3.6 7 10 7a9.6 9.6 0 0 0 5.4-1.6',
      )}
      {D('M9.9 9.9a3 3 0 0 0 4.2 4.2')}
      {D('M3 3l18 18')}
    </>
  ),
  'arrow-up-right': <>{D('M7 17 17 7M8 7h9v9')}</>,
  'arrow-down-left': <>{D('M17 7 7 17M16 17H7V8')}</>,
  check: <>{D('m5 12.5 4.5 4.5L19 7')}</>,
  'chevron-right': <>{D('m9 6 6 6-6 6')}</>,
  store: (
    <>
      {F('M4 10h16v10H4z')}
      {D('M3 9 5 4h14l2 5')}
      {D('M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0')}
      {D('M5 11v9h14v-9M10 20v-5h4v5')}
    </>
  ),
  search: (
    <>
      {F('M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14')}
      <circle cx="11" cy="11" r="7" />
      {D('m20 20-3.5-3.5')}
    </>
  ),
  banknote: (
    <>
      {F('M2 6h20v12H2z')}
      <rect x="2" y="6" width="20" height="12" rx="2" />
      <circle cx="12" cy="12" r="2.5" />
      {D('M6 12h.01M18 12h.01')}
    </>
  ),
  'cash-in': (
    <>
      {F('M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18')}
      <circle cx="12" cy="12" r="9" />
      {D('M12 7v9M8 12l4 4 4-4')}
    </>
  ),
  'cash-out': (
    <>
      {F('M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18')}
      <circle cx="12" cy="12" r="9" />
      {D('M12 17V8M8 12l4-4 4 4')}
    </>
  ),
  list: (
    <>
      {F('M4 4h16v16H4z')}
      <rect x="4" y="4" width="16" height="16" rx="2" />
      {D('M8 9h8M8 12h8M8 15h5')}
    </>
  ),
  clipboard: (
    <>
      {F('M6 4h12v17H6z')}
      {D(
        'M9 4H7a1 1 0 0 0-1 1v15a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1h-2',
      )}
      <rect x="9" y="2.5" width="6" height="3.5" rx="1" />
      {D('m9.5 13 2 2 3.5-4')}
    </>
  ),
  chart: (
    <>
      {F('M4 4h16v16H4z')}
      {D('M4 4v16h16')}
      {D('M8 16v-4M12 16V8M16 16v-6')}
    </>
  ),
  info: (
    <>
      {F('M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18')}
      <circle cx="12" cy="12" r="9" />
      {D('M12 11v5M12 8h.01')}
    </>
  ),
  alert: (
    <>
      {F('M12 3 2 20h20z')}
      {D('M12 3 2 20h20z')}
      {D('M12 10v4M12 17h.01')}
    </>
  ),
  inbox: (
    <>
      {F('M3 13h5a4 4 0 0 0 8 0h5v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z')}
      {D('M3 13 5.5 5h13L21 13v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z')}
      {D('M3 13h5a4 4 0 0 0 8 0h5')}
    </>
  ),
  contactless: (
    <>
      {D('M8.5 8.5a5 5 0 0 1 0 7')}
      {D('M12 6a8.5 8.5 0 0 1 0 12')}
      {D('M15.5 3.5a12 12 0 0 1 0 17')}
    </>
  ),
  lock: (
    <>
      {F('M5 11h14v10H5z')}
      <rect x="5" y="11" width="14" height="10" rx="2" />
      {D('M8 11V7a4 4 0 0 1 8 0v4')}
    </>
  ),
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof ICONS;

export default function Icon({
  name,
  size = 20,
  className = '',
  label,
}: {
  name: IconName;
  size?: number;
  className?: string;
  // Only for an icon that carries meaning on its own.
  label?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`pf-icon shrink-0 ${className}`}
      aria-hidden={label ? undefined : true}
      role={label ? 'img' : undefined}
      aria-label={label}
      focusable="false"
    >
      {ICONS[name]}
    </svg>
  );
}
