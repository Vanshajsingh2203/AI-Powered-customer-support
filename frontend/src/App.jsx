import { lazy, Suspense } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';

import PageLoader from './components/ui/PageLoader';
import AuthLayout from './layouts/AuthLayout';
import CustomerLayout from './layouts/CustomerLayout';
import RoleLayout from './layouts/RoleLayout';
import WorkspaceLayout from './layouts/WorkspaceLayout';
import HomePage from './pages/HomePage';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import { NotFoundPage, UnauthorizedPage } from './pages/StatusPages';
import ProtectedRoute from './routes/ProtectedRoute';

// Role-specific pages are loaded on demand, so customers never download
// the admin dashboard (and vice versa) and the first load stays small.
const CustomerDashboard = lazy(() => import('./pages/CustomerDashboard'));
const CustomerTicketsPage = lazy(() => import('./pages/CustomerTicketsPage'));
const CreateTicketPage = lazy(() => import('./pages/CreateTicketPage'));
const TicketDetailsPage = lazy(() => import('./pages/TicketDetailsPage'));
const AgentDashboard = lazy(() => import('./pages/AgentDashboard'));
const AgentTicketDetailsPage = lazy(() => import('./pages/AgentTicketDetailsPage'));
const AdminDashboard = lazy(() => import('./pages/AdminDashboard'));
const AdminTicketManagementPage = lazy(() => import('./pages/AdminTicketManagementPage'));
const AdminTicketDetailsPage = lazy(() => import('./pages/AdminTicketDetailsPage'));
const AgentManagementPage = lazy(() => import('./pages/AgentManagementPage'));
const CustomerManagementPage = lazy(() => import('./pages/CustomerManagementPage'));
const CategoryManagementPage = lazy(() => import('./pages/CategoryManagementPage'));
const KnowledgeBaseAdminPage = lazy(() => import('./pages/KnowledgeBaseAdminPage'));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage'));
const KnowledgeAssistantPage = lazy(() => import('./pages/KnowledgeAssistantPage'));

// Component gallery for design review. `import.meta.env.DEV` is false in
// production builds, so this import (and its route) is removed entirely.
const UiGallery = import.meta.env.DEV ? lazy(() => import('./dev/UiGallery')) : null;

// Shows a loader while a lazily loaded page downloads.
function Lazy({ page: Page }) {
  return (
    <Suspense fallback={<PageLoader />}>
      <Page />
    </Suspense>
  );
}

/**
 * Application routes. Every existing URL is unchanged; pages are grouped
 * under role-specific layouts, and each layout sits inside ProtectedRoute
 * so authentication and role checks work exactly as before.
 */
function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<HomePage />} />

        {/* Sign in / registration */}
        <Route element={<AuthLayout />}>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
        </Route>

        {/* Customer help portal (top navigation) */}
        <Route
          element={
            <ProtectedRoute allowedRoles={['CUSTOMER']}>
              <CustomerLayout />
            </ProtectedRoute>
          }
        >
          <Route path="/customer/dashboard" element={<Lazy page={CustomerDashboard} />} />
          <Route path="/customer/tickets" element={<Lazy page={CustomerTicketsPage} />} />
          <Route path="/customer/tickets/create" element={<Lazy page={CreateTicketPage} />} />
          <Route path="/customer/tickets/:ticketId" element={<Lazy page={TicketDetailsPage} />} />
        </Route>

        {/* Agent workspace (sidebar) */}
        <Route
          element={
            <ProtectedRoute allowedRoles={['AGENT']}>
              <WorkspaceLayout role="AGENT" />
            </ProtectedRoute>
          }
        >
          <Route path="/agent/dashboard" element={<Lazy page={AgentDashboard} />} />
          <Route path="/agent/tickets/:ticketId" element={<Lazy page={AgentTicketDetailsPage} />} />
        </Route>

        {/* Admin workspace (sidebar) */}
        <Route
          element={
            <ProtectedRoute allowedRoles={['ADMIN']}>
              <WorkspaceLayout role="ADMIN" />
            </ProtectedRoute>
          }
        >
          <Route path="/admin/dashboard" element={<Lazy page={AdminDashboard} />} />
          <Route path="/admin/agents" element={<Lazy page={AgentManagementPage} />} />
          <Route path="/admin/customers" element={<Lazy page={CustomerManagementPage} />} />
          <Route path="/admin/categories" element={<Lazy page={CategoryManagementPage} />} />
          <Route path="/admin/knowledge" element={<Lazy page={KnowledgeBaseAdminPage} />} />
          <Route path="/admin/tickets" element={<Lazy page={AdminTicketManagementPage} />} />
          <Route path="/admin/tickets/:ticketId" element={<Lazy page={AdminTicketDetailsPage} />} />
        </Route>

        {/* Shared by every signed-in role, inside that role's layout */}
        <Route
          element={
            <ProtectedRoute>
              <RoleLayout />
            </ProtectedRoute>
          }
        >
          <Route path="/notifications" element={<Lazy page={NotificationsPage} />} />
          <Route path="/assistant" element={<Lazy page={KnowledgeAssistantPage} />} />
        </Route>

        {UiGallery && (
          <Route
            path="/__ui"
            element={
              <Suspense fallback={<PageLoader fullScreen />}>
                <UiGallery />
              </Suspense>
            }
          />
        )}

        {/* Access denied */}
        <Route path="/unauthorized" element={<UnauthorizedPage />} />

        {/* Unknown routes */}
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
