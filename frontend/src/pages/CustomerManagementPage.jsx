import { useMemo, useState } from 'react';
import { MoreHorizontal, Power, PowerOff, SearchX, UserRound, Users } from 'lucide-react';

import { getCustomerById, getCustomers, updateCustomerStatus } from '../api/customers';
import Avatar from '../components/ui/Avatar';
import Badge from '../components/ui/Badge';
import Button from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import DataTable from '../components/ui/DataTable';
import { ConfirmDialog } from '../components/ui/Dialog';
import Drawer from '../components/ui/Drawer';
import { EmptyState, ErrorState } from '../components/ui/EmptyState';
import Menu from '../components/ui/Menu';
import PageHeader from '../components/ui/PageHeader';
import SearchInput from '../components/ui/SearchInput';
import { SkeletonText } from '../components/ui/Skeleton';
import StatTile from '../components/ui/StatTile';
import Tabs from '../components/ui/Tabs';
import listStyles from '../features/tickets/TicketLists.module.css';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useResource } from '../hooks/useResource';
import { useToast } from '../hooks/useToast';
import PageContainer from '../layouts/PageContainer';
import { getErrorMessage } from '../lib/errors';
import { formatDate, formatDateTime } from '../lib/format';
import styles from './Admin.module.css';

function CustomerManagementPage() {
  useDocumentTitle('Customers');
  const toast = useToast();
  const customers = useResource(getCustomers, 'customers');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [toggleTarget, setToggleTarget] = useState(null);
  const [toggling, setToggling] = useState(false);
  const [profileId, setProfileId] = useState(null);

  const list = useMemo(() => (Array.isArray(customers.data) ? customers.data : []), [customers.data]);
  const activeCount = list.filter((customer) => customer.is_active).length;

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return list.filter((customer) => {
      if (statusFilter === 'active' && !customer.is_active) return false;
      if (statusFilter === 'inactive' && customer.is_active) return false;
      return !term || customer.full_name.toLowerCase().includes(term) || customer.email.toLowerCase().includes(term);
    });
  }, [list, search, statusFilter]);

  const handleToggle = async () => {
    const customer = toggleTarget;
    const next = !customer.is_active;
    setToggling(true);
    try {
      const updated = await updateCustomerStatus(customer.id, next);
      customers.setData((current) => (current || []).map((item) => (item.id === customer.id ? { ...item, ...updated } : item)));
      toast.success(next ? `${customer.full_name} activated` : `${customer.full_name} deactivated`, {
        description: next ? 'They can sign in again.' : 'They can no longer sign in.',
      });
      setToggleTarget(null);
    } catch (error) {
      toast.error(`Unable to ${next ? 'activate' : 'deactivate'} customer`, { description: getErrorMessage(error) });
    } finally {
      setToggling(false);
    }
  };

  return (
    <PageContainer width="wide">
      <PageHeader title="Customers" description="Everyone who has registered for support. Manage their access here." />

      <div className={styles.miniStats}>
        <StatTile icon={Users} label="Total customers" value={list.length} loading={customers.loading} tone="accent" onClick={() => setStatusFilter('all')} />
        <StatTile icon={Power} label="Active" value={activeCount} loading={customers.loading} tone="success" onClick={() => setStatusFilter('active')} style={{ animationDelay: '50ms' }} />
        <StatTile icon={PowerOff} label="Inactive" value={list.length - activeCount} loading={customers.loading} onClick={() => setStatusFilter('inactive')} style={{ animationDelay: '100ms' }} />
      </div>

      <Card>
        <div className={listStyles.toolbar}>
          <SearchInput value={search} onSearch={setSearch} delay={150} placeholder="Search by name or email" label="Search customers" />
          <Tabs
            variant="segmented"
            label="Filter by account status"
            value={statusFilter}
            onChange={setStatusFilter}
            items={[
              { value: 'all', label: 'All' },
              { value: 'active', label: 'Active' },
              { value: 'inactive', label: 'Inactive' },
            ]}
          />
        </div>

        {customers.error ? (
          <ErrorState message={getErrorMessage(customers.error, 'Unable to load customers.')} onRetry={customers.reload} />
        ) : (
          <DataTable
            loading={customers.loading}
            rows={filtered}
            caption="Customers"
            onRowClick={(customer) => setProfileId(customer.id)}
            empty={
              search || statusFilter !== 'all' ? (
                <EmptyState
                  icon={SearchX}
                  title="No customers match"
                  action={<Button onClick={() => { setSearch(''); setStatusFilter('all'); }}>Clear filters</Button>}
                />
              ) : (
                <EmptyState icon={Users} title="No customers yet" description="Customers appear here once they register." />
              )
            }
            columns={[
              {
                key: 'name',
                header: 'Customer',
                render: (customer) => (
                  <button type="button" className={styles.personButton} onClick={() => setProfileId(customer.id)}>
                    <Avatar name={customer.full_name} size={32} />
                    <span className={styles.personText}>
                      <strong>{customer.full_name}</strong>
                      <span>{customer.email}</span>
                    </span>
                  </button>
                ),
              },
              {
                key: 'status',
                header: 'Status',
                width: 120,
                render: (customer) => (
                  <Badge tone={customer.is_active ? 'success' : 'neutral'} dot>{customer.is_active ? 'Active' : 'Inactive'}</Badge>
                ),
              },
              {
                key: 'joined',
                header: 'Registered',
                width: 140,
                hideBelow: 'lg',
                render: (customer) => <span className={listStyles.time}>{formatDate(customer.created_at)}</span>,
              },
              {
                key: 'actions',
                header: <span className="visually-hidden">Actions</span>,
                width: 60,
                align: 'right',
                render: (customer) => <CustomerActions customer={customer} onView={(item) => setProfileId(item.id)} onToggle={setToggleTarget} />,
              },
            ]}
            renderCard={(customer) => (
              <div className={styles.personCard}>
                <Avatar name={customer.full_name} size={36} />
                <span className={styles.personText}>
                  <strong>{customer.full_name}</strong>
                  <span>{customer.email}</span>
                  <span className={styles.personCardMeta}>
                    <Badge tone={customer.is_active ? 'success' : 'neutral'} dot size="sm">{customer.is_active ? 'Active' : 'Inactive'}</Badge>
                    <span>Since {formatDate(customer.created_at)}</span>
                  </span>
                </span>
                <CustomerActions customer={customer} onView={(item) => setProfileId(item.id)} onToggle={setToggleTarget} />
              </div>
            )}
          />
        )}
      </Card>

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
            ? 'They won’t be able to sign in or use the help center. Their existing tickets are kept.'
            : 'They will be able to sign in and contact support again.'
        }
        confirmLabel={toggleTarget?.is_active ? 'Deactivate customer' : 'Activate customer'}
      />

      <Drawer open={Boolean(profileId)} onClose={() => setProfileId(null)} title="Customer profile" width={440}>
        {profileId && <CustomerProfile customerId={profileId} onToggle={setToggleTarget} list={list} />}
      </Drawer>
    </PageContainer>
  );
}

