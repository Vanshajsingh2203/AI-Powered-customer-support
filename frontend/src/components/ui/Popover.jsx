import { useId, useRef, useState } from 'react';

import { useDismiss } from '../../hooks/useDismiss';
import { cx } from '../../lib/cx';
import styles from './Popover.module.css';

/**
 * Floating panel anchored to a trigger.
 *
 * `trigger` is a render function receiving props to spread on the trigger
 * button: ({ id, onClick, 'aria-expanded', 'aria-controls' }) => element.
 * `children` may be a function receiving { close }.
 * Opens below the trigger and flips above when there is no room.
 */
function Popover({ trigger, children, align = 'start', width = 280, className, panelClassName, label, onOpenChange, role = 'dialog' }) {
  const [open, setOpen] = useState(false);
  const [flipUp, setFlipUp] = useState(false);
  const wrapperRef = useRef(null);
  const panelId = useId();
  const triggerId = `${panelId}-trigger`;

  const setOpenState = (next) => {
    // Open upwards when the trigger sits close to the bottom of the screen.
    const triggerElement = document.getElementById(triggerId);
    if (next && triggerElement) {
      const box = triggerElement.getBoundingClientRect();
      const spaceBelow = window.innerHeight - box.bottom;
      setFlipUp(spaceBelow < 320 && box.top > spaceBelow);
    }
    setOpen(next);
    onOpenChange?.(next);
  };

  const close = ({ restoreFocus = false } = {}) => {
    setOpenState(false);
    if (restoreFocus) document.getElementById(triggerId)?.focus();
  };

  useDismiss({ open, onDismiss: close, refs: [wrapperRef] });

  const triggerProps = {
    id: triggerId,
    onClick: () => setOpenState(!open),
    'aria-expanded': open,
    'aria-controls': open ? panelId : undefined,
    'aria-haspopup': role === 'menu' ? 'menu' : 'dialog',
  };

  return (
    <div ref={wrapperRef} className={cx(styles.wrapper, className)}>
      {trigger(triggerProps)}
      {open && (
        <div
          id={panelId}
          role={role === 'menu' ? undefined : 'dialog'}
          aria-label={role === 'menu' ? undefined : label}
          className={cx(styles.panel, styles[`align-${align}`], flipUp && styles.up, panelClassName)}
          style={{ width }}
        >
          {typeof children === 'function' ? children({ close }) : children}
        </div>
      )}
    </div>
  );
}

export default Popover;
