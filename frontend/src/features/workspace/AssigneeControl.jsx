import { useMemo, useState } from 'react';
import { Check, ChevronDown, Search, UserPlus } from 'lucide-react';

import { assignTicketToAgent, getAgents } from '../../api/admin';
import Avatar from '../../components/ui/Avatar';
import Popover from '../../components/ui/Popover';
import { Skeleton } from '../../components/ui/Skeleton';
import Spinner from '../../components/ui/Spinner';
import { useResource } from '../../hooks/useResource';
import { useToast } from '../../hooks/useToast';
import { getErrorMessage } from '../../lib/errors';
import { cx } from '../../lib/cx';
import styles from './Workspace.module.css';

/**
 * Admin-only: assign or reassign a ticket to an active agent using the
 * existing assignment endpoint. `onAssigned(agent)` lets the caller refresh.
 */
function AssigneeControl({ ticket, onAssigned, variant = 'field', align = 'start' }) {
  return (
    <Popover
      align={align}
      width={300}
      label="Assign ticket"
      trigger={(props) =>
        variant === 'button' ? (
          <button type="button" {...props} className={styles.assignButton}>
            <UserPlus size={14} aria-hidden="true" />
            {ticket.assigned_agent_name ? 'Reassign' : 'Assign'}
          </button>
        ) : (
          <button type="button" {...props} className={cx(styles.control, styles.assigneeTrigger)} aria-label="Change assignee">
            {ticket.assigned_agent_name ? (
              <>
                <Avatar name={ticket.assigned_agent_name} size={20} />
                <span className={styles.assigneeName}>{ticket.assigned_agent_name}</span>
              </>
            ) : (
              <>
                <span className={styles.unassignedDot}><UserPlus size={12} aria-hidden="true" /></span>
                <span className={styles.assigneeName}>Unassigned</span>
              </>
            )}
            <ChevronDown size={14} aria-hidden="true" />
          </button>
        )
      }
    >
      {({ close }) => <AgentPicker ticket={ticket} onDone={(agent) => { close(); onAssigned?.(agent); }} />}
    </Popover>
  );
}

function AgentPicker({ ticket, onDone }) {
  const toast = useToast();
  const [query, setQuery] = useState('');
  const [assigningId, setAssigningId] = useState(null);
  const { data, loading, error, reload } = useResource(getAgents, 'agents');

  const agents = useMemo(() => {
    const active = (Array.isArray(data) ? data : []).filter((agent) => agent.is_active);
    const term = query.trim().toLowerCase();
    return term
      ? active.filter((agent) => agent.full_name.toLowerCase().includes(term) || agent.email.toLowerCase().includes(term))
      : active;
  }, [data, query]);

  const assign = async (agent) => {
    if (agent.id === ticket.assigned_agent_id) {
      onDone(null);
      return;
    }
    setAssigningId(agent.id);
    try {
      await assignTicketToAgent(ticket.id, agent.id);
      toast.success(`Assigned to ${agent.full_name}`, { description: ticket.title });
      onDone(agent);
    } catch (assignError) {
      toast.error('Couldn’t assign ticket', { description: getErrorMessage(assignError) });
    } finally {
      setAssigningId(null);
    }
  };

  return (
    <div className={styles.picker}>
      <div className={styles.pickerSearch}>
        <Search size={14} aria-hidden="true" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search active agents"
          aria-label="Search active agents"
          autoFocus
        />
      </div>

      {loading && (
        <div className={styles.pickerList}>
          {[0, 1, 2].map((index) => (
            <div key={index} className={styles.pickerSkeleton}>
              <Skeleton width={26} height={26} circle />
              <Skeleton width="60%" />
            </div>
          ))}
        </div>
      )}

      {!loading && error && (
        <div className={styles.pickerEmpty}>
          <p>{getErrorMessage(error, 'Couldn’t load agents.')}</p>
          <button type="button" className={styles.linkButton} onClick={reload}>Try again</button>
        </div>
      )}

      {!loading && !error && agents.length === 0 && (
        <div className={styles.pickerEmpty}>
          <p>{query ? 'No active agents match your search.' : 'There are no active agents yet.'}</p>
        </div>
      )}

      {!loading && !error && agents.length > 0 && (
        <ul className={styles.pickerList} role="listbox" aria-label="Active agents">
          {agents.map((agent) => {
            const current = agent.id === ticket.assigned_agent_id;
            return (
              <li key={agent.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={current}
                  className={cx(styles.pickerOption, current && styles.pickerCurrent)}
                  onClick={() => assign(agent)}
                  disabled={assigningId !== null}
                >
                  <Avatar name={agent.full_name} size={26} />
                  <span className={styles.pickerText}>
                    <strong>{agent.full_name}</strong>
                    <span>{agent.email}</span>
                  </span>
                  {assigningId === agent.id ? <Spinner size={14} /> : current && <Check size={15} aria-label="Current assignee" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export default AssigneeControl;
