import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import Icon from './Icon';
import Logo from './Logo';
import PointerGlow from './PointerGlow';
import WalletMark from './WalletMark';
import ThemeToggle from './ThemeToggle';

// Frame for the public pages (landing, sign in, register): soft glows on
// the page background and a navbar with the logo, theme toggle, Sign In and Register.
export default function PublicLayout({
  page,
  children,
}: {
  page: 'landing' | 'signin' | 'register';
  children: ReactNode;
}) {
  return (
    <div className="pf-app pf-glow">
      {page === 'landing' && <PointerGlow />}
      <header className="pf-above">
        <nav
          aria-label="Site"
          className="pf-container flex h-20 items-center justify-between gap-3"
        >
          <Logo />
          <div className="flex items-center gap-2 sm:gap-3">
            <ThemeToggle />
            {page !== 'signin' && (
              <Link
                to="/login"
                className="pf-btn pf-btn-secondary pf-btn-compact hidden sm:inline-flex"
              >
                <Icon name="sign-in" size={18} />
                Sign In
              </Link>
            )}
            {page !== 'register' && (
              <Link to="/register" className="pf-btn pf-btn-highlight">
                <span className="pf-ring" aria-hidden="true" />
                <span className="pf-ring-fill" aria-hidden="true" />
                Register
              </Link>
            )}
          </div>
        </nav>
      </header>
      <div className="pf-above">{children}</div>
    </div>
  );
}

// Centered glass card used by Sign In, Register and Set password.
export function AuthCard({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return (
    <main className="pf-container flex min-h-[calc(100vh-80px)] items-start justify-center pb-12 pt-4 sm:items-center">
      <div className="pf-panel pf-rise w-full max-w-[440px] !p-7 sm:!p-8">
        <div className="mb-7 text-center">
          <span className="mb-3 inline-flex" aria-hidden="true">
            <WalletMark size={56} />
          </span>
          <h1 className="pf-page-title !text-[28px]">{title}</h1>
          <p className="pf-muted mt-1.5 text-[15px]">{subtitle}</p>
        </div>
        {children}
        <p className="pf-muted mt-7 text-center text-xs">
          PayFlow v1.0 • Group 2 Enterprise Wallet
        </p>
      </div>
    </main>
  );
}
