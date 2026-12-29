import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../api';
import { validateEmailAddress } from '../../utils/validation';

export default function EnrollAgent() {
  const navigate = useNavigate();
  const [step, setStep] = useState(1);
  const [formData, setFormData] = useState({ email: '', otp: '', password: '', name: '' });
  const [isLoading, setIsLoading] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [feedback, setFeedback] = useState({ type: '', text: '' });

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setTimeout(() => setResendCooldown((prev) => Math.max(0, prev - 1)), 1000);
    return () => clearTimeout(timer);
  }, [resendCooldown]);

  const sendOtp = async () => {
    if (resendCooldown > 0) return;
    const emailCheck = validateEmailAddress(formData.email);
    if (!emailCheck.valid) {
      setFeedback({ type: 'error', text: emailCheck.error || 'Please enter a valid email.' });
      return;
    }
    const cleanEmail = emailCheck.email;
    setFormData((prev) => ({ ...prev, email: cleanEmail }));
    setFeedback({ type: '', text: '' });
    setIsLoading(true);
    try {
      const res = await api.post('/api/auth/send-otp', { email: cleanEmail });
      setResendCooldown(30);
      if (res.data?.debugOtp) {
        setFormData((prev) => ({ ...prev, otp: res.data.debugOtp }));
        setFeedback({
          type: 'success',
          text: `OTP generated (${res.data.debugOtp}). Please enter it and click 'Verify OTP'.`
        });
      } else {
        setFeedback({ type: 'success', text: 'OTP sent to your email.' });
      }
    } catch (err) {
      const apiErr = /** @type {import('../../types/domain').ApiErrorShape} */ (err);
      const retryAfter = apiErr?.response?.data?.retryAfter;
      if (retryAfter) {
        setResendCooldown(Number(retryAfter));
      }
      setFeedback({ type: 'error', text: apiErr?.response?.data?.error || 'Failed to send OTP.' });
    } finally {
      setIsLoading(false);
    }
  };

  const verifyOtp = async () => {
    const cleanEmail = (formData.email || '').trim().toLowerCase();
    const cleanOtp = (formData.otp || '').trim();
    if (!cleanOtp) {
      setFeedback({ type: 'error', text: 'Please enter the 6-digit OTP.' });
      return;
    }
    setFeedback({ type: '', text: '' });
    setIsLoading(true);
    try {
      const res = await api.post('/api/auth/verify-otp', { email: cleanEmail, otp: cleanOtp });
      if (res.data?.verified) {
        setStep(2);
        setFeedback({
          type: 'success',
          text: 'Email verified successfully! Please complete Step 2.'
        });
      } else {
        setFeedback({ type: 'error', text: 'Invalid or expired OTP.' });
      }
    } catch (err) {
      const apiErr = /** @type {import('../../types/domain').ApiErrorShape} */ (err);
      setFeedback({ type: 'error', text: apiErr?.response?.data?.error || 'Invalid OTP code.' });
    } finally {
      setIsLoading(false);
    }
  };

  const finalizeEnrollment = async () => {
    setFeedback({ type: '', text: '' });
    if (!formData.name || !formData.password) {
      setFeedback({ type: 'error', text: 'Please provide both Full Name and Password.' });
      return;
    }

    if (formData.name.trim().length > 25) {
      setFeedback({ type: 'error', text: 'Full Name cannot exceed 25 characters.' });
      return;
    }

    // Password Strength Check: At least 12 chars, 1 uppercase letter, 1 special character
    const passwordRegex = /^(?=.*[A-Z])(?=.*[@$!%*?&#^()_+\-=[\]{};':"\\|,.<>/?]).{12,}$/;
    if (!passwordRegex.test(formData.password)) {
      setFeedback({
        type: 'error',
        text: 'Password must be at least 12 characters long and contain at least 1 uppercase letter (A-Z) and 1 special character (e.g., @, #, !).'
      });
      return;
    }

    setIsLoading(true);
    try {
      await api.post('/api/admin/enroll-agent', {
        name: formData.name.trim(),
        email: formData.email.trim().toLowerCase(),
        password: formData.password
      });
      setFeedback({
        type: 'success',
        text: 'Agent Enrollment Successful! Redirecting to login...'
      });
      navigate('/admin-login');
    } catch (err) {
      const apiErr = /** @type {import('../../types/domain').ApiErrorShape} */ (err);
      setFeedback({ type: 'error', text: apiErr?.response?.data?.error || 'Enrollment Failed' });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-white font-mono p-4">
      <div className="w-full max-w-md border-2 border-black p-8 shadow-[8px_8px_0px_0px_rgba(0,0,0,1)]">
        <h2 className="text-2xl font-black mb-2 uppercase text-center text-[#284D3D]">
          Agent Enrollment
        </h2>
        <p className="text-xs uppercase tracking-widest text-center text-gray-600 mb-6">
          Step {step} of 2
        </p>

        {feedback.text && (
          <div
            role={feedback.type === 'error' ? 'alert' : 'status'}
            className={`mb-4 border-2 p-3 text-xs font-bold ${
              feedback.type === 'success'
                ? 'border-green-700 bg-green-50 text-green-800'
                : 'border-red-700 bg-red-50 text-red-700'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {step === 1 && (
          <div className="flex flex-col gap-4">
            <div>
              <label
                htmlFor="enroll-email"
                className="block text-xs font-bold uppercase tracking-widest mb-1"
              >
                Email Address
              </label>
              <input
                id="enroll-email"
                type="email"
                className="border-2 border-black p-3 w-full"
                placeholder="agent@organization.org"
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
              />
            </div>

            <button
              type="button"
              disabled={isLoading || resendCooldown > 0}
              className="bg-black text-white py-3 font-bold uppercase hover:bg-[#284D3D] transition-colors disabled:bg-gray-400"
              onClick={sendOtp}
            >
              {isLoading
                ? 'Sending...'
                : resendCooldown > 0
                  ? `Resend in ${resendCooldown}s`
                  : 'Send Verification OTP'}
            </button>

            <div className="mt-2">
              <label
                htmlFor="enroll-otp"
                className="block text-xs font-bold uppercase tracking-widest mb-1"
              >
                Enter 6-Digit OTP
              </label>
              <input
                id="enroll-otp"
                type="text"
                className="border-2 border-black p-3 w-full"
                placeholder="123456"
                value={formData.otp}
                onChange={(e) => setFormData({ ...formData, otp: e.target.value })}
              />
            </div>

            <button
              type="button"
              disabled={isLoading}
              className="bg-[#284D3D] text-white py-3 font-bold uppercase hover:bg-black transition-colors disabled:bg-gray-400"
              onClick={verifyOtp}
            >
              {isLoading ? 'Verifying...' : 'Verify OTP'}
            </button>
          </div>
        )}

        {step === 2 && (
          <div className="flex flex-col gap-4">
            <div className="text-green-700 py-1 text-xs font-bold uppercase mb-2">
              [VERIFIED] Email Verified: {formData.email}
            </div>

            <div>
              <div className="flex justify-between items-center mb-1">
                <label
                  htmlFor="enroll-name"
                  className="block text-xs font-bold uppercase tracking-widest"
                >
                  Full Name
                </label>
                <span
                  className={`text-[10px] font-mono ${formData.name.length >= 25 ? 'text-red-700 font-bold' : 'text-gray-600'}`}
                >
                  {formData.name.length}/25
                </span>
              </div>
              <input
                id="enroll-name"
                type="text"
                className="border-2 border-black p-3 w-full"
                placeholder="Agent Full Name (Max 25 characters)"
                maxLength={25}
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value.slice(0, 25) })}
              />
            </div>

            <div>
              <label
                htmlFor="enroll-password"
                className="block text-xs font-bold uppercase tracking-widest mb-1"
              >
                Set Account Password (Min 12 Chars, 1 Uppercase, 1 Special Char e.g. @)
              </label>
              <input
                id="enroll-password"
                type="password"
                className="border-2 border-black p-3 w-full"
                placeholder="Enter a strong 12+ character password"
                value={formData.password}
                onChange={(e) => setFormData({ ...formData, password: e.target.value })}
              />
            </div>

            <button
              type="button"
              disabled={isLoading}
              className="bg-[#8a6a26] text-white py-3 font-bold uppercase hover:bg-black transition-colors disabled:bg-gray-600 mt-2"
              onClick={finalizeEnrollment}
            >
              {isLoading ? 'Enrolling...' : 'Complete Enrollment'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
