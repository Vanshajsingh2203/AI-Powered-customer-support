import {
  AlertOctagon,
  ArrowRight,
  Headset,
  Inbox,
  RefreshCw,
  Timer,
  Ticket,
  Users,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';

import { getAnalyticsOverview } from '../api/analytics';
import Avatar from '../components/ui/Avatar';
import Button from '../components/ui/Button';
import { Card, CardBody, CardHeader } from '../components/ui/Card';
import DataTable from '../components/ui/DataTable';
import { EmptyState, ErrorState } from '../components/ui/EmptyState';
import PageHeader from '../components/ui/PageHeader';
import { Skeleton } from '../components/ui/Skeleton';
import StatTile from '../components/ui/StatTile';
import { useAuth } from '../context/AuthContext';
import { BarList, StackedBar } from '../features/admin/Charts';
import { PRIORITY_META, STATUS_META, TICKET_PRIORITIES, TICKET_STATUSES } from '../features/tickets/constants';
import PriorityIndicator from '../features/tickets/PriorityIndicator';
import StatusBadge from '../features/tickets/StatusBadge';
import listStyles from '../features/tickets/TicketLists.module.css';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useResource } from '../hooks/useResource';
import PageContainer from '../layouts/PageContainer';
import { getErrorMessage } from '../lib/errors';
import { formatDateTime, formatDuration, formatRelative, getFirstName } from '../lib/format';
import styles from './Admin.module.css';

// Statuses that still need work from the support team or the customer.
const BACKLOG_STATUSES = ['OPEN', 'IN_PROGRESS', 'WAITING_ON_CUSTOMER'];

