import { useEffect, useRef, useState } from 'react';
import {
  CalendarClock,
  Check,
  Copy,
  Hourglass,
  Lock,
  Paperclip,
  PencilLine,
  Tag,
  TicketX,
} from 'lucide-react';
import { useParams } from 'react-router-dom';

import { getTicketById, updateTicket } from '../api/tickets';
import Alert from '../components/ui/Alert';
import Avatar from '../components/ui/Avatar';
import Button from '../components/ui/Button';
import { Card, CardHeader } from '../components/ui/Card';
import { ConfirmDialog, Dialog } from '../components/ui/Dialog';
import { ErrorState } from '../components/ui/EmptyState';
import { Field, Input, Textarea } from '../components/ui/Field';
import PageHeader from '../components/ui/PageHeader';
import { Skeleton, SkeletonText } from '../components/ui/Skeleton';
import { useAuth } from '../context/AuthContext';
import { AttachmentList } from '../features/attachments/FileDropzone';
import TicketAttachments from '../features/attachments/TicketAttachments';
import { useAttachmentQueue } from '../features/attachments/useAttachmentQueue';
import { ACCEPT_ATTRIBUTE, ALLOWED_LABEL } from '../features/attachments/validation';
import ChatThread from '../features/conversation/ChatThread';
import Composer from '../features/conversation/Composer';
import ConnectionStatus from '../features/conversation/ConnectionStatus';
import ConversationScroller from '../features/conversation/ConversationScroller';
import { useTicketConversation } from '../features/conversation/useTicketConversation';
import { STATUS_META } from '../features/tickets/constants';
import PriorityIndicator from '../features/tickets/PriorityIndicator';
import StatusBadge from '../features/tickets/StatusBadge';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useResource } from '../hooks/useResource';
import { useToast } from '../hooks/useToast';
import PageContainer from '../layouts/PageContainer';
import { getErrorMessage, getErrorStatus } from '../lib/errors';
import { describedBy } from '../lib/fieldAria';
import { formatDateTime, formatRelative, formatTicketRef } from '../lib/format';
import { cx } from '../lib/cx';
import styles from './CustomerPortal.module.css';

const CUSTOMER_MESSAGE_MAX = 5000;

// Simple progress tracker shown to customers.
const PROGRESS_STEPS = ['Received', 'In progress', 'Resolved', 'Closed'];
const PROGRESS_INDEX = { OPEN: 0, IN_PROGRESS: 1, WAITING_ON_CUSTOMER: 1, RESOLVED: 2, CLOSED: 3 };

