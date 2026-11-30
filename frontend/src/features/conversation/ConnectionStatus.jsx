import { RotateCw } from 'lucide-react';

import { cx } from '../../lib/cx';
import styles from './Conversation.module.css';

const LABELS = {
  idle: 'Connecting…',
  connecting: 'Connecting…',
  live: 'Live',
  reconnecting: 'Reconnecting…',
  offline: 'Offline',
};

// Quiet indicator of the real-time connection, with a manual retry when offline.
function ConnectionStatus({ status, onReconnect, className }) {
  return (
    <span className={cx(styles.connection, styles[`connection-${status}`], className)} role="status">
      <span className={styles.connectionDot} aria-hidden="true" />
      <span>{LABELS[status] || status}</span>
      {status === 'offline' && onReconnect && (
        <button type="button" className={styles.connectionRetry} onClick={onReconnect}>
          <RotateCw size={12} aria-hidden="true" />
          Retry
        </button>
      )}
    </span>
  );
}

export default ConnectionStatus;
