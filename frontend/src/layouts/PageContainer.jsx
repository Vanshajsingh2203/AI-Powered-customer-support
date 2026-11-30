import { cx } from '../lib/cx';
import styles from './Layouts.module.css';

// Consistent page padding and width. width: "narrow" | "default" | "wide" | "full"
function PageContainer({ width = 'default', className, children }) {
  return <div className={cx(styles.page, styles[`page-${width}`], 'ui-animate-in', className)}>{children}</div>;
}

export default PageContainer;