function TicketDetailsPage() {
  const { ticketId } = useParams();
  const { user } = useAuth();
  const toast = useToast();

  const ticketResource = useResource(() => getTicketById(ticketId), ticketId);
  // Ignore data from a previously opened request while the next one loads.
  const ticket = ticketResource.data && String(ticketResource.data.id) === String(ticketId) ? ticketResource.data : null;
  useDocumentTitle(ticket ? ticket.title : 'Request');

  const conversation = useTicketConversation(ticketId, { audience: 'CUSTOMER', enabled: Boolean(ticket) });

  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [confirmClosedSend, setConfirmClosedSend] = useState(false);
  const [editOpen, setEditOpen] = useState(false);

  const fileInputRef = useRef(null);
  const attachments = useAttachmentQueue({ maxFiles: 10 });
  // Bumped after uploads so the list of saved files reloads.
  const [filesVersion, setFilesVersion] = useState(0);

  // Status changes are not pushed live, so refresh details when the tab regains focus.
  const { reload: reloadTicket } = ticketResource;
  useEffect(() => {
    const handleFocus = () => reloadTicket();
    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
  }, [reloadTicket]);

  if (!ticket && !(ticketResource.error && ticketResource.settled)) {
    return <TicketPageSkeleton />;
  }

  if (!ticket) {
    const status = getErrorStatus(ticketResource.error);
    return (
      <PageContainer width="narrow">
        <ErrorState
          title={status === 404 ? 'Request not found' : 'We couldn’t load this request'}
          message={status === 404 ? 'It may have been removed, or the link is incorrect.' : getErrorMessage(ticketResource.error)}
          onRetry={status === 404 ? undefined : ticketResource.reload}
          action={<Button to="/customer/tickets">Back to my tickets</Button>}
        />
      </PageContainer>
    );
  }

  const isClosed = ticket.status === 'CLOSED';
  const statusMeta = STATUS_META[ticket.status] || {};
  const lastMessage = conversation.messages[conversation.messages.length - 1];

  const send = async () => {
    const content = draft.trim();
    if (!content || sending) return;
    setSending(true);
    try {
      await conversation.sendMessage(content);
      setDraft('');
    } catch (error) {
      toast.error('Message not sent', { description: getErrorMessage(error, 'Please try again.') });
    } finally {
      setSending(false);
      setConfirmClosedSend(false);
    }
  };

  const handleSubmit = () => {
    if (isClosed) setConfirmClosedSend(true);
    else send();
  };

  // Files picked from the composer are validated and uploaded straight away.
  const handleFilesPicked = async (fileList) => {
    const created = attachments.add(fileList);
    const invalid = created.filter((item) => item.status === 'invalid');
    if (invalid.length) {
      toast.error(invalid.length === 1 ? 'A file can’t be attached' : `${invalid.length} files can’t be attached`, {
        description: invalid[0].error,
      });
    }

    const results = await attachments.uploadAll(ticketId, created);
    if (results.length === 0) return;
    const ok = results.filter((result) => result.ok).length;
    const failed = results.length - ok;
    // Uploaded files now appear in the saved list; only failures stay in the queue.
    results.filter((result) => result.ok).forEach((result) => attachments.remove(result.item.key));
    if (ok) setFilesVersion((version) => version + 1);
    if (ok) toast.success(ok === 1 ? 'File uploaded' : `${ok} files uploaded`, { description: 'Shared with the support team.' });
    if (failed) toast.error(failed === 1 ? 'A file didn’t upload' : `${failed} files didn’t upload`, { description: 'See the details under Files.' });
  };

  const handleTicketUpdated = (updated) => {
    ticketResource.setData(updated);
    setEditOpen(false);
    toast.success('Request updated');
  };

  return (
    <PageContainer width="wide">
      <PageHeader
        back={{ to: '/customer/tickets', label: 'My tickets' }}
        title={ticket.title}
        actions={
          !isClosed && (
            <Button icon={PencilLine} onClick={() => setEditOpen(true)}>
              Edit request
            </Button>
          )
        }
      >
        <div className={styles.ticketHeaderMeta}>
          <StatusBadge status={ticket.status} />
          <CopyRef id={ticket.id} />
          <span>Opened {formatRelative(ticket.created_at)}</span>
        </div>
      </PageHeader>

      <div className={styles.ticketLayout}>
        <div className={styles.ticketMain}>
          <section className={cx(styles.statusPanel, styles[`statusPanel-${ticket.status}`])} aria-label="Request status">
            <div className={styles.statusPanelText}>
              <h2>{statusMeta.customerTitle}</h2>
              <p>{statusMeta.customerText}</p>
            </div>
            <ol className={styles.progress} aria-label="Progress">
              {PROGRESS_STEPS.map((step, index) => {
                const current = PROGRESS_INDEX[ticket.status] ?? 0;
                const state = index < current ? 'done' : index === current ? 'current' : 'todo';
                return (
                  <li key={step} className={styles[`progress-${state}`]} aria-current={state === 'current' ? 'step' : undefined}>
                    <span className={styles.progressDot}>{state === 'done' && <Check size={11} strokeWidth={3} aria-hidden="true" />}</span>
                    <span className={styles.progressLabel}>{step}</span>
                  </li>
                );
              })}
            </ol>
          </section>

          <Card className={styles.conversationCard}>
            <CardHeader
              title="Conversation"
              description="Messages between you and our support team"
              actions={<ConnectionStatus status={conversation.connection} onReconnect={conversation.reconnect} />}
            />

            <article className={styles.originalRequest}>
              <div className={styles.originalHead}>
                <Avatar name={user?.full_name} size={28} />
                <span><strong>You</strong> opened this request · {formatDateTime(ticket.created_at)}</span>
              </div>
              <p>{ticket.description}</p>
            </article>

            {conversation.error ? (
              <ErrorState compact message={getErrorMessage(conversation.error, 'We couldn’t load the conversation.')} onRetry={conversation.reload} />
            ) : conversation.loading ? (
              <div className={styles.threadLoading}>
                <SkeletonText lines={2} />
                <SkeletonText lines={3} />
              </div>
            ) : (
              <ConversationScroller
                count={conversation.messages.length}
                lastIsOwn={lastMessage?.sender_id === user?.id}
                ready={!conversation.loading}
                className={styles.threadScroller}
                label="Conversation messages"
              >
                <ChatThread messages={conversation.messages} currentUserId={user?.id} />
              </ConversationScroller>
            )}

            <div className={styles.composerArea}>
              {isClosed && (
                <Alert tone="neutral" icon={Lock} className={styles.closedNote}>
                  This request is closed. You can still add a message, but it won’t reopen the request.
                </Alert>
              )}
              <Composer
                value={draft}
                onChange={setDraft}
                onSubmit={handleSubmit}
                sending={sending}
                maxLength={CUSTOMER_MESSAGE_MAX}
                placeholder="Write a message to our support team…"
                footerNote={draft.length > CUSTOMER_MESSAGE_MAX - 300 ? `${draft.length}/${CUSTOMER_MESSAGE_MAX}` : undefined}
                toolbar={
                  <>
                    <Button
                      variant="ghost"
                      size="sm"
                      iconOnly
                      icon={Paperclip}
                      label={`Attach a file (${ALLOWED_LABEL})`}
                      tooltipSide="top"
                      onClick={() => fileInputRef.current?.click()}
                    />
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      accept={ACCEPT_ATTRIBUTE}
                      className="visually-hidden"
                      tabIndex={-1}
                      aria-hidden="true"
                      onChange={(event) => {
                        handleFilesPicked(event.target.files);
                        event.target.value = '';
                      }}
                    />
                  </>
                }
              />
            </div>
          </Card>
        </div>

        <aside className={styles.ticketAside}>
          <Card>
            <CardHeader title="Details" />
            <dl className={styles.details}>
              <div>
                <dt>Status</dt>
                <dd><StatusBadge status={ticket.status} size="sm" /></dd>
              </div>
              <div>
                <dt>Priority</dt>
                <dd><PriorityIndicator priority={ticket.priority} /></dd>
              </div>
              <div>
                <dt>Category</dt>
                <dd className={styles.iconValue}><Tag size={14} aria-hidden="true" />{ticket.category_name || 'Uncategorised'}</dd>
              </div>
              <div>
                <dt>Handled by</dt>
                <dd>
                  {ticket.assigned_agent_name ? (
                    <span className={styles.iconValue}>
                      <Avatar name={ticket.assigned_agent_name} size={22} />
                      {ticket.assigned_agent_name}
                    </span>
                  ) : (
                    <span className={cx(styles.iconValue, styles.mutedValue)}><Hourglass size={14} aria-hidden="true" />Awaiting an agent</span>
                  )}
                </dd>
              </div>
              <div>
                <dt>Created</dt>
                <dd className={styles.iconValue}><CalendarClock size={14} aria-hidden="true" />{formatDateTime(ticket.created_at)}</dd>
              </div>
              <div>
                <dt>Last updated</dt>
                <dd title={formatDateTime(ticket.updated_at)}>{formatRelative(ticket.updated_at)}</dd>
              </div>
            </dl>
          </Card>

          <Card>
            <CardHeader title="Files" description={ALLOWED_LABEL} />
            <div className={styles.filesBody}>
              {attachments.items.length > 0 && (
                <AttachmentList
                  items={attachments.items}
                  onRemove={attachments.remove}
                  onRetry={async (item) => {
                    const result = await attachments.uploadItem(ticketId, item);
                    if (result?.ok) {
                      attachments.remove(item.key);
                      setFilesVersion((version) => version + 1);
                    }
                  }}
                />
              )}
              <TicketAttachments
                ticketId={ticketId}
                refreshKey={filesVersion}
                emptyText="No files yet. Use the paperclip button in the message box to share screenshots or documents with our team."
              />
              <p className={styles.filesNote}>
                Files you upload are shared with the support team.
              </p>
            </div>
          </Card>
        </aside>
      </div>

      <ConfirmDialog
        open={confirmClosedSend}
        onCancel={() => setConfirmClosedSend(false)}
        onConfirm={send}
        loading={sending}
        icon={TicketX}
        tone="warning"
        title="This request is closed"
        description="Your message will be added to the conversation, but the request will stay closed. For a new problem, please create a new request."
        confirmLabel="Send anyway"
      />

      {editOpen && (
        <EditTicketDialog ticket={ticket} onClose={() => setEditOpen(false)} onSaved={handleTicketUpdated} />
      )}
    </PageContainer>
  );
}

