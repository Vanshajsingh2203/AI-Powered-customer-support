import { getTicketMessages } from '../../api/tickets';

// The messages endpoint returns oldest messages first, at most 100 per call.
export const MESSAGE_PAGE_SIZE = 100;

// Safety stop so a broken response can never cause an endless loop
// (100 pages = 10,000 messages).
const MAX_PAGES = 100;

/**
 * Loads a ticket's complete conversation by requesting consecutive pages
 * until a page comes back smaller than the page size.
 */
export async function fetchAllMessages(ticketId) {
  const all = [];

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const batch = await getTicketMessages(ticketId, {
      limit: MESSAGE_PAGE_SIZE,
      offset: page * MESSAGE_PAGE_SIZE,
    });

    if (!Array.isArray(batch)) break;
    all.push(...batch);
    if (batch.length < MESSAGE_PAGE_SIZE) break;
  }

  return all;
}

// Rough shape check for messages arriving over the WebSocket.
export function isTicketMessage(value) {
  return Boolean(
    value &&
      typeof value === 'object' &&
      value.id &&
      value.sender_id &&
      typeof value.content === 'string' &&
      value.created_at
  );
}

/**
 * Customers must never see internal notes. The backend already excludes
 * them for customers; this is a second, independent safety check.
 */
export function filterForAudience(messages, audience) {
  if (audience !== 'CUSTOMER') return messages;
  return messages.filter((message) => message.is_internal !== true);
}

// Merges messages by id (newer copy wins) and keeps them in time order.
export function mergeMessages(current, incoming) {
  const byId = new Map();
  current.forEach((message) => byId.set(message.id, message));
  incoming.forEach((message) => byId.set(message.id, message));

  return Array.from(byId.values()).sort(
    (first, second) => new Date(first.created_at) - new Date(second.created_at)
  );
}
