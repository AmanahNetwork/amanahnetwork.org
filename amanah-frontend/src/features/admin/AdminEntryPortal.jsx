import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../api';
import logo from '../../amanahlogo.webp';
import orgConfig from '../../config/orgConfig';
import { useAuth } from '../../context/AuthContext';

function PasswordInput({
  value,
  onChange,
  placeholder,
  autoComplete = 'current-password',
  minLength,
  required = false,
  className = 'border-2 border-black p-3 w-full pr-16'
}) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="relative w-full">
      <input
        type={visible ? 'text' : 'password'}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        autoComplete={autoComplete}
        minLength={minLength}
        required={required}
        className={className}
      />
      <button
        type="button"
        onClick={() => setVisible((prev) => !prev)}
        aria-label={visible ? 'Hide password' : 'Show password'}
        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] font-bold uppercase tracking-wider text-[#284D3D] underline"
      >
        {visible ? 'Hide' : 'Show'}
      </button>
    </div>
  );
}

function ForgotPasswordPanel({ onBackToLogin }) {
  const [mode, setMode] = useState('request');
  const [email, setEmail] = useState('');
  const [token, setToken] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleRequestReset = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      await api.post('/api/auth/forgot-password', { email: email.trim().toLowerCase() });
      setToken('');
      setStatusMsg('If that account exists, a new 15-minute reset token has been sent.');
      setMode('reset');
    } catch (err) {
      setErrorMsg(err.response?.data?.error || 'Could not send reset token.');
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
            {submitting ? 'Sending...' : 'Send Reset Token'}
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
            placeholder="Paste reset token (expires in 15 min)"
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
          <PasswordInput
            required
            minLength={12}
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="New Password"
            className="w-full border-2 border-black p-2.5 text-sm pr-16"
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
  const { markLoggedIn } = useAuth();

  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [creds, setCreds] = useState({ email: '', password: '' });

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
      const res = await api.post('/api/auth/login', creds);
      markLoggedIn(res.data?.user || { email: creds.email.trim().toLowerCase() });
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
          <img src={logo} alt={`${orgConfig.name} Logo`} className="h-16 w-auto object-contain" />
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