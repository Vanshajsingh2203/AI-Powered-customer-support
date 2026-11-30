import { createContext, useContext } from 'react';

// { unreadCount, refresh } shared by the bell, sidebar badge and page.
export const NotificationsContext = createContext({ unreadCount: 0, refresh: () => {} });

export function useNotificationsBadge() {
  return useContext(NotificationsContext);
}
