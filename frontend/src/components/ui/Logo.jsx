import { LifeBuoy } from 'lucide-react';
import { Link } from 'react-router-dom';

import { cx } from '../../lib/cx';
import styles from './Logo.module.css';

// SupportDesk brand mark. `inverse` is for dark backgrounds (staff sidebar).
function Logo({ to = '/', inverse = false, compact = false, className }) {
  return (
    <Link to={to} className={cx(styles.logo, inverse && styles.inverse, className)} aria-label="SupportDesk home">
      <span className={styles.mark}>
        <LifeBuoy size={16} strokeWidth={2.25} aria-hidden="true" />
      </span>
      {!compact && <span className={styles.word}>SupportDesk</span>}
    </Link>
  );
}

export default Logo;
