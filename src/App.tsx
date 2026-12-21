import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import NotFound from './pages/NotFound';
import Layout from './components/Layout';
import Signin from './pages/Signin';
import Signup from './pages/Signup';
import AuthCallback from './pages/AuthCallback';
import DatasourceCallback from './pages/DatasourceCallback';
import AzureDatasourceCallback from './pages/AzureDatasourceCallback';
import PowerBICallback from './pages/PowerBICallback';
import ErrorBoundary from './components/ErrorBoundary';
import GlobalTooltip from './components/GlobalTooltip';
import { ExportToasts } from './components/ExportToasts';

const Tenants = lazy(() => import('./pages/Tenants'));
const Overview = lazy(() => import('./pages/Overview'));
const Protection = lazy(() => import('./pages/Protection'));
const Recovery = lazy(() => import('./pages/Recovery'));
const Activity = lazy(() => import('./pages/Activity'));
const Settings = lazy(() => import('./pages/Settings'));
const SettingsStoragePage = lazy(() => import('./pages/SettingsStorage'));
const GlobalSearch = lazy(() => import('./pages/GlobalSearch'));
const Configuration = lazy(() => import('./pages/Configuration'));
const Health = lazy(() => import('./pages/Health'));
const Docs = lazy(() => import('./pages/Docs'));

function PageBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return (
    <ErrorBoundary key={pathname}>
      <Suspense fallback={<div className="loading-container" role="status">Loading page…</div>}>
        {children}
      </Suspense>
    </ErrorBoundary>
  );
}

// The access token lives in an HttpOnly cookie that JS can't read (so XSS
// can't exfiltrate it). Use the non-credential `user` breadcrumb as a UX
// hint — actual auth is enforced by the backend on every request, and a
// stale breadcrumb just yields 401s that the API caller can react to.
const isAuthenticated = () => {
  return !!localStorage.getItem('user');
};

function AutoRedirect() {
  if (isAuthenticated()) {
    return <Navigate to="/tenants" replace />;
  }
  return <Navigate to="/signin" replace />;
}

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  if (!isAuthenticated()) {
    return <Navigate to="/signin" replace />;
  }
  return <PageBoundary>{children}</PageBoundary>;
}

export default function App() {
  // Global listener for the stale-tenant signal emitted by API callers
  // when the backend 404s on a cached tenant id (common after a DB
  // reset changed the tenant UUID). Route the user back to /tenants
  // so they re-select a live tenant — no hard reload, no lost session.
  useEffect(() => {
    const onStale = () => {
      try {
        // Only redirect if user is authenticated — otherwise the
        // normal /signin flow handles it.
        if (localStorage.getItem('user')) {
          window.location.assign('/tenants');
        }
      } catch {
        /* ignore */
      }
    };
    window.addEventListener('tm:tenant-stale', onStale);
    return () => window.removeEventListener('tm:tenant-stale', onStale);
  }, []);

  return (
    <BrowserRouter>
      <GlobalTooltip />
      <ExportToasts />
      <Routes>
        <Route path="/" element={<AutoRedirect />} />
        <Route path="/signin" element={<Signin />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="/auth/callback" element={<AuthCallback />} />
        <Route path="/datasource-callback" element={<DatasourceCallback />} />
        <Route path="/azure-datasource-callback" element={<AzureDatasourceCallback />} />
        <Route path="/power-bi-callback" element={<PowerBICallback />} />
        {/* Docs is public — reachable from the signin page and from the
         * in-app footer link. It has its own sidebar/chrome and does not
         * depend on auth state. */}
        <Route path="/docs" element={<PageBoundary><Docs /></PageBoundary>} />

        {/* Protected routes with layout */}
        <Route path="/" element={<Layout />}>
          <Route
            path="/tenants"
            element={
              <ProtectedRoute>
                <Tenants />
              </ProtectedRoute>
            }
          />
          <Route
            path="/tenants/:tenantId/:serviceType/overview"
            element={
              <ProtectedRoute>
                <Overview />
              </ProtectedRoute>
            }
          />
          <Route
            path="/tenants/:tenantId/:serviceType/protection"
            element={
              <ProtectedRoute>
                <Protection />
              </ProtectedRoute>
            }
          />
          <Route
            path="/tenants/:tenantId/:serviceType/protection/recovery"
            element={
              <ProtectedRoute>
                <Recovery />
              </ProtectedRoute>
            }
          />
          <Route
            path="/tenants/:tenantId/:serviceType/protection/settings"
            element={
              <ProtectedRoute>
                <Settings />
              </ProtectedRoute>
            }
          />
          <Route
            path="/tenants/:tenantId/:serviceType/global-search"
            element={
              <ProtectedRoute>
                <GlobalSearch />
              </ProtectedRoute>
            }
          />
          <Route
            path="/activity"
            element={
              <ProtectedRoute>
                <Activity />
              </ProtectedRoute>
            }
          />
          <Route
            path="/settings"
            element={
              <ProtectedRoute>
                <Settings />
              </ProtectedRoute>
            }
          />
          <Route
            path="/settings/storage"
            element={
              <ProtectedRoute>
                <ErrorBoundary label="Storage">
                  <SettingsStoragePage />
                </ErrorBoundary>
              </ProtectedRoute>
            }
          />
          <Route
            path="/configuration"
            element={
              <ProtectedRoute>
                <Configuration />
              </ProtectedRoute>
            }
          />
          <Route
            path="/health"
            element={
              <ProtectedRoute>
                <ErrorBoundary label="Health">
                  <Health />
                </ErrorBoundary>
              </ProtectedRoute>
            }
          />
          {/* Catch-all. Without this, an unknown path rendered a blank white
              document with only a console warning — no shell, no way back
              (BUG-007). Must stay LAST: react-router picks the best match,
              but keeping it last makes the intent obvious. */}
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
