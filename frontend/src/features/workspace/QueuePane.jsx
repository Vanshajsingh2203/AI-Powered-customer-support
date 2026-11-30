import { Link } from 'react-router-dom';

import { getAllTickets } from '../../api/admin';
import { getAssignedTickets } from '../../api/agents';
import { Skeleton } from '../../components/ui/Skeleton';
import { useResource } from '../../hooks/useResource';
import { formatRelative } from '../../lib/format';
import { cx } from '../../lib/cx';
import { getTicketPath, STATUS_META } from '../tickets/constants';
import PriorityIndicator from '../tickets/PriorityIndicator';
import styles from './Workspace.module.css';

const QUEUE_SIZE = 25;

// Compact list of tickets beside the workspace (wide screens only),
// so agents can move between tickets without going back to the inbox.
function QueuePane({ role, activeId }) {
  const fetcher = role === 'ADMIN' ? getAllTickets : getAssignedTickets;
  const { data, loading, error } = useResource(
    () => fetcher({ page: 1, limit: QUEUE_SIZE, sort_order: 'desc' }),
    `queue-${role}`
  );

  const items = data?.items || [];

  return (
    <nav className={styles.queue} aria-label={role === 'ADMIN' ? 'Recent tickets' : 'Your queue'}>
      <div className={styles.queueHeader}>
        <span>{role === 'ADMIN' ? 'Recent tickets' : 'Your queue'}</span>
        {data && <span className={styles.queueCount}>{data.total}</span>}
      </div>

      <ul className={styles.queueList}>
        {loading &&
          Array.from({ length: 6 }, (_, index) => (
            <li key={index} className={styles.queueSkeleton}>
              <Skeleton width="80%" />
              <Skeleton width="50%" height={10} style={{ marginTop: 8 }} />
            </li>
          ))}

        {!loading && error && <li className={styles.queueEmpty}>Couldn’t load tickets.</li>}
        {!loading && !error && items.length === 0 && <li className={styles.queueEmpty}>No tickets yet.</li>}

        {!loading &&
          items.map((ticket) => {
            const active = ticket.id === activeId;
            return (
              <li key={ticket.id}>
                <Link
                  to={getTicketPath(role, ticket.id)}
                  className={cx(styles.queueItem, active && styles.queueItemActive)}
                  aria-current={active ? 'page' : undefined}
                >
                  <span className={styles.queueDot} style={{ background: STATUS_META[ticket.status]?.color }} title={STATUS_META[ticket.status]?.label} />
                  <span className={styles.queueText}>
                    <span className={styles.queueTitle}>{ticket.title}</span>
                    <span className={styles.queueMeta}>
                      {ticket.customer_name} · {formatRelative(ticket.updated_at)}
                    </span>
                  </span>
                  {(ticket.priority === 'URGENT' || ticket.priority === 'HIGH') && (
                    <PriorityIndicator priority={ticket.priority} showLabel={false} />
                  )}
                </Link>
              </li>
            );
          })}
      </ul>
    </nav>
  );
}

export default QueuePane;
