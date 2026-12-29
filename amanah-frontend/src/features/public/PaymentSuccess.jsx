import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import api from '../../api';
import orgConfig from '../../config/orgConfig';

const MAX_POLL_ATTEMPTS = 6;
const POLL_INTERVAL_MS = 2500;

/**
 * @param {string} orderId
 * @param {boolean} shouldPoll
 */
function useOrderStatusPolling(orderId, shouldPoll) {
  const [pollState, setPollState] = useState(
    /** @type {{ status: 'idle' | 'polling' | 'SUCCESS' | 'FAILED' | 'TIMEOUT' | 'ERROR'; amount?: number; currency?: string }} */ ({
      status: shouldPoll ? 'polling' : 'idle'
    })
  );

  useEffect(() => {
    if (!shouldPoll || !orderId) return undefined;
    let cancelled = false;
    let attempts = 0;
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;

    const poll = async () => {
      attempts += 1;
      try {
        const { data } = await api.get(`/api/payment/order-status/${encodeURIComponent(orderId)}`);
        if (cancelled) return;
        if (data?.status === 'SUCCESS' || data?.status === 'FAILED') {
          setPollState({ status: data.status, amount: data.amount, currency: data.currency });
          return;
        }
        if (attempts >= MAX_POLL_ATTEMPTS) {
          setPollState({ status: 'TIMEOUT', amount: data?.amount, currency: data?.currency });
          return;
        }
        timer = setTimeout(poll, POLL_INTERVAL_MS);
      } catch {
        if (cancelled) return;
        if (attempts >= MAX_POLL_ATTEMPTS) {
          setPollState({ status: 'ERROR' });
          return;
        }
        timer = setTimeout(poll, POLL_INTERVAL_MS);
      }
    };

    poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [orderId, shouldPoll]);

  return pollState;
}

/**
 * @param {boolean} isConfirmed
 * @param {boolean} isFailed
 * @param {boolean} isPendingState
 */
function resolveHeadingCopy(isConfirmed, isFailed, isPendingState) {
  if (isFailed) return { label: 'Needs Attention', line1: 'Payment Not', line2: 'Completed.' };
  if (isPendingState) return { label: 'Checking Status', line1: 'Confirming', line2: 'Your Payment.' };
  if (isConfirmed) return { label: 'Confirmed', line1: 'Payment Done', line2: 'Successfully.' };
  return { label: 'Receipt', line1: 'Thank You', line2: 'For Supporting.' };
}

/**
 * @param {{ amount?: number | string; paymentId?: string; orderId?: string; currency: string }} details
 */
function ReceiptDetails({ amount, paymentId, orderId, currency }) {
  if (!amount && !paymentId && !orderId) return null;
  return (
    <div className="bg-gray-50 border-2 border-black p-4 mb-6 space-y-2 text-xs font-mono">
      {amount != null && (
        <div className="flex justify-between">
          <span className="text-gray-600 uppercase">Amount</span>
          <span className="font-bold text-[#284D3D]">
            {currency} {amount}
          </span>
        </div>
      )}
      {paymentId && (
        <div className="flex justify-between">
          <span className="text-gray-600 uppercase">Payment ID</span>
          <span className="font-bold break-all">{paymentId}</span>
        </div>
      )}
      {orderId && (
        <div className="flex justify-between">
          <span className="text-gray-600 uppercase">Order ID</span>
          <span className="font-bold break-all">{orderId}</span>
        </div>
      )}
    </div>
  );
}

export default function PaymentSuccess() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const receipt = /** @type {{ amount?: number | string; paymentId?: string; orderId?: string; donorName?: string }} */ (
    location.state || {}
  );
  const orderId = receipt.orderId || searchParams.get('orderId') || '';
  const shouldPoll = Boolean(orderId && !receipt.paymentId);
  const poll = useOrderStatusPolling(orderId, shouldPoll);

  const isConfirmed = Boolean(receipt.paymentId) || poll.status === 'SUCCESS';
  const isFailed = poll.status === 'FAILED';
  const isPendingState = shouldPoll && (poll.status === 'polling' || poll.status === 'TIMEOUT' || poll.status === 'ERROR');
  const displayAmount = receipt.amount ?? poll.amount;
  const displayCurrency = poll.currency || orgConfig.currency;
  const copy = resolveHeadingCopy(isConfirmed, isFailed, isPendingState);

  return (
    <div className="py-24 px-6 md:px-12 lg:px-24">
      <div className="max-w-xl border-2 border-black bg-white p-8 md:p-10 shadow-[8px_8px_0px_0px_#284D3D]">
        <div className="mb-6">
          <span className="text-[#284D3D] font-mono tracking-[0.2em] uppercase text-xs font-bold">
            Transaction
          </span>
          <span className="text-[#8a6a26] font-mono tracking-[0.2em] uppercase text-xs font-bold ml-2">
            {copy.label}
          </span>
        </div>

        <h1 className="text-3xl md:text-5xl font-black uppercase tracking-tighter leading-[0.95] mb-4">
          <span className="text-[#284D3D]">{copy.line1}</span>
          <span className="text-[#8a6a26] block mt-1">{copy.line2}</span>
        </h1>

        <p className="text-sm md:text-base text-gray-700 mb-6" role="status" aria-live="polite">
          {poll.status === 'polling' &&
            'Checking order status with the ledger. Please keep this tab open for a few seconds.'}
          {(poll.status === 'TIMEOUT' || poll.status === 'ERROR') &&
            'Confirmation is still pending. Please do NOT pay again — our webhook will reconcile your order and email your receipt shortly.'}
          {isFailed &&
            'This order was not completed or expired before capture. No duplicate charge was recorded.'}
          {isConfirmed &&
            `Thank you${receipt.donorName ? `, ${receipt.donorName}` : ''}. Your contribution has been verified and recorded on the ${orgConfig.name} ledger. Save this receipt for your records.`}
          {!shouldPoll && !isConfirmed && !isFailed &&
            `Visit the Donate Portal if you need to start a contribution to ${orgConfig.name}.`}
        </p>

        <ReceiptDetails
          amount={displayAmount}
          paymentId={receipt.paymentId}
          orderId={orderId}
          currency={displayCurrency}
        />

        <button
          type="button"
          onClick={() => navigate('/donate', { replace: true })}
          className="w-full p-4 bg-[#284D3D] text-white font-bold uppercase tracking-widest border-2 border-black hover:bg-black transition-all duration-300"
        >
          Return to Donate Portal
        </button>
      </div>
    </div>
  );
}
