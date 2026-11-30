
import api from './axios';

// AI requests can take longer than normal API calls. The backend allows
// Gemini up to 60 seconds, so this must stay longer than that.
const AI_REQUEST_TIMEOUT_MS = 70000;

// Get tickets belonging to the logged-in customer.
export const getCustomerTickets = async (params = {}) => {
  const response = await api.get('/tickets/', {
    params,
  });

  return response.data;
};

// Get details of a particular ticket.
export const getTicketById = async (ticketId) => {
  const response = await api.get(`/tickets/${ticketId}`);

  return response.data;
};

// Create a new support ticket.
// When no category is chosen, the backend runs AI classification inside
// this request (up to 60 s), so the default 15 s timeout would report a
// false failure while the ticket is still being created.
export const createTicket = async (ticketData) => {
  const response = await api.post('/tickets/', ticketData, {
    timeout: AI_REQUEST_TIMEOUT_MS,
  });

  return response.data;
};

// Customer edit of a ticket's title and/or description.
export const updateTicket = async (ticketId, ticketData) => {
  const response = await api.patch(`/tickets/${ticketId}`, ticketData);

  return response.data;
};

// Get messages belonging to a ticket.
export const getTicketMessages = async (
  ticketId,
  params = {}
) => {
  const response = await api.get(
    `/tickets/${ticketId}/messages`,
    { params }
  );

  return response.data;
};

// Send a message in a ticket conversation.
export const sendTicketMessage = async (
  ticketId,
  messageData
) => {
  const response = await api.post(
    `/tickets/${ticketId}/messages`,
    messageData
  );

  return response.data;
};

// Generate AI summary for a ticket.
export const getTicketSummary = async (ticketId) => {
  const response = await api.post(
    `/tickets/${ticketId}/summary`,
    undefined,
    { timeout: AI_REQUEST_TIMEOUT_MS }
  );

  return response.data;
};

// Generate AI suggested reply for a ticket.
export const getTicketSuggestedReply = async (ticketId) => {
  const response = await api.post(
    `/tickets/${ticketId}/suggested-reply`,
    undefined,
    { timeout: AI_REQUEST_TIMEOUT_MS }
  );

  return response.data;
};
