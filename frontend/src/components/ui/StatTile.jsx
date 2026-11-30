import { cx } from '../../lib/cx';
import AnimatedNumber from './AnimatedNumber';
import { Skeleton } from './Skeleton';
import styles from './StatTile.module.css';

/**
 * Compact KPI tile: icon, label, big number and an optional hint/footer.
 * tone colours the icon chip: accent | success | warning | danger | info | neutral
 * Use `display` for non-numeric values (e.g. "5.2 h").
 */
function StatTile({ icon: Icon, label, value, display, hint, tone = 'neutral', loading = false, footer, highlight = false, onClick, className, style }) {
  const Element = onClick ? 'button' : 'div';

  return (
    <Element
      type={onClick ? 'button' : undefined}
      className={cx(styles.tile, highlight && styles.highlight, onClick && styles.clickable, className)}
      onClick={onClick}
      style={style}
    >
      <div className={styles.top}>
        <span className={styles.label}>{label}</span>
        {Icon && (
          <span className={cx(styles.icon, styles[tone])}>
            <Icon size={15} aria-hidden="true" />
          </span>
        )}
      </div>
      <div className={styles.value}>
        {loading ? (
          <Skeleton width={72} height={28} />
        ) : display !== undefined ? (
          display
        ) : (
          <AnimatedNumber value={value} />
        )}
      </div>
      {hint && <p className={styles.hint}>{loading ? <Skeleton width="60%" height={10} /> : hint}</p>}
      {footer && !loading && <div className={styles.footer}>{footer}</div>}
    </Element>
  );
}

export default StatTile;
