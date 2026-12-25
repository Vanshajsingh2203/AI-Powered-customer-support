import { AlertTriangle, BookOpen, FileText, Plus, Sparkles } from 'lucide-react';

import Alert from '../../components/ui/Alert';
import Badge from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import styles from './KnowledgeAssistant.module.css';

const MARKER = /\[S(\d+)\]/g;

// "Page 2" or "Pages 2–3".
function formatPages(start, end) {
  return start === end ? `Page ${start}` : `Pages ${start}–${end}`;
}

/**
 * Renders the answer text, turning [S1] markers into links to the
 * matching source below. Markers without a matching citation are dropped
 * (the backend already rejects answers that cite unknown sources).
 */
function AnswerText({ text, citations }) {
  const known = new Set(citations.map((citation) => citation.source_number));
  const parts = [];
  let last = 0;

  for (const match of text.matchAll(MARKER)) {
    parts.push(text.slice(last, match.index));
    const number = Number(match[1]);
    if (known.has(number)) {
      parts.push(
        <sup key={`${match.index}-${number}`} className={styles.marker}>
          <a href={`#source-${number}`} aria-label={`Source ${number}`}>[{number}]</a>
        </sup>
      );
    }
    last = match.index + match[0].length;
  }
  parts.push(text.slice(last));

  return <p className={styles.answerText}>{parts}</p>;
}

function SourceList({ citations }) {
  return (
    <section className={styles.sources} aria-labelledby="knowledge-sources-title">
      <h3 id="knowledge-sources-title" className={styles.sourcesTitle}>
        <BookOpen size={15} aria-hidden="true" />
        Sources
      </h3>
      <ol className={styles.sourceList}>
        {citations.map((citation) => (
          <li key={citation.chunk_id} id={`source-${citation.source_number}`} className={styles.source}>
            <span className={styles.sourceNumber} aria-hidden="true">{citation.source_number}</span>
            <div className={styles.sourceBody}>
              <p className={styles.sourceTitle}>
                <FileText size={14} aria-hidden="true" />
                <span>{citation.document_title}</span>
              </p>
              <p className={styles.sourcePages}>{formatPages(citation.page_start, citation.page_end)}</p>
              <blockquote className={styles.excerpt}>{citation.excerpt}</blockquote>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * The result of one question. An answer is only presented as based on
 * the knowledge base when the backend says evidence was found; it is
 * always labelled as AI-generated, never as verified.
 */
function KnowledgeAnswer({ result, canCreateTicket }) {
  if (result.status !== 'answered' || !result.evidence_found) {
    return (
      <Alert
        tone="info"
        title="We couldn’t find this in the knowledge base"
        action={
          canCreateTicket && (
            <Button to="/customer/tickets/create" variant="primary" size="sm" icon={Plus}>
              Create a support request
            </Button>
          )
        }
      >
        {result.answer}{' '}
        {canCreateTicket
          ? 'Our support team can help with this if you create a request.'
          : 'Try rephrasing the question, or check with your team.'}
      </Alert>
    );
  }

  return (
    <article className={styles.answerCard} aria-labelledby="knowledge-answer-title">
      <header className={styles.answerHeader}>
        <span className={styles.answerIcon}><Sparkles size={15} aria-hidden="true" /></span>
        <h2 id="knowledge-answer-title" className={styles.answerTitle}>Answer</h2>
        <Badge tone="ai" size="sm">AI-generated</Badge>
      </header>

      <div className={styles.answerBody}>
        {result.has_conflicting_information && (
          <Alert tone="warning" icon={AlertTriangle} title="The sources don’t fully agree">
            Review each source below before relying on this answer.
          </Alert>
        )}
        <AnswerText text={result.answer} citations={result.citations} />
        <p className={styles.notice}>{result.notice}</p>
        <SourceList citations={result.citations} />
      </div>
    </article>
  );
}

export default KnowledgeAnswer;
