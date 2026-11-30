import { useAuth } from '../context/AuthContext';
import CustomerLayout from './CustomerLayout';
import WorkspaceLayout from './WorkspaceLayout';

// Picks the right shell for pages shared by every role (e.g. notifications).
function RoleLayout() {
  const { user } = useAuth();

  if (user?.role === 'CUSTOMER') return <CustomerLayout />;
  return <WorkspaceLayout role={user?.role} />;
}

export default RoleLayout;
