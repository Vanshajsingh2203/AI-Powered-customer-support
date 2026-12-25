import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpenText,
  Eye,
  EyeOff,
  FileText,
  Layers,
  Pencil,
  RotateCw,
  Trash2,
  Upload,
} from 'lucide-react';

import {
  deleteKnowledgeDocument,
  listKnowledgeChunks,
  listKnowledgeDocuments,
  reprocessKnowledgeDocument,
  updateKnowledgeDocument,
  uploadKnowledgeDocument,
} from '../api/knowledge';
import Alert from '../components/ui/Alert';
import Badge from '../components/ui/Badge';
import Button from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import DataTable from '../components/ui/DataTable';
import { ConfirmDialog, Dialog } from '../components/ui/Dialog';
import Drawer from '../components/ui/Drawer';
import { EmptyState, ErrorState } from '../components/ui/EmptyState';
import { Field, Input, Select } from '../components/ui/Field';
import PageHeader from '../components/ui/PageHeader';
import Pagination from '../components/ui/Pagination';
import Spinner from '../components/ui/Spinner';
import listStyles from '../features/tickets/TicketLists.module.css';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useResource } from '../hooks/useResource';
import { useToast } from '../hooks/useToast';
import PageContainer from '../layouts/PageContainer';
import { getErrorMessage, getErrorStatus } from '../lib/errors';
import { describedBy } from '../lib/fieldAria';
import { formatDateTime, formatFileSize, formatRelative } from '../lib/format';
import styles from './Admin.module.css';
import kbStyles from './KnowledgeBaseAdmin.module.css';

// Must match backend knowledge_service.py (MAX_KNOWLEDGE_FILE_SIZE) and the PDF/TXT rule.
const MAX_DOCUMENT_SIZE = 10 * 1024 * 1024;
const ACCEPT = '.pdf,.txt';
const PAGE_SIZE = 20;
const REFRESH_WHILE_PROCESSING_MS = 3000;

const STATUS = {
  PENDING: { tone: 'neutral', label: 'Queued' },
  PROCESSING: { tone: 'info', label: 'Processing' },
  READY: { tone: 'success', label: 'Ready' },
  FAILED: { tone: 'danger', label: 'Failed' },
};

function StatusCell({ document }) {
  const status = STATUS[document.status] || STATUS.PENDING;
  const busy = document.status === 'PENDING' || document.status === 'PROCESSING';
  return (
    <span className={kbStyles.statusCell}>
      <Badge tone={status.tone} size="sm" dot={!busy}>
        {busy && <Spinner size={10} label="" />}
        {status.label}
      </Badge>
      {document.status === 'FAILED' && document.error_message && (
        <span className={kbStyles.errorText}>{document.error_message}</span>
      )}
    </span>
  );
}

function PublishedCell({ document }) {
  if (document.is_published) return <Badge tone="accent" size="sm" icon={Eye}>Published</Badge>;
  return <span className={listStyles.muted}>Hidden</span>;
}

