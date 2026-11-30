import { useId } from 'react';
import { Lock, MessageSquareReply, Send, Sparkles, X } from 'lucide-react';

import Button from '../../components/ui/Button';
import Kbd from '../../components/ui/Kbd';
import { Textarea } from '../../components/ui/Field';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { cx } from '../../lib/cx';
import styles from './Conversation.module.css';

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/**
 * Message editor.
 *
 * mode: "reply" (visible to the customer) or "note" (staff only).
 * In note mode the whole composer turns amber and the wording changes,
 * so it is always obvious who will see the message.
 * `aiDraft` marks text inserted by the AI Copilot; it is only ever sent
 * when the person presses Send.
 */
function Composer({
  value,
  onChange,
  onSubmit,
  sending = false,
  disabled = false,
  mode = 'reply',
  onModeChange,
  allowNotes = false,
  aiDraft = false,
  onDismissAiDraft,
  placeholder,
  maxLength,
  textareaRef,
  toolbar,
  footerNote,
  submitLabel,
}) {
  const textareaId = useId();
  // Phones start with a one-line box (it grows while typing) to leave room for messages.
  const isPhone = useMediaQuery('(max-width: 575.98px)');
  const isNote = allowNotes && mode === 'note';
  const canSend = value.trim().length > 0 && !sending && !disabled;

  const handleKeyDown = (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      if (canSend) onSubmit();
    }
  };

  const defaultPlaceholder = isNote
    ? 'Write an internal note… only staff will see this'
    : allowNotes
      ? 'Reply to the customer…'
      : 'Write a message…';

  return (
    <form
      className={cx(styles.composer, isNote && styles.composerNote, aiDraft && !isNote && styles.composerAi)}
      onSubmit={(event) => {
        event.preventDefault();
        if (canSend) onSubmit();
      }}
    >
      {allowNotes && (
        <div className={styles.composerModes} role="radiogroup" aria-label="Message type">
          <button
            type="button"
            role="radio"
            aria-checked={!isNote}
            className={cx(styles.modeButton, !isNote && styles.modeReplyActive)}
            onClick={() => onModeChange('reply')}
          >
            <MessageSquareReply size={14} aria-hidden="true" />
            Reply
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={isNote}
            className={cx(styles.modeButton, isNote && styles.modeNoteActive)}
            onClick={() => onModeChange('note')}
          >
            <Lock size={13} aria-hidden="true" />
            Internal note
          </button>
          <span className={styles.modeHint} aria-live="polite">
            {isNote ? 'Only agents and admins will see this note' : 'The customer will see this reply'}
          </span>
        </div>
      )}

      {aiDraft && !isNote && (
        <div className={styles.aiDraftBanner}>
          <Sparkles size={13} aria-hidden="true" />
          <span>AI draft — review and edit before sending</span>
          {onDismissAiDraft && (
            <button type="button" onClick={onDismissAiDraft} aria-label="Dismiss AI draft label">
              <X size={13} aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      <label htmlFor={textareaId} className="visually-hidden">
        {isNote ? 'Internal note' : 'Message'}
      </label>
      <Textarea
        id={textareaId}
        ref={textareaRef}
        autoGrow
        maxHeight={260}
        rows={isPhone ? 1 : 3}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder || defaultPlaceholder}
        disabled={disabled}
        maxLength={maxLength}
        className={styles.composerInput}
      />

      <div className={styles.composerFooter}>
        <div className={styles.composerTools}>
          {toolbar}
          {footerNote && <span className={styles.composerNoteText}>{footerNote}</span>}
        </div>
        <div className={styles.composerSend}>
          <span className={styles.shortcut} aria-hidden="true">
            <Kbd>{IS_MAC ? '⌘' : 'Ctrl'}</Kbd>
            <Kbd>Enter</Kbd>
          </span>
          <Button
            type="submit"
            variant={isNote ? 'internal' : 'primary'}
            icon={isNote ? Lock : Send}
            loading={sending}
            disabled={!canSend}
          >
            {submitLabel || (isNote ? 'Add note' : allowNotes ? 'Send reply' : 'Send')}
          </Button>
        </div>
      </div>
    </form>
  );
}

export default Composer;
