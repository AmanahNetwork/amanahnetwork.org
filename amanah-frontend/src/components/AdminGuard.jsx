import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

/** @param {{ children: import('react').ReactNode }} props */
const AdminGuard = ({ children }) => {
  const { gatePassed, isAuthenticated, isCheckingSession } = useAuth();

  if (isCheckingSession) {
    return (
      <div className="flex items-center justify-center min-h-screen font-mono text-xs uppercase tracking-widest text-gray-500">
        Verifying session...
      </div>
    );
  }

  if (!gatePassed) return <Navigate to="/" replace />;
  if (!isAuthenticated) return <Navigate to="/admin-login" replace />;

  return children;
};

export default AdminGuard;
