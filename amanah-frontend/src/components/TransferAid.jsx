import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../api';
import { logoutAndRedirect } from '../utils/authLogout';
import VaultStepUpModal from './VaultStepUpModal';

const TRANSFER_ENDPOINT = (
  import.meta.env.VITE_SECRET_TRANSFER_PATH || '/api/admin/secure-aid-fund-transfer'
).trim();
const EMAIL_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

const emptyForm = () => ({
  orgName: '',
  address: '',
  ciaNumber: '',
  amount: '',
  date: new Date().toISOString().split('T')[0],
  accountNumber: '',
  ifscCode: '',
  email: ''
});

const createIdempotencyKey = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `tx_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;

export default function TransferAid({ onAuthReset }) {
  const navigate = useNavigate();
  const [formData, setFormData] = useState(emptyForm);
  const [statusMsg, setStatusMsg] = useState({ type: '', text: '' });
  const [bankNote, setBankNote] = useState({ type: '', text: '' });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [stepUpEmail, setStepUpEmail] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [stepUpError, setStepUpError] = useState('');
  const [isVerifyingStepUp, setIsVerifyingStepUp] = useState(false);
  const [pendingAttempt, setPendingAttempt] = useState(null);
  const activeKeyRef = useRef(null);

  const updateField = (key, value) => {
    activeKeyRef.current = null;
    setFormData((prev) => ({ ...prev, [key]: value }));
  };

  const buildNormalized = (src = formData) => ({
    orgName: String(src.orgName || '').trim(),
    address: String(src.address || '').trim(),
    ciaNumber: String(src.ciaNumber || '').trim(),
    amount: Number(src.amount),
    date: new Date().toISOString().split('T')[0],
    accountNumber: String(src.accountNumber || '').trim(),
    ifscCode: String(src.ifscCode || '')
      .trim()
      .toUpperCase(),
    email: String(src.email || '')
      .trim()
      .toLowerCase()
  });

  const executeTransferRequest = (transferData, idempotencyKey) =>
    api.post(
      TRANSFER_ENDPOINT,
      { email: transferData.email, idempotencyKey, transferData },
      {
        headers: { 'Idempotency-Key': idempotencyKey }
      }
    );

  const verifyBankDetails = async () => {
    const acc = String(formData.accountNumber || '').trim();
    const ifsc = String(formData.ifscCode || '')
      .trim()
      .toUpperCase();
    if (ifsc !== formData.ifscCode) setFormData((prev) => ({ ...prev, ifscCode: ifsc }));
    if (/^\d{9,18}$/.test(acc) && /^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
      try {
        const res = await api.post('/api/verify-bank', { accountNumber: acc, ifsc });
        setBankNote(
          res.data?.valid
            ? { type: 'success', text: 'Bank account verified successfully.' }
            : { type: 'error', text: 'Bank account could not be verified. Check account & IFSC.' }
        );
      } catch (err) {
        if (err?.response?.status === 503) {
          setBankNote({
            type: 'info',
            text: 'Automated bank verification is unavailable; please double-check account & IFSC manually.'
          });
        } else {
          setBankNote({
            type: 'error',
            text:
              err?.response?.data?.error ||
              'Unable to verify bank details. Please double-check your input.'
          });
        }
      }
    }
  };

  const handlePortalLogout = async () => {
    if (loggingOut || isSubmitting || isVerifyingStepUp) return;
    setLoggingOut(true);
    try {
      await logoutAndRedirect(navigate, { onReset: onAuthReset });
    } finally {
      setLoggingOut(false);
    }
  };

  const handleTransfer = async () => {
    if (isSubmitting || isVerifyingStepUp || loggingOut) return;
    setStatusMsg({ type: '', text: '' });
    const normalized = buildNormalized(formData);
    if (!normalized.email || !EMAIL_RE.test(normalized.email)) {
      setStatusMsg({
        type: 'error',
        text: 'Please enter a valid receiving organization email address.'
      });
      return;
    }
    if (
      !normalized.orgName ||
      !normalized.accountNumber ||
      !normalized.ifscCode ||
      !Number.isFinite(normalized.amount) ||
      normalized.amount <= 0
    ) {
      setStatusMsg({
        type: 'error',
        text: 'Please fill in all required fields with a valid amount greater than 0.'
      });
      return;
    }
    const idempotencyKey = activeKeyRef.current || createIdempotencyKey();
    activeKeyRef.current = idempotencyKey;
    setIsSubmitting(true);
    try {
      const res = await executeTransferRequest(normalized, idempotencyKey);
      activeKeyRef.current = null;
      setFormData(emptyForm());
      setBankNote({ type: '', text: '' });
      const txId = res?.data?.transactionId ? ` (Ref: ${res.data.transactionId})` : '';
      const modeNote =
        res?.data?.payoutMode === 'MANUAL_BOOKKEEPING'
          ? ' Recorded on ledger — complete bank transfer manually if automated payouts are disabled.'
          : '';
      setStatusMsg({
        type: 'success',
        text: `Disbursement recorded and confirmation email triggered${txId}.${modeNote}`
      });
    } catch (error) {
      if (error.response?.status === 428) {
        setPendingAttempt({ transferData: normalized, idempotencyKey });
        setStepUpError('');
        setTotpCode('');
        setStepUpOpen(true);
        return;
      }
      if (error.response?.status === 409) {
        setStatusMsg({
          type: 'error',
          text: error.response?.data?.error || 'Duplicate or in-flight transfer detected.'
        });
        return;
      }
      setStatusMsg({
        type: 'error',
        text: `Transfer failed: ${error.response?.data?.errors?.[0]?.msg || error.response?.data?.error || error.message}`
      });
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
      const res = await executeTransferRequest(
        pendingAttempt?.transferData || buildNormalized(formData),
        pendingAttempt?.idempotencyKey || activeKeyRef.current || createIdempotencyKey()
      );
      activeKeyRef.current = null;
      setStepUpOpen(false);
      setPendingAttempt(null);
      setTotpCode('');
      setFormData(emptyForm());
      setBankNote({ type: '', text: '' });
      const txId = res?.data?.transactionId ? ` (Ref: ${res.data.transactionId})` : '';
      setStatusMsg({
        type: 'success',
        text: `Disbursement recorded and confirmation email triggered${txId}.`
      });
    } catch (error) {
      setStepUpError(
        error.response?.data?.errors?.[0]?.msg ||
          error.response?.data?.error ||
          'Invalid or expired TOTP code.'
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

      {statusMsg.text && (
        <div
          role={statusMsg.type === 'error' ? 'alert' : 'status'}
          aria-live="polite"
          className={`mb-4 border-2 p-3 text-xs font-bold ${
            statusMsg.type === 'success'
              ? 'border-green-700 bg-green-50 text-green-800'
              : 'border-red-700 bg-red-50 text-red-700'
          }`}
        >
          {statusMsg.text}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4">
        <input
          aria-label="Receiving Org Name"
          placeholder="Receiving Org Name"
          value={formData.orgName}
          onChange={(e) => updateField('orgName', e.target.value)}
          className="border-2 p-2"
        />
        <textarea
          aria-label="Complete Address"
          placeholder="Complete Address"
          value={formData.address}
          onChange={(e) => updateField('address', e.target.value)}
          className="border-2 p-2"
        />
        <input
          aria-label="Registration, CSR, or CIN Number"
          placeholder="Registration / CSR / CIN Number"
          value={formData.ciaNumber}
          onChange={(e) => updateField('ciaNumber', e.target.value)}
          className="border-2 p-2"
        />
        <input
          type="number"
          aria-label="Amount"
          min="0"
          step="any"
          placeholder="Amount"
          value={formData.amount}
          onChange={(e) => {
            const raw = e.target.value;
            const parsed = parseFloat(raw);
            updateField('amount', raw === '' || Number.isNaN(parsed) ? '' : Math.max(0, parsed));
          }}
          className="border-2 p-2"
        />
        <input
          type="date"
          aria-label="Date"
          value={new Date().toISOString().split('T')[0]}
          disabled
          className="border-2 p-2 bg-gray-100 cursor-not-allowed text-gray-600"
        />
        <input
          aria-label="Account Number"
          placeholder="Account Number"
          value={formData.accountNumber}
          onChange={(e) => updateField('accountNumber', e.target.value)}
          onBlur={verifyBankDetails}
          className="border-2 p-2"
        />
        <input
          aria-label="IFSC Code"
          placeholder="IFSC Code"
          value={formData.ifscCode}
          onChange={(e) => updateField('ifscCode', e.target.value.toUpperCase())}
          onBlur={verifyBankDetails}
          className="border-2 p-2 uppercase"
        />
        {bankNote.text && (
          <p
            role={bankNote.type === 'error' ? 'alert' : 'status'}
            className={`text-xs font-bold ${
              bankNote.type === 'success'
                ? 'text-green-800'
                : bankNote.type === 'error'
                  ? 'text-red-700'
                  : 'text-amber-800'
            }`}
          >
            {bankNote.text}
          </p>
        )}
        <input
          type="email"
          aria-label="Receiving Org Email"
          placeholder="Receiving Org Email"
          value={formData.email}
          onChange={(e) => updateField('email', e.target.value)}
          className="border-2 p-2"
        />
        <button
          type="button"
          onClick={handleTransfer}
          disabled={isSubmitting || isVerifyingStepUp || loggingOut}
          className="bg-black text-white p-4 font-bold hover:bg-green-800 transition disabled:bg-gray-600 disabled:cursor-not-allowed"
        >
          {isSubmitting ? 'PROCESSING TRANSFER...' : 'EXECUTE SECURE TRANSFER'}
        </button>
      </div>

      {stepUpOpen && (
        <VaultStepUpModal
          stepUpEmail={stepUpEmail}
          setStepUpEmail={setStepUpEmail}
          totpCode={totpCode}
          setTotpCode={setTotpCode}
          stepUpError={stepUpError}
          isVerifyingStepUp={isVerifyingStepUp}
          loggingOut={loggingOut}
          onSubmit={handleStepUpSubmit}
          onCancel={() => {
            setStepUpOpen(false);
            setPendingAttempt(null);
            activeKeyRef.current = null;
            setStepUpError('');
          }}
        />
      )}
    </div>
  );
}
