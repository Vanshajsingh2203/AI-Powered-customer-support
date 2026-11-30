import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Eye,
  EyeOff,
  Headset,
  MoreHorizontal,
  Power,
  PowerOff,
  SearchX,
  UserPlus,
  UserRound,
} from 'lucide-react';
import { Link } from 'react-router-dom';

import { createAgent, getAgents, getAllTickets, updateAgentStatus } from '../api/admin';
import { getAnalyticsOverview } from '../api/analytics';
import Alert from '../components/ui/Alert';
import Avatar from '../components/ui/Avatar';
import Badge from '../components/ui/Badge';
import Button from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import DataTable from '../components/ui/DataTable';
import { ConfirmDialog, Dialog } from '../components/ui/Dialog';
import Drawer from '../components/ui/Drawer';
import { EmptyState, ErrorState } from '../components/ui/EmptyState';
import { Field, Input } from '../components/ui/Field';
import Menu from '../components/ui/Menu';
import PageHeader from '../components/ui/PageHeader';
import SearchInput from '../components/ui/SearchInput';
import { SkeletonText } from '../components/ui/Skeleton';
import StatTile from '../components/ui/StatTile';
import StatusBadge from '../features/tickets/StatusBadge';
import listStyles from '../features/tickets/TicketLists.module.css';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useResource } from '../hooks/useResource';
import { useToast } from '../hooks/useToast';
import PageContainer from '../layouts/PageContainer';
import { getErrorMessage } from '../lib/errors';
import { describedBy } from '../lib/fieldAria';
import { formatDate, formatRelative } from '../lib/format';
import styles from './Admin.module.css';

