import { useState } from 'react';
import { Download, FileImage, FileText } from 'lucide-react';

import Spinner from '../../components/ui/Spinner';
import { downloadTicketAttachment, getTicketAttachments } from '../../api/attachments';
import { useResource } from '../../hooks/useResource';
import { useToast } from '../../hooks/useToast';
import { getErrorMessage } from '../../lib/errors';
import { formatFileSize, formatRelative, formatDateTime } from '../../lib/format';
import styles from './Attachments.module.css';

function fileIcon(name = '') {
  return /\.(png|jpe?g)$/i.test(name) ? FileImage : FileText;
}

function uploaderLabel(item) {
  if (!item.uploader_name) return null;
  return item.uploader_role === 'CUSTOMER' ? item.uploader_name : `${item.uploader_name} (support)`;
}

/**
 * Files already attached to a ticket, with a download button each.
 * `refreshKey` changes after new uploads so the list reloads.
 */
function TicketAttachments({ ticketId, refreshKey = 0, emptyText = 'No files have been attached to this ticket.' }) {
  const toast = useToast();
  const [downloadingId, setDownloadingId] = useState(null);
  const files = useResource(() => getTicketAttachments(ticketId), `${ticketId}:${refreshKey}`);

  const download = async (item) => {
    setDownloadingId(item.id);
    try {
      await downloadTicketAttachment(ticketId, item);
    } catch (error) {
      toast.error('Download failed', { description: getErrorMessage(error, 'Please try again.') });
    } finally {
      setDownloadingId(null);
    }
  };

  if (files.loading && !files.data) {
    return <p className={styles.attachmentsNote}><Spinner size={14} label="Loading files" /> Loading files…</p>;
  }
  if (files.error) {
    return (
      <p className={styles.attachmentsNote}>
        Files couldn’t be loaded.{' '}
        <button type="button" className={styles.linkButton} onClick={files.reload}>Try again</button>
      </p>
    );
  }
  if (!files.data?.length) {
    return <p className={styles.attachmentsNote}>{emptyText}</p>;
  }

  return (
    <ul className={styles.fileList} aria-label="Attached files">
      {files.data.map((item) => {
        const Icon = fileIcon(item.file_name);
        const by = uploaderLabel(item);
        return (
          <li key={item.id} className={styles.file}>
            <span className={styles.fileIcon}>
              <Icon size={16} aria-hidden="true" />
            </span>
            <span className={styles.fileInfo}>
              <span className={styles.fileName} title={item.file_name}>{item.file_name}</span>
              <span className={styles.fileMeta} title={formatDateTime(item.created_at)}>
                {formatFileSize(item.file_size)} · {formatRelative(item.created_at)}{by ? ` · ${by}` : ''}
              </span>
            </span>
            <span className={styles.fileStatus}>
              {downloadingId === item.id ? (
                <Spinner size={14} label="Downloading" />
              ) : (
                <button
                  type="button"
                  className={styles.fileAction}
                  onClick={() => download(item)}
                  aria-label={`Download ${item.file_name}`}
                  title="Download"
                >
                  <Download size={14} aria-hidden="true" />
                </button>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export default TicketAttachments;
