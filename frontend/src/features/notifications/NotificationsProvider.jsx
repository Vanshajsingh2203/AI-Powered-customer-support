import { useCallback, useEffect, useMemo, useState } from 'react';

import { getUnreadNotificationCount } from '../../api/notifications';
import { NotificationsContext } from './notificationsContext';

// The backend has no push channel for notifications, so the unread count
// is refreshed every minute while the tab is visible.
const POLL_INTERVAL_MS = 60000;

function NotificationsProvider({ children }) {
  const [unreadCount, setUnreadCount] = useState(0);
  const [version, setVersion] = useState(0);

  const refresh = useCallback(() => setVersion((current) => current + 1), []);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const data = await getUnreadNotificationCount();
        if (!cancelled) setUnreadCount(data?.unread_count ?? 0);
      } catch {
        // A failed badge refresh is not worth interrupting the user for.
      }
    };

    load();
    const timer = window.setInterval(load, POLL_INTERVAL_MS);
    document.addEventListener('visibilitychange', load);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', load);
    };
  }, [version]);

  const value = useMemo(() => ({ unreadCount, refresh, setUnreadCount }), [unreadCount, refresh]);

  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>;
}

export default NotificationsProvider;
