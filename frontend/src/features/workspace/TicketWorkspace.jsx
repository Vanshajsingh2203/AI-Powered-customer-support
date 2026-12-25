import { useRef, useState } from 'react';
import { FileText, Info, MessagesSquare, Sparkles, TicketX } from 'lucide-react';
import { useParams } from 'react-router-dom';

import { getAdminTicketById, updateAdminTicket } from '../../api/admin';
import { getAgentTicketById, updateAssignedTicket } from '../../api/agents';
import Avatar from '../../components/ui/Avatar';
import Button from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/Dialog';
import { ErrorState } from '../../components/ui/EmptyState';
import { Skeleton, SkeletonText } from '../../components/ui/Skeleton';
import Tabs from '../../components/ui/Tabs';
import { useAuth } from '../../context/AuthContext';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { useResource } from '../../hooks/useResource';
import { useToast } from '../../hooks/useToast';
import { getErrorMessage, getErrorStatus } from '../../lib/errors';
import { formatDateTime, formatRelative, formatTicketRef } from '../../lib/format';
import { cx } from '../../lib/cx';
import CopilotPanel from '../ai/CopilotPanel';
import { useAIAssist } from '../ai/useAIAssist';
import Composer from '../conversation/Composer';
import ConnectionStatus from '../conversation/ConnectionStatus';
import ConversationFeed from '../conversation/ConversationFeed';
import ConversationScroller from '../conversation/ConversationScroller';
import { useTicketConversation } from '../conversation/useTicketConversation';
import { STATUS_META, PRIORITY_META } from '../tickets/constants';
import DetailsPanel from './DetailsPanel';
import QueuePane from './QueuePane';
import { PriorityControl, StatusControl } from './TicketControls';
import styles from './Workspace.module.css';

// Role-specific API helpers (agents and admins use the same endpoints).
const ROLE_CONFIG = {
  AGENT: { load: getAgentTicketById, update: updateAssignedTicket, back: '/agent/dashboard', backLabel: 'Inbox' },
  ADMIN: { load: getAdminTicketById, update: updateAdminTicket, back: '/admin/tickets', backLabel: 'All tickets' },
};

const FEED_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'public', label: 'Public' },
  { value: 'internal', label: 'Internal', tone: 'internal' },
];

/**
 * Shared ticket workspace for agents and admins:
 * [queue (wide screens)] | conversation + composer | details / copilot
 * Below 1200px the three areas become tabs (Conversation · Details · Copilot).
 */
