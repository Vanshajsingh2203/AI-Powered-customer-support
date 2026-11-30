
import { Navigate, useLocation } from 'react-router-dom';
import PageLoader from '../components/ui/PageLoader';
import { useAuth } from '../context/AuthContext';

function ProtectedRoute({ allowedRoles, children }) {
  const { user, isAuthenticated, loading } = useAuth();
  const location = useLocation();

  // Wait until the authentication session is restored.
  if (loading) {
    return <PageLoader fullScreen label="Checking your session…" />;
  }

  // Redirect logged-out users to the login page.
  if (!isAuthenticated) {
    return (
      <Navigate
        to="/login"
        state={{ from: location }}
        replace
      />
    );
  }

  // Check whether the user's role is allowed.
  if (allowedRoles && !allowedRoles.includes(user?.role)) {
    return <Navigate to="/unauthorized" replace />;
  }

  // The user is authenticated and has the required role.
  return children;
}

export default ProtectedRoute;
