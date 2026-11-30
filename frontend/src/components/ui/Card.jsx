import { cx } from '../../lib/cx';
import styles from './Card.module.css';

// White bordered surface. Use CardHeader / CardBody / CardFooter inside.
export function Card({ as: Element = 'section', className, padded = false, interactive = false, children, ...rest }) {
  return (
    <Element
      className={cx(styles.card, padded && styles.padded, interactive && styles.interactive, className)}
      {...rest}
    >
      {children}
    </Element>
  );
}

export function CardHeader({ title, description, icon: Icon, actions, className, titleId, children }) {
  return (
    <header className={cx(styles.header, className)}>
      <div className={styles.headerMain}>
        {Icon && (
          <span className={styles.headerIcon}>
            <Icon size={16} aria-hidden="true" />
          </span>
        )}
        <div className={styles.headerText}>
          {title && <h2 className={styles.title} id={titleId}>{title}</h2>}
          {description && <p className={styles.description}>{description}</p>}
          {children}
        </div>
      </div>
      {actions && <div className={styles.actions}>{actions}</div>}
    </header>
  );
}

export function CardBody({ className, flush = false, children }) {
  return <div className={cx(styles.body, flush && styles.flush, className)}>{children}</div>;
}

export function CardFooter({ className, children }) {
  return <footer className={cx(styles.footer, className)}>{children}</footer>;
}
