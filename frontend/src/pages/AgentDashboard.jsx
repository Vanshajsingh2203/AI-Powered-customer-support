import { Inbox, SearchX } from 'lucide-react';

import { getAssignedTickets } from '../api/agents';
import { getCategories } from '../api/categories';
import Button from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { EmptyState, ErrorState } from '../components/ui/EmptyState';
import { Select } from '../components/ui/Field';
import PageHeader from '../components/ui/PageHeader';
import Pagination from '../components/ui/Pagination';
import SearchInput from '../components/ui/SearchInput';
import Tabs from '../components/ui/Tabs';
import { useAuth } from '../context/AuthContext';
import { PRIORITY_META, STATUS_META, TICKET_PRIORITIES, TICKET_STATUSES } from '../features/tickets/constants';
import StaffTicketTable from '../features/tickets/StaffTicketTable';
import { useStatusCounts } from '../features/tickets/useStatusCounts';
import listStyles from '../features/tickets/TicketLists.module.css';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useQueryParams } from '../hooks/useQueryParams';
import { useResource } from '../hooks/useResource';
import PageContainer from '../layouts/PageContainer';
import { getErrorMessage } from '../lib/errors';
import { getFirstName } from '../lib/format';

const PAGE_SIZE = 15;
const DEFAULT_FILTERS = { status: '', priority: '', category: '', search: '', sort: 'desc', page: 1 };

// Agent inbox: tickets assigned to the signed-in agent.
function AgentDashboard() {
  useDocumentTitle('Inbox');
  const { user } = useAuth();
  const [filters, setFilters] = useQueryParams(DEFAULT_FILTERS);

  const params = {
    priority: filters.priority || undefined,
    category_id: filters.category || undefined,
    search: filters.search || undefined,
  };

  const { data, loading, error, reload } = useResource(
    () =>
      getAssignedTickets({
        ...params,
        status: filters.status || undefined,
        page: filters.page,
        limit: PAGE_SIZE,
        sort_order: filters.sort,
      }),
    JSON.stringify(filters)
  );

  // Tab counts follow the other filters (priority, category, search).
  const { counts } = useStatusCounts(getAssignedTickets, { params, key: 'agent-inbox' });
  const categories = useResource(getCategories, 'categories');

  const activeCount = (counts.OPEN || 0) + (counts.IN_PROGRESS || 0);
  const isFiltered = Boolean(filters.status || filters.priority || filters.category || filters.search);

  const tabs = [
    { value: '', label: 'All', count: counts.ALL },
    ...TICKET_STATUSES.map((status) => ({
      value: status,
      label: STATUS_META[status].shortLabel || STATUS_META[status].label,
      count: counts[status],
    })),
  ];

  return (
    <PageContainer width="wide">
      <PageHeader
        title="Inbox"
        description={
          counts.ALL === undefined
            ? `Welcome back, ${getFirstName(user?.full_name)}.`
            : activeCount > 0
              ? `Welcome back, ${getFirstName(user?.full_name)}. ${activeCount} ticket${activeCount === 1 ? ' needs' : 's need'} your attention.`
              : `Welcome back, ${getFirstName(user?.full_name)}. You’re all caught up.`
        }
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
            label="Search assigned tickets"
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
            disabled={categories.loading}
          >
            <option value="">All categories</option>
            {(categories.data || []).map((category) => (
              <option key={category.id} value={category.id}>{category.name}</option>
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
          <ErrorState message={getErrorMessage(error, 'Unable to load assigned tickets.')} onRetry={reload} />
        ) : (
          <StaffTicketTable
            role="AGENT"
            tickets={data?.items || []}
            loading={loading}
            empty={
              isFiltered ? (
                <EmptyState
                  icon={SearchX}
                  title="No tickets match these filters"
                  description="Try a different status, priority or search term."
                  action={<Button onClick={() => setFilters({ status: '', priority: '', category: '', search: '' })}>Clear filters</Button>}
                />
              ) : (
                <EmptyState
                  icon={Inbox}
                  title="Your inbox is empty"
                  description="Tickets assigned to you will appear here, either automatically or by an admin."
                />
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

export default AgentDashboard;
