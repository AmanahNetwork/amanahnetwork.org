import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../api';
import logo from '../../amanahlogo.png';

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

export function ForgotPasswordPanel({ onBackToLogin }) {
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
            setMode(mode === 'request' ? 'reset' : 'request');
          }}
          className="underline"
        >
          {mode === 'request' ? 'Paste reset token' : 'Request new token'}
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

  const [authMode, setAuthMode] = useState('login');
  const [showForgotPassword, setShowForgotPassword] = useState(false);

  const [creds, setCreds] = useState({ email: '', password: '' });
  const [regForm, setRegForm] = useState({
    firstName: '',
    lastName: '',
    email: '',
    otp: '',
    password: ''
  });
  const [otpSent, setOtpSent] = useState(false);
  const [submitting, setSubmitting] = useState(false);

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

  const handleSendOtp = async () => {
    const email = regForm.email.trim().toLowerCase();
    const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
    if (!email || !emailRegex.test(email)) {
      alert('Please enter a valid email address.');
      return;
    }
    setSubmitting(true);
    try {
      await api.post('/api/auth/send-otp', { email });
      setOtpSent(true);
      alert('Verification OTP sent to your email.');
    } catch (err) {
      alert(err.response?.data?.error || 'Failed to send OTP.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegister = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      const email = regForm.email.trim().toLowerCase();
      await api.post('/api/auth/verify-otp', { email, otp: regForm.otp.trim() });
      await api.post('/api/register', {
        firstName: regForm.firstName.trim(),
        lastName: regForm.lastName.trim(),
        email,
        password: regForm.password,
        role: 'DONOR'
      });
      alert('Registration successful. You can now sign in.');
      setRegForm({ firstName: '', lastName: '', email: '', otp: '', password: '' });
      setOtpSent(false);
      setAuthMode('login');
    } catch (err) {
      alert(err.response?.data?.error || 'Registration failed.');
    } finally {
      setSubmitting(false);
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
        ) : authMode === 'login' ? (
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
                onClick={() => setAuthMode('register')}
                className="text-xs text-black font-bold underline uppercase tracking-wider"
              >
                Create Account / Register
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
        ) : (
          <>
            <h2 className="text-2xl font-black mb-6 uppercase text-center text-[#284D3D]">Register</h2>

            <form onSubmit={handleRegister} className="flex flex-col gap-3">
              <input
                type="text"
                required
                placeholder="FIRST NAME"
                className="border-2 border-black p-3 w-full text-sm"
                value={regForm.firstName}
                onChange={(e) => setRegForm({ ...regForm, firstName: e.target.value })}
              />
              <input
                type="text"
                required
                placeholder="LAST NAME"
                className="border-2 border-black p-3 w-full text-sm"
                value={regForm.lastName}
                onChange={(e) => setRegForm({ ...regForm, lastName: e.target.value })}
              />
              <div className="flex gap-2">
                <input
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="EMAIL ADDRESS"
                  className="border-2 border-black p-3 w-full text-sm"
                  value={regForm.email}
                  onChange={(e) => setRegForm({ ...regForm, email: e.target.value })}
                />
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleSendOtp}
                  className="border-2 border-black px-3 text-xs font-bold uppercase whitespace-nowrap hover:bg-black hover:text-white transition-colors"
                >
                  {otpSent ? 'Resend' : 'OTP'}
                </button>
              </div>
              <input
                type="text"
                required
                inputMode="numeric"
                maxLength={6}
                placeholder="6-DIGIT EMAIL OTP"
                className="border-2 border-black p-3 w-full text-sm tracking-widest"
                value={regForm.otp}
                onChange={(e) => setRegForm({ ...regForm, otp: e.target.value })}
              />
              <PasswordInput
                required
                minLength={12}
                autoComplete="new-password"
                className="border-2 border-black p-3 w-full text-sm pr-16"
                placeholder="CREATE PASSWORD"
                value={regForm.password}
                onChange={(e) => setRegForm({ ...regForm, password: e.target.value })}
              />
              <button
                type="submit"
                disabled={submitting}
                className="bg-black text-white py-3 font-bold uppercase hover:bg-[#284D3D] transition-colors disabled:opacity-60"
              >
                {submitting ? 'Registering...' : 'Complete Registration'}
              </button>
            </form>

            <button
              type="button"
              onClick={() => setAuthMode('login')}
              className="mt-5 text-xs text-gray-600 underline uppercase tracking-widest w-full text-center"
            >
              Back to Login
            </button>
          </>
        )}
      </div>
    </div>
  );
}