import { useState } from 'react';

import { uploadTicketAttachment } from '../../api/attachments';
import { getErrorMessage } from '../../lib/errors';
import { validateAttachment } from './validation';

let nextKey = 1;

function createItem(file, error) {
  const key = nextKey;
  nextKey += 1;
  return { key, file, status: error ? 'invalid' : 'pending', error, progress: 0 };
}

/**
 * Tracks files a user has picked and their upload state:
 * invalid | pending | uploading | done | error
 * Upload results are reported honestly; a failed upload is never shown as done.
 */
export function useAttachmentQueue({ maxFiles = 5 } = {}) {
  const [items, setItems] = useState([]);

  const update = (key, changes) => {
    setItems((current) => current.map((item) => (item.key === key ? { ...item, ...changes } : item)));
  };

  // Validates and adds files. Returns the new items so callers can upload
  // exactly those files straight away.
  const add = (fileList) => {
    const files = Array.from(fileList || []);
    const activeCount = items.filter((item) => item.status !== 'invalid').length;
    const room = Math.max(0, maxFiles - activeCount);

    const created = files.map((file, index) =>
      index < room
        ? createItem(file, validateAttachment(file))
        : createItem(file, `You can attach up to ${maxFiles} files.`)
    );

    setItems((current) => [...current, ...created]);
    return created;
  };

  const remove = (key) => {
    setItems((current) => current.filter((item) => item.key !== key));
  };

  const clear = () => setItems([]);

  const uploadItem = async (ticketId, item) => {
    update(item.key, { status: 'uploading', progress: 0, error: null });
    try {
      const result = await uploadTicketAttachment(ticketId, item.file, (progress) => update(item.key, { progress }));
      update(item.key, { status: 'done', progress: 100, result });
      return { ok: true, item };
    } catch (error) {
      const message = getErrorMessage(error, 'Upload failed.');
      update(item.key, { status: 'error', error: message });
      return { ok: false, item, error: message };
    }
  };

  // Uploads the given items (default: every pending or failed one), one at a time.
  const uploadAll = async (ticketId, queue = items) => {
    const results = [];
    for (const item of queue) {
      if (item.status === 'pending' || item.status === 'error') {
        results.push(await uploadItem(ticketId, item));
      }
    }
    return results;
  };

  return { items, add, remove, clear, uploadItem, uploadAll };
}
