import { Lock, MessagesSquare } from 'lucide-react';

import Avatar from '../../components/ui/Avatar';
import { EmptyState } from '../../components/ui/EmptyState';
import { formatDateTime, formatDayLabel, formatTime } from '../../lib/format';
import { cx } from '../../lib/cx';
import { ROLE_LABELS } from '../tickets/constants';
import { buildTimeline } from './timeline';
import styles from './Conversation.module.css';

/**
 * Staff view of a conversation: an activity feed (not chat bubbles), which
 * is easier to scan in long threads. Internal notes appear inline as amber
 * cards that are clearly marked as hidden from the customer.
 */
function ConversationFeed({ messages, currentUserId, emptyTitle, emptyDescription }) {
  if (messages.length === 0) {
    return (
      <EmptyState
        compact
        icon={MessagesSquare}
        title={emptyTitle || 'No messages yet'}
        description={emptyDescription || 'Replies and internal notes will appear here.'}
      />
    );
  }

  const items = buildTimeline(messages);

  return (
    <ol className={styles.feed}>
      {items.map((item) => {
        if (item.type === 'day') {
          return (
            <li key={item.key} className={styles.daySeparator}>
              <span>{formatDayLabel(item.date)}</span>
            </li>
          );
        }

        const isOwn = item.senderId === currentUserId;
        const name = isOwn ? 'You' : item.senderName || ROLE_LABELS[item.senderRole] || 'Unknown';
        const roleLabel = ROLE_LABELS[item.senderRole] || item.senderRole;

        return (
          <li
            key={item.key}
            className={cx(styles.feedGroup, item.isInternal && styles.internalGroup)}
            aria-label={item.isInternal ? `Internal note from ${name}` : `Message from ${name}`}
          >
            <Avatar name={item.senderName} size={32} className={styles.feedAvatar} />
            <div className={styles.feedBody}>
              <div className={styles.feedMeta}>
                <span className={styles.feedName}>{name}</span>
                <span className={cx(styles.roleChip, styles[`role-${item.senderRole}`])}>{roleLabel}</span>
                {item.isInternal && (
                  <span className={styles.internalLabel}>
                    <Lock size={11} strokeWidth={2.5} aria-hidden="true" />
                    Internal note · not visible to customer
                  </span>
                )}
                <time className={styles.feedTime} dateTime={item.messages[0].created_at} title={formatDateTime(item.messages[0].created_at)}>
                  {formatTime(item.messages[0].created_at)}
                </time>
              </div>
              {item.messages.map((message) => (
                <p key={message.id} className={styles.feedText} title={formatDateTime(message.created_at)}>
                  {message.content}
                </p>
              ))}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export default ConversationFeed;
