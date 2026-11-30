import { useImperativeHandle, useLayoutEffect, useRef } from 'react';
import { ChevronDown } from 'lucide-react';

import { cx } from '../../lib/cx';
import styles from './Field.module.css';

/**
 * Label + control + hint/error, correctly linked for screen readers.
 * The control receives `id` plus the aria props from describedBy()
 * in lib/fieldAria.js.
 */
export function Field({ id, label, hint, error, required, optional, counter, className, children }) {
  return (
    <div className={cx(styles.field, className)}>
      {label && (
        <div className={styles.labelRow}>
          <label htmlFor={id} className={styles.label}>
            {label}
            {required && <span className={styles.required} aria-hidden="true">*</span>}
            {optional && <span className={styles.optional}>Optional</span>}
          </label>
          {counter && <span className={styles.counter}>{counter}</span>}
        </div>
      )}
      {children}
      {error ? (
        <p id={`${id}-error`} className={styles.error} role="alert">
          {error}
        </p>
      ) : (
        hint && <p id={`${id}-hint`} className={styles.hint}>{hint}</p>
      )}
    </div>
  );
}

export function Input({ className, icon: Icon, trailing, invalid, ref, ...props }) {
  if (Icon || trailing) {
    return (
      <div className={cx(styles.inputWrap, className)}>
        {Icon && <Icon size={16} className={styles.leadingIcon} aria-hidden="true" />}
        <input
          ref={ref}
          className={cx(styles.control, Icon && styles.withIcon, trailing && styles.withTrailing, invalid && styles.invalid)}
          {...props}
        />
        {trailing && <div className={styles.trailing}>{trailing}</div>}
      </div>
    );
  }

  return <input ref={ref} className={cx(styles.control, invalid && styles.invalid, className)} {...props} />;
}

// Textarea that grows with its content up to `maxHeight`.
export function Textarea({ className, autoGrow = false, maxHeight = 320, invalid, value, ref, ...props }) {
  const innerRef = useRef(null);

  // Give the caller access to the real <textarea> (focus, selection).
  useImperativeHandle(ref, () => innerRef.current, []);

  useLayoutEffect(() => {
    const node = innerRef.current;
    if (!autoGrow || !node) return;
    node.style.height = 'auto';
    node.style.height = `${Math.min(node.scrollHeight, maxHeight)}px`;
    node.style.overflowY = node.scrollHeight > maxHeight ? 'auto' : 'hidden';
  }, [value, autoGrow, maxHeight]);

  return (
    <textarea
      ref={innerRef}
      value={value}
      className={cx(styles.control, styles.textarea, invalid && styles.invalid, className)}
      {...props}
    />
  );
}

export function Select({ className, invalid, children, size = 'md', ...props }) {
  return (
    <div className={cx(styles.selectWrap, size === 'sm' && styles.selectSm, className)}>
      <select className={cx(styles.control, styles.select, invalid && styles.invalid)} {...props}>
        {children}
      </select>
      <ChevronDown size={15} className={styles.selectIcon} aria-hidden="true" />
    </div>
  );
}
