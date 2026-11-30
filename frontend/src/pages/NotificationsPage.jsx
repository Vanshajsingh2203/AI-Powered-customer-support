import { useState } from 'react';
import { BellOff, CheckCheck, RefreshCw } from 'lucide-react';

import { getNotifications } from '../api/notifications';
import Button from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { EmptyState, ErrorState } from '../components/ui/EmptyState';
import PageHeader from '../components/ui/PageHeader';
import { Skeleton } from '../components/ui/Skeleton';
import Tabs from '../components/ui/Tabs';
import { useAuth } from '../context/AuthContext';
import NotificationItem from '../features/notifications/NotificationItem';
import { useNotificationActions } from '../features/notifications/useNotificationActions';
import notificationStyles from '../features/notifications/Notifications.module.css';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useResource } from '../hooks/useResource';
import PageContainer from '../layouts/PageContainer';
import { getErrorMessage } from '../lib/errors';
import { isSameDay } from '../lib/format';

// Splits notifications into "Today" and "Earlier".
function groupByDay(items) {
  const now = new Date();
  const today = items.filter((item) => isSameDay(item.created_at, now));
  const earlier = items.filter((item) => !isSameDay(item.created_at, now));
  return [
    { label: 'Today', items: today },
    { label: 'Earlier', items: earlier },
  ].filter((group) => group.items.length > 0);
}

function NotificationsPage() {
  useDocumentTitle('Notifications');
  const { user } = useAuth();
  const [filter, setFilter] = useState('all');
  const { data, loading, error, reload, setData } = useResource(getNotifications, 'notifications');
  const { busyId, markingAll, markRead, open, markAll } = useNotificationActions(setData);

  const items = data || [];
  const unreadCount = items.filter((item) => !item.is_read).length;
  const visible = filter === 'unread' ? items.filter((item) => !item.is_read) : items;
  const groups = groupByDay(visible);

  // Honest empty-state copy: the backend currently creates assignment
  // notifications only, which go to agents.
  const emptyDescription =
    user?.role === 'CUSTOMER'
      ? 'Account notifications will appear here. Replies from our team always appear in each request’s conversation.'
      : 'You’ll be notified here when tickets are assigned to you.';

  return (
    <PageContainer width="narrow">
      <PageHeader
        title="Notifications"
        description="Updates about your tickets and account."
        actions={
          <>
            <Button icon={RefreshCw} onClick={reload} loading={loading && Boolean(data)}>Refresh</Button>
            <Button icon={CheckCheck} onClick={markAll} loading={markingAll} disabled={unreadCount === 0}>Mark all read</Button>
          </>
        }
      />

      <Card>
        <div className={notificationStyles.toolbar}>
          <Tabs
            variant="segmented"
            label="Filter notifications"
            value={filter}
            onChange={setFilter}
            items={[
              { value: 'all', label: 'All', count: items.length || undefined },
              { value: 'unread', label: 'Unread', count: unreadCount || undefined },
            ]}
          />
        </div>

        {loading && !data && (
          <ul className={notificationStyles.list}>
            {[0, 1, 2, 3].map((index) => (
              <li key={index} className={notificationStyles.item}>
                <div className={notificationStyles.itemMain}>
                  <Skeleton width={30} height={30} />
                  <span className={notificationStyles.itemText}>
                    <Skeleton width="50%" />
                    <Skeleton width="85%" height={10} style={{ marginTop: 8 }} />
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}

        {!loading && error && <ErrorState message={getErrorMessage(error, 'Unable to load notifications.')} onRetry={reload} />}

        {!error && data && visible.length === 0 && (
          <EmptyState
            icon={BellOff}
            title={filter === 'unread' ? 'No unread notifications' : 'No notifications yet'}
            description={filter === 'unread' ? 'You’re all caught up.' : emptyDescription}
          />
        )}

        {!error && data && groups.map((group) => (
          <section key={group.label} aria-label={group.label}>
            <h2 className={notificationStyles.groupLabel}>{group.label}</h2>
            <ul className={notificationStyles.list}>
              {group.items.map((notification) => (
                <NotificationItem
                  key={notification.id}
                  notification={notification}
                  busy={busyId === notification.id}
                  onOpen={(item) => open(item)}
                  onMarkRead={markRead}
                />
              ))}
            </ul>
          </section>
        ))}
      </Card>
    </PageContainer>
  );
}

export default NotificationsPage;
