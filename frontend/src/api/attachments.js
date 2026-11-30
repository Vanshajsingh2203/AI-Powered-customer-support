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
