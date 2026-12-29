import orgConfig from '../../config/orgConfig';

/**
 * @param {{
 *   donorEmail: string;
 *   setDonorEmail: (value: string) => void;
 *   otp: string;
 *   setOtp: (value: string) => void;
 *   otpSent: boolean;
 *   setOtpSent: (value: boolean) => void;
 *   isEmailVerified: boolean;
 *   setIsEmailVerified: (value: boolean) => void;
 *   isSendingOtp: boolean;
 *   isVerifyingOtp: boolean;
 *   resendCooldown: number;
 *   setResendCooldown: (value: number) => void;
 *   handleSendOtp: (e: import('react').MouseEvent<HTMLButtonElement>) => void;
 *   handleVerifyOtp: () => void;
 *   amount: string;
 *   setAmount: (value: string) => void;
 * }} props
 */
export default function DonateEmailVerification({
  donorEmail,
  setDonorEmail,
  otp,
  setOtp,
  otpSent,
  setOtpSent,
  isEmailVerified,
  setIsEmailVerified,
  isSendingOtp,
  isVerifyingOtp,
  resendCooldown,
  setResendCooldown,
  handleSendOtp,
  handleVerifyOtp,
  amount,
  setAmount
}) {
  return (
    <>
      <div>
        <label
          htmlFor="donor-email"
          className="block text-xs font-bold uppercase tracking-widest mb-2"
        >
          Email Address
        </label>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            id="donor-email"
            type="email"
            value={donorEmail}
            onChange={(e) => {
              setDonorEmail(e.target.value);
              setIsEmailVerified(false);
              setOtpSent(false);
              setResendCooldown(0);
            }}
            required
            disabled={isEmailVerified}
            placeholder="you@domain.com"
            className="w-full p-4 border-2 border-black focus:border-[#C5A059] outline-none transition-colors disabled:bg-gray-100"
          />
          {!isEmailVerified && (
            <button
              type="button"
              onClick={handleSendOtp}
              disabled={isSendingOtp || !donorEmail || resendCooldown > 0}
              className="px-6 py-4 bg-[#284D3D] text-white font-bold uppercase tracking-widest border-2 border-black hover:bg-black transition-all whitespace-nowrap disabled:bg-gray-600"
            >
              {isSendingOtp
                ? 'Sending...'
                : resendCooldown > 0
                  ? `Resend in ${resendCooldown}s`
                  : otpSent
                    ? 'Resend OTP'
                    : 'Send OTP'}
            </button>
          )}
        </div>
      </div>

      {otpSent && !isEmailVerified && (
        <div className="bg-gray-50 border-2 border-black p-4 space-y-3">
          <label
            htmlFor="donor-otp"
            className="block text-xs font-bold uppercase tracking-widest"
          >
            Enter 6-Digit OTP Sent to Your Email
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              id="donor-otp"
              type="text"
              inputMode="numeric"
              value={otp}
              onChange={(e) => setOtp(e.target.value)}
              placeholder="123456"
              maxLength={6}
              className="w-full p-3 border-2 border-black outline-none font-mono"
            />
            <button
              type="button"
              onClick={handleVerifyOtp}
              disabled={isVerifyingOtp || !otp}
              className="px-6 py-3 bg-[#8a6a26] text-white font-bold uppercase tracking-widest border-2 border-black hover:bg-black transition-all whitespace-nowrap disabled:bg-gray-600"
            >
              {isVerifyingOtp ? 'Verifying...' : 'Verify OTP'}
            </button>
          </div>
        </div>
      )}

      {isEmailVerified && (
        <div className="text-green-800 py-1 text-xs font-bold uppercase tracking-wider">
          [VERIFIED] Email Verified: {donorEmail}
        </div>
      )}

      <div>
        <label
          htmlFor="donor-amount"
          className="block text-xs font-bold uppercase tracking-widest mb-2"
        >
          Donation Amount ({orgConfig.currency})
        </label>
        <input
          id="donor-amount"
          type="number"
          value={amount}
          onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ''))}
          min="1"
          required
          placeholder="Enter amount"
          className="w-full p-4 border-2 border-black focus:border-[#C5A059] outline-none transition-colors"
        />
      </div>
    </>
  );
}
