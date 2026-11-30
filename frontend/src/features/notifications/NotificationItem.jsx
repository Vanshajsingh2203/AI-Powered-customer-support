import { Bell, Check, MessageSquare, RefreshCw, Ticket, UserCheck } from 'lucide-react';

import { formatDateTime, formatRelative } from '../../lib/format';
import { cx } from '../../lib/cx';
import styles from './Notifications.module.css';

// Icons for the notification types allowed by the backend.
const TYPE_ICONS = {
  TICKET_ASSIGNED: UserCheck,
  NEW_REPLY: MessageSquare,
  STATUS_CHANGED: RefreshCw,
  TICKET_CREATED: Ticket,
};

/**
 * One notification row. Clicking opens the related ticket (if any);
 * the check button marks it as read without navigating.
 */
function NotificationItem({ notification, onOpen, onMarkRead, compact = false, busy = false }) {
  const Icon = TYPE_ICONS[notification.notification_type] || Bell;
  const unread = !notification.is_read;

  return (
    <li className={cx(styles.item, unread && styles.unread, compact && styles.compact)}>
      <button type="button" className={styles.itemMain} onClick={() => onOpen(notification)}>
        <span className={styles.itemIcon}>
          <Icon size={15} aria-hidden="true" />
        </span>
        <span className={styles.itemText}>
          <span className={styles.itemTitle}>
            {notification.title}
            {unread && <span className="visually-hidden"> (unread)</span>}
          </span>
          <span className={styles.itemMessage}>{notification.message}</span>
          <time className={styles.itemTime} dateTime={notification.created_at} title={formatDateTime(notification.created_at)}>
            {formatRelative(notification.created_at)}
          </time>
        </span>
        {unread && <span className={styles.unreadDot} aria-hidden="true" />}
      </button>
      {unread && onMarkRead && (
        <button
          type="button"
          className={styles.markRead}
          onClick={() => onMarkRead(notification)}
          disabled={busy}
          aria-label={`Mark “${notification.title}” as read`}
          title="Mark as read"
        >
          <Check size={14} aria-hidden="true" />
        </button>
      )}
    </li>
  );
}

export default NotificationItem;
