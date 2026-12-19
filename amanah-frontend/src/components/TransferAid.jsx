import { useState } from 'react';
import api from '../api';

export default function TransferAid() {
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

  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [stepUpEmail, setStepUpEmail] = useState('networkamanah60@gmail.com');
  const [totpCode, setTotpCode] = useState('');
  const [stepUpError, setStepUpError] = useState('');
  const [isVerifyingStepUp, setIsVerifyingStepUp] = useState(false);
  const [pendingPayload, setPendingPayload] = useState(null);

  const verifyBankDetails = async () => {
    if (formData.accountNumber.length > 8 && formData.ifscCode.length === 11) {
      try {
        const response = await api.post('/api/verify-bank', {
          accountNumber: formData.accountNumber,
          ifsc: formData.ifscCode
        });
        if (response.data.valid) {
          alert('Bank account verified successfully!');
        }
      } catch (error) {
        console.error('Verification error:', error);
        alert('Invalid Bank Details. Please check your input.');
      }
    }
  };

  const executeTransferRequest = async (payload) => {
    const transferEndpoint = '/api/admin/secure-aid-fund-transfer';
    await api.post(transferEndpoint, payload);
    alert('Funds sent and confirmation email triggered!');
  };

  const handleTransfer = async () => {
    const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
    if (!formData.email || !emailRegex.test(formData.email.trim())) {
      alert('Please enter a valid receiving organization email address.');
      return;
    }

    if (!formData.orgName || !formData.accountNumber || !formData.ifscCode || !formData.amount) {
      alert('Please fill in all required fields.');
      return;
    }

    const payload = {
      ...formData,
      date: new Date().toISOString().split('T')[0]
    };

    try {
      await executeTransferRequest(payload);
    } catch (error) {
      if (error.response?.status === 428) {
        setPendingPayload(payload);
        setStepUpError('');
        setTotpCode('');
        setStepUpOpen(true);
        return;
      }
      console.error('Transfer error:', error);
      alert(`Transfer failed: ${error.response?.data?.error || error.message}`);
    }
  };

  const handleStepUpSubmit = async (e) => {
    e.preventDefault();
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

      const payloadToRetry = pendingPayload || {
        ...formData,
        date: new Date().toISOString().split('T')[0]
      };

      setStepUpOpen(false);
      setPendingPayload(null);
      setTotpCode('');
      await executeTransferRequest(payloadToRetry);
    } catch (error) {
      setStepUpError(error.response?.data?.error || 'Invalid or expired TOTP code.');
    } finally {
      setIsVerifyingStepUp(false);
    }
  };

  return (
    <div className="p-10 max-w-2xl mx-auto font-mono">
      <h1 className="text-2xl font-black mb-6">AID DISBURSEMENT PORTAL</h1>

      <div className="grid grid-cols-1 gap-4">
        <input
          placeholder="Receiving Org Name"
          onChange={(e) => setFormData({ ...formData, orgName: e.target.value })}
          className="border-2 p-2"
        />
        <textarea
          placeholder="Complete Address"
          onChange={(e) => setFormData({ ...formData, address: e.target.value })}
          className="border-2 p-2"
        />
        <input
          placeholder="CIA Number"
          onChange={(e) => setFormData({ ...formData, ciaNumber: e.target.value })}
          className="border-2 p-2"
        />
        <input
          type="number"
          min="0"
          placeholder="Amount"
          value={formData.amount}
          onChange={(e) => {
            const val = Math.max(0, parseFloat(e.target.value) || 0);
            setFormData({ ...formData, amount: val });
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
          onChange={(e) => setFormData({ ...formData, accountNumber: e.target.value })}
          onBlur={verifyBankDetails}
          className="border-2 p-2"
        />
        <input
          placeholder="IFSC Code"
          value={formData.ifscCode}
          onChange={(e) => setFormData({ ...formData, ifscCode: e.target.value })}
          onBlur={verifyBankDetails}
          className="border-2 p-2"
        />
        <input
          type="email"
          placeholder="Receiving Org Email"
          onChange={(e) => setFormData({ ...formData, email: e.target.value })}
          className="border-2 p-2"
        />

        <button
          onClick={handleTransfer}
          className="bg-black text-white p-4 font-bold hover:bg-green-800 transition"
        >
          EXECUTE SECURE TRANSFER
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
                disabled={isVerifyingStepUp}
                className="flex-1 bg-black text-white py-2 text-xs font-bold uppercase disabled:bg-gray-400"
              >
                {isVerifyingStepUp ? 'Verifying...' : 'Verify & Retry'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setStepUpOpen(false);
                  setPendingPayload(null);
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