import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../api';
import orgConfig from '../../config/orgConfig';
import { validateEmailAddress } from '../../utils/validation';
import {
  buildGeneralDonationPayload,
  buildPaymentVerifyPayload,
  clearPendingOrderId,
  createIdempotencyKey,
  extractDonateError,
  getPaymentVerifyErrorMessage,
  loadRazorpayScript,
  readPendingOrderId,
  savePendingOrderId,
  validateDonationInput
} from './donateHelpers';

export function useDonateFlow() {
  const navigate = useNavigate();
  const [donorName, setDonorName] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [donorEmail, setDonorEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [amount, setAmount] = useState('');
  const [agreed, setAgreed] = useState(false);

  const [otpSent, setOtpSent] = useState(false);
  const [isEmailVerified, setIsEmailVerified] = useState(false);
  const [donorVerificationToken, setDonorVerificationToken] = useState('');
  const [isSendingOtp, setIsSendingOtp] = useState(false);
  const [isVerifyingOtp, setIsVerifyingOtp] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [message, setMessage] = useState({ type: '', text: '' });
  const [pendingOrderId, setPendingOrderId] = useState(() =>
    readPendingOrderId(orgConfig.storagePrefix)
  );
  /** @type {import('react').MutableRefObject<string | null>} */
  const orderKeyRef = useRef(null);
  const clearPendingOrder = () => {
    clearPendingOrderId(orgConfig.storagePrefix);
    setPendingOrderId('');
  };

  useEffect(() => {
    if (resendCooldown <= 0) return undefined;
    const timer = setTimeout(() => setResendCooldown((prev) => Math.max(0, prev - 1)), 1000);
    return () => clearTimeout(timer);
  }, [resendCooldown]);

  /** @param {import('react').MouseEvent<HTMLButtonElement> | import('react').FormEvent<HTMLFormElement>} [e] */
  const handleSendOtp = async (e) => {
    if (e?.preventDefault) e.preventDefault();
    if (resendCooldown > 0) return;
    const emailCheck = validateEmailAddress(donorEmail);
    if (!emailCheck.valid) {
      setMessage({ type: 'error', text: emailCheck.error || 'Invalid email address.' });
      return;
    }
    setDonorEmail(emailCheck.email);
    setIsSendingOtp(true);
    setMessage({ type: '', text: '' });
    try {
      const res = await api.post('/api/auth/send-otp', { email: emailCheck.email });
      setOtpSent(true);
      setResendCooldown(30);
      if (res.data?.debugOtp) {
        setOtp(res.data.debugOtp);
        setMessage({
          type: 'success',
          text: `OTP generated (${res.data.debugOtp}). Please enter it below to verify your email.`
        });
      } else {
        setMessage({ type: 'success', text: 'OTP sent to your email address!' });
      }
    } catch (err) {
      const apiErr = /** @type {import('../../types/domain').ApiErrorShape} */ (err);
      const retryAfter = apiErr?.response?.data?.retryAfter;
      if (retryAfter) setResendCooldown(Number(retryAfter));
      setMessage({
        type: 'error',
        text: extractDonateError(err, 'Failed to send verification OTP.')
      });
    } finally {
      setIsSendingOtp(false);
    }
  };

  const handleVerifyOtp = async () => {
    if (!otp) {
      setMessage({ type: 'error', text: 'Please enter the 6-digit OTP.' });
      return;
    }
    setIsVerifyingOtp(true);
    setMessage({ type: '', text: '' });
    try {
      const res = await api.post('/api/auth/verify-otp', { email: donorEmail.trim(), otp: otp.trim() });
      if (res.data.verified) {
        setIsEmailVerified(true);
        setDonorVerificationToken(typeof res.data.donationVerificationToken === 'string' ? res.data.donationVerificationToken : '');
        setMessage({ type: 'success', text: 'Email successfully verified!' });
      } else {
        setMessage({ type: 'error', text: 'Invalid or expired OTP code.' });
      }
    } catch (err) {
      const apiErr = /** @type {import('../../types/domain').ApiErrorShape} */ (err);
      setMessage({ type: 'error', text: apiErr?.response?.data?.error || 'Invalid OTP verification code.' });
    } finally {
      setIsVerifyingOtp(false);
    }
  };

  /** @param {number} donationAmount */
  const handlePayment = async (donationAmount) => {
    const isLoaded = await loadRazorpayScript();
    if (!isLoaded) {
      setMessage({ type: 'error', text: 'Payment gateway failed to load. Check your connection.' });
      setIsLoading(false);
      return;
    }
    const idempotencyKey = orderKeyRef.current || createIdempotencyKey();
    orderKeyRef.current = idempotencyKey;
    const orderHeaders = {
      'Idempotency-Key': idempotencyKey,
      ...(donorVerificationToken ? { 'X-Donor-Verification-Token': donorVerificationToken } : {})
    };
      const { data: order } = await api.post(
      '/api/payment/create-order',
      buildGeneralDonationPayload({ amount: donationAmount, donorEmail, mobileNumber, donorName, donorVerificationToken }),
      { headers: orderHeaders }
    );
    savePendingOrderId(orgConfig.storagePrefix, String(order.id || ''));
    setPendingOrderId(String(order.id || ''));
    const options = {
      key: import.meta.env.VITE_RAZORPAY_KEY_ID,
      amount: order.amount,
      currency: orgConfig.currency,
      order_id: order.id,
      /** @param {import('../../types/domain').RazorpaySuccessResponse} response */
      handler: async (response) => {
        try {
          const verifyRes = await api.post(
            '/api/payment/verify',
            buildPaymentVerifyPayload({
              response,
              donorEmail,
              amount: donationAmount,
              donorName,
              mobileNumber
            })
          );
          if (verifyRes.data.status === 'success') {
            const receiptState = { amount: donationAmount, paymentId: response.razorpay_payment_id, orderId: response.razorpay_order_id, donorName: donorName.trim() };
            setDonorName(''); setMobileNumber(''); setDonorEmail(''); setOtp(''); setAmount('');
            setAgreed(false); setOtpSent(false); setIsEmailVerified(false); setDonorVerificationToken('');
            clearPendingOrder(); orderKeyRef.current = null; setMessage({ type: '', text: '' });
            navigate('/payment-success', { state: receiptState, replace: true });
          } else {
            setMessage({ type: 'error', text: 'Payment verification failed.' });
          }
        } catch (err) {
          const apiErr = /** @type {import('../../types/domain').ApiErrorShape} */ (err);
          setMessage(getPaymentVerifyErrorMessage(apiErr, response.razorpay_payment_id));
        } finally {
          setIsLoading(false);
        }
      },
      modal: { ondismiss: () => { clearPendingOrder(); setIsLoading(false); } },
      prefill: { name: donorName, email: donorEmail, contact: mobileNumber }
    };

    try {
      if (!window.Razorpay) {
        setIsLoading(false);
        setMessage({ type: 'error', text: 'Payment gateway unavailable.' });
        return;
      }
      const rzp = new window.Razorpay(options);
      rzp.on('payment.failed', (response) => {
        clearPendingOrder();
        setIsLoading(false);
        setMessage({
          type: 'error',
          text: `Payment Failed: ${response.error?.description || 'Transaction failed.'}`
        });
      });
      rzp.open();
    } catch {
      setIsLoading(false);
      setMessage({ type: 'error', text: 'Failed to initiate payment.' });
    }
  };

  /** @param {import('react').FormEvent<HTMLFormElement>} e */
  const handleDonation = async (e) => {
    e.preventDefault();
    const validationError = validateDonationInput({
      donorName, donorEmail, isEmailVerified, mobileNumber, amount
    });
    if (validationError) {
      setMessage({ type: 'error', text: validationError });
      return;
    }
    setIsLoading(true);
    setMessage({ type: '', text: '' });
    try {
      await handlePayment(Number(amount));
    } catch (err) {
      const apiErr = /** @type {import('../../types/domain').ApiErrorShape} */ (err);
      setIsLoading(false);
      setMessage({
        type: 'error',
        text: apiErr?.response?.data?.error || apiErr?.message || 'Payment network error.'
      });
    }
  };

  const handleSetEmailVerified = (/** @type {boolean} */ value) => {
    setIsEmailVerified(value);
    if (!value) setDonorVerificationToken('');
  };

  return {
    donorName, setDonorName, mobileNumber, setMobileNumber, donorEmail, setDonorEmail,
    otp, setOtp, amount, setAmount, agreed, setAgreed, otpSent, setOtpSent,
    isEmailVerified, setIsEmailVerified: handleSetEmailVerified, donorVerificationToken,
    isSendingOtp, isVerifyingOtp, resendCooldown, setResendCooldown, isLoading, message,
    pendingOrderId, clearPendingOrder, handleSendOtp, handleVerifyOtp, handleDonation
  };
}
