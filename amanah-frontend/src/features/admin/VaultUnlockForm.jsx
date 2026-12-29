/**
 * @param {{
 *   vaultForm: { email: string; totpCode: string };
 *   setVaultForm: import('react').Dispatch<import('react').SetStateAction<{ email: string; totpCode: string }>>;
 *   isUnlocking: boolean;
 *   onSubmit: (e: import('react').FormEvent<HTMLFormElement>) => void;
 * }} props
 */
export default function VaultUnlockForm({ vaultForm, setVaultForm, isUnlocking, onSubmit }) {
  return (
    <div className="flex flex-col items-center justify-center h-screen font-mono p-4">
      <form
        onSubmit={onSubmit}
        className="flex flex-col items-center gap-3 w-72 border-2 border-black p-6"
      >
        <h1 className="text-2xl mb-1 font-bold">DASHBOARD VAULT</h1>
        <p className="text-xs text-gray-700 text-center">
          Enter your enrolled admin email and 6-digit authenticator code.
        </p>
        <input
          type="email"
          aria-label="Admin Email"
          className="border-2 border-black p-2 w-full text-sm"
          value={vaultForm.email}
          onChange={(e) => setVaultForm({ ...vaultForm, email: e.target.value })}
          placeholder="Admin Email"
          required
        />
        <input
          type="text"
          aria-label="6-Digit TOTP Code"
          inputMode="numeric"
          maxLength={6}
          className="border-2 border-black p-2 w-full text-sm tracking-widest"
          value={vaultForm.totpCode}
          onChange={(e) => setVaultForm({ ...vaultForm, totpCode: e.target.value })}
          placeholder="6-Digit TOTP Code"
          required
        />
        <button
          type="submit"
          disabled={isUnlocking}
          className="bg-black text-white px-6 py-2 w-full uppercase font-bold disabled:bg-gray-500"
        >
          {isUnlocking ? 'Verifying...' : 'Unlock Access'}
        </button>
      </form>
    </div>
  );
}