function KnowledgeBaseAdminPage() {
  useDocumentTitle('Knowledge base');
  const toast = useToast();

  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const documents = useResource(
    () => listKnowledgeDocuments({ page, limit: PAGE_SIZE, status: statusFilter || undefined }),
    `kb:${page}:${statusFilter}`
  );

  const [uploadOpen, setUploadOpen] = useState(false);
  const [renaming, setRenaming] = useState(null);
  const [chunksFor, setChunksFor] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [busyId, setBusyId] = useState(null);

  const items = useMemo(() => documents.data?.items || [], [documents.data]);
  const anyProcessing = items.some((d) => d.status === 'PENDING' || d.status === 'PROCESSING');

  // While a document is being processed, refresh quietly so its status updates.
  const reloadRef = useRef(documents.reload);
  useEffect(() => {
    reloadRef.current = documents.reload;
  });
  useEffect(() => {
    if (!anyProcessing) return undefined;
    const timer = window.setInterval(() => reloadRef.current(), REFRESH_WHILE_PROCESSING_MS);
    return () => window.clearInterval(timer);
  }, [anyProcessing]);

  const replaceDocument = (updated) =>
    documents.setData((current) =>
      current ? { ...current, items: current.items.map((d) => (d.id === updated.id ? updated : d)) } : current
    );

  const togglePublish = async (document) => {
    setBusyId(document.id);
    try {
      const updated = await updateKnowledgeDocument(document.id, { is_published: !document.is_published });
      replaceDocument(updated);
      toast.success(
        updated.is_published ? `“${updated.title}” is now used by the assistant` : `“${updated.title}” is hidden from the assistant`
      );
    } catch (error) {
      toast.error('Not changed', { description: getErrorMessage(error, 'Please try again.') });
    } finally {
      setBusyId(null);
    }
  };

  const reprocess = async (document) => {
    setBusyId(document.id);
    try {
      const updated = await reprocessKnowledgeDocument(document.id);
      replaceDocument(updated);
      toast.success(`Reprocessing “${document.title}”`, { description: 'It is hidden from the assistant until it is ready and published again.' });
      documents.reload();
    } catch (error) {
      toast.error('Not reprocessed', { description: getErrorMessage(error, 'Please try again.') });
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await deleteKnowledgeDocument(deleteTarget.id);
      toast.success(`Deleted “${deleteTarget.title}”`);
      setDeleteTarget(null);
      documents.reload();
    } catch (error) {
      toast.error('Not deleted', { description: getErrorMessage(error, 'Please try again.') });
    } finally {
      setDeleting(false);
    }
  };

  const actions = (document) => (
    <DocumentActions
      document={document}
      busy={busyId === document.id}
      onTogglePublish={togglePublish}
      onChunks={setChunksFor}
      onReprocess={reprocess}
      onRename={setRenaming}
      onDelete={setDeleteTarget}
    />
  );

  return (
    <PageContainer width="wide">
      <PageHeader
        title="Knowledge base"
        description="Documents the knowledge assistant answers from. Only published, ready documents are searched."
        actions={<Button variant="primary" icon={Upload} onClick={() => setUploadOpen(true)}>Upload document</Button>}
      />

      <Alert tone="warning" title="Don’t upload confidential or customer documents">
        Passages from published documents are sent to the free Gemini service to write answers.
      </Alert>

      <Card className={kbStyles.tableCard}>
        <div className={listStyles.toolbar}>
          <Select
            aria-label="Filter by status"
            size="sm"
            value={statusFilter}
            onChange={(event) => {
              setStatusFilter(event.target.value);
              setPage(1);
            }}
          >
            <option value="">All statuses</option>
            {Object.entries(STATUS).map(([value, { label }]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </Select>
          <span className={styles.toolbarMeta}>
            {anyProcessing && <Spinner size={12} label="" />} {documents.data?.total ?? 0} document{documents.data?.total === 1 ? '' : 's'}
          </span>
        </div>

        {documents.error ? (
          <ErrorState message={getErrorMessage(documents.error, 'Unable to load documents.')} onRetry={documents.reload} />
        ) : (
          <DataTable
            loading={documents.loading && !documents.data}
            rows={items}
            caption="Knowledge-base documents"
            empty={
              <EmptyState
                icon={BookOpenText}
                title={statusFilter ? 'No documents with this status' : 'No documents yet'}
                description={statusFilter ? undefined : 'Upload a PDF or TXT help article. It is split into passages and becomes searchable once you publish it.'}
                action={
                  statusFilter ? (
                    <Button onClick={() => setStatusFilter('')}>Show all</Button>
                  ) : (
                    <Button variant="primary" icon={Upload} onClick={() => setUploadOpen(true)}>Upload document</Button>
                  )
                }
              />
            }
            columns={[
              {
                key: 'title',
                header: 'Document',
                render: (document) => (
                  <span className={styles.categoryName}>
                    <span className={styles.categoryIcon}><FileText size={14} aria-hidden="true" /></span>
                    <span className={kbStyles.titleText}>
                      <strong>{document.title}</strong>
                      <span>{document.original_filename} · {document.file_type} · {formatFileSize(document.file_size)}</span>
                    </span>
                  </span>
                ),
              },
              { key: 'status', header: 'Status', render: (document) => <StatusCell document={document} /> },
              {
                key: 'chunks',
                header: 'Passages',
                hideBelow: 'lg',
                align: 'right',
                render: (document) => (document.status === 'READY' ? document.chunk_count : '—'),
              },
              { key: 'published', header: 'Assistant', render: (document) => <PublishedCell document={document} /> },
              {
                key: 'updated',
                header: 'Updated',
                hideBelow: 'lg',
                render: (document) => <span title={formatDateTime(document.updated_at)}>{formatRelative(document.updated_at)}</span>,
              },
              {
                key: 'actions',
                header: <span className="visually-hidden">Actions</span>,
                width: 210,
                align: 'right',
                render: actions,
              },
            ]}
            renderCard={(document) => (
              <div className={styles.personCard}>
                <span className={styles.categoryIcon}><FileText size={14} aria-hidden="true" /></span>
                <span className={styles.personText}>
                  <strong>{document.title}</strong>
                  <span><StatusCell document={document} /> <PublishedCell document={document} /></span>
                </span>
                {actions(document)}
              </div>
            )}
          />
        )}

        {(documents.data?.total_pages || 0) > 1 && (
          <Pagination
            page={page}
            totalPages={documents.data.total_pages}
            total={documents.data.total}
            pageSize={PAGE_SIZE}
            onChange={setPage}
            disabled={documents.loading}
          />
        )}
      </Card>

      {uploadOpen && (
        <UploadDialog
          onClose={() => setUploadOpen(false)}
          onUploaded={(document) => {
            setUploadOpen(false);
            setStatusFilter('');
            setPage(1);
            documents.reload();
            toast.success(`Uploaded “${document.title}”`, { description: 'It is being processed. Publish it when it is ready.' });
          }}
        />
      )}

      {renaming && (
        <RenameDialog
          document={renaming}
          onClose={() => setRenaming(null)}
          onSaved={(updated) => {
            setRenaming(null);
            replaceDocument(updated);
            toast.success('Title updated');
          }}
        />
      )}

      {/* key: a new document starts the drawer fresh (page 1). */}
      <ChunksDrawer key={chunksFor?.id || 'none'} document={chunksFor} onClose={() => setChunksFor(null)} />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        loading={deleting}
        tone="danger"
        icon={Trash2}
        title={`Delete “${deleteTarget?.title}”?`}
        description="The document and all its passages are removed, and the assistant stops using it. This can’t be undone."
        confirmLabel="Delete document"
      />
    </PageContainer>
  );
}

function DocumentActions({ document, busy, onTogglePublish, onChunks, onReprocess, onRename, onDelete }) {
  const processing = document.status === 'PENDING' || document.status === 'PROCESSING';
  const canPublish = document.status === 'READY';
  return (
    <span className={styles.rowActions}>
      <Button
        variant="ghost"
        size="sm"
        iconOnly
        icon={document.is_published ? EyeOff : Eye}
        label={document.is_published ? `Unpublish ${document.title}` : canPublish ? `Publish ${document.title}` : 'Only ready documents can be published'}
        tooltipSide="bottom-end"
        disabled={busy || (!document.is_published && !canPublish)}
        onClick={() => onTogglePublish(document)}
      />
      <Button
        variant="ghost"
        size="sm"
        iconOnly
        icon={Layers}
        label={`View passages of ${document.title}`}
        tooltipSide="bottom-end"
        disabled={document.status !== 'READY'}
        onClick={() => onChunks(document)}
      />
      <Button
        variant="ghost"
        size="sm"
        iconOnly
        icon={RotateCw}
        label={processing ? 'Already being processed' : `Reprocess ${document.title}`}
        tooltipSide="bottom-end"
        disabled={busy || processing}
        onClick={() => onReprocess(document)}
      />
      <Button variant="ghost" size="sm" iconOnly icon={Pencil} label={`Rename ${document.title}`} tooltipSide="bottom-end" disabled={busy} onClick={() => onRename(document)} />
      <Button variant="dangerGhost" size="sm" iconOnly icon={Trash2} label={`Delete ${document.title}`} tooltipSide="bottom-end" disabled={busy} onClick={() => onDelete(document)} />
    </span>
  );
}

function UploadDialog({ onClose, onUploaded }) {
  const [file, setFile] = useState(null);
  const [title, setTitle] = useState('');
  const [fileError, setFileError] = useState('');
  const [formError, setFormError] = useState('');
  const [progress, setProgress] = useState(null);
  const uploading = progress !== null;

  const pick = (picked) => {
    setFormError('');
    if (!picked) return;
    const name = picked.name.toLowerCase();
    if (!name.endsWith('.pdf') && !name.endsWith('.txt')) {
      setFile(null);
      setFileError('Only PDF and TXT files are supported.');
    } else if (picked.size > MAX_DOCUMENT_SIZE) {
      setFile(null);
      setFileError(`This file is ${formatFileSize(picked.size)}. The limit is 10 MB.`);
    } else if (picked.size === 0) {
      setFile(null);
      setFileError('This file is empty.');
    } else {
      setFile(picked);
      setFileError('');
    }
  };

  const submit = async (event) => {
    event?.preventDefault();
    if (!file) {
      setFileError('Choose a PDF or TXT file.');
      return;
    }
    setProgress(0);
    setFormError('');
    try {
      const document = await uploadKnowledgeDocument(file, title.trim() || undefined, setProgress);
      onUploaded(document);
    } catch (error) {
      setFormError(
        getErrorStatus(error) === 409
          ? 'This exact file has already been uploaded.'
          : getErrorMessage(error, 'Upload failed. Please try again.')
      );
      setProgress(null);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      busy={uploading}
      icon={Upload}
      title="Upload document"
      description="PDF or TXT, up to 10 MB. Scanned PDFs without text can’t be read."
      footer={
        <>
          <Button onClick={onClose} disabled={uploading}>Cancel</Button>
          <Button variant="primary" onClick={submit} loading={uploading}>
            {uploading ? `Uploading… ${progress}%` : 'Upload'}
          </Button>
        </>
      }
    >
      <form className={styles.dialogForm} onSubmit={submit} noValidate>
        {formError && <Alert tone="danger">{formError}</Alert>}
        <Field id="kb-file" label="File" required error={fileError}>
          <input
            id="kb-file"
            type="file"
            accept={ACCEPT}
            className={kbStyles.fileInput}
            disabled={uploading}
            onChange={(event) => pick(event.target.files?.[0])}
            {...describedBy('kb-file', { error: fileError })}
          />
        </Field>
        <Field id="kb-title" label="Title" optional hint="Shown in the assistant’s citations. Defaults to the file name." counter={`${title.length}/200`}>
          <Input id="kb-title" value={title} maxLength={200} disabled={uploading} onChange={(event) => setTitle(event.target.value)} />
        </Field>
      </form>
    </Dialog>
  );
}

function RenameDialog({ document, onClose, onSaved }) {
  const [title, setTitle] = useState(document.title);
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (event) => {
    event?.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      setError('Enter a title.');
      return;
    }
    setSaving(true);
    setFormError('');
    try {
      onSaved(await updateKnowledgeDocument(document.id, { title: trimmed }));
    } catch (saveError) {
      setFormError(getErrorMessage(saveError, 'Unable to rename the document.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      busy={saving}
      icon={Pencil}
      title="Rename document"
      description="The title appears in the assistant’s citations."
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="primary" onClick={submit} loading={saving}>Save</Button>
        </>
      }
    >
      <form className={styles.dialogForm} onSubmit={submit} noValidate>
        {formError && <Alert tone="danger">{formError}</Alert>}
        <Field id="kb-rename" label="Title" required error={error} counter={`${title.length}/200`}>
          <Input
            id="kb-rename"
            value={title}
            maxLength={200}
            autoFocus
            invalid={Boolean(error)}
            onChange={(event) => { setTitle(event.target.value); setError(''); }}
            {...describedBy('kb-rename', { error })}
          />
        </Field>
      </form>
    </Dialog>
  );
}

function ChunksDrawer({ document, onClose }) {
  const [page, setPage] = useState(1);
  const documentId = document?.id;
  const chunks = useResource(
    () => (documentId ? listKnowledgeChunks(documentId, { page, limit: 10 }) : Promise.resolve(null)),
    `${documentId}:${page}`
  );


  return (
    <Drawer
      open={Boolean(document)}
      onClose={onClose}
      title={document ? `Passages · ${document.title}` : 'Passages'}
      description="The pieces the assistant searches. Each has its own embedding."
      width={560}
    >
      {chunks.error ? (
        <ErrorState message={getErrorMessage(chunks.error, 'Unable to load passages.')} onRetry={chunks.reload} />
      ) : chunks.loading && !chunks.data ? (
        <p className={kbStyles.loading}><Spinner size={14} label="" /> Loading passages…</p>
      ) : (
        <>
          <ol className={kbStyles.chunkList}>
            {(chunks.data?.items || []).map((chunk) => (
              <li key={chunk.id} className={kbStyles.chunk}>
                <div className={kbStyles.chunkMeta}>
                  <strong>#{chunk.chunk_index + 1}</strong>
                  <span>
                    {chunk.page_start === chunk.page_end ? `page ${chunk.page_start}` : `pages ${chunk.page_start}–${chunk.page_end}`}
                    {' · '}{chunk.char_count} characters
                  </span>
                </div>
                <p className={kbStyles.chunkText}>{chunk.content}</p>
              </li>
            ))}
          </ol>
          {(chunks.data?.total_pages || 0) > 1 && (
            <Pagination
              page={page}
              totalPages={chunks.data.total_pages}
              total={chunks.data.total}
              pageSize={10}
              onChange={setPage}
              disabled={chunks.loading}
            />
          )}
        </>
      )}
    </Drawer>
  );
}

export default KnowledgeBaseAdminPage;
