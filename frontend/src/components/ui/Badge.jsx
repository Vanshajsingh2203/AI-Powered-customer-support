import { cx } from '../../lib/cx';
import styles from './Badge.module.css';

/**
 * Small label. tone: neutral | accent | success | warning | danger | info | ai | internal
 * `dot` shows a coloured dot; `dotColor` overrides its colour (e.g. a status colour).
 */
function Badge({ tone = 'neutral', dot = false, dotColor, icon: Icon, size = 'md', className, children, ...rest }) {
  return (
    <span className={cx(styles.badge, styles[tone], styles[size], className)} {...rest}>
      {dot && <span className={styles.dot} style={dotColor ? { background: dotColor } : undefined} aria-hidden="true" />}
      {Icon && <Icon size={12} strokeWidth={2.25} aria-hidden="true" />}
      {children}
    </span>
  );
}

export default Badge;
