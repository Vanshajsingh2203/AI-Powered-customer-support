import { cx } from '../../lib/cx';
import styles from './Feedback.module.css';

// Small circular loading indicator. Keeps spinning under reduced motion
// (marked as essential motion) so loading never looks frozen.
function Spinner({ size = 16, className, label }) {
  return (
    <span
      className={cx(styles.spinner, className)}
      style={{ width: size, height: size }}
      data-motion="essential"
      role={label ? 'status' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : 'true'}
    />
  );
}

export default Spinner;