// "#3F2A91C0" chip that copies the full ticket id.
function CopyRef({ id }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(id);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard can be blocked; the reference stays visible to copy manually.
    }
  };

  return (
    <button type="button" className={styles.refChip} onClick={copy} title="Copy full request ID">
      {formatTicketRef(id)}
      {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
      <span className="visually-hidden">{copied ? 'Copied' : 'Copy request ID'}</span>
    </button>
  );
}

function EditTicketDialog({ ticket, onClose, onSaved }) {
  const [title, setTitle] = useState(ticket.title);
  const [description, setDescription] = useState(ticket.description);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const save = async (event) => {
    event?.preventDefault();
    const next = {};
    if (title.trim().length < 5) next.title = 'Please use at least 5 characters.';
    if (description.trim().length < 10) next.description = 'Please use at least 10 characters.';
    setErrors(next);
    if (Object.keys(next).length) return;

    const changes = {};
    if (title.trim() !== ticket.title) changes.title = title.trim();
    if (description.trim() !== ticket.description) changes.description = description.trim();
    if (Object.keys(changes).length === 0) {
      onClose();
      return;
    }

    setSaving(true);
    setFormError('');
    try {
      const updated = await updateTicket(ticket.id, changes);
      onSaved(updated);
    } catch (error) {
      setFormError(getErrorMessage(error, 'We couldn’t save your changes.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Edit request"
      description="Update the subject or description. Our team sees the latest version."
      icon={PencilLine}
      busy={saving}
      size="lg"
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="primary" onClick={save} loading={saving}>Save changes</Button>
        </>
      }
    >
      <form onSubmit={save} className={styles.dialogForm} noValidate>
        {formError && <Alert tone="danger">{formError}</Alert>}
        <Field id="edit-title" label="Subject" required error={errors.title} counter={`${title.length}/200`}>
          <Input
            id="edit-title"
            value={title}
            maxLength={200}
            onChange={(event) => setTitle(event.target.value)}
            invalid={Boolean(errors.title)}
            {...describedBy('edit-title', { error: errors.title })}
          />
        </Field>
        <Field id="edit-description" label="Description" required error={errors.description}>
          <Textarea
            id="edit-description"
            value={description}
            rows={6}
            autoGrow
            onChange={(event) => setDescription(event.target.value)}
            invalid={Boolean(errors.description)}
            {...describedBy('edit-description', { error: errors.description })}
          />
        </Field>
      </form>
    </Dialog>
  );
}

function TicketPageSkeleton() {
  return (
    <PageContainer width="wide">
      <Skeleton width={90} height={14} />
      <Skeleton width="45%" height={26} style={{ marginTop: 12 }} />
      <Skeleton width={260} height={22} style={{ marginTop: 12, marginBottom: 28 }} />
      <div className={styles.ticketLayout}>
        <div className={styles.ticketMain}>
          <Skeleton height={96} />
          <Card padded>
            <SkeletonText lines={3} />
            <div style={{ height: 24 }} />
            <SkeletonText lines={4} />
          </Card>
        </div>
        <aside className={styles.ticketAside}>
          <Card padded><SkeletonText lines={6} /></Card>
        </aside>
      </div>
    </PageContainer>
  );
}

export default TicketDetailsPage;
