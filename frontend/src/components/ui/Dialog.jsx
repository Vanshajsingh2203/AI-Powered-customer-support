import { useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

import { useOverlay } from '../../hooks/useOverlay';
import { cx } from '../../lib/cx';
import Button from './Button';
import styles from './Dialog.module.css';

/**
 * Accessible modal dialog: focus moves inside and is restored on close,
 * Tab stays inside, Escape and the backdrop close it (unless `busy`).
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  icon: Icon,
  tone = 'default',
  size = 'md',
  footer,
  busy = false,
  initialFocusRef,
  children,
}) {
  const panelRef = useRef(null);
  const titleId = useId();
  const descriptionId = useId();

  const requestClose = () => {
    if (!busy) onClose();
  };

  useOverlay({ open, onClose: requestClose, containerRef: panelRef, initialFocusRef });

  if (!open) return null;

  return createPortal(
    <div
      className={styles.backdrop}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={cx(styles.dialog, styles[size])}
      >
        <header className={styles.header}>
          {Icon && (
            <span className={cx(styles.icon, styles[`icon-${tone}`])}>
              <Icon size={18} aria-hidden="true" />
            </span>
          )}
          <div className={styles.heading}>
            <h2 id={titleId} className={styles.title}>{title}</h2>
            {description && <p id={descriptionId} className={styles.description}>{description}</p>}
          </div>
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            icon={X}
            label="Close"
            onClick={requestClose}
            disabled={busy}
            className={styles.close}
          />
        </header>
        {children && <div className={styles.body}>{children}</div>}
        {footer && <footer className={styles.footer}>{footer}</footer>}
      </div>
    </div>,
    document.body
  );
}

/**
 * Confirmation step for important or destructive actions.
 */
export function ConfirmDialog({
  open,
  onCancel,
  onConfirm,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'primary',
  icon,
  loading = false,
  children,
}) {
  const cancelRef = useRef(null);

  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title={title}
      description={description}
      icon={icon}
      tone={tone}
      size="sm"
      busy={loading}
      initialFocusRef={cancelRef}
      footer={
        <>
          <Button ref={cancelRef} onClick={onCancel} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button variant={tone === 'danger' ? 'danger' : 'primary'} onClick={onConfirm} loading={loading}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
    </Dialog>
  );
}
