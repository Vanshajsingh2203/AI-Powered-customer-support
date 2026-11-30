import { Bot } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';

import Avatar from '../../components/ui/Avatar';
import Badge from '../../components/ui/Badge';
import DataTable from '../../components/ui/DataTable';
import { formatDateTime, formatRelative, formatTicketRef } from '../../lib/format';
import { getTicketPath } from './constants';
import PriorityIndicator from './PriorityIndicator';
import StatusBadge from './StatusBadge';
import styles from './TicketLists.module.css';

/**
 * Ticket table for agents and admins. On phones it becomes a card list.
 * `showAssignee` adds assignee + assignment source (admin view).
 * `renderActions(ticket)` adds a trailing actions column.
 */
function StaffTicketTable({ role, tickets, loading, empty, showAssignee = false, renderActions }) {
  const navigate = useNavigate();
  const open = (ticket) => navigate(getTicketPath(role, ticket.id));

  const columns = [
    {
      key: 'priority',
      header: <span className="visually-hidden">Priority</span>,
      width: 44,
      render: (ticket) => <PriorityIndicator priority={ticket.priority} showLabel={false} />,
    },
    {
      key: 'ticket',
      header: 'Ticket',
      truncate: true,
      render: (ticket) => (
        <div className={styles.titleCell}>
          <Link to={getTicketPath(role, ticket.id)} className={styles.titleLink}>
            {ticket.title}
          </Link>
          <span className={styles.subline}>
            <span>{ticket.customer_name}</span>
            <span aria-hidden="true">·</span>
            <span className={styles.ref}>{formatTicketRef(ticket.id)}</span>
          </span>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      width: 170,
      render: (ticket) => <StatusBadge status={ticket.status} />,
    },
    {
      key: 'category',
      header: 'Category',
      width: 150,
      hideBelow: 'lg',
      render: (ticket) => <span className={styles.muted}>{ticket.category_name || 'Uncategorised'}</span>,
    },
  ];

  if (showAssignee) {
    columns.push({
      key: 'assignee',
      header: 'Assignee',
      width: 200,
      hideBelow: 'xl',
      render: (ticket) =>
        ticket.assigned_agent_name ? (
          <span className={styles.person}>
            <Avatar name={ticket.assigned_agent_name} size={22} />
            <span>{ticket.assigned_agent_name}</span>
            {ticket.assignment_source === 'AUTO' && (
              <Badge tone="subtle" size="sm" icon={Bot} title="Assigned automatically">Auto</Badge>
            )}
          </span>
        ) : (
          <span className={styles.muted}>Unassigned</span>
        ),
    });
  }

  columns.push({
    key: 'updated',
    header: 'Updated',
    width: 120,
    render: (ticket) => (
      <time className={styles.time} dateTime={ticket.updated_at} title={formatDateTime(ticket.updated_at)}>
        {formatRelative(ticket.updated_at)}
      </time>
    ),
  });

  if (renderActions) {
    columns.push({ key: 'actions', header: <span className="visually-hidden">Actions</span>, width: 120, align: 'right', render: renderActions });
  }

  return (
    <DataTable
      columns={columns}
      rows={tickets}
      loading={loading}
      empty={empty}
      onRowClick={open}
      caption="Tickets"
      isRowHighlighted={(ticket) => ticket.priority === 'URGENT' && ticket.status !== 'CLOSED' && ticket.status !== 'RESOLVED'}
      renderCard={(ticket) => (
        <div className={styles.mobileCard}>
          <div className={styles.mobileCardTop}>
            <StatusBadge status={ticket.status} size="sm" />
            <PriorityIndicator priority={ticket.priority} />
          </div>
          <Link to={getTicketPath(role, ticket.id)} className={styles.mobileCardTitle}>
            {ticket.title}
          </Link>
          <div className={styles.mobileCardMeta}>
            <span>{ticket.customer_name}</span>
            <span>{ticket.category_name || 'Uncategorised'}</span>
            {showAssignee && <span>{ticket.assigned_agent_name || 'Unassigned'}</span>}
            <span>Updated {formatRelative(ticket.updated_at)}</span>
          </div>
          {renderActions && <div>{renderActions(ticket)}</div>}
        </div>
      )}
    />
  );
}

export default StaffTicketTable;
