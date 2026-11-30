import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';

import Button from '../components/ui/Button';
import Logo from '../components/ui/Logo';
import { useNotificationsBadge } from '../features/notifications/notificationsContext';
import { HOME_PATHS } from '../features/tickets/constants';
import { cx } from '../lib/cx';
import { STAFF_NAVIGATION } from './navigation';
import UserMenu from './UserMenu';
import styles from './Layouts.module.css';

// Near-black navigation sidebar for agents and admins.
function Sidebar({ role, collapsed = false, onToggleCollapsed, onNavigate, showCollapseToggle = true }) {
  const location = useLocation();
  const { unreadCount } = useNotificationsBadge();
  const sections = STAFF_NAVIGATION[role] || [];

  const isActive = (item) =>
    item.match ? item.match(location) : location.pathname === item.to || location.pathname.startsWith(`${item.to}/`);

  return (
    <div className={cx(styles.sidebar, collapsed && styles.sidebarCollapsed)}>
      <div className={styles.sidebarTop}>
        <Logo to={HOME_PATHS[role]} inverse compact={collapsed} />
        {showCollapseToggle && !collapsed && (
          <Button
            variant="inverse"
            size="sm"
            iconOnly
            icon={PanelLeftClose}
            label="Collapse sidebar"
            tooltipSide="right"
            onClick={onToggleCollapsed}
          />
        )}
      </div>

      <nav className={styles.sidebarNav} aria-label="Main">
        {sections.map((section) => (
          <div key={section.label} className={styles.navSection}>
            {!collapsed && <p className={styles.navLabel}>{section.label}</p>}
            <ul className={styles.navList}>
              {section.items.map((item) => {
                const active = isActive(item);
                const Icon = item.icon;
                const count = item.badge === 'notifications' ? unreadCount : 0;

                return (
                  <li key={item.key}>
                    <Link
                      to={item.to}
                      className={cx(styles.navItem, active && styles.navItemActive)}
                      aria-current={active ? 'page' : undefined}
                      onClick={onNavigate}
                      title={collapsed ? item.label : undefined}
                    >
                      <Icon size={17} strokeWidth={1.9} aria-hidden="true" className={styles.navIcon} />
                      {collapsed ? (
                        <span className="visually-hidden">{item.label}</span>
                      ) : (
                        <span className={styles.navText}>{item.label}</span>
                      )}
                      {count > 0 && (
                        <span className={cx(styles.navCount, collapsed && styles.navCountDot)}>
                          {collapsed ? <span className="visually-hidden">{count} unread</span> : count > 99 ? '99+' : count}
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className={styles.sidebarBottom}>
        {showCollapseToggle && collapsed && (
          <Button
            variant="inverse"
            size="sm"
            iconOnly
            icon={PanelLeftOpen}
            label="Expand sidebar"
            tooltipSide="right"
            onClick={onToggleCollapsed}
            className={styles.expandButton}
          />
        )}
        <UserMenu variant="sidebar" collapsed={collapsed} />
      </div>
    </div>
  );
}

export default Sidebar;
