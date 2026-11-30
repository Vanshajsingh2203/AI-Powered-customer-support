import { Inbox, Plus, SearchX } from 'lucide-react';

import { getCustomerTickets } from '../api/tickets';
import Button from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { EmptyState, ErrorState } from '../components/ui/EmptyState';
import PageHeader from '../components/ui/PageHeader';
import Pagination from '../components/ui/Pagination';
import SearchInput from '../components/ui/SearchInput';
import { Skeleton } from '../components/ui/Skeleton';
import Tabs from '../components/ui/Tabs';
import { STATUS_META, TICKET_STATUSES } from '../features/tickets/constants';
import CustomerTicketRow from '../features/tickets/CustomerTicketRow';
import { useStatusCounts } from '../features/tickets/useStatusCounts';
import listStyles from '../features/tickets/TicketLists.module.css';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useQueryParams } from '../hooks/useQueryParams';
import { useResource } from '../hooks/useResource';
import PageContainer from '../layouts/PageContainer';
import { getErrorMessage } from '../lib/errors';
import styles from './CustomerPortal.module.css';

const PAGE_SIZE = 10;
const DEFAULT_FILTERS = { status: '', search: '', page: 1 };

function CustomerTicketsPage() {
  useDocumentTitle('My tickets');
  const [filters, setFilters] = useQueryParams(DEFAULT_FILTERS);

  const { data, loading, error, reload } = useResource(
    () =>
      getCustomerTickets({
        page: filters.page,
        limit: PAGE_SIZE,
        status: filters.status || undefined,
        search: filters.search || undefined,
        sort_order: 'desc',
      }),
    `${filters.status}|${filters.search}|${filters.page}`
  );

  // Counts per status, respecting the current search.
  const { counts } = useStatusCounts(getCustomerTickets, {
    params: filters.search ? { search: filters.search } : {},
    key: 'customer-list',
  });

  const tabs = [
    { value: '', label: 'All', count: counts.ALL },
    ...TICKET_STATUSES.map((status) => ({
      value: status,
      label: STATUS_META[status].shortLabel || STATUS_META[status].label,
      count: counts[status],
    })),
  ];

  const items = data?.items || [];
  const isFiltered = Boolean(filters.status || filters.search);

  return (
    <PageContainer>
      <PageHeader
        title="My tickets"
        description="Every request you’ve sent to our support team, newest first."
        actions={
          <Button to="/customer/tickets/create" variant="primary" icon={Plus}>
            New request
          </Button>
        }
      />

      <Card>
        <div className={listStyles.tabsRow}>
          <Tabs
            items={tabs}
            value={filters.status}
            onChange={(status) => setFilters({ status })}
            label="Filter by status"
          />
        </div>
        <div className={listStyles.toolbar}>
          <SearchInput
            value={filters.search}
            onSearch={(search) => setFilters({ search })}
            placeholder="Search by title or description"
            label="Search your tickets"
          />
        </div>

        {loading && (
          <ul className={listStyles.customerList} aria-busy="true">
            {Array.from({ length: 4 }, (_, index) => (
              <li key={index} className={styles.rowSkeleton}>
                <Skeleton width={96} height={20} />
                <Skeleton width="55%" height={16} style={{ marginTop: 10 }} />
                <Skeleton width="35%" height={12} style={{ marginTop: 8 }} />
              </li>
            ))}
          </ul>
        )}

        {!loading && error && (
          <ErrorState message={getErrorMessage(error, 'We couldn’t load your tickets.')} onRetry={reload} />
        )}

        {!loading && !error && items.length === 0 && (
          isFiltered ? (
            <EmptyState
              icon={SearchX}
              title="No matching requests"
              description="Try a different search or status filter."
              action={<Button onClick={() => setFilters({ status: '', search: '' })}>Clear filters</Button>}
            />
          ) : (
            <EmptyState
              icon={Inbox}
              title="You haven’t created any requests yet"
              description="Need help with something? Create a request and our team will reply here."
              action={<Button to="/customer/tickets/create" variant="primary" icon={Plus}>New request</Button>}
            />
          )
        )}

        {!loading && !error && items.length > 0 && (
          <>
            <ul className={listStyles.customerList}>
              {items.map((ticket) => (
                <CustomerTicketRow key={ticket.id} ticket={ticket} />
              ))}
            </ul>
            <div className={listStyles.cardFooter}>
              <Pagination
                page={data.page}
                totalPages={data.total_pages}
                total={data.total}
                pageSize={PAGE_SIZE}
                onChange={(page) => setFilters({ page })}
              />
            </div>
          </>
        )}
      </Card>
    </PageContainer>
  );
}

export default CustomerTicketsPage;
