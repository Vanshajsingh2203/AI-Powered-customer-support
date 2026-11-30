import { AlertCircle, AlertTriangle, CheckCircle2, Info } from 'lucide-react';

import { cx } from '../../lib/cx';
import styles from './Feedback.module.css';

const ICONS = {
  info: Info,
  success: CheckCircle2,
  warning: AlertTriangle,
  danger: AlertCircle,
  neutral: Info,
};

// Inline message box used inside forms and panels.
function Alert({ tone = 'info', title, children, action, icon, className, role }) {
  const Icon = icon || ICONS[tone];

  return (
    <div
      className={cx(styles.alert, styles[`alert-${tone}`], className)}
      role={role || (tone === 'danger' ? 'alert' : undefined)}
    >
      <Icon size={16} aria-hidden="true" />
      <div className={styles.alertBody}>
        {title && <p className={styles.alertTitle}>{title}</p>}
        {children && <div className={styles.alertText}>{children}</div>}
      </div>
      {action && <div className={styles.alertAction}>{action}</div>}
    </div>
  );
}

export default Alert;
