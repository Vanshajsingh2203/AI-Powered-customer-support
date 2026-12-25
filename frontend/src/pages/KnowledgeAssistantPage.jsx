import { useState } from 'react';
import { BookOpenText, Plus, Sparkles } from 'lucide-react';

import { askKnowledgeBase, getAssistantStatus } from '../api/knowledge';
import Alert from '../components/ui/Alert';
import Button from '../components/ui/Button';
import { Card, CardBody } from '../components/ui/Card';
import { EmptyState, ErrorState } from '../components/ui/EmptyState';
import { Field, Textarea } from '../components/ui/Field';
import PageHeader from '../components/ui/PageHeader';
import { Skeleton } from '../components/ui/Skeleton';
import Spinner from '../components/ui/Spinner';
import { useAuth } from '../context/AuthContext';
import KnowledgeAnswer from '../features/knowledge/KnowledgeAnswer';
import styles from '../features/knowledge/KnowledgeAssistant.module.css';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useResource } from '../hooks/useResource';
import PageContainer from '../layouts/PageContainer';
import { describedBy } from '../lib/fieldAria';
import { getErrorMessage, getErrorStatus, isTimeoutError } from '../lib/errors';

const MIN_LENGTH = 3;
const MAX_LENGTH = 1000;

// Failures worth offering "Try again" for (busy, timeout, provider error, network).
function isRecoverable(error) {
  const status = getErrorStatus(error);
  return isTimeoutError(error) || status === null || [500, 502, 503, 504].includes(status);
}

/**
 * Knowledge-base assistant: ask a question, get an answer drawn only from
 * published help articles, with the sources it came from. Shared by every
 * role (customers: "AI assistant"; staff: "knowledge search").
 */
function KnowledgeAssistantPage() {
  useDocumentTitle('Knowledge assistant');
  const { user } = useAuth();
  const isCustomer = user?.role === 'CUSTOMER';
  const status = useResource(getAssistantStatus, 'knowledge-assistant-status');

  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [lastQuestion, setLastQuestion] = useState('');

  const trimmed = question.trim();
  const tooShort = trimmed.length < MIN_LENGTH;

  const ask = async (text) => {
    setAsking(true);
    setError(null);
    setLastQuestion(text);
    try {
      setResult(await askKnowledgeBase(text));
    } catch (requestError) {
      setResult(null);
      setError(requestError);
    } finally {
      setAsking(false);
    }
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    if (!tooShort && !asking) ask(trimmed);
  };

  // Ctrl/Cmd + Enter submits, like the conversation composer.
  const handleKeyDown = (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) handleSubmit(event);
  };

  const header = (
    <PageHeader
      title="Knowledge assistant"
      description={
        isCustomer
          ? 'Get quick answers from our help articles, with links to where each answer comes from.'
          : 'Search the published knowledge base in plain language and see the sources behind each answer.'
      }
    />
  );

  if (status.loading && !status.data) {
    return (
      <PageContainer width="narrow">
        {header}
        <Card padded><Skeleton height={120} /></Card>
      </PageContainer>
    );
  }

  if (status.error) {
    return (
      <PageContainer width="narrow">
        {header}
        <Card><ErrorState message={getErrorMessage(status.error)} onRetry={status.reload} /></Card>
      </PageContainer>
    );
  }

  if (!status.data?.enabled) {
    return (
      <PageContainer width="narrow">
        {header}
        <Card>
          <EmptyState
            icon={BookOpenText}
            title="The knowledge assistant isn’t available yet"
            description={
              isCustomer
                ? 'You can still get help from our team by creating a support request.'
                : status.data?.message
            }
            action={
              isCustomer && (
                <Button to="/customer/tickets/create" variant="primary" icon={Plus}>
                  Create a support request
                </Button>
              )
            }
          />
        </Card>
      </PageContainer>
    );
  }

  const fieldId = 'knowledge-question';
  const hint = 'Don’t include passwords, card numbers or other personal details.';

  return (
    <PageContainer width="narrow">
      {header}

      <Card>
        <CardBody>
          <form className={styles.form} onSubmit={handleSubmit}>
            <Field id={fieldId} label="Your question" hint={hint} counter={`${question.length}/${MAX_LENGTH}`}>
              <Textarea
                id={fieldId}
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
                onKeyDown={handleKeyDown}
                maxLength={MAX_LENGTH}
                rows={3}
                autoGrow
                placeholder={isCustomer ? 'For example: How long do refunds take?' : 'Ask about a policy or procedure…'}
                {...describedBy(fieldId, { hint })}
              />
            </Field>
            <div className={styles.formActions}>
              <Button type="submit" variant="ai" icon={Sparkles} loading={asking} disabled={tooShort}>
                Ask
              </Button>
            </div>
          </form>
        </CardBody>
      </Card>

      <div className={styles.result} aria-live="polite" aria-busy={asking}>
        {asking && (
          <div className={styles.thinking}>
            <Spinner size={16} />
            <span>Searching the knowledge base…</span>
          </div>
        )}

        {!asking && error && (
          <Alert
            tone="danger"
            title="We couldn’t answer that"
            action={
              isRecoverable(error) && (
                <Button size="sm" onClick={() => ask(lastQuestion)}>Try again</Button>
              )
            }
          >
            {getErrorMessage(error)}
          </Alert>
        )}

        {!asking && !error && result && <KnowledgeAnswer result={result} canCreateTicket={isCustomer} />}

        {!asking && !error && !result && (
          <p className={styles.helper}>
            Answers come only from published help articles. If they don’t cover your question, we’ll tell you.
          </p>
        )}
      </div>
    </PageContainer>
  );
}

export default KnowledgeAssistantPage;
