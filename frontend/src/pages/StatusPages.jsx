import { ArrowLeft, Compass, ShieldAlert } from 'lucide-react';

import Button from '../components/ui/Button';
import Logo from '../components/ui/Logo';
import { useAuth } from '../context/AuthContext';
import { HOME_PATHS } from '../features/tickets/constants';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import styles from './Public.module.css';

function StatusScreen({ code, icon: Icon, title, text }) {
  const { user, isAuthenticated } = useAuth();
  const home = isAuthenticated ? HOME_PATHS[user?.role] || '/' : '/';

  return (
    <div className={styles.status}>
      <div className={styles.statusTop}><Logo /></div>
      <main className={styles.statusMain}>
        <span className={styles.statusIcon}><Icon size={26} aria-hidden="true" /></span>
        <p className={styles.statusCode}>{code}</p>
        <h1>{title}</h1>
        <p className={styles.statusText}>{text}</p>
        <div className={styles.statusActions}>
          <Button to={home} variant="primary" icon={ArrowLeft}>
            {isAuthenticated ? 'Back to my workspace' : 'Go to home page'}
          </Button>
          {!isAuthenticated && <Button to="/login">Sign in</Button>}
        </div>
      </main>
    </div>
  );
}

// Shown when a signed-in user opens a page their role can't access.
export function UnauthorizedPage() {
  useDocumentTitle('Access denied');
  return (
    <StatusScreen
      code="403"
      icon={ShieldAlert}
      title="You don’t have access to this page"
      text="Your account’s role doesn’t include this area. If you think this is a mistake, contact your administrator."
    />
  );
}

// Shown for unknown URLs.
export function NotFoundPage() {
  useDocumentTitle('Page not found');
  return (
    <StatusScreen
      code="404"
      icon={Compass}
      title="We couldn’t find that page"
      text="The link may be broken or the page may have moved. Let’s get you back on track."
    />
  );
}
