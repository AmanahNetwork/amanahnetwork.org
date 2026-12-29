import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import Navbar from './components/Navbar';
import { GovernanceGuard } from './components/GovernanceGuard';
import AdminGuard from './components/AdminGuard';
import CookieConsent from './components/CookieConsent';
import ErrorBoundary from './components/ErrorBoundary';
import SeoHead from './components/SeoHead';
import { AuthProvider, useAuth } from './context/AuthContext';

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
  defaultOptions: { queries: { staleTime: 30 * 1000, retry: 1, refetchOnWindowFocus: false } }
});

/** @param {import('react').ReactNode} element */
const withBoundary = (element) => <ErrorBoundary>{element}</ErrorBoundary>;

function PageLoader() {
  return (
    <div className="flex items-center justify-center min-h-[60vh] font-mono text-xs uppercase tracking-widest text-gray-700">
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

function SecurityManager() {
  const location = useLocation();
  const qc = useQueryClient();
  const { endSession, isAuthenticated, vaultUnlocked, gatePassed } = useAuth();

  useEffect(() => {
    if (
      !PROTECTED_ROUTE_PATHS.has(location.pathname) &&
      (isAuthenticated || vaultUnlocked || gatePassed)
    ) {
      qc.clear();
      endSession();
    }
  }, [location.pathname, endSession, qc, isAuthenticated, vaultUnlocked, gatePassed]);

  return null;
}

function AppShell() {
  const { resetAuth } = useAuth();
  return (
    <>
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>
      <SeoHead />
      <SecurityManager />
      <Navbar />
      <main id="main-content" tabIndex={-1}>
        <Suspense fallback={<PageLoader />}>
          <Routes>
            <Route path="/" element={withBoundary(<Home />)} />
            <Route
              path={import.meta.env.VITE_SECRET_TRANSFER_PATH}
              element={withBoundary(<AccessPortal />)}
            />
            <Route
              path="/admin-login"
              element={withBoundary(
                <GovernanceGuard>
                  <AdminEntryPortal />
                </GovernanceGuard>
              )}
            />
            <Route
              path="/enrollment"
              element={withBoundary(
                <GovernanceGuard>
                  <EnrollAgent />
                </GovernanceGuard>
              )}
            />
            <Route
              path="/transferaid"
              element={withBoundary(
                <AdminGuard>
                  <TransferAid onAuthReset={resetAuth} />
                </AdminGuard>
              )}
            />
            <Route path="/privacy" element={withBoundary(<PrivacyPolicy />)} />
            <Route path="/donate" element={withBoundary(<Donate />)} />
            <Route path="/payment-success" element={withBoundary(<PaymentSuccess />)} />
            <Route path="/request-aid" element={withBoundary(<RequestAid />)} />
            <Route path="/timeline" element={withBoundary(<Timeline />)} />
            <Route path="/council" element={withBoundary(<Council />)} />
            <Route path="/associates" element={withBoundary(<Associates />)} />
            <Route path="/terms" element={withBoundary(<Terms />)} />
            <Route path="/contact" element={withBoundary(<Contact />)} />
            <Route path="/vision" element={withBoundary(<Vision />)} />
            <Route path={import.meta.env.VITE_VISION_PATH} element={withBoundary(<Dashboard />)} />
            <Route path="*" element={withBoundary(<NotFound />)} />
          </Routes>
        </Suspense>
      </main>
      <CookieConsent />
    </>
  );
}

export default function App() {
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
