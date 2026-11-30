import { useEffect, useRef, useState } from 'react';
import { ChevronRight, Menu as MenuIcon, Search } from 'lucide-react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';

import Button from '../components/ui/Button';
import Drawer from '../components/ui/Drawer';
import Kbd from '../components/ui/Kbd';
import NotificationBell from '../features/notifications/NotificationBell';
import NotificationsProvider from '../features/notifications/NotificationsProvider';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { cx } from '../lib/cx';
import { getStaffSearchPath, getWorkspaceCrumbs } from './navigation';
import Sidebar from './Sidebar';
import UserMenu from './UserMenu';
import styles from './Layouts.module.css';

const COLLAPSE_KEY = 'supportdesk.sidebar.collapsed';

function readCollapsed() {
  try {
    return window.localStorage.getItem(COLLAPSE_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Staff application shell: dark sidebar + white top bar + page content.
 * Below 992px the sidebar becomes a slide-in drawer.
 */
function WorkspaceLayout({ role }) {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const isDesktop = useMediaQuery('(min-width: 992px)');

  const toggleCollapsed = () => {
    setCollapsed((current) => {
      const next = !current;
      try {
        window.localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0');
      } catch {
        // Storage can be unavailable (private mode); the toggle still works.
      }
      return next;
    });
  };

  return (
    <NotificationsProvider>
      <div className={cx(styles.workspace, collapsed && isDesktop && styles.workspaceCollapsed)}>
        <a href="#main-content" className={styles.skipLink}>Skip to content</a>

        {isDesktop && (
          <aside className={styles.sidebarSlot}>
            <Sidebar role={role} collapsed={collapsed} onToggleCollapsed={toggleCollapsed} />
          </aside>
        )}

        {!isDesktop && (
          <Drawer
            open={mobileNavOpen}
            onClose={() => setMobileNavOpen(false)}
            side="left"
            width={280}
            bare
            title="Navigation"
            className={styles.mobileSidebarDrawer}
          >
            <Sidebar role={role} showCollapseToggle={false} onNavigate={() => setMobileNavOpen(false)} />
          </Drawer>
        )}

        <div className={styles.workspaceMain}>
          <WorkspaceTopbar role={role} isDesktop={isDesktop} onOpenNav={() => setMobileNavOpen(true)} />
          <main id="main-content" className={styles.workspaceContent} tabIndex={-1}>
            <Outlet />
          </main>
        </div>
      </div>
    </NotificationsProvider>
  );
}

function WorkspaceTopbar({ role, isDesktop, onOpenNav }) {
  const location = useLocation();
  const navigate = useNavigate();
  const searchRef = useRef(null);
  const [query, setQuery] = useState('');
  const crumbs = getWorkspaceCrumbs(location.pathname, role);

  // Press "/" anywhere (outside a text field) to jump to search.
  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      event.preventDefault();
      searchRef.current?.focus();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleSearch = (event) => {
    event.preventDefault();
    navigate(getStaffSearchPath(role, query.trim()));
    setQuery('');
    searchRef.current?.blur();
  };

  return (
    <header className={styles.topbar}>
      <div className={styles.topbarLeft}>
        {!isDesktop && (
          <Button variant="ghost" iconOnly icon={MenuIcon} label="Open navigation" onClick={onOpenNav} />
        )}
        <nav aria-label="Breadcrumb" className={styles.crumbs}>
          <ol>
            {crumbs.map((crumb, index) => (
              <li key={crumb.label} aria-current={index === crumbs.length - 1 ? 'page' : undefined}>
                {index > 0 && <ChevronRight size={14} aria-hidden="true" className={styles.crumbSeparator} />}
                {crumb.to ? <Link to={crumb.to}>{crumb.label}</Link> : <span>{crumb.label}</span>}
              </li>
            ))}
          </ol>
        </nav>
      </div>

      <div className={styles.topbarRight}>
        <form className={styles.topbarSearch} role="search" onSubmit={handleSearch}>
          <Search size={15} aria-hidden="true" className={styles.topbarSearchIcon} />
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={role === 'ADMIN' ? 'Search all tickets' : 'Search your tickets'}
            aria-label={role === 'ADMIN' ? 'Search all tickets' : 'Search your assigned tickets'}
          />
          <span className={styles.topbarSearchHint} aria-hidden="true"><Kbd>/</Kbd></span>
        </form>
        <NotificationBell />
        {!isDesktop && <UserMenu />}
      </div>
    </header>
  );
}

export default WorkspaceLayout;
