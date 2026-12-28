import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';

// Links to pages that exist. They sit behind login, so a logged-out visitor
// goes through Sign In and then on to the page (RequireAuth keeps "from").
const COLUMNS: { label: string; to: string }[][] = [
  [
    { label: 'Send money', to: '/send' },
    { label: 'Merchant payments', to: '/pay' },
  ],
  [
    { label: 'Agent cash-in', to: '/agent/cash-in' },
    { label: 'Agent cash-out', to: '/agent/cash-out' },
  ],
];

// Letters of the "PayFlow" word: path and horizontal centre (data-c) in
// the SVG's own units. The gradient stops use style, because a CSS
// variable does not work in an SVG presentation attribute.
const LETTERS: { c: number; d: string }[] = [
  {
    c: 74,
    d: 'M0 181.8V0H83.8Q103 0 117.7 6.9Q132.4 13.8 140.6 26.2Q148.9 38.7 148.9 55.8V59.5Q148.9 76.4 140.3 89Q131.8 101.5 117.1 108.4Q102.4 115.3 83.8 115.3H38.4V181.8ZM38.4 84.1H80Q93.7 84.1 102.1 77.4Q110.5 70.6 110.5 59V56.4Q110.5 44.7 102.1 37.9Q93.7 31.2 80 31.2H38.4Z',
  },
  {
    c: 239,
    d: 'M218.2 185.4Q202.7 185.4 190.5 180.6Q178.3 175.8 171.2 166.6Q164.1 157.4 164.1 144.1Q164.1 130.9 171.2 121.9Q178.3 113 191 108.4Q203.6 103.9 219.9 103.9H259.5V96.6Q259.5 87.5 253.1 81.7Q246.7 75.8 232.7 75.8Q219 75.8 212.3 81.4Q205.7 87 203.6 95.8L169.9 85.7Q173.4 75.8 181.1 67.7Q188.8 59.5 201.7 54.4Q214.7 49.3 233.3 49.3Q261.8 49.3 278.4 62.1Q295 74.8 295 99V147Q295 154.8 303.1 154.8H314.7V181.8H290.3Q279.5 181.8 272.6 177.1Q265.6 172.5 265.6 164.7V164.4H260Q258.9 167.5 254.8 172.6Q250.7 177.6 242 181.5Q233.3 185.4 218.2 185.4ZM224.6 158.9Q240 158.9 249.7 151.3Q259.5 143.6 259.5 130.9V128.3H222.5Q212.3 128.3 206.5 132.2Q200.7 136.1 200.7 143.1Q200.7 150.1 206.8 154.5Q212.9 158.9 224.6 158.9Z',
  },
  {
    c: 407,
    d: 'M353.7 233.7V205.2H432.2Q440.4 205.2 440.4 197.4V164.9H435.2Q432.8 169.3 427.9 173.7Q422.9 178.2 414.5 181Q406.1 183.9 393 183.9Q376.1 183.9 363.5 177Q350.8 170.1 343.8 157.9Q336.8 145.7 336.8 129.9V53H373.5V127.3Q373.5 141.8 381.5 149.1Q389.5 156.3 404.3 156.3Q421.2 156.3 430.5 146.3Q439.8 136.4 439.8 118.4V53H476.5V204.7Q476.5 217.9 467.7 225.8Q459 233.7 444.5 233.7Z',
  },
  {
    c: 577,
    d: 'M512.5 181.8V0H640.5V31.2H550.9V75.1H633.5V106.2H550.9V181.8Z',
  },
  { c: 684, d: 'M665.5 181.8V0H702.2V181.8Z' },
  {
    c: 808,
    d: 'M808.1 185.4Q786.5 185.4 769.4 177.6Q752.2 169.9 742.3 155Q732.4 140.2 732.4 119.5V115.3Q732.4 94.5 742.3 79.7Q752.2 64.9 769.4 57.1Q786.5 49.3 808.1 49.3Q829.6 49.3 846.8 57.1Q863.9 64.9 873.8 79.7Q883.7 94.5 883.7 115.3V119.5Q883.7 140.2 873.8 155Q863.9 169.9 846.8 177.6Q829.6 185.4 808.1 185.4ZM808.1 156.3Q824.9 156.3 836 146.6Q847 136.9 847 118.7V116.1Q847 97.9 836.1 88.2Q825.2 78.4 808.1 78.4Q791.2 78.4 780.1 88.2Q769.1 97.9 769.1 116.1V118.7Q769.1 136.9 780.1 146.6Q791.2 156.3 808.1 156.3Z',
  },
  {
    c: 1008,
    d: 'M925.6 181.8 905.2 53H941.6L954.4 159.7H959.6L978.2 53H1037L1055.6 159.7H1060.8L1073.6 53H1110L1089.6 181.8H1028.8L1010.2 75.1H1005L986.4 181.8Z',
  },
];

