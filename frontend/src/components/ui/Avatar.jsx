import { getInitials } from '../../lib/format';
import { cx } from '../../lib/cx';
import styles from './Avatar.module.css';

// Muted, readable colour pairs. A name always gets the same pair.
const PALETTE = [
  ['#eef2ff', '#3730a3'],
  ['#ecfeff', '#155e75'],
  ['#f0fdf4', '#166534'],
  ['#fff7ed', '#9a3412'],
  ['#fdf2f8', '#9d174d'],
  ['#f5f3ff', '#5b21b6'],
  ['#f1f5f9', '#334155'],
  ['#fefce8', '#854d0e'],
];

function pickColors(name = '') {
  let hash = 0;
  for (let index = 0; index < name.length; index += 1) {
    hash = (hash * 31 + name.charCodeAt(index)) >>> 0;
  }
  return PALETTE[hash % PALETTE.length];
}

// Circle with the person's initials (the backend stores no profile photos).
function Avatar({ name, size = 32, className, ring = false, title }) {
  const [background, color] = pickColors(name || '');

  return (
    <span
      className={cx(styles.avatar, ring && styles.ring, className)}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(10, Math.round(size * 0.38)),
        background,
        color,
      }}
      title={title}
      aria-hidden="true"
    >
      {getInitials(name)}
    </span>
  );
}

export default Avatar;