function AgentManagementPage() {
  useDocumentTitle('Agents');
  const toast = useToast();

  const agents = useResource(getAgents, 'agents');
  // Workload comes from the analytics overview (active tickets per agent).
  const analytics = useResource(getAnalyticsOverview, 'analytics');

  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [toggleTarget, setToggleTarget] = useState(null);
  const [toggling, setToggling] = useState(false);
  const [profile, setProfile] = useState(null);

  const workloadById = useMemo(() => {
    const map = new Map();
    (analytics.data?.agent_workload || []).forEach((item) => map.set(String(item.agent_id), item.active_tickets));
    return map;
  }, [analytics.data]);

  const list = useMemo(() => (Array.isArray(agents.data) ? agents.data : []), [agents.data]);
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return term
      ? list.filter((agent) => agent.full_name.toLowerCase().includes(term) || agent.email.toLowerCase().includes(term))
      : list;
  }, [list, search]);

  const activeCount = list.filter((agent) => agent.is_active).length;

  const handleToggle = async () => {
    const agent = toggleTarget;
    const next = !agent.is_active;
    setToggling(true);
    try {
      const updated = await updateAgentStatus(agent.id, next);
      agents.setData((current) => (current || []).map((item) => (item.id === agent.id ? { ...item, ...updated } : item)));
      if (profile?.id === agent.id) setProfile((current) => ({ ...current, ...updated }));
      toast.success(next ? `${agent.full_name} activated` : `${agent.full_name} deactivated`, {
        description: next ? 'They can sign in and receive tickets again.' : 'Their live sessions were disconnected.',
      });
      setToggleTarget(null);
    } catch (error) {
      toast.error('Couldn’t update agent', { description: getErrorMessage(error) });
    } finally {
      setToggling(false);
    }
  };

  const workloadText = (agent) => {
    if (analytics.loading) return '…';
    const value = workloadById.get(String(agent.id));
    return value === undefined ? '—' : value;
  };

  return (
    <PageContainer width="wide">
      <PageHeader
        title="Agents"
        description="Your support team. Add agents, check their workload and control access."
        actions={<Button variant="primary" icon={UserPlus} onClick={() => setCreateOpen(true)}>Add agent</Button>}
      />

      <div className={styles.miniStats}>
        <StatTile icon={Headset} label="Total agents" value={list.length} loading={agents.loading} tone="accent" />
        <StatTile icon={Power} label="Active" value={activeCount} loading={agents.loading} tone="success" style={{ animationDelay: '50ms' }} />
        <StatTile icon={PowerOff} label="Inactive" value={list.length - activeCount} loading={agents.loading} style={{ animationDelay: '100ms' }} />
      </div>

      <Card>
        <div className={listStyles.toolbar}>
          <SearchInput value={search} onSearch={setSearch} delay={150} placeholder="Search by name or email" label="Search agents" />
        </div>

        {agents.error ? (
          <ErrorState message={getErrorMessage(agents.error, 'Unable to load agents.')} onRetry={agents.reload} />
        ) : (
          <DataTable
            loading={agents.loading}
            rows={filtered}
            caption="Agents"
            onRowClick={(agent) => setProfile(agent)}
            empty={
              search ? (
                <EmptyState icon={SearchX} title="No agents match your search" action={<Button onClick={() => setSearch('')}>Clear search</Button>} />
              ) : (
                <EmptyState
                  icon={Headset}
                  title="No agents yet"
                  description="Add your first support agent so tickets can be assigned."
                  action={<Button variant="primary" icon={UserPlus} onClick={() => setCreateOpen(true)}>Add agent</Button>}
                />
              )
            }
            columns={[
              {
                key: 'name',
                header: 'Agent',
                render: (agent) => (
                  <button type="button" className={styles.personButton} onClick={() => setProfile(agent)}>
                    <Avatar name={agent.full_name} size={32} />
                    <span className={styles.personText}>
                      <strong>{agent.full_name}</strong>
                      <span>{agent.email}</span>
                    </span>
                  </button>
                ),
              },
              {
                key: 'status',
                header: 'Status',
                width: 120,
                render: (agent) => (
                  <Badge tone={agent.is_active ? 'success' : 'neutral'} dot>{agent.is_active ? 'Active' : 'Inactive'}</Badge>
                ),
              },
              {
                key: 'workload',
                header: 'Active tickets',
                width: 130,
                align: 'right',
                render: (agent) => <span className={styles.numberCell}>{workloadText(agent)}</span>,
              },
              {
                key: 'joined',
                header: 'Joined',
                width: 130,
                hideBelow: 'lg',
                render: (agent) => <span className={listStyles.time}>{formatDate(agent.created_at)}</span>,
              },
              {
                key: 'actions',
                header: <span className="visually-hidden">Actions</span>,
                width: 60,
                align: 'right',
                render: (agent) => <AgentActions agent={agent} onView={setProfile} onToggle={setToggleTarget} />,
              },
            ]}
            renderCard={(agent) => (
              <div className={styles.personCard}>
                <Avatar name={agent.full_name} size={36} />
                <span className={styles.personText}>
                  <strong>{agent.full_name}</strong>
                  <span>{agent.email}</span>
                  <span className={styles.personCardMeta}>
                    <Badge tone={agent.is_active ? 'success' : 'neutral'} dot size="sm">{agent.is_active ? 'Active' : 'Inactive'}</Badge>
                    <span>{workloadText(agent)} active tickets</span>
                  </span>
                </span>
                <AgentActions agent={agent} onView={setProfile} onToggle={setToggleTarget} />
              </div>
            )}
          />
        )}
      </Card>

      {createOpen && (
        <CreateAgentDialog
          onClose={() => setCreateOpen(false)}
          onCreated={(agent) => {
            setCreateOpen(false);
            agents.reload();
            toast.success('Agent added', { description: `${agent.full_name} can now sign in with the password you set.` });
          }}
        />
      )}

      <ConfirmDialog
        open={Boolean(toggleTarget)}
        onCancel={() => setToggleTarget(null)}
        onConfirm={handleToggle}
        loading={toggling}
        icon={toggleTarget?.is_active ? PowerOff : Power}
        tone={toggleTarget?.is_active ? 'danger' : 'primary'}
        title={toggleTarget?.is_active ? `Deactivate ${toggleTarget?.full_name}?` : `Activate ${toggleTarget?.full_name}?`}
        description={
          toggleTarget?.is_active
            ? 'They will be signed out of live conversations and won’t be able to use the workspace.'
            : 'They will be able to sign in and work on tickets again.'
        }
        confirmLabel={toggleTarget?.is_active ? 'Deactivate agent' : 'Activate agent'}
      >
        {toggleTarget?.is_active && (
          <Alert tone="warning" title="Open tickets stay assigned">
            Deactivating doesn’t reassign their tickets
            {workloadById.get(String(toggleTarget.id)) ? ` (${workloadById.get(String(toggleTarget.id))} currently active)` : ''}.
            Reassign them from the Tickets page if needed.
          </Alert>
        )}
      </ConfirmDialog>

      <AgentProfileDrawer
        agent={profile}
        workload={profile ? workloadById.get(String(profile.id)) : undefined}
        onClose={() => setProfile(null)}
        onToggle={(agent) => setToggleTarget(agent)}
      />
    </PageContainer>
  );
}

