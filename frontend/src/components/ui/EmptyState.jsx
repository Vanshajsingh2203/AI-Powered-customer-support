import { AlertTriangle, RotateCw } from 'lucide-react';

import { cx } from '../../lib/cx';
import Button from './Button';
import styles from './Feedback.module.css';

// Friendly message for "nothing here yet", with an optional next action.
export function EmptyState({ icon: Icon, title, description, action, compact = false, className }) {
  return (
    <div className={cx(styles.empty, compact && styles.compact, className)}>
      {Icon && (
        <div className={styles.emptyIcon}>
          <Icon size={22} strokeWidth={1.75} aria-hidden="true" />
        </div>
      )}
      <h3 className={styles.emptyTitle}>{title}</h3>
      {description && <p className={styles.emptyText}>{description}</p>}
      {action && <div className={styles.emptyActions}>{action}</div>}
    </div>
  );
}

// Shown when loading failed, with a retry button.
export function ErrorState({
  title = 'We couldn’t load this',
  message,
  onRetry,
  compact = false,
  action,
}) {
  return (
    <div className={cx(styles.empty, compact && styles.compact)} role="alert">
      <div className={cx(styles.emptyIcon, styles.errorIcon)}>
        <AlertTriangle size={22} strokeWidth={1.75} aria-hidden="true" />
      </div>
      <h3 className={styles.emptyTitle}>{title}</h3>
      {message && <p className={styles.emptyText}>{message}</p>}
      {(onRetry || action) && (
        <div className={styles.emptyActions}>
          {onRetry && (
            <Button icon={RotateCw} onClick={onRetry}>
              Try again
            </Button>
          )}
          {action}
        </div>
      )}
    </div>
  );
}
