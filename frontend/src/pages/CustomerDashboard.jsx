import {
  ArrowRight,
  CheckCircle2,
  CircleDot,
  Clock3,
  Inbox,
  Loader,
  MessageSquareText,
  PenLine,
  Plus,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';

import { getCustomerTickets } from '../api/tickets';
import Button from '../components/ui/Button';
import { Card, CardHeader } from '../components/ui/Card';
import { EmptyState, ErrorState } from '../components/ui/EmptyState';
import { Skeleton } from '../components/ui/Skeleton';
import StatTile from '../components/ui/StatTile';
import { useAuth } from '../context/AuthContext';
import CustomerTicketRow from '../features/tickets/CustomerTicketRow';
import { useStatusCounts } from '../features/tickets/useStatusCounts';
import listStyles from '../features/tickets/TicketLists.module.css';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useResource } from '../hooks/useResource';
import PageContainer from '../layouts/PageContainer';
import { getErrorMessage } from '../lib/errors';
import { getFirstName } from '../lib/format';
import styles from './CustomerPortal.module.css';

const RECENT_LIMIT = 5;

const STEPS = [
  { icon: PenLine, title: 'Describe your issue', text: 'Tell us what’s happening. Add screenshots or documents if they help.' },
  { icon: UserCheck, title: 'We route it to an agent', text: 'Your request is categorised and assigned to the right person on our team.' },
  { icon: MessageSquareText, title: 'Track and reply', text: 'Follow progress here and reply in the conversation whenever we need you.' },
];