function TicketWorkspace({ role }) {
  const { ticketId } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const config = ROLE_CONFIG[role];

  const isWide = useMediaQuery('(min-width: 1200px)');
  const showQueue = useMediaQuery('(min-width: 1440px)');

  const ticketResource = useResource(() => config.load(ticketId), `${role}-${ticketId}`);
  // Only use loaded data that belongs to the ticket in the URL, so the
  // previous ticket is never shown (or edited) while the next one loads.
  const ticket = ticketResource.data && String(ticketResource.data.id) === String(ticketId) ? ticketResource.data : null;
  useDocumentTitle(ticket ? ticket.title : 'Ticket');

  const conversation = useTicketConversation(ticketId, { audience: 'STAFF', enabled: Boolean(ticket) });
  const ai = useAIAssist(ticketId);

  const [mobilePane, setMobilePane] = useState('conversation');
  const [sidePane, setSidePane] = useState('details');
  const [feedFilter, setFeedFilter] = useState('all');

  const [draft, setDraft] = useState('');
  const [mode, setMode] = useState('reply');
  const [aiDraft, setAiDraft] = useState(false);
  const [sending, setSending] = useState(false);
  const [pendingInsert, setPendingInsert] = useState(null);
  const [updatingField, setUpdatingField] = useState(null);
  const composerRef = useRef(null);

  // Composer state belongs to one ticket; reset it when switching tickets.
  const [composerTicket, setComposerTicket] = useState(ticketId);
  if (composerTicket !== ticketId) {
    setComposerTicket(ticketId);
    setDraft('');
    setMode('reply');
    setAiDraft(false);
    setFeedFilter('all');
  }

  // ---------------------------------------------------------------- loading
  if (!ticket && !(ticketResource.error && ticketResource.settled)) {
    return <WorkspaceSkeleton showQueue={showQueue} role={role} />;
  }

  if (!ticket) {
    const status = getErrorStatus(ticketResource.error);
    return (
      <div className={styles.errorWrap}>
        <ErrorState
          title={status === 404 ? 'Ticket not found' : 'We couldn’t load this ticket'}
          message={
            status === 404
              ? role === 'AGENT'
                ? 'It may not exist, or it isn’t assigned to you.'
                : 'It may have been removed, or the link is incorrect.'
              : getErrorMessage(ticketResource.error)
          }
          onRetry={status === 404 ? undefined : ticketResource.reload}
          action={<Button to={config.back}>Back to {config.backLabel.toLowerCase()}</Button>}
        />
      </div>
    );
  }

  // ---------------------------------------------------------------- actions
  const updateField = async (field, value) => {
    setUpdatingField(field);
    try {
      const updated = await config.update(ticketId, { [field]: value });
      ticketResource.setData(updated);
      toast.success(
        field === 'status'
          ? `Status changed to ${STATUS_META[updated.status]?.label || updated.status}`
          : `Priority set to ${PRIORITY_META[updated.priority]?.label || updated.priority}`
      );
    } catch (error) {
      toast.error(`Couldn’t update ${field}`, { description: getErrorMessage(error) });
    } finally {
      setUpdatingField(null);
    }
  };

  const handleSend = async () => {
    const content = draft.trim();
    if (!content || sending) return;
    const isNote = mode === 'note';

    setSending(true);
    try {
      await conversation.sendMessage(content, { isInternal: isNote });
      setDraft('');
      setAiDraft(false);
      if (isNote) {
        // Safety default: after a note, the next message is a normal reply.
        setMode('reply');
        toast.internal('Internal note added', { description: 'Only staff can see it. The composer is back in Reply mode.' });
      } else {
        toast.success('Reply sent to the customer');
      }
    } catch (error) {
      toast.error(isNote ? 'Note not saved' : 'Reply not sent', { description: getErrorMessage(error, 'Please try again.') });
    } finally {
      setSending(false);
    }
  };

  // AI drafts only ever fill the composer; replacing existing text asks first.
  const applyInsert = (text) => {
    setDraft(text);
    setMode('reply');
    setAiDraft(true);
    setPendingInsert(null);
    setMobilePane('conversation');
    toast.ai('AI draft added to the composer', { description: 'Review and edit it, then press Send.' });
    window.setTimeout(() => composerRef.current?.focus(), 50);
  };

  const handleInsert = (text) => {
    if (draft.trim() && draft.trim() !== text.trim()) setPendingInsert(text);
    else applyInsert(text);
  };

  const handleAssigned = () => {
    ticketResource.reload();
  };

  // ---------------------------------------------------------------- render
  const visibleMessages = conversation.messages.filter((message) =>
    feedFilter === 'all' ? true : feedFilter === 'internal' ? message.is_internal : !message.is_internal
  );
  const internalCount = conversation.messages.filter((message) => message.is_internal).length;
  const lastMessage = conversation.messages[conversation.messages.length - 1];
  const isClosed = ticket.status === 'CLOSED';

  const header = (
    <header className={styles.header}>
      <div className={styles.headerTop}>
        <span className={styles.ref}>{formatTicketRef(ticket.id)}</span>
        <span className={styles.headerDot} aria-hidden="true">·</span>
        <span>Opened {formatRelative(ticket.created_at)}</span>
        <ConnectionStatus status={conversation.connection} onReconnect={conversation.reconnect} className={styles.headerConnection} />
      </div>
      <h1 className={styles.title}>{ticket.title}</h1>
      <div className={styles.headerMeta}>
        <span className={styles.metaPerson}>
          <Avatar name={ticket.customer_name} size={20} />
          {ticket.customer_name}
        </span>
        <span className={styles.metaMuted}>{ticket.category_name || 'Uncategorised'}</span>
      </div>
      <div className={styles.headerControls}>
        <StatusControl status={ticket.status} onChange={(value) => updateField('status', value)} busy={updatingField === 'status'} />
        <PriorityControl priority={ticket.priority} onChange={(value) => updateField('priority', value)} busy={updatingField === 'priority'} />
      </div>
      {!isWide && (
        <Tabs
          variant="segmented"
          fullWidth
          className={styles.mobileTabs}
          label="Workspace sections"
          idPrefix="ws"
          value={mobilePane}
          onChange={setMobilePane}
          items={[
            { value: 'conversation', label: 'Conversation', icon: MessagesSquare },
            { value: 'details', label: 'Details', icon: Info },
            { value: 'copilot', label: 'Copilot', icon: Sparkles, tone: 'ai' },
          ]}
        />
      )}
    </header>
  );

  const conversationPane = (
    <div className={styles.conversation}>
      <div className={styles.feedToolbar}>
        <Tabs
          variant="segmented"
          size="sm"
          label="Show messages"
          value={feedFilter}
          onChange={setFeedFilter}
          items={FEED_FILTERS.map((item) => (item.value === 'internal' ? { ...item, count: internalCount || undefined } : item))}
        />
        <span className={styles.feedCount}>
          {conversation.messages.length} message{conversation.messages.length === 1 ? '' : 's'}
        </span>
      </div>

      {conversation.error ? (
        <ErrorState compact message={getErrorMessage(conversation.error, 'We couldn’t load the conversation.')} onRetry={conversation.reload} />
      ) : (
        <ConversationScroller
          count={conversation.messages.length}
          lastIsOwn={lastMessage?.sender_id === user?.id}
          ready={!conversation.loading}
          className={styles.feedScroller}
          label="Ticket conversation"
        >
          <article className={styles.originalRequest}>
            <Avatar name={ticket.customer_name} size={32} />
            <div className={styles.originalBody}>
              <div className={styles.originalMeta}>
                <strong>{ticket.customer_name}</strong>
                <span className={styles.originalBadge}><FileText size={11} aria-hidden="true" />Original request</span>
                <time dateTime={ticket.created_at} title={formatDateTime(ticket.created_at)}>{formatDateTime(ticket.created_at)}</time>
              </div>
              <p>{ticket.description}</p>
            </div>
          </article>

          {conversation.loading ? (
            <div className={styles.feedLoading}>
              <SkeletonText lines={2} />
              <SkeletonText lines={3} />
            </div>
          ) : (
            <ConversationFeed
              messages={visibleMessages}
              currentUserId={user?.id}
              emptyTitle={feedFilter === 'internal' ? 'No internal notes' : feedFilter === 'public' ? 'No public replies yet' : 'No replies yet'}
              emptyDescription={
                feedFilter === 'internal'
                  ? 'Notes you add here are only visible to agents and admins.'
                  : 'Reply to the customer or leave an internal note for your team.'
              }
            />
          )}
        </ConversationScroller>
      )}

      <div className={styles.composerDock}>
        {isClosed && (
          <p className={styles.closedHint}>
            <TicketX size={14} aria-hidden="true" />
            This ticket is closed. Messages are still saved, but the status stays Closed.
          </p>
        )}
        <Composer
          value={draft}
          onChange={(value) => {
            setDraft(value);
            if (!value) setAiDraft(false);
          }}
          onSubmit={handleSend}
          sending={sending}
          allowNotes
          mode={mode}
          onModeChange={setMode}
          aiDraft={aiDraft}
          onDismissAiDraft={() => setAiDraft(false)}
          textareaRef={composerRef}
          toolbar={
            <Button
              variant="ghost"
              size="sm"
              icon={Sparkles}
              onClick={() => {
                if (isWide) setSidePane('copilot');
                else setMobilePane('copilot');
                if (!ai.reply.data && !ai.reply.loading) ai.generateReply();
              }}
              className={styles.draftWithAi}
            >
              Draft with AI
            </Button>
          }
        />
      </div>
    </div>
  );

  const detailsPane = (
    <DetailsPanel
      ticket={ticket}
      role={role}
      onStatusChange={(value) => updateField('status', value)}
      onPriorityChange={(value) => updateField('priority', value)}
      updatingField={updatingField}
      onAssigned={handleAssigned}
    />
  );

  const copilotPane = (
    <CopilotPanel
      summary={ai.summary}
      reply={ai.reply}
      resolution={ai.resolution}
      onGenerateSummary={ai.generateSummary}
      onGenerateReply={ai.generateReply}
      onGenerateResolution={ai.generateResolution}
      onInsertReply={handleInsert}
    />
  );

  return (
    <div
      className={cx(
        styles.workspace,
        showQueue && styles.withQueue,
        !isWide && styles.stacked,
        !isWide && mobilePane === 'conversation' && styles.stackedConversation
      )}
    >
      {showQueue && <QueuePane role={role} activeId={ticket.id} />}

      <section className={styles.main} aria-label="Ticket">
        {header}
        {isWide ? (
          conversationPane
        ) : (
          <div id={`ws-panel-${mobilePane}`} role="tabpanel" aria-labelledby={`ws-tab-${mobilePane}`} className={styles.mobilePane}>
            {mobilePane === 'conversation' && conversationPane}
            {mobilePane === 'details' && <div className={styles.mobilePadding}>{detailsPane}</div>}
            {mobilePane === 'copilot' && <div className={styles.mobilePadding}>{copilotPane}</div>}
          </div>
        )}
      </section>

      {isWide && (
        <aside className={styles.side} aria-label="Ticket details and AI copilot">
          <div className={styles.sideTabs}>
            <Tabs
              label="Side panel"
              idPrefix="side"
              value={sidePane}
              onChange={setSidePane}
              fullWidth
              items={[
                { value: 'details', label: 'Details', icon: Info },
                { value: 'copilot', label: 'Copilot', icon: Sparkles, tone: 'ai' },
              ]}
            />
          </div>
          <div id={`side-panel-${sidePane}`} role="tabpanel" aria-labelledby={`side-tab-${sidePane}`} className={styles.sideBody}>
            {sidePane === 'details' ? detailsPane : copilotPane}
          </div>
        </aside>
      )}

      <ConfirmDialog
        open={pendingInsert !== null}
        onCancel={() => setPendingInsert(null)}
        onConfirm={() => applyInsert(pendingInsert)}
        icon={Sparkles}
        tone="ai"
        title="Replace your draft?"
        description="The composer already has text. Inserting the AI suggestion will replace it."
        confirmLabel="Replace draft"
        cancelLabel="Keep my draft"
      />
    </div>
  );
}

