import TicketWorkspace from '../features/workspace/TicketWorkspace';

// Admin view of a ticket: the shared workspace, plus assignment controls
// and the same live updates agents get.
function AdminTicketDetailsPage() {
  return <TicketWorkspace role="ADMIN" />;
}

export default AdminTicketDetailsPage;
