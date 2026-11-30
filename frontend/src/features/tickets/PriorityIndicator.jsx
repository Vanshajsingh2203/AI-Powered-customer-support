import { AlertOctagon } from 'lucide-react';

import { cx } from '../../lib/cx';
import { PRIORITY_META } from './constants';
import styles from './TicketSignals.module.css';

// Priority as signal bars (Low–High) or a red alert icon (Urgent).
function PriorityIndicator({ priority, showLabel = true, className }) {
  const meta = PRIORITY_META[priority];
  if (!meta) return <span className={className}>{priority}</span>;

  const isUrgent = priority === 'URGENT';

  return (
    <span
      className={cx(styles.priority, isUrgent && styles.urgent, priority === 'HIGH' && styles.high, className)}
      title={`${meta.label} priority`}
    >
      {isUrgent ? (
        <AlertOctagon size={14} strokeWidth={2.25} aria-hidden="true" />
      ) : (
        <span className={styles.bars} aria-hidden="true">
          {[1, 2, 3].map((bar) => (
            <span
              key={bar}
              className={styles.bar}
              style={{ height: 4 + bar * 3, background: bar <= meta.level ? meta.color : undefined }}
            />
          ))}
        </span>
      )}
      {showLabel ? <span>{meta.label}</span> : <span className="visually-hidden">{meta.label} priority</span>}
    </span>
  );
}

export default PriorityIndicator;
