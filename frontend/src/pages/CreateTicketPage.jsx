import { useState } from 'react';
import { Check, Lightbulb, Send, Sparkles, Tag } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

import { getCategories } from '../api/categories';
import { createTicket } from '../api/tickets';
import Alert from '../components/ui/Alert';
import Button from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Field, Input, Textarea } from '../components/ui/Field';
import PageHeader from '../components/ui/PageHeader';
import { Skeleton } from '../components/ui/Skeleton';
import Spinner from '../components/ui/Spinner';
import { FileDropzone } from '../features/attachments/FileDropzone';
import { useAttachmentQueue } from '../features/attachments/useAttachmentQueue';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useResource } from '../hooks/useResource';
import { useToast } from '../hooks/useToast';
import PageContainer from '../layouts/PageContainer';
import { getErrorMessage } from '../lib/errors';
import { describedBy } from '../lib/fieldAria';
import { cx } from '../lib/cx';
import styles from './CustomerPortal.module.css';

const TITLE_MIN = 5;
const TITLE_MAX = 200;
const DESCRIPTION_MIN = 10;

const TIPS = [
  'What were you trying to do, and what happened instead?',
  'Any error message you saw, word for word.',
  'When it started, and whether it happens every time.',
  'Order numbers, account emails or screenshots that help us find it.',
];