function AgentActions({ agent, onView, onToggle }) {
  return (
    <Menu
      label={`Actions for ${agent.full_name}`}
      items={[
        { key: 'view', label: 'View profile', icon: UserRound, onSelect: () => onView(agent) },
        { key: 'divider', divider: true },
        agent.is_active
          ? { key: 'deactivate', label: 'Deactivate', icon: PowerOff, danger: true, onSelect: () => onToggle(agent) }
          : { key: 'activate', label: 'Activate', icon: Power, onSelect: () => onToggle(agent) },
      ]}
      trigger={(props) => (
        <Button {...props} variant="ghost" size="sm" iconOnly icon={MoreHorizontal} label={`Actions for ${agent.full_name}`} tooltipSide="bottom-end" />
      )}
    />
  );
}

function CreateAgentDialog({ onClose, onCreated }) {
  const [form, setForm] = useState({ full_name: '', email: '', password: '' });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const setField = (name) => (event) => {
    setForm((current) => ({ ...current, [name]: event.target.value }));
    setErrors((current) => ({ ...current, [name]: undefined }));
  };

  // Limits match the backend AgentCreate schema.
  const validate = () => {
    const next = {};
    const name = form.full_name.trim();
    if (name.length < 2 || name.length > 40) next.full_name = 'Use 2–40 characters.';
    if (!/^\S+@\S+\.\S+$/.test(form.email.trim())) next.email = 'Enter a valid email address.';
    if (form.password.length < 6 || form.password.length > 128) next.password = 'Use 6–128 characters.';
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const submit = async (event) => {
    event?.preventDefault();
    if (!validate()) return;
    setSaving(true);
    setFormError('');
    try {
      const agent = await createAgent({ full_name: form.full_name.trim(), email: form.email.trim(), password: form.password });
      onCreated(agent);
    } catch (error) {
      setFormError(getErrorMessage(error, 'Unable to create agent.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      busy={saving}
      icon={UserPlus}
      title="Add an agent"
      description="They’ll sign in with this email and password, then start receiving tickets."
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="primary" onClick={submit} loading={saving}>Add agent</Button>
        </>
      }
    >
      <form className={styles.dialogForm} onSubmit={submit} noValidate>
        {formError && <Alert tone="danger">{formError}</Alert>}
        <Field id="agent-name" label="Full name" required error={errors.full_name}>
          <Input id="agent-name" value={form.full_name} onChange={setField('full_name')} maxLength={40} autoComplete="off" invalid={Boolean(errors.full_name)} {...describedBy('agent-name', { error: errors.full_name })} />
        </Field>
        <Field id="agent-email" label="Work email" required error={errors.email}>
          <Input id="agent-email" type="email" value={form.email} onChange={setField('email')} autoComplete="off" invalid={Boolean(errors.email)} {...describedBy('agent-email', { error: errors.email })} />
        </Field>
        <Field id="agent-password" label="Temporary password" required error={errors.password} hint="At least 6 characters. Share it with the agent securely.">
          <Input
            id="agent-password"
            type={showPassword ? 'text' : 'password'}
            value={form.password}
            onChange={setField('password')}
            autoComplete="new-password"
            invalid={Boolean(errors.password)}
            {...describedBy('agent-password', { error: errors.password, hint: true })}
            trailing={
              <Button
                variant="ghost"
                size="sm"
                iconOnly
                icon={showPassword ? EyeOff : Eye}
                label={showPassword ? 'Hide password' : 'Show password'}
                tooltipSide="bottom-end"
                onClick={() => setShowPassword((value) => !value)}
              />
            }
          />
        </Field>
      </form>
    </Dialog>
  );
}

function AgentProfileDrawer({ agent, workload, onClose, onToggle }) {
  return (
    <Drawer open={Boolean(agent)} onClose={onClose} title="Agent profile" width={460}>
      {agent && <AgentProfile agent={agent} workload={workload} onToggle={onToggle} />}
    </Drawer>
  );
}

function AgentProfile({ agent, workload, onToggle }) {
  const tickets = useResource(
    () => getAllTickets({ assigned_agent_id: agent.id, page: 1, limit: 8, sort_order: 'desc' }),
    `agent-tickets-${agent.id}`
  );

  return (
    <div className={styles.profile}>
      <div className={styles.profileHead}>
        <Avatar name={agent.full_name} size={56} />
        <div>
          <h3>{agent.full_name}</h3>
          <a href={`mailto:${agent.email}`}>{agent.email}</a>
          <div className={styles.profileBadges}>
            <Badge tone="accent">Agent</Badge>
            <Badge tone={agent.is_active ? 'success' : 'neutral'} dot>{agent.is_active ? 'Active' : 'Inactive'}</Badge>
          </div>
        </div>
      </div>

      <dl className={styles.profileFacts}>
        <div><dt>Active tickets</dt><dd>{workload ?? '—'}</dd></div>
        <div><dt>Assigned (all time)</dt><dd>{tickets.loading ? '…' : tickets.data?.total ?? '—'}</dd></div>
        <div><dt>Joined</dt><dd>{formatDate(agent.created_at)}</dd></div>
      </dl>

      <section>
        <div className={styles.profileSectionHead}>
          <h4>Recent assigned tickets</h4>
          <Link to={`/admin/tickets?agent=${agent.id}`} className={styles.inlineLink}>
            View all <ArrowRight size={13} aria-hidden="true" />
          </Link>
        </div>
        {tickets.loading && <SkeletonText lines={4} />}
        {!tickets.loading && tickets.error && <p className={styles.profileEmpty}>{getErrorMessage(tickets.error, 'Couldn’t load tickets.')}</p>}
        {!tickets.loading && !tickets.error && (tickets.data?.items || []).length === 0 && (
          <p className={styles.profileEmpty}>No tickets assigned yet.</p>
        )}
        {!tickets.loading && !tickets.error && (tickets.data?.items || []).length > 0 && (
          <ul className={styles.profileTickets}>
            {tickets.data.items.map((ticket) => (
              <li key={ticket.id}>
                <Link to={`/admin/tickets/${ticket.id}`}>
                  <span className={styles.ellipsis}>{ticket.title}</span>
                  <span className={styles.profileTicketMeta}>
                    <StatusBadge status={ticket.status} size="sm" />
                    <span>{formatRelative(ticket.updated_at)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className={styles.profileActions}>
        <Button
          variant={agent.is_active ? 'dangerGhost' : 'primary'}
          icon={agent.is_active ? PowerOff : Power}
          onClick={() => onToggle(agent)}
        >
          {agent.is_active ? 'Deactivate agent' : 'Activate agent'}
        </Button>
      </div>
    </div>
  );
}

export default AgentManagementPage;
