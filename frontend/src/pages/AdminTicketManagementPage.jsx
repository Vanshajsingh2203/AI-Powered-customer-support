import { SearchX, Ticket } from 'lucide-react';

import { getAgents, getAllTickets } from '../api/admin';
import { getCategories } from '../api/categories';
import Button from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { EmptyState, ErrorState } from '../components/ui/EmptyState';
import { Select } from '../components/ui/Field';
import PageHeader from '../components/ui/PageHeader';
import Pagination from '../components/ui/Pagination';
import SearchInput from '../components/ui/SearchInput';
import Tabs from '../components/ui/Tabs';
import { PRIORITY_META, STATUS_META, TICKET_PRIORITIES, TICKET_STATUSES } from '../features/tickets/constants';
import StaffTicketTable from '../features/tickets/StaffTicketTable';
import { useStatusCounts } from '../features/tickets/useStatusCounts';
import listStyles from '../features/tickets/TicketLists.module.css';
import AssigneeControl from '../features/workspace/AssigneeControl';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useQueryParams } from '../hooks/useQueryParams';
import { useResource } from '../hooks/useResource';
import PageContainer from '../layouts/PageContainer';
import { getErrorMessage } from '../lib/errors';

const PAGE_SIZE = 15;
const DEFAULT_FILTERS = { status: '', priority: '', category: '', agent: '', search: '', sort: 'desc', page: 1 };

// Admin view of every ticket, with server-side filters and assignment.
function AdminTicketManagementPage() {
  useDocumentTitle('Tickets');
  const [filters, setFilters] = useQueryParams(DEFAULT_FILTERS);

  const params = {
    priority: filters.priority || undefined,
    category_id: filters.category || undefined,
    assigned_agent_id: filters.agent || undefined,
    search: filters.search || undefined,
  };

  const { data, loading, error, reload } = useResource(
    () =>
      getAllTickets({
        ...params,
        status: filters.status || undefined,
        page: filters.page,
        limit: PAGE_SIZE,
        sort_order: filters.sort,
      }),
    JSON.stringify(filters)
  );

  const { counts, reload: reloadCounts } = useStatusCounts(getAllTickets, { params, key: 'admin-tickets' });
  const agents = useResource(getAgents, 'agents');
  const categories = useResource(getCategories, 'categories');

  const isFiltered = Boolean(filters.status || filters.priority || filters.category || filters.agent || filters.search);
  const agentList = Array.isArray(agents.data) ? agents.data : [];

  const tabs = [
    { value: '', label: 'All', count: counts.ALL },
    ...TICKET_STATUSES.map((status) => ({
      value: status,
      label: STATUS_META[status].shortLabel || STATUS_META[status].label,
      count: counts[status],
    })),
  ];

  const handleAssigned = () => {
    reload();
    reloadCounts();
  };

  return (
    <PageContainer width="wide">
      <PageHeader
        title="Tickets"
        description="Every ticket across the team. Filter, open, and assign or reassign work."
      />

      <Card>
        <div className={listStyles.tabsRow}>
          <Tabs items={tabs} value={filters.status} onChange={(status) => setFilters({ status })} label="Filter by status" />
        </div>

        <div className={listStyles.toolbar}>
          <SearchInput
            value={filters.search}
            onSearch={(search) => setFilters({ search })}
            placeholder="Search title or description"
            label="Search tickets"
          />
          <Select
            size="sm"
            className={listStyles.filterSelect}
            value={filters.priority}
            onChange={(event) => setFilters({ priority: event.target.value })}
            aria-label="Filter by priority"
          >
            <option value="">All priorities</option>
            {TICKET_PRIORITIES.map((priority) => (
              <option key={priority} value={priority}>{PRIORITY_META[priority].label}</option>
            ))}
          </Select>
          <Select
            size="sm"
            className={listStyles.filterSelect}
            value={filters.category}
            onChange={(event) => setFilters({ category: event.target.value })}
            aria-label="Filter by category"
          >
            <option value="">All categories</option>
            {(categories.data || []).map((category) => (
              <option key={category.id} value={category.id}>{category.name}</option>
            ))}
          </Select>
          <Select
            size="sm"
            className={listStyles.filterSelect}
            value={filters.agent}
            onChange={(event) => setFilters({ agent: event.target.value })}
            aria-label="Filter by assigned agent"
          >
            <option value="">All agents</option>
            {agentList.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.full_name}{agent.is_active ? '' : ' (inactive)'}
              </option>
            ))}
          </Select>
          <Select
            size="sm"
            className={listStyles.filterSelect}
            value={filters.sort}
            onChange={(event) => setFilters({ sort: event.target.value })}
            aria-label="Sort order"
          >
            <option value="desc">Newest first</option>
            <option value="asc">Oldest first</option>
          </Select>
        </div>

        {error ? (
          <ErrorState message={getErrorMessage(error, 'Unable to load tickets.')} onRetry={reload} />
        ) : (
          <StaffTicketTable
            role="ADMIN"
            showAssignee
            tickets={data?.items || []}
            loading={loading}
            renderActions={(ticket) => (
              <AssigneeControl ticket={ticket} variant="button" align="end" onAssigned={handleAssigned} />
            )}
            empty={
              isFiltered ? (
                <EmptyState
                  icon={SearchX}
                  title="No tickets match these filters"
                  description="Try removing a filter or searching for something else."
                  action={
                    <Button onClick={() => setFilters({ status: '', priority: '', category: '', agent: '', search: '' })}>
                      Clear filters
                    </Button>
                  }
                />
              ) : (
                <EmptyState icon={Ticket} title="No tickets yet" description="Tickets created by customers will appear here." />
              )
            }
          />
        )}

        {!loading && !error && data?.total > 0 && (
          <div className={listStyles.cardFooter}>
            <Pagination
              page={data.page}
              totalPages={data.total_pages}
              total={data.total}
              pageSize={PAGE_SIZE}
              onChange={(page) => setFilters({ page })}
            />
          </div>
        )}
      </Card>
    </PageContainer>
  );
}

export default AdminTicketManagementPage;
