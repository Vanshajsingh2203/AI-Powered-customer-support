import { formatFileSize } from '../../lib/format';

// Must match backend attachment_service.py (ALLOWED_EXTENSIONS, MAX_FILE_SIZE).
export const ALLOWED_EXTENSIONS = ['.pdf', '.png', '.jpg', '.jpeg', '.txt'];
export const MAX_FILE_SIZE = 5 * 1024 * 1024;
export const ACCEPT_ATTRIBUTE = ALLOWED_EXTENSIONS.join(',');
export const ALLOWED_LABEL = 'PDF, PNG, JPG or TXT · up to 5 MB';

function getExtension(name = '') {
  const index = name.lastIndexOf('.');
  return index === -1 ? '' : name.slice(index).toLowerCase();
}

// Returns an error message, or null when the file is acceptable.
// The backend validates again; this just gives instant feedback.
export function validateAttachment(file) {
  const extension = getExtension(file?.name);

  if (!ALLOWED_EXTENSIONS.includes(extension)) {
    return `“${extension || 'No extension'}” files aren’t supported. Use ${ALLOWED_LABEL.split(' ·')[0]}.`;
  }

  if (file.size > MAX_FILE_SIZE) {
    return `This file is ${formatFileSize(file.size)}. The limit is 5 MB.`;
  }

  return null;
}