// As the page scrolls, the letters rise and spread out from the middle (F
// first, P and w last); scrolling up reverses it. The word is whole without
// JavaScript, with reduced motion and when the page cannot scroll.
function useWordReveal(ref: React.RefObject<SVGSVGElement | null>) {
  useEffect(() => {
    const word = ref.current;
    if (!word) return;
    const letters = Array.from(word.querySelectorAll<SVGPathElement>('.ltr'));
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
    const draw = (p: number) =>
      letters.forEach((l, i) => {
        const t = Math.min(1, Math.max(0, (p - Math.abs(i - 3) * 0.13) / 0.5));
        const e = 1 - Math.pow(1 - t, 3);
        const x = (555 - Number(l.dataset.c)) * 0.75 * (1 - e);
        l.style.transform = `translate(${x}px, ${150 * (1 - e)}px)`;
        l.style.opacity = String(Math.min(1, t * 1.8));
      });
    const run = () => {
      const r = word.getBoundingClientRect();
      const scrolls =
        document.documentElement.scrollHeight > window.innerHeight + 8;
      draw(
        calm.matches || !scrolls || r.height === 0
          ? 1
          : (window.innerHeight - r.top) / r.height,
      );
    };
    run();
    window.addEventListener('scroll', run, { passive: true });
    window.addEventListener('resize', run);
    return () => {
      window.removeEventListener('scroll', run);
      window.removeEventListener('resize', run);
    };
  }, [ref]);
}

// Footer of the public landing page only; no other page renders it.
export default function LandingFooter() {
  const word = useRef<SVGSVGElement>(null);
  useWordReveal(word);

  return (
    <footer className="pf-footer">
      <div className="pf-footer-top">
        <nav aria-label="Footer" className="pf-footer-cols">
          {COLUMNS.map((links, i) => (
            <ul key={i} className="pf-footer-col">
              {links.map((link) => (
                <li key={link.to}>
                  <Link to={link.to} className="pf-footer-link">
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          ))}
          <p className="pf-footer-copy">© {new Date().getFullYear()} PayFlow</p>
        </nav>
      </div>

      <svg
        ref={word}
        className="footer-word"
        aria-hidden="true"
        viewBox="0 0 1110 234"
      >
        <defs>
          <linearGradient
            id="footerWord"
            gradientUnits="userSpaceOnUse"
            x1="0"
            y1="0"
            x2="1110"
            y2="0"
          >
            <stop offset="0" style={{ stopColor: 'var(--pf-word-a)' }} />
            <stop offset="1" style={{ stopColor: 'var(--pf-word-b)' }} />
          </linearGradient>
        </defs>
        <g fill="url(#footerWord)">
          {LETTERS.map((letter) => (
            <path
              key={letter.c}
              className="ltr"
              data-c={letter.c}
              d={letter.d}
            />
          ))}
        </g>
      </svg>
    </footer>
  );
}