function CreateTicketPage() {
  useDocumentTitle('New request');
  const navigate = useNavigate();
  const toast = useToast();

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [stage, setStage] = useState('idle'); // idle | creating | uploading

  const categories = useResource(getCategories, 'categories');
  const attachments = useAttachmentQueue();
  const validFiles = attachments.items.filter((item) => item.status === 'pending');

  const submitting = stage !== 'idle';

  const validate = () => {
    const next = {};
    if (title.trim().length < TITLE_MIN) next.title = `Please use at least ${TITLE_MIN} characters.`;
    if (description.trim().length < DESCRIPTION_MIN) next.description = `Please describe the issue in at least ${DESCRIPTION_MIN} characters.`;
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setFormError('');
    if (!validate() || submitting) return;

    setStage('creating');

    let ticket;
    try {
      // Same payload as before; no category means the backend's AI picks one.
      ticket = await createTicket({
        title: title.trim(),
        description: description.trim(),
        category_id: categoryId || null,
      });
    } catch (error) {
      setStage('idle');
      setFormError(getErrorMessage(error, 'Unable to create your request. Please try again.'));
      return;
    }

    // Files are uploaded only after the ticket exists.
    let failures = [];
    if (validFiles.length > 0) {
      setStage('uploading');
      const results = await attachments.uploadAll(ticket.id, validFiles);
      failures = results.filter((result) => !result.ok);
    }

    if (failures.length > 0) {
      toast.error(
        failures.length === 1 ? 'Request created, but a file didn’t upload' : `Request created, but ${failures.length} files didn’t upload`,
        {
          description: `${failures.map((failure) => `${failure.item.file.name}: ${failure.error}`).join(' ')} You can attach files again from the request page.`,
          duration: 10000,
        }
      );
    } else {
      toast.success('Request created', {
        description: validFiles.length
          ? `We’ve received your request and ${validFiles.length} file${validFiles.length === 1 ? '' : 's'}.`
          : 'Our team will reply in the conversation.',
      });
    }

    navigate(`/customer/tickets/${ticket.id}`, { replace: true });
  };

  const titleId = 'ticket-title';
  const descriptionId = 'ticket-description';

  return (
    <PageContainer width="default">
      <PageHeader
        back={{ to: '/customer/tickets', label: 'My tickets' }}
        title="New support request"
        description="Tell us what’s going on. The more detail you share, the faster we can help."
      />

      <div className={styles.createGrid}>
        <Card as="form" className={styles.createForm} onSubmit={handleSubmit} noValidate aria-busy={submitting}>
          {formError && (
            <Alert tone="danger" title="We couldn’t create your request">
              {formError}
            </Alert>
          )}

          <Field
            id={titleId}
            label="Subject"
            required
            error={errors.title}
            hint="A short summary, e.g. “Charged twice for my subscription”"
            counter={`${title.length}/${TITLE_MAX}`}
          >
            <Input
              id={titleId}
              value={title}
              maxLength={TITLE_MAX}
              onChange={(event) => {
                setTitle(event.target.value);
                if (errors.title) setErrors((current) => ({ ...current, title: undefined }));
              }}
              disabled={submitting}
              invalid={Boolean(errors.title)}
              autoFocus
              {...describedBy(titleId, { error: errors.title, hint: true })}
            />
          </Field>

          <fieldset className={styles.categoryFieldset} disabled={submitting}>
            <legend className={styles.legend}>
              Category <span className={styles.optional}>Optional</span>
            </legend>
            <div className={styles.categoryGrid} role="radiogroup" aria-label="Category">
              <CategoryOption
                checked={categoryId === ''}
                onSelect={() => setCategoryId('')}
                icon={Sparkles}
                ai
                title="Not sure? Let AI choose"
                description="We’ll categorise it for you"
              />
              {categories.loading &&
                [0, 1, 2].map((index) => (
                  <div key={index} className={styles.categorySkeleton}>
                    <Skeleton width="60%" />
                    <Skeleton width="80%" height={10} style={{ marginTop: 8 }} />
                  </div>
                ))}
              {!categories.loading &&
                (categories.data || []).map((category) => (
                  <CategoryOption
                    key={category.id}
                    checked={categoryId === category.id}
                    onSelect={() => setCategoryId(category.id)}
                    icon={Tag}
                    title={category.name}
                    description={category.description}
                  />
                ))}
            </div>
            {categories.error && (
              <p className={styles.inlineNote}>
                Categories couldn’t be loaded. You can still send your request and we’ll categorise it for you.
              </p>
            )}
          </fieldset>

          <Field
            id={descriptionId}
            label="Describe the issue"
            required
            error={errors.description}
            hint="Include steps, error messages and anything you’ve already tried."
          >
            <Textarea
              id={descriptionId}
              value={description}
              rows={7}
              autoGrow
              maxHeight={480}
              onChange={(event) => {
                setDescription(event.target.value);
                if (errors.description) setErrors((current) => ({ ...current, description: undefined }));
              }}
              disabled={submitting}
              invalid={Boolean(errors.description)}
              {...describedBy(descriptionId, { error: errors.description, hint: true })}
            />
          </Field>

          <div>
            <p className={styles.legend}>
              Attachments <span className={styles.optional}>Optional</span>
            </p>
            <FileDropzone
              items={attachments.items}
              onAdd={attachments.add}
              onRemove={attachments.remove}
              disabled={submitting}
              label="Add screenshots or documents"
            />
          </div>

          {submitting && (
            <div className={styles.progressNote} role="status">
              <Spinner size={16} />
              <span>
                {stage === 'creating'
                  ? categoryId
                    ? 'Creating your request…'
                    : 'Creating your request… our AI is choosing the best category. This can take up to a minute.'
                  : 'Uploading your files…'}
              </span>
            </div>
          )}

          <div className={styles.formActions}>
            <Button to="/customer/tickets" disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" icon={Send} loading={submitting}>
              {submitting ? 'Sending…' : 'Send request'}
            </Button>
          </div>
        </Card>

        <aside className={styles.tipsCard}>
          <div className={styles.tipsHead}>
            <span className={styles.tipsIcon}><Lightbulb size={16} aria-hidden="true" /></span>
            <h2>Tips for a quick answer</h2>
          </div>
          <ul>
            {TIPS.map((tip) => (
              <li key={tip}>
                <Check size={14} aria-hidden="true" />
                <span>{tip}</span>
              </li>
            ))}
          </ul>
          <p className={styles.tipsFoot}>
            Please don’t include passwords or full card numbers. Our team will never ask for them.
          </p>
        </aside>
      </div>
    </PageContainer>
  );
}

function CategoryOption({ checked, onSelect, icon: Icon, title, description, ai = false }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      className={cx(styles.categoryOption, checked && styles.categoryChecked, ai && styles.categoryAi)}
      onClick={onSelect}
    >
      <span className={styles.categoryIcon}>
        <Icon size={15} aria-hidden="true" />
      </span>
      <span className={styles.categoryText}>
        <strong>{title}</strong>
        {description && <span>{description}</span>}
      </span>
      <span className={styles.categoryCheck} aria-hidden="true">
        {checked && <Check size={12} strokeWidth={3} />}
      </span>
    </button>
  );
}

export default CreateTicketPage;