function AdminDashboard() {
  useDocumentTitle('Dashboard');
  const { user } = useAuth();
  const navigate = useNavigate();
  const { data, loading, error, reload } = useResource(getAnalyticsOverview, 'analytics');

  if (error && !data) {
    return (
      <PageContainer width="wide">
        <PageHeader title="Dashboard" />
        <Card>
          <ErrorState message={getErrorMessage(error, 'Unable to load analytics.')} onRetry={reload} />
        </Card>
      </PageContainer>
    );
  }

  const byStatus = data?.tickets_by_status || {};
  const byPriority = data?.tickets_by_priority || {};
  const backlog = BACKLOG_STATUSES.reduce((sum, status) => sum + (byStatus[status] || 0), 0);
  const waiting = byStatus.WAITING_ON_CUSTOMER || 0;
  const urgent = byPriority.URGENT || 0;
  const workload = [...(data?.agent_workload || [])].sort((a, b) => b.active_tickets - a.active_tickets);
  const recent = data?.recent_tickets || [];
  const loadingFirst = loading && !data;

  return (
    <PageContainer width="wide">
      <PageHeader
        eyebrow="Overview"
        title={`Good to see you, ${getFirstName(user?.full_name) || 'admin'}`}
        description="A live snapshot of your support operation, from the analytics overview."
        actions={
          <>
            <Button icon={RefreshCw} onClick={reload} loading={loading && Boolean(data)}>
              Refresh
            </Button>
            <Button to="/admin/tickets" variant="primary" icon={Ticket}>
              Manage tickets
            </Button>
          </>
        }
      />

      <div className={styles.kpis}>
        <StatTile
          icon={Ticket}
          label="Total tickets"
          tone="accent"
          value={data?.total_tickets ?? 0}
          hint="All time"
          loading={loadingFirst}
          onClick={() => navigate('/admin/tickets')}
        />
        <StatTile
          icon={Inbox}
          label="Open backlog"
          tone="info"
          value={backlog}
          hint={waiting ? `${waiting} waiting on customers` : 'Open, in progress or waiting'}
          loading={loadingFirst}
          style={{ animationDelay: '50ms' }}
        />
        <StatTile
          icon={Headset}
          label="Active agents"
          tone="success"
          value={data?.active_agents ?? 0}
          hint={`${workload.length} with tracked workload`}
          loading={loadingFirst}
          onClick={() => navigate('/admin/agents')}
          style={{ animationDelay: '100ms' }}
        />
        <StatTile
          icon={Timer}
          label="Avg. resolution time"
          tone="warning"
          display={formatDuration(data?.average_closure_hours)}
          hint={data?.average_closure_hours == null ? 'Shown once tickets are closed' : 'From creation to closed'}
          loading={loadingFirst}
          style={{ animationDelay: '150ms' }}
        />
      </div>

      <div className={styles.chartsGrid}>
        <Card className={styles.statusCard}>
          <CardHeader
            title="Tickets by status"
            description="Select a status to see those tickets"
            actions={
              urgent > 0 && (
                <Link to="/admin/tickets?priority=URGENT" className={styles.urgentLink}>
                  <AlertOctagon size={14} aria-hidden="true" />
                  {urgent} urgent
                </Link>
              )
            }
          />
          <CardBody>
            {loadingFirst ? (
              <>
                <Skeleton height={24} />
                <div className={styles.legendSkeleton}>
                  {[0, 1, 2, 3, 4].map((index) => <Skeleton key={index} height={14} />)}
                </div>
              </>
            ) : (
              <StackedBar
                ariaLabel="Tickets by status"
                onSelect={(status) => navigate(`/admin/tickets?status=${status}`)}
                segments={TICKET_STATUSES.map((status) => ({
                  key: status,
                  label: STATUS_META[status].label,
                  value: byStatus[status] || 0,
                  color: STATUS_META[status].color,
                }))}
              />
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Tickets by priority" description="All tickets, low to urgent" />
          <CardBody>
            {loadingFirst ? (
              <div className={styles.barsSkeleton}>{[0, 1, 2, 3].map((index) => <Skeleton key={index} height={18} />)}</div>
            ) : (
              <BarList
                valueLabel="tickets"
                onSelect={(priority) => navigate(`/admin/tickets?priority=${priority}`)}
                rows={TICKET_PRIORITIES.map((priority) => ({
                  key: priority,
                  title: `${PRIORITY_META[priority].label} priority`,
                  label: <PriorityIndicator priority={priority} />,
                  value: byPriority[priority] || 0,
                }))}
              />
            )}
          </CardBody>
        </Card>
      </div>

      <div className={styles.lowerGrid}>
        <Card>
          <CardHeader
            title="Agent workload"
            description="Active tickets per agent"
            actions={<Button to="/admin/agents" variant="ghost" size="sm" iconRight={ArrowRight}>Agents</Button>}
          />
          <CardBody>
            {loadingFirst && (
              <div className={styles.barsSkeleton}>{[0, 1, 2, 3].map((index) => <Skeleton key={index} height={18} />)}</div>
            )}
            {!loadingFirst && workload.length === 0 && (
              <EmptyState
                compact
                icon={Users}
                title="No agent workload yet"
                description="Add agents and assign tickets to see how work is distributed."
                action={<Button to="/admin/agents" icon={Headset}>Manage agents</Button>}
              />
            )}
            {!loadingFirst && workload.length > 0 && (
              <BarList
                valueLabel="active tickets"
                onSelect={(agentId) => navigate(`/admin/tickets?agent=${agentId}`)}
                rows={workload.map((agent) => ({
                  key: agent.agent_id,
                  title: agent.agent_name,
                  label: (
                    <>
                      <Avatar name={agent.agent_name} size={22} />
                      <span className={styles.ellipsis}>{agent.agent_name}</span>
                    </>
                  ),
                  value: agent.active_tickets,
                }))}
              />
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title="Recent tickets"
            description="Newest tickets across the team"
            actions={<Button to="/admin/tickets" variant="ghost" size="sm" iconRight={ArrowRight}>View all</Button>}
          />
          <DataTable
            loading={loadingFirst}
            skeletonRows={5}
            rows={recent}
            getRowKey={(row) => row.ticket_id}
            onRowClick={(row) => navigate(`/admin/tickets/${row.ticket_id}`)}
            caption="Recent tickets"
            empty={<EmptyState compact icon={Ticket} title="No tickets yet" description="New tickets will appear here as customers create them." />}
            columns={[
              {
                key: 'title',
                header: 'Ticket',
                truncate: true,
                render: (row) => (
                  <div className={listStyles.titleCell}>
                    <Link to={`/admin/tickets/${row.ticket_id}`} className={listStyles.titleLink}>{row.title}</Link>
                    <span className={listStyles.subline}>{row.customer_name}</span>
                  </div>
                ),
              },
              { key: 'status', header: 'Status', width: 160, render: (row) => <StatusBadge status={row.status} size="sm" /> },
              {
                key: 'agent',
                header: 'Assignee',
                width: 170,
                hideBelow: 'xl',
                render: (row) =>
                  row.assigned_agent_name ? (
                    <span className={listStyles.person}><Avatar name={row.assigned_agent_name} size={20} /><span>{row.assigned_agent_name}</span></span>
                  ) : (
                    <span className={listStyles.muted}>Unassigned</span>
                  ),
              },
              {
                key: 'created',
                header: 'Created',
                width: 110,
                render: (row) => <time className={listStyles.time} title={formatDateTime(row.created_at)}>{formatRelative(row.created_at)}</time>,
              },
            ]}
            renderCard={(row) => (
              <div className={listStyles.mobileCard}>
                <div className={listStyles.mobileCardTop}>
                  <StatusBadge status={row.status} size="sm" />
                  <PriorityIndicator priority={row.priority} />
                </div>
                <Link to={`/admin/tickets/${row.ticket_id}`} className={listStyles.mobileCardTitle}>{row.title}</Link>
                <div className={listStyles.mobileCardMeta}>
                  <span>{row.customer_name}</span>
                  <span>{row.assigned_agent_name || 'Unassigned'}</span>
                  <span>{formatRelative(row.created_at)}</span>
                </div>
              </div>
            )}
          />
        </Card>
      </div>
    </PageContainer>
  );
}

export default AdminDashboard;
