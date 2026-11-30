import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, Lock, Sparkles, X } from 'lucide-react';

import { ToastContext } from '../../context/toastContext';
import { cx } from '../../lib/cx';
import styles from './Toast.module.css';

const ICONS = {
  success: CheckCircle2,
  error: AlertCircle,
  info: Info,
  ai: Sparkles,
  internal: Lock,
};

const MAX_VISIBLE = 4;

let nextId = 1;

/**
 * Provides toast notifications to the whole app and renders them in an
 * aria-live region, so screen readers announce them too.
 */
function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  const dismiss = useCallback((id) => {
    setToasts((current) => current.map((toast) => (toast.id === id ? { ...toast, leaving: true } : toast)));
    window.setTimeout(() => {
      setToasts((current) => current.filter((toast) => toast.id !== id));
    }, 180);
  }, []);

  const show = useCallback((tone, title, options = {}) => {
    const id = nextId;
    nextId += 1;

    setToasts((current) => [
      ...current.slice(-(MAX_VISIBLE - 1)),
      {
        id,
        tone,
        title,
        description: options.description,
        duration: options.duration ?? (tone === 'error' ? 7000 : 4500),
      },
    ]);

    return id;
  }, []);

  const api = useMemo(
    () => ({
      success: (title, options) => show('success', title, options),
      error: (title, options) => show('error', title, options),
      info: (title, options) => show('info', title, options),
      ai: (title, options) => show('ai', title, options),
      internal: (title, options) => show('internal', title, options),
      dismiss,
    }),
    [show, dismiss]
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className={styles.region} aria-live="polite" aria-relevant="additions">
        {toasts.map((toast) => (
          <ToastItem key={toast.id} toast={toast} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastItem({ toast, onDismiss }) {
  const Icon = ICONS[toast.tone] || Info;
  const timerRef = useRef(null);
  const remainingRef = useRef(toast.duration);
  const startedRef = useRef(0);

  const start = useCallback(() => {
    startedRef.current = Date.now();
    timerRef.current = window.setTimeout(() => onDismiss(toast.id), remainingRef.current);
  }, [onDismiss, toast.id]);

  // Pause the countdown while the pointer is over the toast.
  const pause = () => {
    window.clearTimeout(timerRef.current);
    remainingRef.current -= Date.now() - startedRef.current;
  };

  useEffect(() => {
    start();
    return () => window.clearTimeout(timerRef.current);
  }, [start]);

  return (
    <div
      className={cx(styles.toast, styles[toast.tone], toast.leaving && styles.leaving)}
      role={toast.tone === 'error' ? 'alert' : 'status'}
      onMouseEnter={pause}
      onMouseLeave={start}
    >
      <Icon size={17} className={styles.icon} aria-hidden="true" />
      <div className={styles.content}>
        <p className={styles.title}>{toast.title}</p>
        {toast.description && <p className={styles.description}>{toast.description}</p>}
      </div>
      <button type="button" className={styles.close} onClick={() => onDismiss(toast.id)} aria-label="Dismiss notification">
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}

export default ToastProvider;
