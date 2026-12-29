import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../api';
import orgConfig from '../../config/orgConfig';
import { validateEmailAddress, validatePhoneNumber } from '../../utils/validation';

const createIdempotencyKey = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `ord_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;

const loadRazorpayScript = () =>
  new Promise((resolve) => {
    if (window.Razorpay) {
      resolve(true);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });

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
  const [isSendingOtp, setIsSendingOtp] = useState(false);
  const [isVerifyingOtp, setIsVerifyingOtp] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [message, setMessage] = useState({ type: '', text: '' });
  /** @type {import('react').MutableRefObject<string | null>} */
  const orderKeyRef = useRef(null);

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
        text: apiErr?.response?.data?.error || apiErr?.message || 'Failed to send verification OTP.'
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
      const res = await api.post('/api/auth/verify-otp', {
        email: donorEmail.trim(),
        otp: otp.trim()
      });
      if (res.data.verified) {
        setIsEmailVerified(true);
        setMessage({ type: 'success', text: 'Email successfully verified!' });
      } else {
        setMessage({ type: 'error', text: 'Invalid or expired OTP code.' });
      }
    } catch (err) {
      const apiErr = /** @type {import('../../types/domain').ApiErrorShape} */ (err);
      setMessage({
        type: 'error',
        text: apiErr?.response?.data?.error || 'Invalid OTP verification code.'
      });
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
    const { data: order } = await api.post(
      '/api/payment/create-order',
      {
        amount: donationAmount,
        donorEmail,
        mobileNumber,
        donorName,
        projectTitle: 'General Donation'
      },
      { headers: { 'Idempotency-Key': idempotencyKey } }
    );
    const options = {
      key: import.meta.env.VITE_RAZORPAY_KEY_ID,
      amount: order.amount,
      currency: orgConfig.currency,
      order_id: order.id,
      /** @param {import('../../types/domain').RazorpaySuccessResponse} response */
      handler: async (response) => {
        try {
          const verifyRes = await api.post('/api/payment/verify', {
            razorpay_order_id: response.razorpay_order_id,
            razorpay_payment_id: response.razorpay_payment_id,
            razorpay_signature: response.razorpay_signature,
            donorEmail,
            amount: donationAmount,
            donorName,
            mobileNumber,
            projectTitle: 'General Donation'
          });
          if (verifyRes.data.status === 'success') {
            const receiptState = {
              amount: donationAmount,
              paymentId: response.razorpay_payment_id,
              orderId: response.razorpay_order_id,
              donorName: donorName.trim()
            };
            setDonorName('');
            setMobileNumber('');
            setDonorEmail('');
            setOtp('');
            setAmount('');
            setAgreed(false);
            setOtpSent(false);
            setIsEmailVerified(false);
            orderKeyRef.current = null;
            setMessage({ type: '', text: '' });
            navigate('/payment-success', { state: receiptState, replace: true });
          } else {
            setMessage({ type: 'error', text: 'Payment verification failed.' });
          }
        } catch (err) {
          const apiErr = /** @type {import('../../types/domain').ApiErrorShape} */ (err);
          const status = apiErr?.response?.status ?? 0;
          const isRecoverable = !apiErr?.response || status >= 500 || apiErr?.code === 'ECONNABORTED';
          if (isRecoverable && response.razorpay_payment_id) {
            setMessage({
              type: 'success',
              text: `Payment received (${response.razorpay_payment_id}) — confirmation is pending. Please do NOT pay again; our webhook will reconcile and email your receipt shortly.`
            });
          } else {
            setMessage({
              type: 'error',
              text: `Verification error: ${apiErr?.response?.data?.error || apiErr?.message || 'Verification error.'}`
            });
          }
        } finally {
          setIsLoading(false);
        }
      },
      modal: { ondismiss: () => setIsLoading(false) },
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
    if (!donorName.trim()) {
      setMessage({ type: 'error', text: 'Please enter your full name.' });
      return;
    }
    if (donorName.trim().length > 100) {
      setMessage({ type: 'error', text: 'Full Name cannot exceed 100 characters.' });
      return;
    }
    const emailCheck = validateEmailAddress(donorEmail);
    if (!emailCheck.valid) {
      setMessage({ type: 'error', text: emailCheck.error || 'Invalid email address.' });
      return;
    }
    if (!isEmailVerified) {
      setMessage({
        type: 'error',
        text: 'Please verify your email address via OTP before proceeding.'
      });
      return;
    }
    const phoneCheck = validatePhoneNumber(mobileNumber);
    if (!phoneCheck.valid) {
      setMessage({ type: 'error', text: phoneCheck.error || 'Invalid phone number.' });
      return;
    }
    if (Number(amount) <= 0) {
      setMessage({ type: 'error', text: 'Please enter a valid donation amount.' });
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

  return {
    donorName,
    setDonorName,
    mobileNumber,
    setMobileNumber,
    donorEmail,
    setDonorEmail,
    otp,
    setOtp,
    amount,
    setAmount,
    agreed,
    setAgreed,
    otpSent,
    setOtpSent,
    isEmailVerified,
    setIsEmailVerified,
    isSendingOtp,
    isVerifyingOtp,
    resendCooldown,
    setResendCooldown,
    isLoading,
    message,
    handleSendOtp,
    handleVerifyOtp,
    handleDonation
  };
}
