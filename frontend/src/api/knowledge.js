import api from './axios';

// Answers can take a while (question embedding + answer generation), so
// use the same generous timeout as the other AI requests.
const ASSISTANT_TIMEOUT_MS = 70000;

// Whether the knowledge assistant is switched on: { enabled, message }.
export const getAssistantStatus = async () => {
  const response = await api.get('/ai/knowledge/status');

  return response.data;
};

// Ask a question. Returns { status, answer, evidence_found,
// has_conflicting_information, citations, notice, sources_considered }.
export const askKnowledgeBase = async (question) => {
  const response = await api.post(
    '/ai/knowledge/ask',
    { question },
    { timeout: ASSISTANT_TIMEOUT_MS }
  );

  return response.data;
};

// ---- Admin: knowledge-base documents (ADMIN only) ----

const KNOWLEDGE_UPLOAD_TIMEOUT_MS = 120000; // up to 10 MB

// Paged list: { items, total, page, limit, total_pages }. status: PENDING | PROCESSING | READY | FAILED.
export const listKnowledgeDocuments = async ({ page = 1, limit = 20, status } = {}) => {
  const params = { page, limit };
  if (status) params.status = status;
  const response = await api.get('/admin/knowledge/documents', { params });
  return response.data;
};

// Upload a PDF or TXT (max 10 MB). Processing runs in the background; the
// returned document starts as PENDING and is not published.
export const uploadKnowledgeDocument = async (file, title, onProgress) => {
  const formData = new FormData();
  formData.append('file', file);
  if (title) formData.append('title', title);
  const response = await api.post('/admin/knowledge/documents', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: KNOWLEDGE_UPLOAD_TIMEOUT_MS,
    onUploadProgress: (event) => {
      if (onProgress && event.total) onProgress(Math.round((event.loaded / event.total) * 100));
    },
  });
  return response.data;
};

// Change title and/or publication ({ title } or { is_published }).
export const updateKnowledgeDocument = async (documentId, changes) => {
  const response = await api.patch(`/admin/knowledge/documents/${documentId}`, changes);
  return response.data;
};

export const reprocessKnowledgeDocument = async (documentId) => {
  const response = await api.post(`/admin/knowledge/documents/${documentId}/reprocess`);
  return response.data;
};

export const deleteKnowledgeDocument = async (documentId) => {
  await api.delete(`/admin/knowledge/documents/${documentId}`);
};

// Paged chunk preview: { document_id, items: [{ chunk_index, page_start, page_end, content, char_count }], ... }.
export const listKnowledgeChunks = async (documentId, { page = 1, limit = 10 } = {}) => {
  const response = await api.get(`/admin/knowledge/documents/${documentId}/chunks`, { params: { page, limit } });
  return response.data;
};
