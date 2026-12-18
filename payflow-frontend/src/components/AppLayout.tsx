import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import Blobs from './Blobs';
import Icon, { type IconName } from './Icon';
import Logo from './Logo';
import ThemeToggle from './ThemeToggle';
import Toast from './Toast';
import { useAuth } from '../auth/useAuth';
import { HOME_PATH, NAV_ITEMS, ROLE_LABEL, navFor } from '../auth/roleAccess';
import type { Role } from '../auth/types';

const NAV_ICON: Record<string, IconName> = {
  '/dashboard': 'home',
  '/send': 'send',
  '/pay': 'store',
  '/cash-outs': 'cash-out',
  '/agent': 'wallet',
  '/agent/cash-in': 'cash-in',
  '/agent/cash-out': 'cash-out',
  '/merchant': 'wallet',
  '/merchant/verify': 'search',
  '/admin': 'chart',
  '/admin/users': 'users',
  '/admin/agents': 'user-plus',
  '/admin/allocations': 'banknote',
  '/admin/transactions': 'list',
  '/admin/audit': 'clipboard',
  '/history': 'history',
  '/profile': 'user',
};

// Phone tab bar: four destinations per role, all from that role's menu.
const TABS: Record<Role, string[]> = {
  CUSTOMER: ['/dashboard', '/send', '/history', '/profile'],
  AGENT: ['/agent', '/agent/cash-in', '/history', '/profile'],
  MERCHANT: ['/merchant', '/merchant/verify', '/history', '/profile'],
  ADMIN: ['/admin', '/admin/users', '/admin/audit', '/profile'],
};

function pageTitle(pathname: string): string {
  if (pathname.startsWith('/admin/users/')) return 'User details';
  return NAV_ITEMS.find((item) => item.path === pathname)?.label ?? 'PayFlow';
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join('');

// Shared shell for every signed-in screen: a sidebar on desktop, a bottom
// tab bar on phones. The menu only lists what the current role may open.
export default function AppLayout() {
  const { user, logout } = useAuth();
  const location = useLocation();
  // A page can hand over a one-off message, e.g. after the first-login
  // password change (FR-ADM-03).
  const notice = (location.state as { notice?: unknown } | null)?.notice;
  if (!user) return null;

  const items = navFor(user.role);
  const tabs = TABS[user.role]
    .map((path) => items.find((item) => item.path === path))
    .filter((item) => item !== undefined);

  return (
    <div className="pf-app">
      <Blobs />

      <aside className="pf-sidebar">
        <div className="px-2 pb-5">
          <Logo to={HOME_PATH[user.role]} />
        </div>
        <nav
          aria-label="Main"
          className="flex flex-1 flex-col gap-1 overflow-y-auto"
        >
          {items.map((item) => (
            <NavLink key={item.path} to={item.path} end className="pf-nav-item">
              <Icon name={NAV_ICON[item.path] ?? 'chevron-right'} />
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="space-y-3 border-t border-[var(--pf-border-soft)] pt-4">
          <span className="pf-badge ml-2">● {ROLE_LABEL[user.role]}</span>
          <button
            type="button"
            onClick={() => void logout()}
            className="pf-nav-item w-full border-0 bg-transparent text-left"
          >
            <Icon name="logout" />
            Sign Out
          </button>
        </div>
      </aside>

      <div className="pf-shell-main pf-above">
        <header className="pf-topbar">
          <div className="flex min-w-0 items-center gap-3">
            <span className="md:hidden">
              <Logo to={HOME_PATH[user.role]} />
            </span>
            <p className="pf-section-title hidden truncate md:block">
              {pageTitle(location.pathname)}
            </p>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            <ThemeToggle />
            <AccountMenu name={user.fullName} role={user.role} />
          </div>
        </header>

        {typeof notice === 'string' && (
          <Toast key={location.key} text={notice} />
        )}
        <div className="pf-shell-content">
          <Outlet />
        </div>
      </div>

      <nav aria-label="Quick" className="pf-tabbar">
        {tabs.map((item) => (
          <NavLink key={item.path} to={item.path} end className="pf-tab">
            <Icon name={NAV_ICON[item.path] ?? 'chevron-right'} size={22} />
            {item.label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

function AccountMenu({ name, role }: { name: string; role: Role }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // Close on outside click and Escape.
  useEffect(() => {
    if (!open) return;
    const onClick = (event: MouseEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        className="pf-avatar"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={`Account menu for ${name}`}
        onClick={() => setOpen((value) => !value)}
      >
        {initials(name)}
      </button>
      {open && (
        <div className="pf-menu">
          <div className="px-3 pb-2 pt-1">
            <p className="truncate text-sm font-bold">{name}</p>
            <p className="pf-muted text-xs">{ROLE_LABEL[role]}</p>
          </div>
          <Link
            to="/profile"
            className="pf-menu-item"
            onClick={() => setOpen(false)}
          >
            <Icon name="user" size={18} />
            Profile
          </Link>
        </div>
      )}
    </div>
  );
}
