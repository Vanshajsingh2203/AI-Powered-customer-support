import { ChevronRight, Hourglass } from 'lucide-react';
import { Link } from 'react-router-dom';

import Avatar from '../../components/ui/Avatar';
import { formatDateTime, formatRelative, formatTicketRef } from '../../lib/format';
import { cx } from '../../lib/cx';
import StatusBadge from './StatusBadge';
import styles from './TicketLists.module.css';

// A customer's request as a full-width clickable row.
function CustomerTicketRow({ ticket }) {
  const needsReply = ticket.status === 'WAITING_ON_CUSTOMER';

  return (
    <li>
      <Link to={`/customer/tickets/${ticket.id}`} className={cx(styles.customerRow, needsReply && styles.needsReply)}>
        <div className={styles.customerRowMain}>
          <div className={styles.customerRowTop}>
            <StatusBadge status={ticket.status} size="sm" />
            {needsReply && <span className={styles.needsReplyLabel}>Needs your reply</span>}
          </div>
          <h3 className={styles.customerRowTitle}>{ticket.title}</h3>
          <p className={styles.customerRowMeta}>
            <span title={formatDateTime(ticket.updated_at)}>Updated {formatRelative(ticket.updated_at)}</span>
            <span aria-hidden="true">·</span>
            <span>{ticket.category_name || 'Uncategorised'}</span>
            <span aria-hidden="true">·</span>
            <span className={styles.ref}>{formatTicketRef(ticket.id)}</span>
          </p>
        </div>

        <div className={styles.customerRowAgent}>
          {ticket.assigned_agent_name ? (
            <>
              <Avatar name={ticket.assigned_agent_name} size={26} />
              <span>
                <span className={styles.agentLabel}>Handled by</span>
                <strong>{ticket.assigned_agent_name}</strong>
              </span>
            </>
          ) : (
            <>
              <span className={styles.unassignedIcon}><Hourglass size={13} aria-hidden="true" /></span>
              <span className={styles.agentLabel}>Awaiting an agent</span>
            </>
          )}
        </div>

        <ChevronRight size={18} className={styles.chevron} aria-hidden="true" />
      </Link>
    </li>
  );
}

export default CustomerTicketRow;
