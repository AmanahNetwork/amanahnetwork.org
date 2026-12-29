import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

/** @param {{ children: import('react').ReactNode }} props */
export const GovernanceGuard = ({ children }) => {
  const { gatePassed, isCheckingSession } = useAuth();

  if (isCheckingSession) {
    return (
      <div className="flex items-center justify-center min-h-screen font-mono text-xs uppercase tracking-widest text-gray-500">
        Verifying session...
      </div>
    );
  }

  // Must enter through the secret gate route in this tab session (never direct URL jump)
  if (!gatePassed) {
    return <Navigate to="/" replace />;
  }
  return children;
};
