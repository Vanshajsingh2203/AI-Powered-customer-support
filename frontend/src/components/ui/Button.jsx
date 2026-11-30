import { Link } from 'react-router-dom';

import { cx } from '../../lib/cx';
import Spinner from './Spinner';
import styles from './Button.module.css';

/**
 * The one button used across the app.
 *
 * variant: primary | secondary | ghost | danger | ai | internal
 * size:    sm | md | lg
 * Pass `to` to render a router link styled as a button.
 * Pass `iconOnly` with a `label` for icon buttons; the label becomes the
 * accessible name and a tooltip.
 */
function Button({
  variant = 'secondary',
  size = 'md',
  icon: Icon,
  iconRight: IconRight,
  iconOnly = false,
  label,
  loading = false,
  disabled = false,
  fullWidth = false,
  to,
  type = 'button',
  className,
  children,
  tooltipSide = 'bottom',
  ...rest
}) {
  const classes = cx(
    styles.button,
    styles[variant],
    styles[size],
    iconOnly && styles.iconOnly,
    fullWidth && styles.fullWidth,
    loading && styles.loading,
    className
  );

  const iconSize = size === 'sm' ? 15 : size === 'lg' ? 18 : 16;

  const content = (
    <>
      {loading ? (
        <Spinner size={iconSize} className={styles.spinner} />
      ) : (
        Icon && <Icon size={iconSize} strokeWidth={2} aria-hidden="true" className={styles.icon} />
      )}
      {!iconOnly && children && <span className={styles.text}>{children}</span>}
      {!iconOnly && IconRight && !loading && (
        <IconRight size={iconSize} strokeWidth={2} aria-hidden="true" className={styles.icon} />
      )}
      {iconOnly && label && (
        <span className={cx(styles.tooltip, styles[`tooltip-${tooltipSide}`])} aria-hidden="true">
          {label}
        </span>
      )}
    </>
  );

  const accessibility = iconOnly ? { 'aria-label': label } : {};

  if (to && !disabled) {
    return (
      <Link to={to} className={classes} {...accessibility} {...rest}>
        {content}
      </Link>
    );
  }

  return (
    <button
      type={type}
      className={classes}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...accessibility}
      {...rest}
    >
      {content}
    </button>
  );
}

export default Button;
