import { Link } from 'react-router-dom';
import { useDonateFlow } from './useDonateFlow';
import DonateEmailVerification from './DonateEmailVerification';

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
    pendingOrderId,
    clearPendingOrder,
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

      {pendingOrderId && (
        <div
          role="status"
          className="mb-8 max-w-xl p-4 border-2 border-[#8a6a26] bg-amber-50 text-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
        >
          <span>
            Have an unfinished payment (<strong>{pendingOrderId}</strong>)? Check its status before
            paying again.
          </span>
          <div className="flex gap-2 shrink-0">
            <Link
              to={`/payment-success?orderId=${encodeURIComponent(pendingOrderId)}`}
              className="px-3 py-1.5 bg-[#284D3D] text-white font-bold uppercase tracking-wider"
            >
              Check Status
            </Link>
            <button
              type="button"
              onClick={clearPendingOrder}
              className="px-3 py-1.5 border border-black font-bold uppercase tracking-wider bg-white"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {message.text && (
        <div
          role={message.type === 'error' ? 'alert' : 'status'}
          aria-live={message.type === 'error' ? 'assertive' : 'polite'}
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
              className={`text-[10px] font-mono ${donorName.length >= 100 ? 'text-red-700 font-bold' : 'text-gray-600'}`}
            >
              {donorName.length}/100
            </span>
          </div>
          <input
            id="donor-name"
            type="text"
            value={donorName}
            maxLength={100}
            onChange={(e) => setDonorName(e.target.value.slice(0, 100))}
            required
            placeholder="Your Full Name"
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

        <DonateEmailVerification
          donorEmail={donorEmail}
          setDonorEmail={setDonorEmail}
          otp={otp}
          setOtp={setOtp}
          otpSent={otpSent}
          setOtpSent={setOtpSent}
          isEmailVerified={isEmailVerified}
          setIsEmailVerified={setIsEmailVerified}
          isSendingOtp={isSendingOtp}
          isVerifyingOtp={isVerifyingOtp}
          resendCooldown={resendCooldown}
          setResendCooldown={setResendCooldown}
          handleSendOtp={handleSendOtp}
          handleVerifyOtp={handleVerifyOtp}
          amount={amount}
          setAmount={setAmount}
        />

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
