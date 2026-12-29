import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../api';
import { logoutAndRedirect } from '../utils/authLogout';
import VaultStepUpModal from './VaultStepUpModal';
import TransferAidFields from './TransferAidFields';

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

/** @param {{ onAuthReset?: () => void }} props */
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
  const [pendingAttempt, setPendingAttempt] = useState(
    /** @type {{ transferData: ReturnType<typeof buildNormalized>; idempotencyKey: string } | null} */ (
      null
    )
  );
  /** @type {import('react').MutableRefObject<string | null>} */
  const activeKeyRef = useRef(null);

  /**
   * @param {string} key
   * @param {string | number} value
   */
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

  /**
   * @param {ReturnType<typeof buildNormalized>} transferData
   * @param {string} idempotencyKey
   */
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
        const apiErr = /** @type {import('../types/domain').ApiErrorShape} */ (err);
        if (apiErr?.response?.status === 503) {
          setBankNote({
            type: 'info',
            text: 'Automated bank verification is unavailable; please double-check account & IFSC manually.'
          });
        } else {
          setBankNote({
            type: 'error',
            text:
              apiErr?.response?.data?.error ||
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
      const apiErr = /** @type {import('../types/domain').ApiErrorShape} */ (error);
      const errorsList = Array.isArray(apiErr?.response?.data?.errors)
        ? /** @type {Array<{ msg?: string }>} */ (apiErr.response.data.errors)
        : [];
      if (apiErr?.response?.status === 428) {
        setPendingAttempt({ transferData: normalized, idempotencyKey });
        setStepUpError('');
        setTotpCode('');
        setStepUpOpen(true);
        return;
      }
      if (apiErr?.response?.status === 409) {
        setStatusMsg({
          type: 'error',
          text: apiErr?.response?.data?.error || 'Duplicate or in-flight transfer detected.'
        });
        return;
      }
      setStatusMsg({
        type: 'error',
        text: `Transfer failed: ${errorsList[0]?.msg || apiErr?.response?.data?.error || apiErr?.message || 'Unknown error'}`
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  /** @param {import('react').FormEvent<HTMLFormElement>} e */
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
      const apiErr = /** @type {import('../types/domain').ApiErrorShape} */ (error);
      const errorsList = Array.isArray(apiErr?.response?.data?.errors)
        ? /** @type {Array<{ msg?: string }>} */ (apiErr.response.data.errors)
        : [];
      setStepUpError(
        errorsList[0]?.msg || apiErr?.response?.data?.error || 'Invalid or expired TOTP code.'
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

      <TransferAidFields
        formData={formData}
        updateField={updateField}
        verifyBankDetails={verifyBankDetails}
        bankNote={bankNote}
        isSubmitting={isSubmitting}
        isVerifyingStepUp={isVerifyingStepUp}
        loggingOut={loggingOut}
        onSubmit={handleTransfer}
      />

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
