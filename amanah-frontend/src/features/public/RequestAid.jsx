import { useState } from 'react';
import api from '../../api';
import orgConfig from '../../config/orgConfig';

export default function RequestAid() {
  const [email, setEmail] = useState('');
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [justificationQuery, setJustificationQuery] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [status, setStatus] = useState({ type: '', text: '', requestId: '' });

  /** @param {import('react').FormEvent<HTMLFormElement>} e */
  const handleRequestSubmit = async (e) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (Number(amount) <= 0) {
      setStatus({
        type: 'error',
        text: `Invalid amount. Funding request must be greater than ${orgConfig.currencySymbol}0.`,
        requestId: ''
      });
      return;
    }

    setIsSubmitting(true);
    setStatus({ type: '', text: '', requestId: '' });

    try {
      const res = await api.post('/api/disbursements/request', {
        beneficiaryEmail: email.trim(),
        projectTitle: title.trim(),
        amountRequested: Number(amount),
        justificationQuery: justificationQuery.trim()
      });

      const refId = res?.data?.requestId ? String(res.data.requestId) : '';
      setStatus({
        type: 'success',
        text: refId
          ? `Allocation proposal logged for board analysis. Reference ID: ${refId}`
          : 'Allocation proposal logged cleanly for board analysis.',
        requestId: refId
      });
      setEmail('');
      setTitle('');
      setAmount('');
      setJustificationQuery('');
    } catch (err) {
      const apiErr = /** @type {import('../../types/domain').ApiErrorShape} */ (err);
      console.error(err);
      setStatus({
        type: 'error',
        text:
          apiErr?.response?.data?.error ||
          'Registration failure. Verify parameter requirements and try again.',
        requestId: ''
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="py-24 px-6 md:px-12 lg:px-24">
      <header className="mb-12 text-left">
        <div className="mb-6 flex gap-2">
          <span className="text-[#284D3D] font-mono tracking-[0.2em] uppercase text-xs font-bold">
            Beneficiary
          </span>
          <span className="text-[#8a6a26] font-mono tracking-[0.2em] uppercase text-xs font-bold">
            Portal
          </span>
        </div>
        <h1 className="text-4xl md:text-6xl font-black uppercase tracking-tighter leading-[0.9] mb-6">
          Allocation
          <br /> Request.
        </h1>
        <p className="text-lg text-gray-700 max-w-xl">
          Submit clear technical metrics regarding your funding needs below.
        </p>
      </header>

      {status.text && (
        <div
          role={status.type === 'error' ? 'alert' : 'status'}
          aria-live="polite"
          className={`p-4 mb-8 font-bold uppercase tracking-widest text-xs border max-w-xl break-words ${status.type === 'success' ? 'bg-green-50 text-green-800 border-green-300' : 'bg-red-50 text-red-700 border-red-300'}`}
        >
          <span className="font-mono mr-2">
            {status.type === 'success' ? '[SUCCESS]' : '[ERROR]'}
          </span>{' '}
          {status.text}
        </div>
      )}

      <form onSubmit={handleRequestSubmit} className="space-y-8 max-w-xl">
        <div>
          <label
            htmlFor="aid-email"
            className="block text-xs font-bold uppercase tracking-widest mb-2"
          >
            Email Address
          </label>
          <input
            id="aid-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            className="w-full p-4 border-2 border-black focus:border-[#8a6a26] outline-none transition-colors"
          />
        </div>

        <div>
          <label
            htmlFor="aid-title"
            className="block text-xs font-bold uppercase tracking-widest mb-2"
          >
            Initiative Project Title
          </label>
          <input
            id="aid-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
            className="w-full p-4 border-2 border-black focus:border-[#8a6a26] outline-none transition-colors"
          />
        </div>

        <div>
          <label
            htmlFor="aid-amount"
            className="block text-xs font-bold uppercase tracking-widest mb-2"
          >
            Target Funding Required ({orgConfig.currency})
          </label>
          <input
            id="aid-amount"
            type="number"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ''))}
            min="1"
            required
            className="w-full p-4 border-2 border-black focus:border-[#8a6a26] outline-none transition-colors"
          />
        </div>

        <div>
          <label
            htmlFor="aid-justification"
            className="block text-xs font-bold uppercase tracking-widest mb-2"
          >
            Detailed Request Query & Impact Justification
          </label>
          <textarea
            id="aid-justification"
            value={justificationQuery}
            onChange={(e) => setJustificationQuery(e.target.value)}
            required
            rows={4}
            placeholder="Describe explicitly how these reserve elements will be deployed..."
            className="w-full p-4 border-2 border-black focus:border-[#8a6a26] outline-none transition-colors resize-none"
          />
        </div>

        <button
          type="submit"
          disabled={isSubmitting}
          className="w-full p-4 bg-[#8a6a26] text-white font-bold uppercase tracking-widest border-2 border-black hover:bg-black transition-all duration-300 disabled:bg-gray-600 disabled:cursor-not-allowed"
        >
          {isSubmitting ? 'Submitting...' : 'File Allocation Request'}
        </button>
      </form>
    </div>
  );
}