function WorkspaceSkeleton({ showQueue }) {
  return (
    <div className={cx(styles.workspace, showQueue && styles.withQueue)} aria-busy="true">
      {showQueue && (
        <div className={styles.queue}>
          <div className={styles.queueHeader}><Skeleton width={90} /></div>
          {Array.from({ length: 6 }, (_, index) => (
            <div key={index} className={styles.queueSkeleton}>
              <Skeleton width="80%" />
              <Skeleton width="50%" height={10} style={{ marginTop: 8 }} />
            </div>
          ))}
        </div>
      )}
      <section className={styles.main}>
        <header className={styles.header}>
          <Skeleton width={160} height={12} />
          <Skeleton width="55%" height={24} style={{ marginTop: 10 }} />
          <Skeleton width={220} height={14} style={{ marginTop: 10 }} />
          <div className={styles.headerControls}>
            <Skeleton width={130} height={30} />
            <Skeleton width={110} height={30} />
          </div>
        </header>
        <div className={styles.feedLoading}>
          <SkeletonText lines={3} />
          <SkeletonText lines={2} />
          <SkeletonText lines={4} />
        </div>
      </section>
      <aside className={styles.side}>
        <div className={styles.sideBody}>
          <SkeletonText lines={8} />
        </div>
      </aside>
    </div>
  );
}

export default TicketWorkspace;
