import { useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

import { useOverlay } from '../../hooks/useOverlay';
import { cx } from '../../lib/cx';
import Button from './Button';
import styles from './Drawer.module.css';

/**
 * Panel that slides in from the side of the screen.
 * Same focus and Escape handling as Dialog. side: "right" | "left".
 * Set `bare` to render children without the standard header (used for
 * the mobile navigation drawer).
 */
function Drawer({ open, onClose, title, description, side = 'right', width = 440, footer, bare = false, className, children }) {
  const panelRef = useRef(null);
  const titleId = useId();

  useOverlay({ open, onClose, containerRef: panelRef });

  if (!open) return null;

  return createPortal(
    <div
      className={styles.backdrop}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={bare ? undefined : titleId}
        aria-label={bare ? title : undefined}
        tabIndex={-1}
        className={cx(styles.drawer, styles[side], className)}
        style={{ width }}
      >
        {!bare && (
          <header className={styles.header}>
            <div className={styles.heading}>
              <h2 id={titleId} className={styles.title}>{title}</h2>
              {description && <p className={styles.description}>{description}</p>}
            </div>
            <Button variant="ghost" size="sm" iconOnly icon={X} label="Close" onClick={onClose} />
          </header>
        )}
        <div className={cx(styles.body, bare && styles.bareBody)}>{children}</div>
        {footer && <footer className={styles.footer}>{footer}</footer>}
      </aside>
    </div>,
    document.body
  );
}

export default Drawer;
