import { useEffect, useState } from 'react';
import {
  AlertCircle,
  BookOpenCheck,
  Check,
  ChevronDown,
  Copy,
  CornerDownLeft,
  FileText,
  Info,
  MessageSquareQuote,
  RotateCw,
  Sparkles,
} from 'lucide-react';

import { getTicketResolutionStatus } from '../../api/aiResolution';
import Badge from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import { SkeletonText } from '../../components/ui/Skeleton';
import { copyText } from '../../lib/clipboard';
import { getErrorMessage, isTimeoutError } from '../../lib/errors';
import { formatRelative } from '../../lib/format';
import { cx } from '../../lib/cx';
import styles from './Copilot.module.css';

/**
 * AI Copilot: conversation summary, suggested reply, and the knowledge-base
 * resolution assistant.
 * Violet marks everything here as AI-generated. A suggested reply can only
 * be inserted into the composer — sending is always the agent's decision.
 */
function CopilotPanel({ summary, reply, resolution, onGenerateSummary, onGenerateReply, onGenerateResolution, onInsertReply }) {
  return (
    <div className={styles.panel}>
      <div className={styles.intro}>
        <span className={styles.introIcon}><Sparkles size={15} aria-hidden="true" /></span>
        <div>
          <p className={styles.introTitle}>Copilot</p>
          <p className={styles.introText}>AI-generated suggestions · always review before using them</p>
        </div>
      </div>

      <SummaryCard state={summary} onGenerate={onGenerateSummary} />
      <ReplyCard state={reply} onGenerate={onGenerateReply} onInsert={onInsertReply} />
      {resolution && <ResolveCard state={resolution} onGenerate={onGenerateResolution} onInsert={onInsertReply} />}
    </div>
  );
}

function aiErrorMessage(error, fallback) {
  if (isTimeoutError(error)) return 'The AI took too long to respond. Please try again in a moment.';
  return getErrorMessage(error, fallback);
}

function CopyButton({ text, label = 'Copy' }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (await copyText(text)) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }
  };

  return (
    <Button size="sm" variant="ghost" icon={copied ? Check : Copy} onClick={handleCopy} aria-live="polite">
      {copied ? 'Copied' : label}
    </Button>
  );
}

function AICardShell({ icon: Icon, title, description, children, footer }) {
  return (
    <section className={styles.card}>
      <header className={styles.cardHeader}>
        <span className={styles.cardIcon}><Icon size={14} aria-hidden="true" /></span>
        <div>
          <h3 className={styles.cardTitle}>{title}</h3>
          {description && <p className={styles.cardDescription}>{description}</p>}
        </div>
      </header>
      <div className={styles.cardBody}>{children}</div>
      {footer && <footer className={styles.cardFooter}>{footer}</footer>}
    </section>
  );
}

function LoadingBlock({ text }) {
  return (
    <div className={styles.loading} role="status">
      <div className={styles.loadingHead}>
        <span className={styles.sparkle} data-motion="essential"><Sparkles size={14} aria-hidden="true" /></span>
        <span>{text}</span>
      </div>
      <SkeletonText lines={4} />
      <p className={styles.loadingHint}>This can take up to a minute.</p>
    </div>
  );
}

function ErrorBlock({ message, onRetry }) {
  return (
    <div className={styles.error} role="alert">
      <AlertCircle size={16} aria-hidden="true" />
      <div>
        <p>{message}</p>
        <Button size="sm" icon={RotateCw} onClick={onRetry}>Try again</Button>
      </div>
    </div>
  );
}

