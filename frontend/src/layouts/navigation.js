import {
  AlertOctagon,
  Bell,
  BookOpenText,
  CheckCircle2,
  CircleDot,
  Clock3,
  Headset,
  Inbox,
  Library,
  LayoutDashboard,
  Loader,
  Tags,
  Ticket,
  Users,
} from 'lucide-react';

/**
 * Sidebar navigation for staff roles.
 * Items may include a query (`search`) to open a filtered view; `match`
 * decides when an item is highlighted.
 */

const hasNoViewFilter = (search) => {
  const params = new URLSearchParams(search);
  return !params.get('status') && !params.get('priority');
};

const matchesQuery = (search, expected) => {
  const params = new URLSearchParams(search);
  return Object.entries(expected).every(([key, value]) => params.get(key) === value);
};

export const STAFF_NAVIGATION = {
  AGENT: [
    {
      label: 'Workspace',
      items: [
        {
          key: 'inbox',
          label: 'Inbox',
          icon: Inbox,
          to: '/agent/dashboard',
          match: ({ pathname, search }) =>
            (pathname === '/agent/dashboard' && hasNoViewFilter(search)) || pathname.startsWith('/agent/tickets/'),
        },
        { key: 'assistant', label: 'Knowledge assistant', icon: BookOpenText, to: '/assistant' },
      ],
    },
    {
      label: 'Views',
      items: [
        { key: 'open', label: 'Open', icon: CircleDot, to: '/agent/dashboard?status=OPEN', query: { status: 'OPEN' } },
        { key: 'progress', label: 'In progress', icon: Loader, to: '/agent/dashboard?status=IN_PROGRESS', query: { status: 'IN_PROGRESS' } },
        { key: 'waiting', label: 'Waiting on customer', icon: Clock3, to: '/agent/dashboard?status=WAITING_ON_CUSTOMER', query: { status: 'WAITING_ON_CUSTOMER' } },
        { key: 'resolved', label: 'Resolved', icon: CheckCircle2, to: '/agent/dashboard?status=RESOLVED', query: { status: 'RESOLVED' } },
      ].map((item) => ({
        ...item,
        match: ({ pathname, search }) => pathname === '/agent/dashboard' && matchesQuery(search, item.query),
      })),
    },
    {
      label: 'Updates',
      items: [{ key: 'notifications', label: 'Notifications', icon: Bell, to: '/notifications', badge: 'notifications' }],
    },
  ],
  ADMIN: [
    {
      label: 'Overview',
      items: [{ key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, to: '/admin/dashboard' }],
    },
    {
      label: 'Support',
      items: [
        {
          key: 'tickets',
          label: 'All tickets',
          icon: Ticket,
          to: '/admin/tickets',
          match: ({ pathname, search }) =>
            (pathname === '/admin/tickets' && hasNoViewFilter(search)) || pathname.startsWith('/admin/tickets/'),
        },
        {
          key: 'open',
          label: 'Open',
          icon: CircleDot,
          to: '/admin/tickets?status=OPEN',
          match: ({ pathname, search }) => pathname === '/admin/tickets' && matchesQuery(search, { status: 'OPEN' }),
        },
        {
          key: 'urgent',
          label: 'Urgent',
          icon: AlertOctagon,
          to: '/admin/tickets?priority=URGENT',
          match: ({ pathname, search }) => pathname === '/admin/tickets' && matchesQuery(search, { priority: 'URGENT' }),
        },
        { key: 'assistant', label: 'Knowledge assistant', icon: BookOpenText, to: '/assistant' },
      ],
    },
    {
      label: 'People',
      items: [
        { key: 'agents', label: 'Agents', icon: Headset, to: '/admin/agents' },
        { key: 'customers', label: 'Customers', icon: Users, to: '/admin/customers' },
      ],
    },
    {
      label: 'Settings',
      items: [
        { key: 'categories', label: 'Categories', icon: Tags, to: '/admin/categories' },
        { key: 'knowledge', label: 'Knowledge base', icon: Library, to: '/admin/knowledge' },
        { key: 'notifications', label: 'Notifications', icon: Bell, to: '/notifications', badge: 'notifications' },
      ],
    },
  ],
};

// Page names shown in the workspace top bar.
export function getWorkspaceCrumbs(pathname, role) {
  const inboxPath = role === 'ADMIN' ? '/admin/tickets' : '/agent/dashboard';
  const inboxLabel = role === 'ADMIN' ? 'Tickets' : 'Inbox';

  if (/^\/(agent|admin)\/tickets\/[^/]+$/.test(pathname)) {
    return [{ label: inboxLabel, to: inboxPath }, { label: 'Ticket' }];
  }

  const names = {
    '/agent/dashboard': 'Inbox',
    '/admin/dashboard': 'Dashboard',
    '/admin/tickets': 'Tickets',
    '/admin/agents': 'Agents',
    '/admin/customers': 'Customers',
    '/admin/categories': 'Categories',
    '/admin/knowledge': 'Knowledge base',
    '/notifications': 'Notifications',
    '/assistant': 'Knowledge assistant',
  };

  return [{ label: names[pathname] || 'Workspace' }];
}

// Where the top-bar search sends staff.
export function getStaffSearchPath(role, query) {
  const base = role === 'ADMIN' ? '/admin/tickets' : '/agent/dashboard';
  return query ? `${base}?search=${encodeURIComponent(query)}` : base;
}