function CustomerDashboard() {
  useDocumentTitle('Home');
  const { user } = useAuth();
  const navigate = useNavigate();

  const { counts, loading: countsLoading, error: countsError, reload: reloadCounts } = useStatusCounts(getCustomerTickets, {
    key: 'customer-home',
  });

  const recent = useResource(
    () => getCustomerTickets({ page: 1, limit: RECENT_LIMIT, sort_order: 'desc' }),
    'recent'
  );

  const waiting = counts.WAITING_ON_CUSTOMER || 0;
  const tiles = [
    { status: 'OPEN', label: 'Open', icon: CircleDot, tone: 'info', hint: 'Waiting to be picked up' },
    { status: 'IN_PROGRESS', label: 'In progress', icon: Loader, tone: 'accent', hint: 'An agent is on it' },
    { status: 'WAITING_ON_CUSTOMER', label: 'Waiting on you', icon: Clock3, tone: 'warning', hint: waiting ? 'Reply to keep things moving' : 'Nothing needs your reply' },
    { status: 'RESOLVED', label: 'Resolved', icon: CheckCircle2, tone: 'success', hint: 'Fixed by our team' },
  ];

  const recentItems = recent.data?.items || [];

  return (
    <>
      <section className={styles.welcome}>
        <div className={styles.welcomeInner}>
          <div className={styles.welcomeText}>
            <p className={styles.welcomeEyebrow}>
              <Sparkles size={14} aria-hidden="true" />
              SupportDesk Help Center
            </p>
            <h1 className={styles.welcomeTitle}>
              Hi {getFirstName(user?.full_name) || 'there'}, how can we help today?
            </h1>
            <p className={styles.welcomeSubtitle}>
              Create a request and our team will get back to you. You can follow every update and reply right here.
            </p>
            <div className={styles.welcomeActions}>
              <Button to="/customer/tickets/create" variant="primary" size="lg" icon={Plus}>
                New request
              </Button>
              <Button to="/customer/tickets" size="lg" icon={Inbox}>
                View my tickets
              </Button>
            </div>
          </div>
          <div className={styles.welcomeArt} aria-hidden="true">
            <div className={styles.artCard}>
              <span className={styles.artDot} />
              <span className={styles.artLine} style={{ width: '70%' }} />
              <span className={styles.artLine} style={{ width: '45%' }} />
            </div>
            <div className={`${styles.artCard} ${styles.artCardReply}`}>
              <span className={styles.artAvatar} />
              <span className={styles.artLine} style={{ width: '80%' }} />
              <span className={styles.artLine} style={{ width: '60%' }} />
            </div>
          </div>
        </div>
      </section>

      <PageContainer className={styles.homeBody}>
        {waiting > 0 && (
          <Link to="/customer/tickets?status=WAITING_ON_CUSTOMER" className={styles.callout}>
            <span className={styles.calloutIcon}><Clock3 size={18} aria-hidden="true" /></span>
            <span className={styles.calloutText}>
              <strong>{waiting === 1 ? '1 request needs your reply' : `${waiting} requests need your reply`}</strong>
              <span>Our team is waiting for more information from you.</span>
            </span>
            <ArrowRight size={18} aria-hidden="true" />
          </Link>
        )}

        <section aria-labelledby="overview-heading">
          <div className={styles.sectionHead}>
            <h2 id="overview-heading" className={styles.sectionTitle}>Your requests at a glance</h2>
            {!countsLoading && !countsError && (
              <span className={styles.sectionMeta}>{counts.ALL ?? 0} in total</span>
            )}
          </div>

          {countsError ? (
            <Card>
              <ErrorState compact message={getErrorMessage(countsError, 'We couldn’t load your ticket summary.')} onRetry={reloadCounts} />
            </Card>
          ) : (
            <div className={styles.tiles}>
              {tiles.map((tile, index) => (
                <StatTile
                  key={tile.status}
                  icon={tile.icon}
                  label={tile.label}
                  tone={tile.tone}
                  value={counts[tile.status] ?? 0}
                  hint={tile.hint}
                  loading={countsLoading}
                  highlight={tile.status === 'WAITING_ON_CUSTOMER' && waiting > 0}
                  onClick={() => navigate(`/customer/tickets?status=${tile.status}`)}
                  style={{ animationDelay: `${index * 50}ms` }}
                />
              ))}
            </div>
          )}
        </section>

        <div className={styles.homeGrid}>
          <Card>
            <CardHeader
              title="Recent requests"
              description="Your five most recent requests"
              actions={
                <Button to="/customer/tickets" variant="ghost" size="sm" iconRight={ArrowRight}>
                  View all
                </Button>
              }
            />

            {recent.loading && (
              <ul className={listStyles.customerList}>
                {[0, 1, 2].map((index) => (
                  <li key={index} className={styles.rowSkeleton}>
                    <Skeleton width={96} height={20} />
                    <Skeleton width="60%" height={16} style={{ marginTop: 10 }} />
                    <Skeleton width="40%" height={12} style={{ marginTop: 8 }} />
                  </li>
                ))}
              </ul>
            )}

            {!recent.loading && recent.error && (
              <ErrorState compact message={getErrorMessage(recent.error, 'We couldn’t load your requests.')} onRetry={recent.reload} />
            )}

            {!recent.loading && !recent.error && recentItems.length === 0 && (
              <EmptyState
                icon={Inbox}
                title="No requests yet"
                description="When you contact support, your requests and their status will appear here."
                action={
                  <Button to="/customer/tickets/create" variant="primary" icon={Plus}>
                    Create your first request
                  </Button>
                }
              />
            )}

            {!recent.loading && !recent.error && recentItems.length > 0 && (
              <ul className={listStyles.customerList}>
                {recentItems.map((ticket) => (
                  <CustomerTicketRow key={ticket.id} ticket={ticket} />
                ))}
              </ul>
            )}
          </Card>

          <Card as="aside" className={styles.howItWorks}>
            <CardHeader title="How support works" />
            <ol className={styles.steps}>
              {STEPS.map((step, index) => {
                const Icon = step.icon;
                return (
                  <li key={step.title} className={styles.step}>
                    <span className={styles.stepIcon}>
                      <Icon size={16} aria-hidden="true" />
                      <span className={styles.stepNumber}>{index + 1}</span>
                    </span>
                    <span>
                      <strong>{step.title}</strong>
                      <span>{step.text}</span>
                    </span>
                  </li>
                );
              })}
            </ol>
          </Card>
        </div>
      </PageContainer>
    </>
  );
}

export default CustomerDashboard;
