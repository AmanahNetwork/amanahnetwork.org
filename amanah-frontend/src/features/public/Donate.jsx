import { Link } from 'react-router-dom';
import orgConfig from '../../config/orgConfig';
import { useDonateFlow } from './useDonateFlow';

export default function Donate() {
  const {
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
  } = useDonateFlow();

  return (
    <div className="py-24 px-6 md:px-12 lg:px-24">
      <header className="mb-12 text-left">
        <div className="mb-6">
          <span className="text-[#284D3D] font-mono tracking-[0.2em] uppercase text-xs font-bold">
            Secure
          </span>
          <span className="text-[#8a6a26] font-mono tracking-[0.2em] uppercase text-xs font-bold ml-2">
            Portal
          </span>
        </div>
        <h1 className="text-4xl md:text-6xl font-black uppercase tracking-tighter leading-[0.9] mb-6">
          <span className="text-[#284D3D]">Unified</span>
          <span className="text-[#8a6a26] ml-3">Transaction Engine.</span>
        </h1>
        <p className="text-lg text-gray-700 max-w-xl">
          Your contribution directly drives the high-transparency foundation network.
        </p>
      </header>

      {message.text && (
        <div
          role="status"
          aria-live="polite"
          className={`mb-8 font-bold uppercase tracking-widest text-xs max-w-xl ${
            message.type === 'success'
              ? 'text-green-800 py-1'
              : 'p-4 border bg-red-50 text-red-700 border-red-200'
          }`}
        >
          <span className="font-mono mr-2">
            {message.type === 'success' ? '[SUCCESS]' : '[ERROR]'}
          </span>
          {message.text}
        </div>
      )}

      <form onSubmit={handleDonation} className="space-y-6 max-w-xl">
        <div>
          <div className="flex justify-between items-center mb-2">
            <label
              htmlFor="donor-name"
              className="block text-xs font-bold uppercase tracking-widest"
            >
              Full Name
            </label>
            <span
              className={`text-[10px] font-mono ${donorName.length >= 25 ? 'text-red-700 font-bold' : 'text-gray-600'}`}
            >
              {donorName.length}/25
            </span>
          </div>
          <input
            id="donor-name"
            type="text"
            value={donorName}
            maxLength={25}
            onChange={(e) => setDonorName(e.target.value.slice(0, 25))}
            required
            placeholder="Your Full Name (Max 25 characters)"
            className="w-full p-4 border-2 border-black focus:border-[#C5A059] outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="donor-mobile"
            className="block text-xs font-bold uppercase tracking-widest mb-2"
          >
            Mobile Number
          </label>
          <input
            id="donor-mobile"
            type="tel"
            value={mobileNumber}
            onChange={(e) => setMobileNumber(e.target.value.replace(/[^0-9]/g, ''))}
            placeholder="Enter 10-digit mobile number"
            maxLength={10}
            required
            className="w-full p-4 border-2 border-black focus:border-[#C5A059] outline-none transition-colors"
          />
        </div>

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

        <div className="flex items-center space-x-3 py-2">
          <input
            type="checkbox"
            id="terms"
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
            required
            className="w-5 h-5 accent-[#284D3D]"
          />
          <label
            htmlFor="terms"
            className="text-xs font-bold uppercase tracking-widest cursor-pointer"
          >
            I agree to the
            <Link
              to="/terms"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#8a6a26] underline ml-1"
            >
              Terms &amp; Conditions
            </Link>
          </label>
        </div>

        <button
          type="submit"
          disabled={isLoading || !agreed || !isEmailVerified}
          className="w-full p-4 bg-[#284D3D] text-white font-bold uppercase tracking-widest border-2 border-black hover:bg-black transition-all duration-300 disabled:bg-gray-600 disabled:cursor-not-allowed"
        >
          {isLoading
            ? 'Processing securely...'
            : !isEmailVerified
              ? 'Verify Email via OTP First'
              : 'Authorize Donation'}
        </button>
      </form>
    </div>
  );
}
