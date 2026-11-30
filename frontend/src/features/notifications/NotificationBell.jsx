import { Bell, BellOff, CheckCheck } from 'lucide-react';
import { Link } from 'react-router-dom';

import { getNotifications } from '../../api/notifications';
import Button from '../../components/ui/Button';
import Popover from '../../components/ui/Popover';
import { Skeleton } from '../../components/ui/Skeleton';
import { useResource } from '../../hooks/useResource';
import { getErrorMessage } from '../../lib/errors';
import { cx } from '../../lib/cx';
import NotificationItem from './NotificationItem';
import { useNotificationsBadge } from './notificationsContext';
import { useNotificationActions } from './useNotificationActions';
import styles from './Notifications.module.css';

const PREVIEW_COUNT = 8;

// Bell icon with unread badge; opens a preview of the latest notifications.
function NotificationBell({ inverse = false }) {
  const { unreadCount } = useNotificationsBadge();
  const label = unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications';

  return (
    <Popover
      align="end"
      width={380}
      label="Notifications"
      trigger={(props) => (
        <span className={styles.bellWrap}>
          <Button {...props} variant={inverse ? 'inverse' : 'ghost'} iconOnly icon={Bell} label={label} tooltipSide="bottom-end" />
          {unreadCount > 0 && (
            <span className={styles.bellBadge} aria-hidden="true">
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </span>
      )}
    >
      {({ close }) => <BellPanel onClose={close} />}
    </Popover>
  );
}

function BellPanel({ onClose }) {
  const { data, loading, error, reload, setData } = useResource(getNotifications, 'bell');
  const { busyId, markingAll, markRead, open, markAll } = useNotificationActions(setData);

  const items = (data || []).slice(0, PREVIEW_COUNT);
  const hasUnread = (data || []).some((item) => !item.is_read);

  return (
    <div className={styles.panel}>
      <div className={styles.panelHeader}>
        <h2 className={styles.panelTitle}>Notifications</h2>
        <Button size="sm" variant="ghost" icon={CheckCheck} onClick={markAll} loading={markingAll} disabled={!hasUnread}>
          Mark all read
        </Button>
      </div>

      {loading && (
        <ul className={styles.list}>
          {[0, 1, 2].map((index) => (
            <li key={index} className={cx(styles.item, styles.compact)}>
              <div className={styles.itemMain}>
                <Skeleton width={30} height={30} circle />
                <span className={styles.itemText}>
                  <Skeleton width="70%" />
                  <Skeleton width="90%" height={10} style={{ marginTop: 6 }} />
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}

      {!loading && error && (
        <div className={styles.panelEmpty}>
          <p>{getErrorMessage(error, 'Couldn’t load notifications.')}</p>
          <Button size="sm" onClick={reload}>Try again</Button>
        </div>
      )}

      {!loading && !error && items.length === 0 && (
        <div className={styles.panelEmpty}>
          <BellOff size={20} aria-hidden="true" />
          <p>You’re all caught up.</p>
        </div>
      )}

      {!loading && !error && items.length > 0 && (
        <ul className={styles.list}>
          {items.map((notification) => (
            <NotificationItem
              key={notification.id}
              notification={notification}
              compact
              busy={busyId === notification.id}
              onOpen={(item) => open(item, onClose)}
              onMarkRead={markRead}
            />
          ))}
        </ul>
      )}

      <div className={styles.panelFooter}>
        <Link to="/notifications" className={styles.viewAll} onClick={() => onClose()}>
          View all notifications
        </Link>
      </div>
    </div>
  );
}

export default NotificationBell;
