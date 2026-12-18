import { Link, Navigate } from 'react-router-dom';
import { HOME_PATH } from '../auth/roleAccess';
import { useAuth } from '../auth/useAuth';
import Icon from '../components/Icon';
import PublicLayout from '../components/PublicLayout';

// Public entry point. A signed-in user goes straight to their home screen.
export default function Landing() {
  const { user, status } = useAuth();

  if (status === 'authenticated' && user) {
    return <Navigate to={HOME_PATH[user.role]} replace />;
  }

  return (
    <PublicLayout page="landing">
      <main className="pf-container grid min-h-[calc(100vh-80px)] items-center gap-12 pb-16 pt-6 lg:grid-cols-[1.1fr_1fr]">
        <section>
          <span className="pf-badge pf-rise">
            <Icon name="shield-check" size={16} />
            Group 2 Enterprise Wallet · v1.0
          </span>
          <h1 className="pf-display pf-rise pf-rise-1 mt-6 text-[40px] leading-[1.05] text-pf-text sm:text-[56px] lg:text-[64px]">
            The wallet that
            <br />
            <span className="pf-grad-text">keeps up with you.</span>
          </h1>
          <p className="pf-text-2 pf-rise pf-rise-2 mt-6 max-w-xl text-[17px] sm:text-lg">
            Instant transfers, merchant payments and agent cash-in and cash-out
            — secured end to end.
          </p>
          <div className="pf-rise pf-rise-3 mt-9 flex flex-wrap gap-3">
            <Link to="/register" className="pf-btn pf-btn-primary">
              Create free account
              <span className="pf-btn-arrow" aria-hidden="true">
                <Icon name="arrow-up-right" />
              </span>
            </Link>
            <Link to="/login" className="pf-btn pf-btn-secondary">
              <Icon name="sign-in" />
              Sign In
            </Link>
          </div>
        </section>

        <HeroArt />
      </main>
    </PublicLayout>
  );
}

// Decorative only: a card without amounts, chips and status toasts.
function HeroArt() {
  return (
    <div
      aria-hidden="true"
      className="pf-wallet-stage pf-rise pf-rise-2 h-[380px] sm:h-[460px]"
    >
      <span className="pf-orbit hidden sm:block">
        <span className="pf-orbit-dot" />
        <span className="pf-orbit-dot" />
        <span className="pf-orbit-dot" />
      </span>
      <span className="pf-pulse-ring" />
      <span className="pf-pulse-ring" />

      <div className="pf-wallet-card">
        <div className="flex items-start justify-between">
          <span className="pf-display text-xl">PayFlow</span>
          <Icon name="contactless" size={26} />
        </div>
        <span className="pf-chip-gold" />
        <div className="flex items-end justify-between">
          <span className="font-mono text-[15px] tracking-[0.2em] opacity-90">
            •••• •••• 2026
          </span>
          <span className="pf-wallet-tag">WALLET</span>
        </div>
      </div>

      <span className="pf-chip absolute left-4 top-6 hidden sm:inline-flex">
        <span className="pf-chip-icon pf-solid-secondary">
          <Icon name="send" size={16} />
        </span>
        Send money
      </span>
      <span
        className="pf-chip absolute right-0 top-4 sm:bottom-10 sm:right-4 sm:top-auto"
        style={{ animationDelay: '-2.5s' }}
      >
        <span className="pf-chip-icon pf-solid-primary">
          <Icon name="shield-check" size={16} />
        </span>
        Secure
      </span>

      <div className="absolute bottom-0 left-0 w-[230px] sm:-bottom-2 sm:left-8 sm:w-[250px]">
        <div className="pf-toast pf-toast-anim">
          <span className="pf-toast-icon pf-tone-success">
            <Icon name="check" size={18} />
          </span>
          <span>
            <span className="pf-toast-title block">Payment successful</span>
            <span className="pf-toast-caption block">Just now</span>
          </span>
        </div>
      </div>
      <div className="absolute -top-2 right-10 hidden w-[250px] sm:block">
        <div
          className="pf-toast pf-toast-secondary pf-toast-anim"
          style={{ animationDelay: '-4s' }}
        >
          <span className="pf-toast-icon pf-tone-secondary">
            <Icon name="send" size={18} />
          </span>
          <span>
            <span className="pf-toast-title block">Money sent</span>
            <span className="pf-toast-caption block">Transfer complete</span>
          </span>
        </div>
      </div>
    </div>
  );
}
