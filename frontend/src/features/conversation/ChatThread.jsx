import { MessageCircle } from 'lucide-react';

import Avatar from '../../components/ui/Avatar';
import { EmptyState } from '../../components/ui/EmptyState';
import { formatDateTime, formatDayLabel, formatTime } from '../../lib/format';
import { cx } from '../../lib/cx';
import { buildTimeline } from './timeline';
import styles from './Conversation.module.css';

/**
 * Customer view of a conversation as chat bubbles. Internal notes are
 * never rendered here, even if one were somehow passed in.
 */
function ChatThread({ messages, currentUserId }) {
  const visible = messages.filter((message) => message.is_internal !== true);

  if (visible.length === 0) {
    return (
      <EmptyState
        compact
        icon={MessageCircle}
        title="No replies yet"
        description="Our support team will reply here. You can add more details below at any time."
      />
    );
  }

  const items = buildTimeline(visible);

  return (
    <ol className={styles.thread}>
      {items.map((item) => {
        if (item.type === 'day') {
          return (
            <li key={item.key} className={styles.daySeparator}>
              <span>{formatDayLabel(item.date)}</span>
            </li>
          );
        }

        const isOwn = item.senderId === currentUserId;

        return (
          <li key={item.key} className={cx(styles.bubbleGroup, isOwn ? styles.own : styles.theirs)}>
            {!isOwn && <Avatar name={item.senderName} size={30} className={styles.bubbleAvatar} />}
            <div className={styles.bubbleStack}>
              <div className={styles.bubbleMeta}>
                {isOwn ? 'You' : (
                  <>
                    <strong>{item.senderName || 'Support team'}</strong>
                    <span>Support team</span>
                  </>
                )}
              </div>
              {item.messages.map((message) => (
                <div key={message.id} className={styles.bubble}>
                  <p>{message.content}</p>
                  <time dateTime={message.created_at} title={formatDateTime(message.created_at)}>
                    {formatTime(message.created_at)}
                  </time>
                </div>
              ))}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export default ChatThread;
