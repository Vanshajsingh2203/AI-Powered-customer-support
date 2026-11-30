import TicketWorkspace from '../features/workspace/TicketWorkspace';

// Agent view of a ticket: the shared workspace with agent permissions.
// The backend only returns tickets assigned to this agent.
function AgentTicketDetailsPage() {
  return <TicketWorkspace role="AGENT" />;
}

export default AgentTicketDetailsPage;
