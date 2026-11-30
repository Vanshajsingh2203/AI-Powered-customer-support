import { useMemo, useState } from 'react';
import { Pencil, Plus, SearchX, Tags, Trash2 } from 'lucide-react';

import { createCategory, deleteCategory, getAdminCategories, updateCategory } from '../api/admin';
import Alert from '../components/ui/Alert';
import Button from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import DataTable from '../components/ui/DataTable';
import { ConfirmDialog, Dialog } from '../components/ui/Dialog';
import { EmptyState, ErrorState } from '../components/ui/EmptyState';
import { Field, Input, Textarea } from '../components/ui/Field';
import PageHeader from '../components/ui/PageHeader';
import SearchInput from '../components/ui/SearchInput';
import listStyles from '../features/tickets/TicketLists.module.css';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useResource } from '../hooks/useResource';
import { useToast } from '../hooks/useToast';
import PageContainer from '../layouts/PageContainer';
import { getErrorMessage, getErrorStatus } from '../lib/errors';
import { describedBy } from '../lib/fieldAria';
import styles from './Admin.module.css';

function CategoryManagementPage() {
  useDocumentTitle('Categories');
  const toast = useToast();
  const categories = useResource(getAdminCategories, 'admin-categories');

  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(null); // null | 'new' | category
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const list = useMemo(() => (Array.isArray(categories.data) ? categories.data : []), [categories.data]);
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return term
      ? list.filter((category) => category.name.toLowerCase().includes(term) || (category.description || '').toLowerCase().includes(term))
      : list;
  }, [list, search]);

  const handleDelete = async () => {
    setDeleting(true);
    setDeleteError('');
    try {
      await deleteCategory(deleteTarget.id);
      categories.setData((current) => (current || []).filter((item) => item.id !== deleteTarget.id));
      toast.success(`Deleted “${deleteTarget.name}”`);
      setDeleteTarget(null);
    } catch (error) {
      // 409: the category is still used by tickets.
      setDeleteError(
        getErrorStatus(error) === 409
          ? `${getErrorMessage(error)} Move those tickets to another category first, or keep this one.`
          : getErrorMessage(error, 'Unable to delete category.')
      );
    } finally {
      setDeleting(false);
    }
  };

  return (
    <PageContainer width="default">
      <PageHeader
        title="Categories"
        description="Categories help route tickets. Customers pick one, or the AI chooses one for them."
        actions={<Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>New category</Button>}
      />

      <Card>
        <div className={listStyles.toolbar}>
          <SearchInput value={search} onSearch={setSearch} delay={150} placeholder="Search categories" label="Search categories" />
          <span className={styles.toolbarMeta}>{list.length} categor{list.length === 1 ? 'y' : 'ies'}</span>
        </div>

        {categories.error ? (
          <ErrorState message={getErrorMessage(categories.error, 'Unable to load categories.')} onRetry={categories.reload} />
        ) : (
          <DataTable
            loading={categories.loading}
            rows={filtered}
            caption="Categories"
            empty={
              search ? (
                <EmptyState icon={SearchX} title="No categories match" action={<Button onClick={() => setSearch('')}>Clear search</Button>} />
              ) : (
                <EmptyState
                  icon={Tags}
                  title="No categories yet"
                  description="Create categories like “Billing” or “Technical issue” to organise tickets."
                  action={<Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>New category</Button>}
                />
              )
            }
            columns={[
              {
                key: 'name',
                header: 'Category',
                render: (category) => (
                  <span className={styles.categoryName}>
                    <span className={styles.categoryIcon}><Tags size={14} aria-hidden="true" /></span>
                    <strong>{category.name}</strong>
                  </span>
                ),
              },
              {
                key: 'description',
                header: 'Description',
                hideBelow: 'lg',
                render: (category) => <span className={listStyles.muted}>{category.description || '—'}</span>,
              },
              {
                key: 'actions',
                header: <span className="visually-hidden">Actions</span>,
                width: 100,
                align: 'right',
                render: (category) => <CategoryActions category={category} onEdit={setEditing} onDelete={(item) => { setDeleteError(''); setDeleteTarget(item); }} />,
              },
            ]}
            renderCard={(category) => (
              <div className={styles.personCard}>
                <span className={styles.categoryIcon}><Tags size={14} aria-hidden="true" /></span>
                <span className={styles.personText}>
                  <strong>{category.name}</strong>
                  <span>{category.description || 'No description'}</span>
                </span>
                <CategoryActions category={category} onEdit={setEditing} onDelete={(item) => { setDeleteError(''); setDeleteTarget(item); }} />
              </div>
            )}
          />
        )}
      </Card>

      {editing && (
        <CategoryDialog
          category={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(saved, isNew) => {
            setEditing(null);
            categories.reload();
            toast.success(isNew ? `Created “${saved.name}”` : `Updated “${saved.name}”`);
          }}
        />
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        loading={deleting}
        tone="danger"
        icon={Trash2}
        title={`Delete “${deleteTarget?.name}”?`}
        description="This can’t be undone. Categories that are used by tickets can’t be deleted."
        confirmLabel="Delete category"
      >
        {deleteError && <Alert tone="danger" title="Category not deleted">{deleteError}</Alert>}
      </ConfirmDialog>
    </PageContainer>
  );
}

function CategoryActions({ category, onEdit, onDelete }) {
  return (
    <span className={styles.rowActions}>
      <Button variant="ghost" size="sm" iconOnly icon={Pencil} label={`Edit ${category.name}`} tooltipSide="bottom-end" onClick={() => onEdit(category)} />
      <Button variant="dangerGhost" size="sm" iconOnly icon={Trash2} label={`Delete ${category.name}`} tooltipSide="bottom-end" onClick={() => onDelete(category)} />
    </span>
  );
}

function CategoryDialog({ category, onClose, onSaved }) {
  const isNew = !category;
  const [name, setName] = useState(category?.name || '');
  const [description, setDescription] = useState(category?.description || '');
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (event) => {
    event?.preventDefault();
    const trimmed = name.trim();
    // Limits match the backend CategoryCreate schema.
    if (trimmed.length < 2 || trimmed.length > 100) {
      setError('Use 2–100 characters.');
      return;
    }
    setSaving(true);
    setFormError('');
    try {
      const payload = { name: trimmed, description: description.trim() || null };
      const saved = isNew ? await createCategory(payload) : await updateCategory(category.id, payload);
      onSaved(saved, isNew);
    } catch (saveError) {
      setFormError(getErrorMessage(saveError, 'Unable to save category.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      busy={saving}
      icon={Tags}
      title={isNew ? 'New category' : 'Edit category'}
      description={isNew ? 'Give it a clear name customers will recognise.' : 'Changes apply to all tickets in this category.'}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="primary" onClick={submit} loading={saving}>{isNew ? 'Create category' : 'Save changes'}</Button>
        </>
      }
    >
      <form className={styles.dialogForm} onSubmit={submit} noValidate>
        {formError && <Alert tone="danger">{formError}</Alert>}
        <Field id="category-name" label="Name" required error={error} counter={`${name.length}/100`}>
          <Input
            id="category-name"
            value={name}
            maxLength={100}
            onChange={(event) => { setName(event.target.value); setError(''); }}
            invalid={Boolean(error)}
            autoFocus
            {...describedBy('category-name', { error })}
          />
        </Field>
        <Field id="category-description" label="Description" optional>
          <Textarea id="category-description" rows={3} value={description} onChange={(event) => setDescription(event.target.value)} />
        </Field>
      </form>
    </Dialog>
  );
}

export default CategoryManagementPage;
