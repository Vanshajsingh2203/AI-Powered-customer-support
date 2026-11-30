import { LifeBuoy } from 'lucide-react';

import { cx } from '../../lib/cx';
import styles from './Feedback.module.css';

// Centred brand loader used while the session or a route is loading.
function PageLoader({ label = 'Loading…', fullScreen = false }) {
  return (
    <div className={cx(styles.pageLoader, fullScreen && styles.pageLoaderFull)} role="status">
      <div className={styles.pageLoaderInner}>
        <span className={styles.pageLoaderMark} data-motion="essential">
          <LifeBuoy size={20} aria-hidden="true" />
        </span>
        <span>{label}</span>
      </div>
    </div>
  );
}

export default PageLoader;
