import { ChevronsUpDown, LogOut } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

import Avatar from '../components/ui/Avatar';
import Menu from '../components/ui/Menu';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../hooks/useToast';
import { cx } from '../lib/cx';
import { ROLE_LABELS } from '../features/tickets/constants';
import styles from './Layouts.module.css';

/**
 * Account menu with the signed-in user's details and Sign out.
 * variant "sidebar" renders a full-width card for the dark sidebar;
 * "compact" renders just the avatar (top bars).
 */
function UserMenu({ variant = 'compact', collapsed = false }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();

  // Same logout behaviour as before: revoke the refresh token, then go to login.
  const handleLogout = async () => {
    await logout();
    toast.info('You’ve been signed out');
    navigate('/login', { replace: true });
  };

  const header = (
    <div className={styles.menuUser}>
      <Avatar name={user?.full_name} size={34} />
      <div className={styles.menuUserText}>
        <strong>{user?.full_name}</strong>
        <span>{user?.email}</span>
      </div>
    </div>
  );

  return (
    <Menu
      label="Account"
      align={variant === 'sidebar' ? 'start' : 'end'}
      width={260}
      header={header}
      items={[{ key: 'logout', label: 'Sign out', icon: LogOut, onSelect: handleLogout, danger: true }]}
      trigger={(props) =>
        variant === 'sidebar' ? (
          <button
            type="button"
            {...props}
            className={cx(styles.sidebarUser, collapsed && styles.sidebarUserCollapsed)}
            aria-label={`Account: ${user?.full_name}`}
          >
            <Avatar name={user?.full_name} size={30} />
            {!collapsed && (
              <>
                <span className={styles.sidebarUserText}>
                  <strong>{user?.full_name}</strong>
                  <span>{ROLE_LABELS[user?.role] || user?.role}</span>
                </span>
                <ChevronsUpDown size={15} aria-hidden="true" className={styles.sidebarUserIcon} />
              </>
            )}
          </button>
        ) : (
          <button type="button" {...props} className={styles.avatarButton} aria-label={`Account: ${user?.full_name}`}>
            <Avatar name={user?.full_name} size={32} />
          </button>
        )
      }
    />
  );
}

export default UserMenu;
