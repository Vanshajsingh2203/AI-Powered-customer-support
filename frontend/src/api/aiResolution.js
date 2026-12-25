import api from './axios';

// One run can make up to three Gemini calls (read the ticket, draft, and
// one retry), each allowed up to ~25 s by the backend, plus the search.
const RESOLUTION_TIMEOUT_MS = 120000;

// Whether the resolution assistant is switched on (staff only).
export const getTicketResolutionStatus = async () => {
  const response = await api.get('/ai/ticket-resolution/status');
  return response.data;
};

// Run the LangGraph resolution workflow on a ticket. Returns a suggestion
// for the agent; nothing is sent to the customer.
export const resolveTicketWithKnowledgeBase = async (ticketId) => {
  const response = await api.post(
    `/ai/ticket-resolution/tickets/${ticketId}`,
    undefined,
    { timeout: RESOLUTION_TIMEOUT_MS }
  );
  return response.data;
};
