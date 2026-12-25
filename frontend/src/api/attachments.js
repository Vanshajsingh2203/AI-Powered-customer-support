import api from './axios';

// Uploads must not wait on the 15 s default (5 MB on a slow connection).
const UPLOAD_TIMEOUT_MS = 60000;

// Upload one file to a ticket. The backend checks access, extension and size.
// Returns { id, ticket_id, file_name, content_type, file_size, uploaded_by, created_at }.
export const uploadTicketAttachment = async (ticketId, file, onProgress) => {
  const formData = new FormData();
  formData.append('file', file);

  const response = await api.post(`/tickets/${ticketId}/attachments`, formData, {
    // The shared axios instance defaults to JSON, which would make axios
    // convert the FormData into JSON. Declaring multipart keeps it as
    // FormData; the browser then sets the correct boundary itself.
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: UPLOAD_TIMEOUT_MS,
    onUploadProgress: (event) => {
      if (onProgress && event.total) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    },
  });

  return response.data;
};

// List the files attached to a ticket (same access rules as the ticket).
// Returns [{ id, file_name, content_type, file_size, uploader_name, uploader_role, created_at, ... }].
export const getTicketAttachments = async (ticketId) => {
  const response = await api.get(`/tickets/${ticketId}/attachments`);
  return response.data;
};

// Download one attachment and hand it to the browser as a file.
// A plain <a href> cannot send the login token, so the file is fetched
// with axios (which adds it) and saved through a temporary object URL.
export const downloadTicketAttachment = async (ticketId, attachment) => {
  const response = await api.get(`/tickets/${ticketId}/attachments/${attachment.id}/download`, {
    responseType: 'blob',
    timeout: UPLOAD_TIMEOUT_MS,
  });
  const url = URL.createObjectURL(response.data);
  const link = document.createElement('a');
  link.href = url;
  link.download = attachment.file_name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Give the browser a moment to start the download before releasing it.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};
