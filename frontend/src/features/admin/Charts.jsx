import { useState } from 'react';

import { formatNumber } from '../../lib/format';
import { cx } from '../../lib/cx';
import styles from './Charts.module.css';

function percentOf(value, total) {
  return total > 0 ? Math.round((value / total) * 100) : 0;
}

/**
 * One horizontal stacked bar of categories (e.g. tickets by status).
 * Segments are separated by 2px gaps and each one has a hover/focus
 * tooltip. The legend below lists every category with its count and
 * share, so colour is never the only way to read it.
 *
 * segments: [{ key, label, value, color }]
 */
export function StackedBar({ segments, onSelect, ariaLabel }) {
  const [active, setActive] = useState(null);
  const total = segments.reduce((sum, segment) => sum + segment.value, 0);
  const visible = segments.filter((segment) => segment.value > 0);

  if (total === 0) {
    return <div className={styles.emptyBar}>No tickets yet</div>;
  }

  return (
    <div className={styles.stacked}>
      <div className={styles.barTrack} role="img" aria-label={ariaLabel}>
        {visible.map((segment) => {
          const width = (segment.value / total) * 100;
          const isActive = active === segment.key;

          return (
            <button
              key={segment.key}
              type="button"
              className={cx(styles.segment, active && !isActive && styles.segmentDim)}
              style={{ width: `${width}%`, background: segment.color }}
              onMouseEnter={() => setActive(segment.key)}
              onMouseLeave={() => setActive(null)}
              onFocus={() => setActive(segment.key)}
              onBlur={() => setActive(null)}
              onClick={() => onSelect?.(segment.key)}
              aria-label={`${segment.label}: ${segment.value} (${percentOf(segment.value, total)}%)`}
            >
              {isActive && (
                <span className={styles.tooltip} style={{ left: `${Math.min(Math.max(width / 2, 8), 92)}%` }} role="tooltip">
                  <strong>{segment.label}</strong>
                  <span>{formatNumber(segment.value)} · {percentOf(segment.value, total)}%</span>
                </span>
              )}
            </button>
          );
        })}
      </div>

      <ul className={styles.legend}>
        {segments.map((segment) => (
          <li key={segment.key}>
            <button
              type="button"
              className={cx(styles.legendItem, active === segment.key && styles.legendActive)}
              onMouseEnter={() => setActive(segment.key)}
              onMouseLeave={() => setActive(null)}
              onClick={() => onSelect?.(segment.key)}
            >
              <span className={styles.legendSwatch} style={{ background: segment.color }} aria-hidden="true" />
              <span className={styles.legendLabel}>{segment.label}</span>
              <span className={styles.legendValue}>{formatNumber(segment.value)}</span>
              <span className={styles.legendPercent}>{percentOf(segment.value, total)}%</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Horizontal bar list for a single series (one colour, so no legend box).
 * rows: [{ key, label (node), value, hint }]
 * Values sit at the bar tip; bars are scaled to the largest value.
 */
export function BarList({ rows, color = 'var(--color-accent)', onSelect, valueLabel, max: maxOverride }) {
  const max = maxOverride ?? Math.max(1, ...rows.map((row) => row.value));

  return (
    <ul className={styles.barList}>
      {rows.map((row, index) => {
        const width = Math.max(row.value > 0 ? 2 : 0, (row.value / max) * 100);
        const Element = onSelect ? 'button' : 'div';

        return (
          <li key={row.key} style={{ animationDelay: `${index * 40}ms` }}>
            <Element
              type={onSelect ? 'button' : undefined}
              className={cx(styles.barRow, onSelect && styles.barRowClickable)}
              onClick={onSelect ? () => onSelect(row.key) : undefined}
              title={`${row.title || ''}${row.title ? ': ' : ''}${formatNumber(row.value)}${valueLabel ? ` ${valueLabel}` : ''}`}
            >
              <span className={styles.barLabel}>{row.label}</span>
              <span className={styles.barArea}>
                <span className={styles.barFill} style={{ width: `${width}%`, background: color }} />
              </span>
              <span className={styles.barValue}>
                {formatNumber(row.value)}
                {row.hint && <span className={styles.barHint}>{row.hint}</span>}
              </span>
            </Element>
          </li>
        );
      })}
    </ul>
  );
}
