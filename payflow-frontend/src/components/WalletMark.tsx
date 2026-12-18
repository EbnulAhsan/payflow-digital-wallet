import { useId } from 'react';

// PayFlow brand mark: a wallet with two fanned cards sticking out of it
// (back card in the primary colour, front card in the secondary colour)
// and a round clasp. The thin gaps between the parts are cut out with
// masks, so they show whatever is behind the mark in both themes.
export default function WalletMark({ size = 36 }: { size?: number }) {
  const id = useId();
  const grad = `${id}-grad`;
  const backMask = `${id}-back`;
  const frontMask = `${id}-front`;
  const bodyMask = `${id}-body`;
  const claspMask = `${id}-clasp`;

  const body = { x: 4, y: 21, width: 34, height: 23, rx: 5 };
  const clasp = { x: 28.5, y: 27, width: 15, height: 11, rx: 5.5 };
  const backCard = 'M6.5 21 28.2 7.4a2.6 2.6 0 0 1 3.6.9L38 21z';
  const frontCard = 'M13 21 35.4 12.6a2.6 2.6 0 0 1 3.3 1.6L41 21z';

  return (
    <svg
      viewBox="0 0 48 48"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={grad} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" style={{ stopColor: 'var(--pf-primary)' }} />
          <stop offset="1" style={{ stopColor: 'var(--pf-secondary)' }} />
        </linearGradient>
        {/* Back card: stops short of the front card and the body. */}
        <mask id={backMask}>
          <rect width="48" height="48" fill="white" />
          <path d={frontCard} fill="black" stroke="black" strokeWidth="4" />
          <rect {...body} fill="black" stroke="black" strokeWidth="4" />
        </mask>
        {/* Front card: stops short of the body. */}
        <mask id={frontMask}>
          <rect width="48" height="48" fill="white" />
          <rect {...body} fill="black" stroke="black" strokeWidth="4" />
        </mask>
        {/* Body: stops short of the clasp. */}
        <mask id={bodyMask}>
          <rect width="48" height="48" fill="white" />
          <rect {...clasp} fill="black" stroke="black" strokeWidth="4.4" />
        </mask>
        {/* Clasp: a round hole. */}
        <mask id={claspMask}>
          <rect width="48" height="48" fill="white" />
          <circle cx="34.5" cy="32.5" r="2.4" fill="black" />
        </mask>
      </defs>
      <path
        d={backCard}
        style={{ fill: 'var(--pf-primary)' }}
        mask={`url(#${backMask})`}
      />
      <path
        d={frontCard}
        style={{ fill: 'var(--pf-secondary)' }}
        mask={`url(#${frontMask})`}
      />
      <rect {...body} fill={`url(#${grad})`} mask={`url(#${bodyMask})`} />
      <rect {...clasp} fill={`url(#${grad})`} mask={`url(#${claspMask})`} />
    </svg>
  );
}