function SummaryCard({ state, onGenerate }) {
  const { data, loading, error, generatedAt } = state;

  const summaryText = data
    ? [
        `Issue: ${data.issue_summary}`,
        `Current situation: ${data.current_situation}`,
        data.key_points?.length ? `Key points:\n${data.key_points.map((point) => `- ${point}`).join('\n')}` : '',
        data.troubleshooting_steps?.length ? `Troubleshooting done:\n${data.troubleshooting_steps.map((step) => `- ${step}`).join('\n')}` : '',
        data.unresolved_questions?.length ? `Open questions:\n${data.unresolved_questions.map((question) => `- ${question}`).join('\n')}` : '',
      ].filter(Boolean).join('\n\n')
    : '';

  return (
    <AICardShell
      icon={FileText}
      title="Conversation summary"
      description="Includes internal notes · for staff only"
      footer={
        data && !loading && (
          <>
            <span className={styles.generated}>Generated {formatRelative(generatedAt)}</span>
            <div className={styles.footerActions}>
              <CopyButton text={summaryText} />
              <Button size="sm" variant="ghost" icon={RotateCw} onClick={onGenerate}>Regenerate</Button>
            </div>
          </>
        )
      }
    >
      {loading && <LoadingBlock text="Reading the conversation…" />}
      {!loading && error && <ErrorBlock message={aiErrorMessage(error, 'Unable to generate ticket summary right now.')} onRetry={onGenerate} />}
      {!loading && !error && !data && (
        <div className={styles.idle}>
          <p>Get a quick overview of the issue, what’s been tried and what’s still open.</p>
          <Button variant="ai" icon={Sparkles} onClick={onGenerate}>Summarise conversation</Button>
        </div>
      )}
      {!loading && !error && data && (
        <div className={styles.summary}>
          <SummarySection title="Issue" text={data.issue_summary} />
          <SummarySection title="Current situation" text={data.current_situation} />
          <SummaryList title="Key points" items={data.key_points} />
          <SummaryList title="Troubleshooting done" items={data.troubleshooting_steps} />
          <SummaryList title="Open questions" items={data.unresolved_questions} />
        </div>
      )}
    </AICardShell>
  );
}

function SummarySection({ title, text }) {
  if (!text) return null;
  return (
    <div className={styles.section}>
      <h4>{title}</h4>
      <p>{text}</p>
    </div>
  );
}

