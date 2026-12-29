import { useState } from 'react';
import api from '../../api';

/**
 * @param {{
 *   value: string;
 *   onChange: (e: import('react').ChangeEvent<HTMLInputElement>) => void;
 *   placeholder?: string;
 *   autoComplete?: string;
 *   minLength?: number;
 *   required?: boolean;
 *   className?: string;
 * }} props
 */
export function PasswordInput({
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

/** @param {{ onBackToLogin: () => void }} props */
export default function ForgotPasswordPanel({ onBackToLogin }) {
  const [mode, setMode] = useState('request');
  const [email, setEmail] = useState('');
  const [token, setToken] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  /** @param {import('react').FormEvent<HTMLFormElement>} e */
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
      const apiErr = /** @type {import('../../types/domain').ApiErrorShape} */ (err);
      setErrorMsg(apiErr?.response?.data?.error || 'Could not send reset token.');
    } finally {
      setSubmitting(false);
    }
  };

  /** @param {import('react').FormEvent<HTMLFormElement>} e */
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
      const apiErr = /** @type {import('../../types/domain').ApiErrorShape} */ (err);
      setErrorMsg(apiErr?.response?.data?.error || 'Password reset failed.');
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
      {errorMsg && <p className="text-xs font-bold text-red-700">{errorMsg}</p>}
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
