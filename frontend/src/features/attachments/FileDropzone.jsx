import { useId, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, FileImage, FileText, RotateCw, UploadCloud, X } from 'lucide-react';

import Spinner from '../../components/ui/Spinner';
import { formatFileSize } from '../../lib/format';
import { cx } from '../../lib/cx';
import { ACCEPT_ATTRIBUTE, ALLOWED_LABEL } from './validation';
import styles from './Attachments.module.css';

function fileIcon(name = '') {
  return /\.(png|jpe?g)$/i.test(name) ? FileImage : FileText;
}

/**
 * Drag-and-drop (or click) file picker with a list of picked files and
 * their validation / upload status.
 */
export function FileDropzone({ items, onAdd, onRemove, onRetry, disabled = false, compact = false, label = 'Attach files' }) {
  const inputId = useId();
  const inputRef = useRef(null);
  const [dragging, setDragging] = useState(false);

  const handleDrop = (event) => {
    event.preventDefault();
    setDragging(false);
    if (!disabled) onAdd(event.dataTransfer.files);
  };

  return (
    <div className={styles.dropzoneWrap}>
      <label
        htmlFor={inputId}
        className={cx(styles.dropzone, dragging && styles.dragging, disabled && styles.disabled, compact && styles.compactZone)}
        onDragOver={(event) => {
          event.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
      >
        <span className={styles.dropIcon}>
          <UploadCloud size={20} aria-hidden="true" />
        </span>
        <span className={styles.dropText}>
          <strong>{label}</strong>
          <span>Drag files here or <u>browse</u> · {ALLOWED_LABEL}</span>
        </span>
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          multiple
          accept={ACCEPT_ATTRIBUTE}
          disabled={disabled}
          className="visually-hidden"
          onChange={(event) => {
            onAdd(event.target.files);
            // Allow picking the same file again after removing it.
            event.target.value = '';
          }}
        />
      </label>

      <AttachmentList items={items} onRemove={onRemove} onRetry={onRetry} disabled={disabled} />
    </div>
  );
}

// List of files with status: pending, uploading (progress), done, invalid, error.
export function AttachmentList({ items, onRemove, onRetry, disabled = false }) {
  if (!items.length) return null;

  return (
    <ul className={styles.fileList}>
      {items.map((item) => {
        const Icon = fileIcon(item.file.name);
        const failed = item.status === 'invalid' || item.status === 'error';

        return (
          <li key={item.key} className={cx(styles.file, failed && styles.fileFailed, item.status === 'done' && styles.fileDone)}>
            <span className={styles.fileIcon}>
              <Icon size={16} aria-hidden="true" />
            </span>
            <span className={styles.fileInfo}>
              <span className={styles.fileName}>{item.file.name}</span>
              <span className={styles.fileMeta}>
                {failed ? (
                  <span className={styles.fileError}>{item.error}</span>
                ) : item.status === 'uploading' ? (
                  `Uploading… ${item.progress}%`
                ) : item.status === 'done' ? (
                  'Uploaded · shared with the support team'
                ) : (
                  `${formatFileSize(item.file.size)} · ready to upload`
                )}
              </span>
              {item.status === 'uploading' && (
                <span className={styles.progress}>
                  <span style={{ width: `${item.progress}%` }} />
                </span>
              )}
            </span>

            <span className={styles.fileStatus}>
              {item.status === 'uploading' && <Spinner size={14} label="Uploading" />}
              {item.status === 'done' && <CheckCircle2 size={16} className={styles.okIcon} aria-label="Uploaded" />}
              {failed && <AlertCircle size={16} className={styles.errorIcon} aria-hidden="true" />}
              {item.status === 'error' && onRetry && (
                <button type="button" className={styles.fileAction} onClick={() => onRetry(item)} disabled={disabled} aria-label={`Retry ${item.file.name}`}>
                  <RotateCw size={14} aria-hidden="true" />
                </button>
              )}
              {item.status !== 'uploading' && item.status !== 'done' && onRemove && (
                <button type="button" className={styles.fileAction} onClick={() => onRemove(item.key)} disabled={disabled} aria-label={`Remove ${item.file.name}`}>
                  <X size={14} aria-hidden="true" />
                </button>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