function SummaryList({ title, items }) {
  if (!items?.length) return null;
  return (
    <div className={styles.section}>
      <h4>{title}</h4>
      <ul>
        {items.map((item, index) => (
          <li key={`${index}-${item.slice(0, 16)}`}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

function confidenceLevel(value) {
  if (value >= 0.75) return { label: 'High confidence', tone: 'high' };
  if (value >= 0.5) return { label: 'Medium confidence', tone: 'medium' };
  return { label: 'Low confidence', tone: 'low' };
}

function ConfidenceMeter({ value }) {
  if (!Number.isFinite(value)) return null;
  const percent = Math.round(Math.max(0, Math.min(1, value)) * 100);
  const level = confidenceLevel(value);

  return (
    <div className={styles.confidence}>
      <div className={styles.confidenceHead}>
        <span>{level.label}</span>
        <span className={styles.confidenceValue}>{percent}%</span>
      </div>
      <div
        className={styles.meter}
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-label="AI confidence"
      >
        <span className={cx(styles.meterFill, styles[`meter-${level.tone}`])} style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

function ReplyCard({ state, onGenerate, onInsert }) {
  const { data, loading, error, generatedAt } = state;
  const [showReasoning, setShowReasoning] = useState(false);

  return (
    <AICardShell
      icon={MessageSquareQuote}
      title="Suggested reply"
      description="Uses public messages only · never sent automatically"
      footer={
        data && !loading && (
          <>
            <span className={styles.generated}>Generated {formatRelative(generatedAt)}</span>
            <div className={styles.footerActions}>
              <CopyButton text={data.suggested_reply} />
              <Button size="sm" variant="ghost" icon={RotateCw} onClick={onGenerate}>Regenerate</Button>
            </div>
          </>
        )
      }
    >
      {loading && <LoadingBlock text="Drafting a reply…" />}
      {!loading && error && <ErrorBlock message={aiErrorMessage(error, 'Unable to generate suggested reply right now.')} onRetry={onGenerate} />}
      {!loading && !error && !data && (
        <div className={styles.idle}>
          <p>Draft a reply based on the conversation. You can edit it before sending.</p>
          <Button variant="ai" icon={Sparkles} onClick={onGenerate}>Draft a reply</Button>
        </div>
      )}
      {!loading && !error && data && (
        <div className={styles.reply}>
          <blockquote className={styles.replyText}>{data.suggested_reply}</blockquote>
          <ConfidenceMeter value={data.confidence} />
          {data.reasoning && (
            <div className={styles.reasoning}>
              <button
                type="button"
                className={styles.reasoningToggle}
                aria-expanded={showReasoning}
                onClick={() => setShowReasoning((open) => !open)}
              >
                <ChevronDown size={14} aria-hidden="true" className={cx(styles.chevron, showReasoning && styles.chevronOpen)} />
                Why this reply
              </button>
              {showReasoning && <p className={styles.reasoningText}>{data.reasoning}</p>}
            </div>
          )}
          <Button variant="aiSolid" icon={CornerDownLeft} fullWidth onClick={() => onInsert(data.suggested_reply)}>
            Insert into composer
          </Button>
        </div>
      )}
    </AICardShell>
  );
}

const OUTCOMES = {
  ANSWERED_FROM_KNOWLEDGE_BASE: { label: 'Answered from help articles', tone: 'success' },
  NEEDS_CUSTOMER_DETAILS: { label: 'Needs more details', tone: 'warning' },
  ESCALATE: { label: 'Escalate', tone: 'danger' },
  NO_MATCHING_ARTICLE: { label: 'No matching article', tone: 'neutral' },
};

function pagesLabel({ page_start: start, page_end: end }) {
  return start === end ? `p. ${start}` : `pp. ${start}–${end}`;
}

/**
 * Runs the LangGraph resolution workflow: read the ticket, search the
 * knowledge base, draft a checked reply (or advise asking for details /
 * escalating). Sources are for the agent only; the draft never contains them.
 */
function ResolveCard({ state, onGenerate, onInsert }) {
  const { data, loading, error, generatedAt } = state;
  const [showSteps, setShowSteps] = useState(false);
  const [availability, setAvailability] = useState(null);

  useEffect(() => {
    let active = true;
    getTicketResolutionStatus()
      .then((status) => { if (active) setAvailability(status); })
      .catch(() => { if (active) setAvailability({ enabled: true }); }); // let the run itself report problems
    return () => { active = false; };
  }, []);

  const disabled = availability && !availability.enabled;
  const outcome = data && (OUTCOMES[data.outcome] || OUTCOMES.NO_MATCHING_ARTICLE);

  return (
    <AICardShell
      icon={BookOpenCheck}
      title="Resolve with knowledge base"
      description="Searches published help articles · never sent automatically"
      footer={
        data && !loading && (
          <>
            <span className={styles.generated}>Generated {formatRelative(generatedAt)}</span>
            <div className={styles.footerActions}>
              {data.draft_reply && <CopyButton text={data.draft_reply} />}
              <Button size="sm" variant="ghost" icon={RotateCw} onClick={onGenerate}>Run again</Button>
            </div>
          </>
        )
      }
    >
      {loading && <LoadingBlock text="Reading the ticket and searching help articles…" />}
      {!loading && error && <ErrorBlock message={aiErrorMessage(error, 'Unable to run the resolution assistant right now.')} onRetry={onGenerate} />}
      {!loading && !error && !data && (
        <div className={styles.idle}>
          {disabled ? (
            <p>{availability.message || 'The resolution assistant is not available right now.'}</p>
          ) : (
            <>
              <p>Find an answer in the help articles and draft a reply with checked facts. You review and send it.</p>
              <Button variant="ai" icon={Sparkles} onClick={onGenerate} disabled={!availability}>Find an answer</Button>
            </>
          )}
        </div>
      )}
      {!loading && !error && data && (
        <div className={styles.reply}>
          <div><Badge tone={outcome.tone}>{outcome.label}</Badge></div>
          <SummarySection title="Issue" text={data.issue_summary} />
          <div className={styles.agentNote}>
            <Info size={14} aria-hidden="true" />
            <p>{data.agent_note}</p>
          </div>
          {data.draft_reply && (
            <>
              <blockquote className={styles.replyText}>{data.draft_reply}</blockquote>
              <Button variant="aiSolid" icon={CornerDownLeft} fullWidth onClick={() => onInsert(data.draft_reply)}>
                Insert into composer
              </Button>
            </>
          )}
          {data.citations?.length > 0 && (
            <div className={styles.section}>
              <h4>Sources · only you see these</h4>
              <ol className={styles.sources}>
                {data.citations.map((citation) => (
                  <li key={citation.chunk_id}>
                    <span className={styles.sourceTitle}>[S{citation.source_number}] {citation.document_title}</span>
                    <span className={styles.sourcePages}> · {pagesLabel(citation)}</span>
                    <p className={styles.sourceExcerpt}>{citation.excerpt}</p>
                  </li>
                ))}
              </ol>
            </div>
          )}
          {data.steps?.length > 0 && (
            <div className={styles.reasoning}>
              <button
                type="button"
                className={styles.reasoningToggle}
                aria-expanded={showSteps}
                onClick={() => setShowSteps((open) => !open)}
              >
                <ChevronDown size={14} aria-hidden="true" className={cx(styles.chevron, showSteps && styles.chevronOpen)} />
                How it got here ({data.steps.length} steps)
              </button>
              {showSteps && (
                <ol className={styles.steps}>
                  {data.steps.map((step, index) => (
                    <li key={`${index}-${step.name}`}>
                      <span className={styles.stepLabel}>{step.label}</span> — {step.detail}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}
        </div>
      )}
    </AICardShell>
  );
}

export default CopilotPanel;
