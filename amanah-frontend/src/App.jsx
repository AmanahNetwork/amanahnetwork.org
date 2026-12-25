import { lazy, Suspense, useEffect, useRef } from 'react';
import { BrowserRouter as Router, Routes, Route, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import Navbar from './components/Navbar';
import { GovernanceGuard } from './components/GovernanceGaurd';
import AdminGuard from './components/AdminGuard';
import CookieConsent from './components/CookieConsent';
import ErrorBoundary from './components/ErrorBoundary';
import { AuthProvider, useAuth } from './context/AuthContext';

// Route-level code splitting for every page
const Home = lazy(() => import('./features/public/Home'));
const PrivacyPolicy = lazy(() => import('./features/public/PrivacyPolicy'));
const Donate = lazy(() => import('./features/public/Donate'));
const PaymentSuccess = lazy(() => import('./features/public/PaymentSuccess'));
const RequestAid = lazy(() => import('./features/public/RequestAid'));
const Timeline = lazy(() => import('./features/public/Timeline'));
const Council = lazy(() => import('./features/public/Council'));
const Associates = lazy(() => import('./features/public/Associates'));
const Terms = lazy(() => import('./features/public/Terms'));
const Contact = lazy(() => import('./features/public/Contact'));
const Vision = lazy(() => import('./features/public/Vision'));
const AccessPortal = lazy(() => import('./features/public/AccessPortal'));
const NotFound = lazy(() => import('./features/public/NotFound'));
const AdminEntryPortal = lazy(() => import('./features/admin/AdminEntryPortal'));
const EnrollAgent = lazy(() => import('./features/admin/EnrollAgent'));
const TransferAid = lazy(() => import('./components/TransferAid'));
const Dashboard = lazy(() => import('./features/admin/Dashboard'));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30 * 1000,
      retry: 1,
      refetchOnWindowFocus: false
    }
  }
});

function PageLoader() {
  return (
    <div className="flex items-center justify-center min-h-[60vh] font-mono text-xs uppercase tracking-widest text-gray-500">
      Loading...
    </div>
  );
}

const PROTECTED_ROUTE_PATHS = new Set(
  [
    import.meta.env.VITE_SECRET_TRANSFER_PATH,
    import.meta.env.VITE_VISION_PATH,
    '/admin-login',
    '/enrollment',
    '/transferaid'
  ].filter(Boolean)
);

// Immediately revoke server session cookies & clear cached data whenever leaving protected routes
function SecurityManager() {
  const location = useLocation();
  const queryClient = useQueryClient();
  const { endSession, isAuthenticated, vaultUnlocked, gatePassed } = useAuth();
  const prevPathRef = useRef(location.pathname);

  useEffect(() => {
    const prevPath = prevPathRef.current;
    const currentPath = location.pathname;
    prevPathRef.current = currentPath;

    const leftProtectedRoute =
      PROTECTED_ROUTE_PATHS.has(prevPath) && !PROTECTED_ROUTE_PATHS.has(currentPath);
    const landedOnPublicWithSession =
      !PROTECTED_ROUTE_PATHS.has(currentPath) &&
      (currentPath === '/' || isAuthenticated || vaultUnlocked || gatePassed);

    if (leftProtectedRoute || landedOnPublicWithSession) {
      queryClient.clear();
      endSession();
    }
  }, [location.pathname, endSession, queryClient, isAuthenticated, vaultUnlocked, gatePassed]);

  return null;
}

function AppShell() {
  const { resetAuth } = useAuth();

  return (
    <>
      <SecurityManager />
      <Navbar />
      <ErrorBoundary>
        <Suspense fallback={<PageLoader />}>
          <Routes>
            <Route path="/" element={<Home />} />

            {/* Secret Gate Route for Aid Transfer & Agent Flow */}
            <Route path={import.meta.env.VITE_SECRET_TRANSFER_PATH} element={<AccessPortal />} />

            {/* Protected Agent Routes */}
            <Route
              path="/admin-login"
              element={
                <GovernanceGuard>
                  <AdminEntryPortal />
                </GovernanceGuard>
              }
            />

            <Route
              path="/enrollment"
              element={
                <GovernanceGuard>
                  <EnrollAgent />
                </GovernanceGuard>
              }
            />

            <Route
              path="/transferaid"
              element={
                <AdminGuard>
                  <TransferAid onAuthReset={resetAuth} />
                </AdminGuard>
              }
            />

            {/* Public Routes */}
            <Route path="/privacy" element={<PrivacyPolicy />} />
            <Route path="/donate" element={<Donate />} />
            <Route path="/payment-success" element={<PaymentSuccess />} />
            <Route path="/request-aid" element={<RequestAid />} />
            <Route path="/timeline" element={<Timeline />} />
            <Route path="/council" element={<Council />} />
            <Route path="/associates" element={<Associates />} />
            <Route path="/terms" element={<Terms />} />
            <Route path="/contact" element={<Contact />} />
            <Route path="/vision" element={<Vision />} />

            {/* Governance Dashboard (secret route only) */}
            <Route path={import.meta.env.VITE_VISION_PATH} element={<Dashboard />} />

            {/* Custom Formal 404 Page */}
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
      </ErrorBoundary>
      <CookieConsent />
    </>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <Router>
            <AppShell />
          </Router>
        </AuthProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}

export default App;
