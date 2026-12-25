import { useCallback, useEffect, useRef, useState } from 'react';

import { resolveTicketWithKnowledgeBase } from '../../api/aiResolution';
import { getTicketSuggestedReply, getTicketSummary } from '../../api/tickets';

const IDLE = { data: null, loading: false, error: null, generatedAt: null };

/**
 * State for the three AI Copilot actions on a ticket: summary, suggested
 * reply, and the knowledge-base resolution workflow. Nothing here ever sends a message:
 * a suggested reply only becomes a message if the agent inserts it into
 * the composer and presses Send.
 */
export function useAIAssist(ticketId) {
  const [summary, setSummary] = useState(IDLE);
  const [reply, setReply] = useState(IDLE);
  const [resolution, setResolution] = useState(IDLE);
  const [lastTicketId, setLastTicketId] = useState(ticketId);
  const currentTicketRef = useRef(ticketId);

  useEffect(() => {
    currentTicketRef.current = ticketId;
  }, [ticketId]);

  // Opening another ticket clears results that belong to the previous one.
  if (ticketId !== lastTicketId) {
    setLastTicketId(ticketId);
    setSummary(IDLE);
    setReply(IDLE);
    setResolution(IDLE);
  }

  const run = async (request, setState) => {
    setState((current) => ({ ...current, loading: true, error: null }));
    const requestedFor = ticketId;
    try {
      const data = await request(requestedFor);
      // Ignore results that arrive after the agent switched to another ticket.
      if (currentTicketRef.current !== requestedFor) return null;
      setState({ data, loading: false, error: null, generatedAt: new Date().toISOString() });
      return data;
    } catch (error) {
      if (currentTicketRef.current !== requestedFor) return null;
      setState((current) => ({ ...current, loading: false, error }));
      return null;
    }
  };

  const generateSummary = useCallback(() => run(getTicketSummary, setSummary), [ticketId]); // eslint-disable-line react-hooks/exhaustive-deps
  const generateReply = useCallback(() => run(getTicketSuggestedReply, setReply), [ticketId]); // eslint-disable-line react-hooks/exhaustive-deps

  const generateResolution = useCallback(() => run(resolveTicketWithKnowledgeBase, setResolution), [ticketId]); // eslint-disable-line react-hooks/exhaustive-deps

  return { summary, reply, resolution, generateSummary, generateReply, generateResolution };
}
