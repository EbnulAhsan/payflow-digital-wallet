import { Link } from 'react-router-dom';
import WalletMark from './WalletMark';

const WORD = 'PayFlow';

// Animated wordmark: on hover or keyboard focus the wallet spins, the
// letters rise one by one in the accent colour and a gradient underline
// grows under the word. The letters are hidden from screen readers; the
// link's label names it.
export default function Logo({ to = '/' }: { to?: string }) {
  return (
    <Link to={to} className="pf-logo" aria-label="PayFlow home">
      <span className="pf-logo-tile" aria-hidden="true">
        <WalletMark size={36} />
      </span>
      <span className="pf-logo-word" aria-hidden="true">
        {[...WORD].map((letter, i) => (
          <span key={i} style={{ transitionDelay: `${i * 40}ms` }}>
            {letter}
          </span>
        ))}
      </span>
    </Link>
  );
}
