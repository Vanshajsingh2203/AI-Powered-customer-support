import { cx } from '../../lib/cx';
import styles from './Feedback.module.css';

// Grey shimmering placeholder shown while content loads. It keeps the
// final layout's size so nothing jumps when the data arrives.
export function Skeleton({ width = '100%', height = 14, circle = false, className, style }) {
  return (
    <span
      className={cx(styles.skeleton, circle && styles.skeletonCircle, className)}
      style={{ width, height, ...style }}
      aria-hidden="true"
    />
  );
}

// Several lines of text placeholder; the last line is shorter.
export function SkeletonText({ lines = 3, gap }) {
  return (
    <span className={styles.skeletonStack} style={gap ? { gap } : undefined} aria-hidden="true">
      {Array.from({ length: lines }, (_, index) => (
        <Skeleton key={index} width={index === lines - 1 ? '62%' : '100%'} />
      ))}
    </span>
  );
}
