import { useState } from 'react';
import { Bot, Check, Copy, Mail, Tag, UserCog } from 'lucide-react';

import Avatar from '../../components/ui/Avatar';
import { copyText } from '../../lib/clipboard';
import { formatDateTime, formatRelative, formatTicketRef } from '../../lib/format';
import { PriorityControl, StatusControl } from './TicketControls';
import AssigneeControl from './AssigneeControl';
import TicketAttachments from '../attachments/TicketAttachments';
import styles from './Workspace.module.css';

// Properties of the ticket and who the customer is.
function DetailsPanel({ ticket, role, onStatusChange, onPriorityChange, updatingField, onAssigned }) {
  const [copied, setCopied] = useState(false);

  const copyId = async () => {
    if (await copyText(ticket.id)) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    }
  };

  return (
    <div className={styles.details}>
      <section className={styles.detailsSection} aria-labelledby="ticket-properties">
        <h3 id="ticket-properties" className={styles.detailsHeading}>Properties</h3>
        <dl className={styles.propertyList}>
          <div>
            <dt>Status</dt>
            <dd><StatusControl status={ticket.status} onChange={onStatusChange} busy={updatingField === 'status'} /></dd>
          </div>
          <div>
            <dt>Priority</dt>
            <dd><PriorityControl priority={ticket.priority} onChange={onPriorityChange} busy={updatingField === 'priority'} /></dd>
          </div>
          <div>
            <dt>Assignee</dt>
            <dd>
              {role === 'ADMIN' ? (
                <AssigneeControl ticket={ticket} onAssigned={onAssigned} align="end" />
              ) : ticket.assigned_agent_name ? (
                <span className={styles.propertyValue}>
                  <Avatar name={ticket.assigned_agent_name} size={20} />
                  {ticket.assigned_agent_name}
                </span>
              ) : (
                <span className={styles.propertyMuted}>Unassigned</span>
              )}
            </dd>
          </div>
          {ticket.assignment_source && (
            <div>
              <dt>Assigned by</dt>
              <dd>
                <span className={styles.propertyValue}>
                  {ticket.assignment_source === 'AUTO' ? <Bot size={14} aria-hidden="true" /> : <UserCog size={14} aria-hidden="true" />}
                  {ticket.assignment_source === 'AUTO' ? 'Auto-assignment' : 'An admin'}
                </span>
              </dd>
            </div>
          )}
          <div>
            <dt>Category</dt>
            <dd>
              <span className={styles.propertyValue}>
                <Tag size={14} aria-hidden="true" />
                {ticket.category_name || 'Uncategorised'}
              </span>
            </dd>
          </div>
          <div>
            <dt>Created</dt>
            <dd title={formatDateTime(ticket.created_at)}>{formatRelative(ticket.created_at)}</dd>
          </div>
          <div>
            <dt>Updated</dt>
            <dd title={formatDateTime(ticket.updated_at)}>{formatRelative(ticket.updated_at)}</dd>
          </div>
          <div>
            <dt>Ticket ID</dt>
            <dd>
              <button type="button" className={styles.idChip} onClick={copyId} title="Copy full ticket ID">
                {formatTicketRef(ticket.id)}
                {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
                <span className="visually-hidden">{copied ? 'Copied' : 'Copy ticket ID'}</span>
              </button>
            </dd>
          </div>
        </dl>
      </section>

      <section className={styles.detailsSection} aria-labelledby="ticket-attachments">
        <h3 id="ticket-attachments" className={styles.detailsHeading}>Attachments</h3>
        <TicketAttachments ticketId={ticket.id} emptyText="The customer hasn’t attached any files." />
      </section>

      <section className={styles.detailsSection} aria-labelledby="ticket-customer">
        <h3 id="ticket-customer" className={styles.detailsHeading}>Customer</h3>
        <div className={styles.customerCard}>
          <Avatar name={ticket.customer_name} size={40} />
          <div className={styles.customerText}>
            <strong>{ticket.customer_name}</strong>
            {ticket.customer_email && (
              <a href={`mailto:${ticket.customer_email}`} className={styles.customerEmail}>
                <Mail size={13} aria-hidden="true" />
                {ticket.customer_email}
              </a>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

export default DetailsPanel;
