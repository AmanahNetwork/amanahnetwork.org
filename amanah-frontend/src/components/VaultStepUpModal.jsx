/**
 * @param {{
 *   stepUpEmail: string;
 *   setStepUpEmail: (val: string) => void;
 *   totpCode: string;
 *   setTotpCode: (val: string) => void;
 *   stepUpError: string;
 *   isVerifyingStepUp: boolean;
 *   loggingOut: boolean;
 *   onSubmit: (e: import('react').FormEvent<HTMLFormElement>) => void;
 *   onCancel: () => void;
 * }} props
 */
export default function VaultStepUpModal({
  stepUpEmail,
  setStepUpEmail,
  totpCode,
  setTotpCode,
  stepUpError,
  isVerifyingStepUp,
  loggingOut,
  onSubmit,
  onCancel
}) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="vault-stepup-title"
      className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50"
    >
      <form
        onSubmit={onSubmit}
        className="bg-white border-2 border-black p-6 w-full max-w-sm shadow-[8px_8px_0px_0px_rgba(0,0,0,1)] flex flex-col gap-3"
      >
        <h2 id="vault-stepup-title" className="text-lg font-black uppercase">
          Vault Step-Up Required
        </h2>
        <p className="text-xs text-gray-700">
          Enter your admin email and 6-digit authenticator code to authorize this transfer.
        </p>
        <input
          type="email"
          aria-label="Admin Email"
          value={stepUpEmail}
          onChange={(e) => setStepUpEmail(e.target.value)}
          placeholder="Admin Email"
          className="border-2 border-black p-2 text-sm"
          required
        />
        <input
          type="text"
          aria-label="6-Digit TOTP Code"
          inputMode="numeric"
          maxLength={6}
          value={totpCode}
          onChange={(e) => setTotpCode(e.target.value)}
          placeholder="6-Digit TOTP Code"
          className="border-2 border-black p-2 text-sm tracking-widest"
          required
        />
        {stepUpError && <p className="text-xs font-bold text-red-700">{stepUpError}</p>}
        <div className="flex gap-2 mt-2">
          <button
            type="submit"
            disabled={isVerifyingStepUp || loggingOut}
            className="flex-1 bg-black text-white py-2 text-xs font-bold uppercase disabled:bg-gray-500"
          >
            {isVerifyingStepUp ? 'Verifying...' : 'Verify & Retry'}
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="border-2 border-black px-4 py-2 text-xs font-bold uppercase"
          >
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
