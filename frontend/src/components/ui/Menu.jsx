import { useEffect, useRef } from 'react';
import { Check } from 'lucide-react';

import { cx } from '../../lib/cx';
import Popover from './Popover';
import styles from './Menu.module.css';

/**
 * Dropdown menu of actions.
 * items: [{ key, label, icon, description, onSelect, danger, disabled, checked, divider, href }]
 * Up/Down arrows move between items; Escape closes and returns focus.
 */
function Menu({ trigger, items, header, align = 'end', width = 232, label = 'Menu' }) {
  return (
    <Popover trigger={trigger} align={align} width={width} role="menu">
      {({ close }) => (
        <MenuList items={items} header={header} label={label} onClose={close} />
      )}
    </Popover>
  );
}

function MenuList({ items, header, label, onClose }) {
  const listRef = useRef(null);

  // Focus the first enabled item when the menu opens.
  useEffect(() => {
    listRef.current?.querySelector('[role="menuitem"]:not([disabled]), [role="menuitemradio"]:not([disabled])')?.focus();
  }, []);

  const handleKeyDown = (event) => {
    const options = Array.from(
      listRef.current?.querySelectorAll('[role="menuitem"]:not([disabled]), [role="menuitemradio"]:not([disabled])') || []
    );
    if (options.length === 0) return;

    const index = options.indexOf(document.activeElement);

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      options[(index + 1) % options.length].focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      options[(index - 1 + options.length) % options.length].focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      options[0].focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      options[options.length - 1].focus();
    } else if (event.key === 'Tab') {
      onClose();
    }
  };

  return (
    <div>
      {header && <div className={styles.header}>{header}</div>}
      <div ref={listRef} role="menu" aria-label={label} className={styles.list} onKeyDown={handleKeyDown}>
        {items.map((item, index) => {
          if (item.divider) {
            return <div key={item.key || `divider-${index}`} role="separator" className={styles.divider} />;
          }

          const Icon = item.icon;
          const isRadio = item.checked !== undefined;

          return (
            <button
              key={item.key || item.label}
              type="button"
              role={isRadio ? 'menuitemradio' : 'menuitem'}
              aria-checked={isRadio ? item.checked : undefined}
              disabled={item.disabled}
              className={cx(styles.item, item.danger && styles.danger, item.checked && styles.checked)}
              onClick={() => {
                onClose({ restoreFocus: true });
                item.onSelect?.();
              }}
            >
              {Icon && <Icon size={15} className={styles.icon} aria-hidden="true" />}
              <span className={styles.text}>
                <span className={styles.label}>{item.label}</span>
                {item.description && <span className={styles.description}>{item.description}</span>}
              </span>
              {item.checked && <Check size={15} className={styles.check} aria-hidden="true" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default Menu;
