import { ChevronDown, Lock } from 'lucide-react';

import Menu from '../../components/ui/Menu';
import Spinner from '../../components/ui/Spinner';
import { cx } from '../../lib/cx';
import {
  ALLOWED_STATUS_TRANSITIONS,
  PRIORITY_META,
  STATUS_META,
  TICKET_PRIORITIES,
} from '../tickets/constants';
import PriorityIndicator from '../tickets/PriorityIndicator';
import StatusBadge from '../tickets/StatusBadge';
import styles from './Workspace.module.css';

/**
 * Status dropdown that only offers the moves the backend allows from the
 * current status. Closed tickets cannot change status.
 */
export function StatusControl({ status, onChange, busy = false }) {
  const allowed = ALLOWED_STATUS_TRANSITIONS[status] || [];

  if (allowed.length === 0) {
    return (
      <span className={cx(styles.control, styles.controlStatic)} title="Closed tickets can’t change status">
        <StatusBadge status={status} />
        <Lock size={12} aria-hidden="true" className={styles.controlLock} />
        <span className="visually-hidden">Status cannot be changed</span>
      </span>
    );
  }

  return (
    <Menu
      label="Change status"
      align="start"
      width={248}
      header={<span className={styles.menuHeading}>Move ticket to</span>}
      items={[
        { key: status, label: STATUS_META[status]?.label, description: 'Current status', checked: true, disabled: true },
        { key: 'divider', divider: true },
        ...allowed.map((next) => ({
          key: next,
          label: STATUS_META[next]?.label || next,
          checked: false,
          onSelect: () => onChange(next),
        })),
      ]}
      trigger={(props) => (
        <button type="button" {...props} className={styles.control} disabled={busy} aria-label={`Status: ${STATUS_META[status]?.label}. Change status`}>
          <StatusBadge status={status} />
          {busy ? <Spinner size={12} /> : <ChevronDown size={14} aria-hidden="true" />}
        </button>
      )}
    />
  );
}

export function PriorityControl({ priority, onChange, busy = false }) {
  return (
    <Menu
      label="Change priority"
      align="start"
      width={200}
      items={TICKET_PRIORITIES.map((value) => ({
        key: value,
        label: PRIORITY_META[value].label,
        checked: value === priority,
        onSelect: () => {
          if (value !== priority) onChange(value);
        },
      }))}
      trigger={(props) => (
        <button type="button" {...props} className={styles.control} disabled={busy} aria-label={`Priority: ${PRIORITY_META[priority]?.label}. Change priority`}>
          <PriorityIndicator priority={priority} />
          {busy ? <Spinner size={12} /> : <ChevronDown size={14} aria-hidden="true" />}
        </button>
      )}
    />
  );
}
