import { useRef } from 'react';

import { cx } from '../../lib/cx';
import styles from './Tabs.module.css';

/**
 * Tab strip. variant: "underline" (page tabs) or "segmented" (compact toggle).
 * items: [{ value, label, icon, count, tone }]
 * Arrow keys move between tabs, as screen-reader users expect.
 * Pass `idPrefix` when the tabs control panels (adds aria-controls).
 */
function Tabs({ items, value, onChange, variant = 'underline', label, idPrefix, size = 'md', fullWidth = false, className }) {
  const listRef = useRef(null);

  const handleKeyDown = (event) => {
    const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
    if (!keys.includes(event.key)) return;

    event.preventDefault();
    const index = items.findIndex((item) => item.value === value);
    let nextIndex = index;

    if (event.key === 'ArrowRight') nextIndex = (index + 1) % items.length;
    if (event.key === 'ArrowLeft') nextIndex = (index - 1 + items.length) % items.length;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = items.length - 1;

    onChange(items[nextIndex].value);
    listRef.current?.querySelectorAll('[role="tab"]')[nextIndex]?.focus();
  };

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label={label}
      className={cx(styles.tabs, styles[variant], styles[size], fullWidth && styles.fullWidth, className)}
      onKeyDown={handleKeyDown}
    >
      {items.map((item) => {
        const selected = item.value === value;
        const Icon = item.icon;

        return (
          <button
            key={item.value}
            type="button"
            role="tab"
            id={idPrefix ? `${idPrefix}-tab-${item.value}` : undefined}
            aria-controls={idPrefix ? `${idPrefix}-panel-${item.value}` : undefined}
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            className={cx(styles.tab, selected && styles.selected, item.tone && styles[`tone-${item.tone}`])}
            onClick={() => onChange(item.value)}
          >
            {Icon && <Icon size={15} aria-hidden="true" />}
            <span>{item.label}</span>
            {item.count !== undefined && item.count !== null && (
              <span className={styles.count}>{item.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export default Tabs;
