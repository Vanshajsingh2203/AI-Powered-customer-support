import { ChevronLeft } from 'lucide-react';
import { Link } from 'react-router-dom';

import { cx } from '../../lib/cx';
import styles from './PageHeader.module.css';

// Title row at the top of a page: optional back link, title, description, actions.
function PageHeader({ title, description, actions, back, eyebrow, className, children }) {
  return (
    <header className={cx(styles.header, className)}>
      <div className={styles.main}>
        {back && (
          <Link to={back.to} className={styles.back}>
            <ChevronLeft size={15} aria-hidden="true" />
            {back.label}
          </Link>
        )}
        {eyebrow && <p className={styles.eyebrow}>{eyebrow}</p>}
        <h1 className={styles.title}>{title}</h1>
        {description && <p className={styles.description}>{description}</p>}
        {children}
      </div>
      {actions && <div className={styles.actions}>{actions}</div>}
    </header>
  );
}

export default PageHeader;
