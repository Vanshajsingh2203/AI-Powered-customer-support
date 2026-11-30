import { useCallback, useEffect, useRef, useState } from 'react';

import { sendTicketMessage } from '../../api/tickets';
import { connectToTicketWebSocket, createWebSocketTicket } from '../../api/websocket';
import { fetchAllMessages, filterForAudience, isTicketMessage, mergeMessages } from './messageStore';

// Reconnect delays after an unexpected disconnect: 1s, 2s, 4s … up to 30s.
const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 30000;
const MAX_RECONNECT_ATTEMPTS = 8;

// Close code the backend uses when authentication or access fails.
const POLICY_VIOLATION = 1008;

/**
 * Everything a ticket conversation needs, shared by customer, agent and
 * admin pages:
 *
 * - loads the complete message history (all pages)
 * - keeps a live WebSocket connection for this ticket only, using a
 *   fresh single-use connection ticket each time (they expire after 30s)
 * - reconnects with back-off and re-fetches history after reconnecting,
 *   so messages sent while offline are not missed
 * - removes duplicates when HTTP and WebSocket deliver the same message
 * - for customers, never keeps internal notes
 *
 * audience: "CUSTOMER" | "STAFF"
 */
export function useTicketConversation(ticketId, { audience = 'STAFF', enabled = true } = {}) {
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [connection, setConnection] = useState('idle'); // idle | connecting | live | reconnecting | offline
  const [reconnectToken, setReconnectToken] = useState(0);

  const audienceRef = useRef(audience);

  useEffect(() => {
    audienceRef.current = audience;
  });

  // Adds messages, applying the audience filter and de-duplicating by id.
  const addMessages = useCallback((incoming) => {
    const safe = filterForAudience(incoming, audienceRef.current);
    if (safe.length === 0) return;
    setMessages((current) => mergeMessages(current, safe));
  }, []);

  // ---------------------------------------------------------------------
  // Initial history load (runs again when the ticket changes).
  // ---------------------------------------------------------------------
  const [loadVersion, setLoadVersion] = useState(0);
  const loadedTicketRef = useRef(null);

  useEffect(() => {
    if (!ticketId || !enabled) return undefined;
    let cancelled = false;

    // A different ticket starts from an empty list; a reload keeps what we have.
    const isNewTicket = loadedTicketRef.current !== ticketId;
    loadedTicketRef.current = ticketId;

    const load = async () => {
      if (isNewTicket) setMessages([]);
      setLoading(true);
      setError(null);

      try {
        const history = await fetchAllMessages(ticketId);
        if (cancelled) return;
        // Merge rather than replace, so a live message that arrived during
        // the load is never dropped.
        addMessages(history);
      } catch (loadError) {
        if (!cancelled) setError(loadError);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    load();

    return () => {
      cancelled = true;
    };
  }, [ticketId, enabled, loadVersion, addMessages]);

  // ---------------------------------------------------------------------
  // Live connection. Depends only on the ticket id, so updating ticket
  // details (status, priority) never drops the connection.
  // ---------------------------------------------------------------------
  useEffect(() => {
    if (!ticketId || !enabled) return undefined;

    let cancelled = false;
    let socket = null;
    let retryTimer = null;
    let attempts = 0;

    const scheduleReconnect = () => {
      if (cancelled) return;
      if (attempts >= MAX_RECONNECT_ATTEMPTS) {
        setConnection('offline');
        return;
      }
      const delay = Math.min(RECONNECT_BASE_MS * 2 ** attempts, RECONNECT_MAX_MS);
      attempts += 1;
      setConnection('reconnecting');
      retryTimer = window.setTimeout(connect, delay);
    };

    const refreshHistory = async () => {
      try {
        const history = await fetchAllMessages(ticketId);
        if (!cancelled) addMessages(history);
      } catch {
        // History refresh is best effort; the live stream still works.
      }
    };

    async function connect() {
      if (cancelled) return;
      setConnection((current) => (current === 'reconnecting' ? 'reconnecting' : 'connecting'));

      let wsTicket;
      try {
        // Fresh single-use ticket for every connection attempt.
        wsTicket = await createWebSocketTicket();
      } catch {
        scheduleReconnect();
        return;
      }

      if (cancelled) return;

      socket = connectToTicketWebSocket(ticketId, wsTicket.ticket);

      socket.onopen = () => {
        if (cancelled) return;
        attempts = 0;
        setConnection('live');
        // Catch up on anything sent while we were connecting or offline.
        refreshHistory();
      };

      socket.onmessage = (event) => {
        if (cancelled) return;
        try {
          const data = JSON.parse(event.data);
          // Ignore connection confirmations and anything that is not a message.
          if (!isTicketMessage(data)) return;
          if (data.ticket_id && String(data.ticket_id) !== String(ticketId)) return;
          addMessages([data]);
        } catch (parseError) {
          console.error('Failed to process WebSocket message:', parseError);
        }
      };

      socket.onclose = (event) => {
        socket = null;
        if (cancelled) return;
        // Repeated policy closes mean access was refused; stop retrying sooner.
        if (event.code === POLICY_VIOLATION && attempts >= 2) {
          setConnection('offline');
          return;
        }
        scheduleReconnect();
      };

      socket.onerror = () => {
        // onclose always follows and handles reconnecting.
      };
    }

    attempts = 0;
    connect();

    // Reconnect promptly when the browser comes back online.
    const handleOnline = () => {
      if (!socket && !cancelled) {
        window.clearTimeout(retryTimer);
        attempts = 0;
        connect();
      }
    };
    window.addEventListener('online', handleOnline);

    return () => {
      cancelled = true;
      window.clearTimeout(retryTimer);
      window.removeEventListener('online', handleOnline);
      if (socket) {
        socket.onclose = null;
        socket.close();
      }
    };
  }, [ticketId, enabled, reconnectToken, addMessages]);

  // ---------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------

  /**
   * Sends a message over HTTP (as before). Customers send `{ content }`
   * only; staff also send `is_internal`. The response is added straight
   * away; the WebSocket copy of the same message is ignored by id.
   */
  const sendMessage = useCallback(
    async (content, { isInternal = false } = {}) => {
      const payload = audienceRef.current === 'CUSTOMER' ? { content } : { content, is_internal: isInternal };
      const created = await sendTicketMessage(ticketId, payload);
      addMessages([created]);
      return created;
    },
    [ticketId, addMessages]
  );

  const reconnect = useCallback(() => setReconnectToken((current) => current + 1), []);
  const reload = useCallback(() => setLoadVersion((current) => current + 1), []);

  return { messages, loading, error, connection, sendMessage, reconnect, reload };
}