function CustomerActions({ customer, onView, onToggle }) {
  return (
    <Menu
      label={`Actions for ${customer.full_name}`}
      items={[
        { key: 'view', label: 'View profile', icon: UserRound, onSelect: () => onView(customer) },
        { key: 'divider', divider: true },
        customer.is_active
          ? { key: 'deactivate', label: 'Deactivate', icon: PowerOff, danger: true, onSelect: () => onToggle(customer) }
          : { key: 'activate', label: 'Activate', icon: Power, onSelect: () => onToggle(customer) },
      ]}
      trigger={(props) => (
        <Button {...props} variant="ghost" size="sm" iconOnly icon={MoreHorizontal} label={`Actions for ${customer.full_name}`} tooltipSide="bottom-end" />
      )}
    />
  );
}

// Loads the latest profile from the API; account status follows the list
// so a change made in this session shows immediately.
function CustomerProfile({ customerId, onToggle, list }) {
  const { data, loading, error, reload } = useResource(() => getCustomerById(customerId), customerId);
  const fromList = list.find((item) => item.id === customerId);
  const customer = data ? { ...data, ...(fromList ? { is_active: fromList.is_active } : {}) } : fromList;

  if (loading && !customer) return <SkeletonText lines={6} />;
  if (error && !customer) return <ErrorState compact message={getErrorMessage(error)} onRetry={reload} />;

  return (
    <div className={styles.profile}>
      <div className={styles.profileHead}>
        <Avatar name={customer.full_name} size={56} />
        <div>
          <h3>{customer.full_name}</h3>
          <a href={`mailto:${customer.email}`}>{customer.email}</a>
          <div className={styles.profileBadges}>
            <Badge tone="subtle">Customer</Badge>
            <Badge tone={customer.is_active ? 'success' : 'neutral'} dot>{customer.is_active ? 'Active' : 'Inactive'}</Badge>
          </div>
        </div>
      </div>

      <dl className={styles.profileFacts}>
        <div><dt>Registered</dt><dd>{formatDateTime(customer.created_at)}</dd></div>
        <div><dt>Account</dt><dd>{customer.is_active ? 'Can sign in' : 'Sign-in blocked'}</dd></div>
      </dl>

      <div className={styles.profileActions}>
        <Button
          variant={customer.is_active ? 'dangerGhost' : 'primary'}
          icon={customer.is_active ? PowerOff : Power}
          onClick={() => onToggle(customer)}
        >
          {customer.is_active ? 'Deactivate customer' : 'Activate customer'}
        </Button>
      </div>
    </div>
  );
}

export default CustomerManagementPage;
