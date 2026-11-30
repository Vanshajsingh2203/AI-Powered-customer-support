import { cx } from '../../lib/cx';
import { STATUS_META } from './constants';
import styles from './TicketSignals.module.css';

// Status shown as a coloured dot plus a plain label.
function StatusBadge({ status, short = false, size = 'md', className }) {
  const meta = STATUS_META[status];
  const label = meta ? (short && meta.shortLabel) || meta.label : status;

  return (
    <span className={cx(styles.status, styles[size], className)} data-status={status}>
      <span className={styles.statusDot} style={{ '--dot': meta?.color || 'var(--status-closed)' }} aria-hidden="true" />
      {label}
    </span>
  );
}

export default StatusBadge;
