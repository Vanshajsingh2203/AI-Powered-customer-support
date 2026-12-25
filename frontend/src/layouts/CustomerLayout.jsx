import { useState } from 'react';
import { Home, Inbox, Menu as MenuIcon, Plus, Sparkles } from 'lucide-react';
import { Link, Outlet, useLocation } from 'react-router-dom';

import Button from '../components/ui/Button';
import Drawer from '../components/ui/Drawer';
import Logo from '../components/ui/Logo';
import NotificationBell from '../features/notifications/NotificationBell';
import NotificationsProvider from '../features/notifications/NotificationsProvider';
import { cx } from '../lib/cx';
import UserMenu from './UserMenu';
import styles from './Layouts.module.css';

const LINKS = [
  {
    to: '/customer/dashboard',
    label: 'Home',
    icon: Home,
    isActive: (pathname) => pathname === '/customer/dashboard',
  },
  {
    // Stays highlighted on ticket pages, but not on "New request".
    to: '/customer/tickets',
    label: 'My tickets',
    icon: Inbox,
    isActive: (pathname) => pathname.startsWith('/customer/tickets') && pathname !== '/customer/tickets/create',
  },
  {
    to: '/assistant',
    label: 'Ask AI',
    icon: Sparkles,
    isActive: (pathname) => pathname === '/assistant',
  },
];

// Customer help-portal shell: white top navigation + roomy content.
function CustomerLayout() {
  const [menuOpen, setMenuOpen] = useState(false);
  const { pathname } = useLocation();

  return (
    <NotificationsProvider>
      <div className={styles.portal}>
        <a href="#main-content" className={styles.skipLink}>Skip to content</a>

        <header className={styles.portalTopbar}>
          <div className={styles.portalTopbarInner}>
            <div className={styles.portalBrand}>
              <Button
                variant="ghost"
                iconOnly
                icon={MenuIcon}
                label="Open menu"
                className={styles.portalMenuButton}
                onClick={() => setMenuOpen(true)}
              />
              <Logo to="/customer/dashboard" />
              <span className={styles.portalTag}>Help Center</span>
            </div>

            <nav className={styles.portalNav} aria-label="Main">
              {LINKS.map((link) => {
                const active = link.isActive(pathname);
                return (
                  <Link
                    key={link.to}
                    to={link.to}
                    className={cx(styles.portalLink, active && styles.portalLinkActive)}
                    aria-current={active ? 'page' : undefined}
                  >
                    {link.label}
                  </Link>
                );
              })}
            </nav>

            <div className={styles.portalActions}>
              <Button to="/customer/tickets/create" variant="primary" icon={Plus} className={styles.portalNewButton}>
                New request
              </Button>
              <NotificationBell />
              <UserMenu />
            </div>
          </div>
        </header>

        <Drawer open={menuOpen} onClose={() => setMenuOpen(false)} side="left" width={288} title="Menu">
          <nav className={styles.portalDrawerNav} aria-label="Main">
            {LINKS.map((link) => {
              const Icon = link.icon;
              const active = link.isActive(pathname);
              return (
                <Link
                  key={link.to}
                  to={link.to}
                  className={cx(styles.portalDrawerLink, active && styles.portalDrawerLinkActive)}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setMenuOpen(false)}
                >
                  <Icon size={18} aria-hidden="true" />
                  {link.label}
                </Link>
              );
            })}
            <Button
              to="/customer/tickets/create"
              variant="primary"
              icon={Plus}
              fullWidth
              size="lg"
              onClick={() => setMenuOpen(false)}
              className={styles.portalDrawerCta}
            >
              New request
            </Button>
          </nav>
        </Drawer>

        <main id="main-content" className={styles.portalMain} tabIndex={-1}>
          <Outlet />
        </main>

        <footer className={styles.portalFooter}>
          <span>SupportDesk Help Center</span>
          <span aria-hidden="true" className={styles.portalFooterDot}>·</span>
          <span>Our team replies in your request’s conversation.</span>
        </footer>
      </div>
    </NotificationsProvider>
  );
}

export default CustomerLayout;
