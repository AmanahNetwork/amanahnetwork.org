/**
 * @typedef {{ email: string; otp: string; password: string; name: string }} EnrollFormData
 */

/**
 * @param {{
 *   formData: EnrollFormData;
 *   setFormData: import('react').Dispatch<import('react').SetStateAction<EnrollFormData>>;
 *   isLoading: boolean;
 *   resendCooldown: number;
 *   sendOtp: () => void;
 *   verifyOtp: () => void;
 * }} props
 */
export function EnrollStepOne({
  formData,
  setFormData,
  isLoading,
  resendCooldown,
  sendOtp,
  verifyOtp
}) {
  return (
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
  );
}

/**
 * @param {{
 *   formData: EnrollFormData;
 *   setFormData: import('react').Dispatch<import('react').SetStateAction<EnrollFormData>>;
 *   isLoading: boolean;
 *   finalizeEnrollment: () => void;
 * }} props
 */
export function EnrollStepTwo({ formData, setFormData, isLoading, finalizeEnrollment }) {
  return (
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
  );
}
