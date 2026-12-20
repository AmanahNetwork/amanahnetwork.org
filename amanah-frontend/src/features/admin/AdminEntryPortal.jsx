import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import api from '../../api';
import logo from '../../amanahlogo.png';

export function ForgotPasswordPanel({ onBackToLogin }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const tokenFromUrl = searchParams.get('resetToken') || '';

  const [mode, setMode] = useState(tokenFromUrl ? 'reset' : 'request');
  const [email, setEmail] = useState('');
  const [token, setToken] = useState(tokenFromUrl);
  const [totpCode, setTotpCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (tokenFromUrl) {
      setToken(tokenFromUrl);
      setMode('reset');
    }
  }, [tokenFromUrl]);

  const handleRequestReset = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      await api.post('/api/auth/forgot-password', { email: email.trim().toLowerCase() });
      setStatusMsg('If that account exists, a reset link has been sent.');
    } catch (err) {
      setErrorMsg(err.response?.data?.error || 'Could not send reset link.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPassword = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      await api.post('/api/auth/reset-password', {
        token: token.trim(),
        totpCode: totpCode.replace(/\s+/g, ''),
        newPassword
      });
      setEmail('');
      setToken('');
      setTotpCode('');
      setNewPassword('');
      setSearchParams({});
      setStatusMsg('Password updated. Sign in with your new password.');
      setMode('request');
    } catch (err) {
      setErrorMsg(err.response?.data?.error || 'Password reset failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4 font-mono">
      {mode === 'request' ? (
        <form onSubmit={handleRequestReset} className="space-y-3">
          <h2 className="text-lg font-black uppercase text-[#284D3D]">Reset Admin Password</h2>
          <input
            type="email"
            required
            autoComplete="off"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Account Email"
            className="w-full border-2 border-black p-2.5 text-sm"
          />
          <button
            type="submit"
            disabled={submitting}
            className="w-full bg-black text-white py-2.5 text-sm font-bold uppercase hover:bg-[#284D3D] transition-colors disabled:opacity-60"
          >
            {submitting ? 'Sending...' : 'Send Reset Link'}
          </button>
        </form>
      ) : (
        <form onSubmit={handleResetPassword} className="space-y-3">
          <h2 className="text-lg font-black uppercase text-[#284D3D]">Set New Password</h2>
          <input
            type="text"
            required
            autoComplete="off"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="Reset Token"
            className="w-full border-2 border-black p-2.5 text-sm"
          />
          <input
            type="text"
            inputMode="numeric"
            maxLength={6}
            autoComplete="off"
            value={totpCode}
            onChange={(e) => setTotpCode(e.target.value)}
            placeholder="6-Digit TOTP Code (if MFA enabled)"
            className="w-full border-2 border-black p-2.5 text-sm tracking-widest"
          />
          <input
            type="password"
            required
            minLength={12}
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="New Password"
            className="w-full border-2 border-black p-2.5 text-sm"
          />
          <button
            type="submit"
            disabled={submitting}
            className="w-full bg-black text-white py-2.5 text-sm font-bold uppercase hover:bg-[#284D3D] transition-colors disabled:opacity-60"
          >
            {submitting ? 'Updating...' : 'Update Password'}
          </button>
        </form>
      )}

      {statusMsg && <p className="text-xs font-bold text-green-700">{statusMsg}</p>}
      {errorMsg && <p className="text-xs font-bold text-red-600">{errorMsg}</p>}

      <div className="flex items-center justify-between text-xs">
        <button
          type="button"
          onClick={() => {
            setErrorMsg('');
            setStatusMsg('');
            setMode(mode === 'request' ? 'reset' : 'request');
          }}
          className="underline"
        >
          {mode === 'request' ? 'Have a reset token?' : 'Request new link'}
        </button>
        <button
          type="button"
          onClick={() => {
            setErrorMsg('');
            setStatusMsg('');
            onBackToLogin();
          }}
          className="underline"
        >
          Back to login
        </button>
      </div>
    </div>
  );
}

export default function AdminEntryPortal() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const hasResetToken = Boolean(searchParams.get('resetToken'));

  const [creds, setCreds] = useState({ email: '', password: '' });
  const [showForgotPassword, setShowForgotPassword] = useState(hasResetToken);

  const handleLogin = async () => {
    const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
    if (!creds.email || !emailRegex.test(creds.email.trim())) {
      alert('Please enter a valid email address.');
      return;
    }
    if (!creds.password) {
      alert('Please enter your access password.');
      return;
    }
    try {
      await api.post('/api/auth/login', creds);

      sessionStorage.setItem('agentUserAuth', 'true');
      sessionStorage.setItem('userAuth', 'true');
      navigate('/transferaid');
    } catch (err) {
      console.error('Login failed:', err);
      alert(err.response?.data?.error || 'Access Denied: Invalid Credentials');
    }
  };

  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-white font-mono p-4">
      <div className="w-full max-w-sm border-2 border-black p-8 shadow-[8px_8px_0px_0px_rgba(0,0,0,1)]">
        <div className="flex justify-center mb-4">
          <img src={logo} alt="Amanah Network Logo" className="h-16 w-auto object-contain" />
        </div>

        {showForgotPassword ? (
          <ForgotPasswordPanel onBackToLogin={() => setShowForgotPassword(false)} />
        ) : (
          <>
            <h2 className="text-2xl font-black mb-6 uppercase text-center text-[#284D3D]">Agent Login</h2>

            <div className="flex flex-col gap-4">
              <input
                type="email"
                autoComplete="username"
                className="border-2 border-black p-3 w-full"
                placeholder="EMAIL ADDRESS"
                value={creds.email}
                onChange={(e) => setCreds({ ...creds, email: e.target.value })}
              />
              <input
                type="password"
                autoComplete="current-password"
                className="border-2 border-black p-3 w-full"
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
                className="text-xs text-gray-500 underline uppercase tracking-widest"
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