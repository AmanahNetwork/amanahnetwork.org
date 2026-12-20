import { lazy, Suspense, useEffect, useState } from 'react';
import { BrowserRouter as Router, Routes, Route, useLocation } from 'react-router-dom';
import Navbar from './components/Navbar';
import { GovernanceGuard } from './components/GovernanceGaurd';
import AdminGuard from './components/AdminGuard';
import CookieConsent from './components/CookieConsent';
// Features
import PrivacyPolicy from './features/public/PrivacyPolicy';
import Donate from './features/public/Donate';
import PaymentSuccess from './features/public/PaymentSuccess';
import RequestAid from './features/public/RequestAid';
import Timeline from './features/public/Timeline';
import Home from './features/public/Home';
import Council from './features/public/Council';
import Associates from './features/public/Associates';
import Terms from './features/public/Terms';
import Contact from './features/public/Contact';
import Vision from './features/public/Vision';
import EnrollAgent from './features/admin/EnrollAgent';
import TransferAid from '../src/components/TransferAid';
import AccessPortal from './features/public/AccessPortal';
import AdminEntryPortal from './features/admin/AdminEntryPortal';
import NotFound from './features/public/NotFound';

const Dashboard = lazy(() => import('./features/admin/Dashboard'));

// Helper to enforce security session reset on explicit Home page navigation
function SecurityManager({ onAuthReset }) {
  const location = useLocation();

  useEffect(() => {
    // Clear secret session state whenever user explicitly navigates to Home page
    if (location.pathname === '/') {
      sessionStorage.removeItem('transferGovAuth');
      sessionStorage.removeItem('govAuth');
      sessionStorage.removeItem('agentUserAuth');
      sessionStorage.removeItem('userAuth');
      sessionStorage.removeItem('dashboardAuth');
      localStorage.removeItem('governanceKey');
      onAuthReset?.();
    }
  }, [location.pathname, onAuthReset]);

  return null;
}

function AppShell() {
  const [authUser, setAuthUser] = useState(() => {
    try {
      const saved = localStorage.getItem('amanah_user');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [vaultUnlocked, setVaultUnlocked] = useState(
    () => sessionStorage.getItem('vaultUnlocked') === 'true'
  );

  const handleAuthReset = () => {
    setAuthUser(null);
    setVaultUnlocked(false);
    sessionStorage.removeItem('vaultUnlocked');
    localStorage.removeItem('amanah_user');
  };

  const isAuthenticated =
    Boolean(authUser) ||
    vaultUnlocked ||
    Boolean(sessionStorage.getItem('agentUserAuth')) ||
    Boolean(sessionStorage.getItem('userAuth')) ||
    Boolean(sessionStorage.getItem('dashboardAuth'));

  return (
    <>
      <SecurityManager onAuthReset={handleAuthReset} />
      <Navbar
        isAuthenticated={isAuthenticated}
        onAuthReset={handleAuthReset}
        authUser={authUser}
        vaultUnlocked={vaultUnlocked}
        setAuthUser={setAuthUser}
        setVaultUnlocked={setVaultUnlocked}
      />
      <Routes>
        <Route path="/" element={<Home />} />

        {/* Secret Gate Route for Aid Transfer & Agent Flow */}
        <Route path={import.meta.env.VITE_SECRET_TRANSFER_PATH} element={<AccessPortal />} />

        {/* Protected Agent Routes (Require prior entry of VITE_SECRET_TRANSFER_PATH and Key) */}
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
              <TransferAid onAuthReset={handleAuthReset} />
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

        {/* Secret Gate Route for Governance Dashboard */}
        <Route
          path={import.meta.env.VITE_VISION_PATH}
          element={
            <Suspense fallback={<div>Loading...</div>}>
              <Dashboard />
            </Suspense>
          }
        />
        <Route
          path={import.meta.env.VITE_VISION_PATH}
          element={
            <Suspense fallback={<div>Loading...</div>}>
              <Dashboard />
            </Suspense>
          }
        />
        <Route
          path="/dashboard"
          element={
            <Suspense fallback={<div>Loading...</div>}>
              <Dashboard />
            </Suspense>
          }
        />

        {/* Custom Formal 404 Page */}
        <Route path="*" element={<NotFound />} />
      </Routes>
      <CookieConsent />
    </>
  );
}

function App() {
  return (
    <Router>
      <AppShell />
    </Router>
  );
}

export default App;