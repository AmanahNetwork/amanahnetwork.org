import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../api';
import { logoutAndRedirect } from '../utils/authLogout';
import VaultStepUpModal from './VaultStepUpModal';
import TransferAidFields from './TransferAidFields';
import {
  buildNormalizedTransfer,
  createIdempotencyKey,
  emptyTransferForm,
  executeTransferRequest,
  extractApiErrorMessage,
  formatTransferSuccessMessage,
  validateTransferData
} from './transferAidHelpers';

/** @param {{ onAuthReset?: () => void }} props */
export default function TransferAid({ onAuthReset }) {
  const navigate = useNavigate();
  const [formData, setFormData] = useState(emptyTransferForm);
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
    /** @type {{ transferData: ReturnType<typeof buildNormalizedTransfer>; idempotencyKey: string } | null} */ (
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
    const normalized = buildNormalizedTransfer(formData);
    const validationError = validateTransferData(normalized);
    if (validationError) {
      setStatusMsg({ type: 'error', text: validationError });
      return;
    }
    const idempotencyKey = activeKeyRef.current || createIdempotencyKey();
    activeKeyRef.current = idempotencyKey;
    setIsSubmitting(true);
    try {
      const res = await executeTransferRequest(normalized, idempotencyKey);
      activeKeyRef.current = null;
      setFormData(emptyTransferForm());
      setBankNote({ type: '', text: '' });
      setStatusMsg({ type: 'success', text: formatTransferSuccessMessage(res, true) });
    } catch (error) {
      const apiErr = /** @type {import('../types/domain').ApiErrorShape} */ (error);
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
        text: `Transfer failed: ${extractApiErrorMessage(error, 'Unknown error')}`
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
        pendingAttempt?.transferData || buildNormalizedTransfer(formData),
        pendingAttempt?.idempotencyKey || activeKeyRef.current || createIdempotencyKey()
      );
      activeKeyRef.current = null;
      setStepUpOpen(false);
      setPendingAttempt(null);
      setTotpCode('');
      setFormData(emptyTransferForm());
      setBankNote({ type: '', text: '' });
      setStatusMsg({ type: 'success', text: formatTransferSuccessMessage(res, false) });
    } catch (error) {
      setStepUpError(extractApiErrorMessage(error, 'Invalid or expired TOTP code.'));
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
