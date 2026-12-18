import { Link } from 'react-router-dom';
import WalletMark from './WalletMark';

const WORD = 'PayFlow';

// Animated wordmark: on hover the tile spins, the letters hop one by one
// and a gradient underline grows under the word.
export default function Logo({ to = '/' }: { to?: string }) {
  return (
    <Link to={to} className="pf-logo" aria-label="PayFlow home">
      <span className="pf-logo-tile pf-logo-mark" aria-hidden="true">
        <WalletMark size={36} />
      </span>
      <span className="pf-logo-word" aria-hidden="true">
        {[...WORD].map((letter, i) => (
          <span key={i} style={{ animationDelay: `${i * 40}ms` }}>
            {letter}
          </span>
        ))}
      </span>
    </Link>
  );
}
