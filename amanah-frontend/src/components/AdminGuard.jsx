import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

const AdminGuard = ({ children }) => {
  const { vaultUnlocked, isAuthenticated, isCheckingSession } = useAuth();

  if (isCheckingSession) {
    return (
      <div className="flex items-center justify-center min-h-screen font-mono text-xs uppercase tracking-widest text-gray-500">
        Verifying session...
      </div>
    );
  }

  if (!vaultUnlocked && !isAuthenticated) return <Navigate to="/" replace />;
  if (!isAuthenticated) return <Navigate to="/admin-login" replace />;

  return children;
};

export default AdminGuard;
