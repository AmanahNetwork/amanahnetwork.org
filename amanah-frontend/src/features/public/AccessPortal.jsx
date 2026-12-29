import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import logo from '../../amanahlogo.webp';
import api from '../../api.js';
import orgConfig from '../../config/orgConfig';
import { useAuth } from '../../context/AuthContext';

export default function AccessPortal() {
  const { markGatePassed, markVaultUnlocked } = useAuth();
  const [email, setEmail] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const navigate = useNavigate();

  /** @param {import('react').FormEvent<HTMLFormElement>} [e] */
  const handleUnlock = async (e) => {
    if (e) e.preventDefault();
    if (isLoading) return;

    const cleanEmail = email.trim().toLowerCase();
    const cleanTotp = totpCode.replace(/\s+/g, '');

    if (!cleanEmail || !/^\d{6}$/.test(cleanTotp)) {
      setErrorMsg('Enter your admin email and a valid 6-digit authenticator code.');
      return;
    }

    setIsLoading(true);
    setErrorMsg('');

    try {
      const res = await api.post('/api/admin/verify-vault', {
        email: cleanEmail,
        totpCode: cleanTotp
      });

      if (res.data?.unlocked) {
        markGatePassed();
        markVaultUnlocked({ email: cleanEmail, role: 'ADMIN' });
        setTotpCode('');
        navigate('/admin-login');
      } else {
        setErrorMsg('Vault verification did not unlock access.');
        setTotpCode('');
      }
    } catch (err) {
      const apiErr = /** @type {import('../../types/domain').ApiErrorShape} */ (err);
      setErrorMsg(apiErr?.response?.data?.error || 'Invalid or expired authenticator code.');
      setTotpCode('');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <form
      onSubmit={handleUnlock}
      className="flex flex-col items-center justify-center min-h-screen bg-gray-50 p-10"
    >
      <img src={logo} alt={`${orgConfig.name} Logo`} className="h-20 w-auto mb-6 object-contain" />
      <h2 className="text-xl font-bold mb-6 uppercase tracking-widest text-[#284D3D]">
        Governance Access
      </h2>

      <input
        type="email"
        className="border-2 border-black p-3 mb-3 w-72 text-center font-mono text-sm"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="Admin Email"
        autoComplete="username"
        required
      />

      <input
        type="text"
        inputMode="numeric"
        maxLength={6}
        className="border-2 border-black p-3 mb-4 w-72 text-center font-mono tracking-widest"
        value={totpCode}
        onChange={(e) => setTotpCode(e.target.value)}
        placeholder="6-Digit TOTP Code"
        autoComplete="one-time-code"
        required
      />

      {errorMsg && (
        <p className="text-xs font-bold text-red-600 mb-4 max-w-72 text-center">{errorMsg}</p>
      )}

      <button
        type="submit"
        disabled={isLoading}
        className="bg-black text-white px-8 py-3 font-bold hover:bg-gray-800 transition disabled:opacity-50"
      >
        {isLoading ? 'VERIFYING...' : 'VERIFY & PROCEED'}
      </button>
    </form>
  );
}
