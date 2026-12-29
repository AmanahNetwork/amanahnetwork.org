/**
 * @param {{
 *   formData: import('../types/domain').TransferFormData & { date?: string };
 *   updateField: (key: string, value: string | number) => void;
 *   verifyBankDetails: () => void;
 *   bankNote: { type: string; text: string };
 *   isSubmitting: boolean;
 *   isVerifyingStepUp: boolean;
 *   loggingOut: boolean;
 *   onSubmit: () => void;
 * }} props
 */
export default function TransferAidFields({
  formData,
  updateField,
  verifyBankDetails,
  bankNote,
  isSubmitting,
  isVerifyingStepUp,
  loggingOut,
  onSubmit
}) {
  return (
    <div className="grid grid-cols-1 gap-4">
      <input
        aria-label="Receiving Org Name"
        placeholder="Receiving Org Name"
        value={formData.orgName}
        onChange={(e) => updateField('orgName', e.target.value)}
        className="border-2 p-2"
      />
      <textarea
        aria-label="Complete Address"
        placeholder="Complete Address"
        value={formData.address}
        onChange={(e) => updateField('address', e.target.value)}
        className="border-2 p-2"
      />
      <input
        aria-label="Registration, CSR, or CIN Number"
        placeholder="Registration / CSR / CIN Number"
        value={formData.ciaNumber}
        onChange={(e) => updateField('ciaNumber', e.target.value)}
        className="border-2 p-2"
      />
      <input
        type="number"
        aria-label="Amount"
        min="0"
        step="any"
        placeholder="Amount"
        value={formData.amount}
        onChange={(e) => {
          const raw = e.target.value;
          const parsed = parseFloat(raw);
          updateField('amount', raw === '' || Number.isNaN(parsed) ? '' : Math.max(0, parsed));
        }}
        className="border-2 p-2"
      />
      <input
        type="date"
        aria-label="Date"
        value={new Date().toISOString().split('T')[0]}
        disabled
        className="border-2 p-2 bg-gray-100 cursor-not-allowed text-gray-600"
      />
      <input
        aria-label="Account Number"
        placeholder="Account Number"
        value={formData.accountNumber}
        onChange={(e) => updateField('accountNumber', e.target.value)}
        onBlur={verifyBankDetails}
        className="border-2 p-2"
      />
      <input
        aria-label="IFSC Code"
        placeholder="IFSC Code"
        value={formData.ifscCode}
        onChange={(e) => updateField('ifscCode', e.target.value.toUpperCase())}
        onBlur={verifyBankDetails}
        className="border-2 p-2 uppercase"
      />
      {bankNote.text && (
        <p
          role={bankNote.type === 'error' ? 'alert' : 'status'}
          className={`text-xs font-bold ${
            bankNote.type === 'success'
              ? 'text-green-800'
              : bankNote.type === 'error'
                ? 'text-red-700'
                : 'text-amber-800'
          }`}
        >
          {bankNote.text}
        </p>
      )}
      <input
        type="email"
        aria-label="Receiving Org Email"
        placeholder="Receiving Org Email"
        value={formData.email}
        onChange={(e) => updateField('email', e.target.value)}
        className="border-2 p-2"
      />
      <button
        type="button"
        onClick={onSubmit}
        disabled={isSubmitting || isVerifyingStepUp || loggingOut}
        className="bg-black text-white p-4 font-bold hover:bg-green-800 transition disabled:bg-gray-600 disabled:cursor-not-allowed"
      >
        {isSubmitting ? 'PROCESSING TRANSFER...' : 'EXECUTE SECURE TRANSFER'}
      </button>
    </div>
  );
}
