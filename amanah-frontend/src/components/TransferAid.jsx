import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../api';
import { logoutAndRedirect } from '../utils/authLogout';

const TRANSFER_ENDPOINT = '/api/admin/secure-aid-fund-transfer';

const createIdempotencyKey = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tx_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
};

export default function TransferAid({ onAuthReset }) {
  const navigate = useNavigate();

  const [formData, setFormData] = useState({
    orgName: '',
    address: '',
    ciaNumber: '',
    amount: '',
    date: new Date().toISOString().split('T')[0],
    accountNumber: '',
    ifscCode: '',
    email: ''
  });

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [stepUpEmail, setStepUpEmail] = useState('networkamanah60@gmail.com');
  const [totpCode, setTotpCode] = useState('');
  const [stepUpError, setStepUpError] = useState('');
  const [isVerifyingStepUp, setIsVerifyingStepUp] = useState(false);
  const [pendingAttempt, setPendingAttempt] = useState(null);

  const activeKeyRef = useRef(null);

  const handlePortalLogout = async () => {
    if (loggingOut || isSubmitting || isVerifyingStepUp) return;
    setLoggingOut(true);
    try {
      await logoutAndRedirect(navigate, { onReset: onAuthReset });
    } finally {
      setLoggingOut(false);
    }
  };

  const buildNormalizedTransferData = (source = formData) => ({
    orgName: String(source.orgName || '').trim(),
    address: String(source.address || '').trim(),
    ciaNumber: String(source.ciaNumber || '').trim(),
    amount: Number(source.amount),
    date: new Date().toISOString().split('T')[0],
    accountNumber: String(source.accountNumber || '').trim(),
    ifscCode: String(source.ifscCode || '').trim().toUpperCase(),
    email: String(source.email || '').trim().toLowerCase()
  });

  const verifyBankDetails = async () => {
    const cleanAccount = String(formData.accountNumber || '').trim();
    const cleanIfsc = String(formData.ifscCode || '').trim().toUpperCase();

    if (cleanIfsc !== formData.ifscCode) {
      setFormData((prev) => ({ ...prev, ifscCode: cleanIfsc }));
    }

    if (/^\d{9,18}$/.test(cleanAccount) && /^[A-Z]{4}0[A-Z0-9]{6}$/.test(cleanIfsc)) {
      try {
        const response = await api.post('/api/verify-bank', {
          accountNumber: cleanAccount,
          ifsc: cleanIfsc
        });
        if (response.data?.valid) {
          alert('Bank account verified successfully!');
        }
      } catch (error) {
        console.error('Verification error:', error);
        alert('Invalid Bank Details. Please check your input.');
      }
    }
  };

  const executeTransferRequest = async (transferData, idempotencyKey) => {
    return api.post(
      TRANSFER_ENDPOINT,
      {
        email: transferData.email,
        idempotencyKey,
        transferData
      },
      {
        headers: {
          'Idempotency-Key': idempotencyKey
        }
      }
    );
  };

  const handleTransfer = async () => {
    if (isSubmitting || isVerifyingStepUp || loggingOut) return;

    const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
    const normalized = buildNormalizedTransferData(formData);

    if (!normalized.email || !emailRegex.test(normalized.email)) {
      alert('Please enter a valid receiving organization email address.');
      return;
    }

    if (
      !normalized.orgName ||
      !normalized.accountNumber ||
      !normalized.ifscCode ||
      !Number.isFinite(normalized.amount) ||
      normalized.amount <= 0
    ) {
      alert('Please fill in all required fields with a valid amount greater than 0.');
      return;
    }

    const idempotencyKey = activeKeyRef.current || createIdempotencyKey();
    activeKeyRef.current = idempotencyKey;

    setIsSubmitting(true);
    try {
      await executeTransferRequest(normalized, idempotencyKey);
      activeKeyRef.current = null;
      alert('Funds sent and confirmation email triggered!');
    } catch (error) {
      if (error.response?.status === 428) {
        setPendingAttempt({ transferData: normalized, idempotencyKey });
        setStepUpError('');
        setTotpCode('');
        setStepUpOpen(true);
        return;
      }

      const status = error.response?.status;
      if (status === 409) {
        alert(error.response?.data?.error || 'Duplicate or in-flight transfer detected.');
        return;
      }

      console.error('Transfer error:', error);
      const firstValidationError = error.response?.data?.errors?.[0]?.msg;
      alert(
        `Transfer failed: ${firstValidationError || error.response?.data?.error || error.message}`
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleStepUpSubmit = async (e) => {
    e.preventDefault();
    if (isVerifyingStepUp || loggingOut) return;

    const cleanEmail = stepUpEmail.trim().toLowerCase();
    const cleanCode = totpCode.replace(/\s+/g, '');

    if (!cleanEmail || !/^\d{6}$/.test(cleanCode)) {
      setStepUpError('Enter your admin email and a valid 6-digit authenticator code.');
      return;
    }

    setIsVerifyingStepUp(true);
    setStepUpError('');

    try {
      const verifyRes = await api.post('/api/admin/verify-vault', {
        email: cleanEmail,
        totpCode: cleanCode
      });

      if (!verifyRes.data?.unlocked) {
        setStepUpError('Step-up verification did not unlock the vault.');
        return;
      }

      const retryData = pendingAttempt?.transferData || buildNormalizedTransferData(formData);
      const retryKey =
        pendingAttempt?.idempotencyKey || activeKeyRef.current || createIdempotencyKey();

      await executeTransferRequest(retryData, retryKey);

      activeKeyRef.current = null;
      setStepUpOpen(false);
      setPendingAttempt(null);
      setTotpCode('');
      alert('Funds sent and confirmation email triggered!');
    } catch (error) {
      const firstValidationError = error.response?.data?.errors?.[0]?.msg;
      setStepUpError(
        firstValidationError || error.response?.data?.error || 'Invalid or expired TOTP code.'
      );
    } finally {
      setIsVerifyingStepUp(false);
    }
  };

  return (
    <div className="p-10 max-w-2xl mx-auto font-mono">
      <div className="flex items-center justify-between gap-4 mb-6">
        <h1 className="text-2xl font-black">AID DISBURSEMENT PORTAL</h1>
        <button
          type="button"
          disabled={loggingOut || isSubmitting || isVerifyingStepUp}
          onClick={handlePortalLogout}
          className="rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-60"
        >
          {loggingOut ? 'Logging out...' : 'Logout'}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4">
        <input
          placeholder="Receiving Org Name"
          value={formData.orgName}
          onChange={(e) => {
            activeKeyRef.current = null;
            setFormData({ ...formData, orgName: e.target.value });
          }}
          className="border-2 p-2"
        />
        <textarea
          placeholder="Complete Address"
          value={formData.address}
          onChange={(e) => {
            activeKeyRef.current = null;
            setFormData({ ...formData, address: e.target.value });
          }}
          className="border-2 p-2"
        />
        <input
          placeholder="CIA Number"
          value={formData.ciaNumber}
          onChange={(e) => {
            activeKeyRef.current = null;
            setFormData({ ...formData, ciaNumber: e.target.value });
          }}
          className="border-2 p-2"
        />
        <input
          type="number"
          min="0"
          step="any"
          placeholder="Amount"
          value={formData.amount}
          onChange={(e) => {
            activeKeyRef.current = null;
            const raw = e.target.value;
            if (raw === '') {
              setFormData({ ...formData, amount: '' });
              return;
            }
            const parsed = parseFloat(raw);
            setFormData({
              ...formData,
              amount: Number.isNaN(parsed) ? '' : Math.max(0, parsed)
            });
          }}
          className="border-2 p-2"
        />
        <input
          type="date"
          value={new Date().toISOString().split('T')[0]}
          disabled
          className="border-2 p-2 bg-gray-100 cursor-not-allowed text-gray-500"
        />
        <input
          placeholder="Account Number"
          value={formData.accountNumber}
          onChange={(e) => {
            activeKeyRef.current = null;
            setFormData({ ...formData, accountNumber: e.target.value });
          }}
          onBlur={verifyBankDetails}
          className="border-2 p-2"
        />
        <input
          placeholder="IFSC Code"
          value={formData.ifscCode}
          onChange={(e) => {
            activeKeyRef.current = null;
            setFormData({ ...formData, ifscCode: e.target.value.toUpperCase() });
          }}
          onBlur={verifyBankDetails}
          className="border-2 p-2 uppercase"
        />
        <input
          type="email"
          placeholder="Receiving Org Email"
          value={formData.email}
          onChange={(e) => {
            activeKeyRef.current = null;
            setFormData({ ...formData, email: e.target.value });
          }}
          className="border-2 p-2"
        />

        <button
          type="button"
          onClick={handleTransfer}
          disabled={isSubmitting || isVerifyingStepUp || loggingOut}
          className="bg-black text-white p-4 font-bold hover:bg-green-800 transition disabled:bg-gray-400 disabled:cursor-not-allowed"
        >
          {isSubmitting ? 'PROCESSING TRANSFER...' : 'EXECUTE SECURE TRANSFER'}
        </button>
      </div>

      {stepUpOpen && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleStepUpSubmit}
            className="bg-white border-2 border-black p-6 w-full max-w-sm shadow-[8px_8px_0px_0px_rgba(0,0,0,1)] flex flex-col gap-3"
          >
            <h2 className="text-lg font-black uppercase">Vault Step-Up Required</h2>
            <p className="text-xs text-gray-600">
              Enter your admin email and 6-digit authenticator code to authorize this transfer.
            </p>
            <input
              type="email"
              value={stepUpEmail}
              onChange={(e) => setStepUpEmail(e.target.value)}
              placeholder="Admin Email"
              className="border-2 border-black p-2 text-sm"
              required
            />
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value)}
              placeholder="6-Digit TOTP Code"
              className="border-2 border-black p-2 text-sm tracking-widest"
              required
            />
            {stepUpError && <p className="text-xs font-bold text-red-600">{stepUpError}</p>}
            <div className="flex gap-2 mt-2">
              <button
                type="submit"
                disabled={isVerifyingStepUp || loggingOut}
                className="flex-1 bg-black text-white py-2 text-xs font-bold uppercase disabled:bg-gray-400"
              >
                {isVerifyingStepUp ? 'Verifying...' : 'Verify & Retry'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setStepUpOpen(false);
                  setPendingAttempt(null);
                  activeKeyRef.current = null;
                  setStepUpError('');
                }}
                className="border-2 border-black px-4 py-2 text-xs font-bold uppercase"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}