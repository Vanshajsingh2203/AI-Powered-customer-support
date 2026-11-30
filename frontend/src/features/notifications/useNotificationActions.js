import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { markAllNotificationsRead, markNotificationRead } from '../../api/notifications';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../hooks/useToast';
import { getErrorMessage } from '../../lib/errors';
import { getTicketPath } from '../tickets/constants';
import { useNotificationsBadge } from './notificationsContext';

/**
 * Shared "open", "mark read" and "mark all read" behaviour for the bell
 * popover and the notifications page. `setItems` updates the caller's list.
 */
export function useNotificationActions(setItems) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const { refresh } = useNotificationsBadge();
  const [busyId, setBusyId] = useState(null);
  const [markingAll, setMarkingAll] = useState(false);

  const markLocal = (id) => {
    setItems((items) =>
      (items || []).map((item) =>
        item.id === id ? { ...item, is_read: true, read_at: new Date().toISOString() } : item
      )
    );
  };

  const markRead = async (notification) => {
    if (notification.is_read) return true;
    setBusyId(notification.id);
    try {
      await markNotificationRead(notification.id);
      markLocal(notification.id);
      refresh();
      return true;
    } catch (error) {
      toast.error('Couldn’t update notification', { description: getErrorMessage(error) });
      return false;
    } finally {
      setBusyId(null);
    }
  };

  const open = async (notification, onNavigate) => {
    await markRead(notification);
    if (notification.ticket_id) {
      onNavigate?.();
      navigate(getTicketPath(user?.role, notification.ticket_id));
    }
  };

  const markAll = async () => {
    setMarkingAll(true);
    try {
      const result = await markAllNotificationsRead();
      setItems((items) => (items || []).map((item) => ({ ...item, is_read: true })));
      refresh();
      toast.success(
        result?.updated_count
          ? `Marked ${result.updated_count} notification${result.updated_count === 1 ? '' : 's'} as read`
          : 'All caught up'
      );
    } catch (error) {
      toast.error('Couldn’t mark notifications as read', { description: getErrorMessage(error) });
    } finally {
      setMarkingAll(false);
    }
  };

  return { busyId, markingAll, markRead, open, markAll };
}
