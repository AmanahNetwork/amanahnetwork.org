import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../api';
import logo from '../../amanahlogo.webp';
import orgConfig from '../../config/orgConfig';
import { useAuth } from '../../context/AuthContext';
import ForgotPasswordPanel, { PasswordInput } from './ForgotPasswordPanel';

export default function AdminEntryPortal() {
  const navigate = useNavigate();
  const { markLoggedIn } = useAuth();
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [creds, setCreds] = useState({ email: '', password: '' });
  const [errorMsg, setErrorMsg] = useState('');

  const handleLogin = async () => {
    setErrorMsg('');
    const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
    if (!creds.email || !emailRegex.test(creds.email.trim())) {
      setErrorMsg('Please enter a valid email address.');
      return;
    }
    if (!creds.password) {
      setErrorMsg('Please enter your access password.');
      return;
    }
    try {
      const res = await api.post('/api/auth/login', creds);
      markLoggedIn(res.data?.user || { email: creds.email.trim().toLowerCase() });
      navigate('/transferaid');
    } catch (err) {
      const apiErr = /** @type {import('../../types/domain').ApiErrorShape} */ (err);
      setErrorMsg(apiErr?.response?.data?.error || 'Access Denied: Invalid Credentials');
    }
  };

  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-white font-mono p-4">
      <div className="w-full max-w-sm border-2 border-black p-8 shadow-[8px_8px_0px_0px_rgba(0,0,0,1)]">
        <div className="flex justify-center mb-4">
          <img src={logo} alt={`${orgConfig.name} Logo`} className="h-16 w-auto object-contain" />
        </div>
        {showForgotPassword ? (
          <ForgotPasswordPanel onBackToLogin={() => setShowForgotPassword(false)} />
        ) : (
          <>
            <h1 className="text-2xl font-black mb-6 uppercase text-center text-[#284D3D]">
              Agent Login
            </h1>
            {errorMsg && (
              <div
                role="alert"
                className="mb-4 border-2 border-red-700 bg-red-50 p-3 text-xs font-bold text-red-700"
              >
                {errorMsg}
              </div>
            )}
            <div className="flex flex-col gap-4">
              <input
                type="email"
                aria-label="Email Address"
                autoComplete="username"
                className="border-2 border-black p-3 w-full"
                placeholder="EMAIL ADDRESS"
                value={creds.email}
                onChange={(e) => setCreds({ ...creds, email: e.target.value })}
              />
              <PasswordInput
                autoComplete="current-password"
                className="border-2 border-black p-3 w-full pr-16"
                placeholder="ACCESS PASSWORD"
                value={creds.password}
                onChange={(e) => setCreds({ ...creds, password: e.target.value })}
              />
              <button
                type="button"
                onClick={handleLogin}
                className="bg-black text-white py-3 font-bold uppercase hover:bg-[#284D3D] transition-colors"
              >
                Authorize Entry
              </button>
            </div>
            <div className="mt-5 flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={() => setShowForgotPassword(true)}
                className="text-xs text-[#284D3D] font-bold underline uppercase tracking-wider"
              >
                Forgot Password?
              </button>
              <button
                type="button"
                onClick={() => navigate('/enrollment')}
                className="text-xs text-gray-700 underline uppercase tracking-widest"
              >
                Request Agent Enrollment
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
