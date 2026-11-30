// Ticket vocabulary shared by every role.
// Values must match the backend exactly (see backend ticket_service.py).

export const TICKET_STATUSES = [
  'OPEN',
  'IN_PROGRESS',
  'WAITING_ON_CUSTOMER',
  'RESOLVED',
  'CLOSED',
];

export const STATUS_META = {
  OPEN: {
    label: 'Open',
    color: 'var(--status-open)',
    customerTitle: 'Request received',
    customerText: 'Your request is in our queue. A support agent will pick it up shortly.',
  },
  IN_PROGRESS: {
    label: 'In progress',
    color: 'var(--status-in-progress)',
    customerTitle: 'We’re working on it',
    customerText: 'A support agent is actively looking into your request.',
  },
  WAITING_ON_CUSTOMER: {
    label: 'Waiting on customer',
    shortLabel: 'Waiting',
    color: 'var(--status-waiting)',
    customerTitle: 'We need your reply',
    customerText: 'Our team is waiting for more information from you. Reply below to keep things moving.',
  },
  RESOLVED: {
    label: 'Resolved',
    color: 'var(--status-resolved)',
    customerTitle: 'Resolved',
    customerText: 'We believe this is fixed. If something is still wrong, reply below and we’ll take another look.',
  },
  CLOSED: {
    label: 'Closed',
    color: 'var(--status-closed)',
    customerTitle: 'Closed',
    customerText: 'This request has been closed.',
  },
};

// Status changes the backend accepts (mirrors update_ticket_by_agent).
// The backend still validates every change; this only limits the choices shown.
export const ALLOWED_STATUS_TRANSITIONS = {
  OPEN: ['IN_PROGRESS'],
  IN_PROGRESS: ['WAITING_ON_CUSTOMER', 'RESOLVED'],
  WAITING_ON_CUSTOMER: ['IN_PROGRESS'],
  RESOLVED: ['IN_PROGRESS', 'CLOSED'],
  CLOSED: [],
};

export const TICKET_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];

export const PRIORITY_META = {
  LOW: { label: 'Low', level: 1, color: 'var(--priority-low)' },
  MEDIUM: { label: 'Medium', level: 2, color: 'var(--priority-medium)' },
  HIGH: { label: 'High', level: 3, color: 'var(--priority-high)' },
  URGENT: { label: 'Urgent', level: 4, color: 'var(--priority-urgent)' },
};

export const ROLE_LABELS = {
  CUSTOMER: 'Customer',
  AGENT: 'Agent',
  ADMIN: 'Admin',
};

export const HOME_PATHS = {
  CUSTOMER: '/customer/dashboard',
  AGENT: '/agent/dashboard',
  ADMIN: '/admin/dashboard',
};

// Where a ticket opens for each role.
export function getTicketPath(role, ticketId) {
  if (role === 'CUSTOMER') return `/customer/tickets/${ticketId}`;
  if (role === 'AGENT') return `/agent/tickets/${ticketId}`;
  if (role === 'ADMIN') return `/admin/tickets/${ticketId}`;
  return '/';
}

export function getStatusLabel(status) {
  return STATUS_META[status]?.label || status || '';
}

export function getPriorityLabel(priority) {
  return PRIORITY_META[priority]?.label || priority || '';
}
