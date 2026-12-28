import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import orgConfig from '../../config/orgConfig';

const REDIRECT_SECONDS = 5;

export default function PaymentSuccess() {
  const navigate = useNavigate();
  const location = useLocation();
  const receipt = location.state || {};
  const [secondsLeft, setSecondsLeft] = useState(REDIRECT_SECONDS);

  useEffect(() => {
    const interval = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    const timeout = setTimeout(() => {
      navigate('/donate', { replace: true });
    }, REDIRECT_SECONDS * 1000);

    return () => {
      clearInterval(interval);
      clearTimeout(timeout);
    };
  }, [navigate]);

  return (
    <div className="py-24 px-6 md:px-12 lg:px-24">
      <div className="max-w-xl border-2 border-black bg-white p-8 md:p-10 shadow-[8px_8px_0px_0px_#284D3D]">
        <div className="mb-6">
          <span className="text-[#284D3D] font-mono tracking-[0.2em] uppercase text-xs font-bold">
            Transaction
          </span>
          <span className="text-[#C5A059] font-mono tracking-[0.2em] uppercase text-xs font-bold ml-2">
            Confirmed
          </span>
        </div>

        <h2 className="text-3xl md:text-5xl font-black uppercase tracking-tighter leading-[0.95] mb-4">
          <span className="text-[#284D3D]">Payment Done</span>
          <span className="text-[#C5A059] block mt-1">Successfully.</span>
        </h2>

        <p className="text-sm md:text-base text-gray-600 mb-6">
          Thank you{receipt.donorName ? `, ${receipt.donorName}` : ''}. Your contribution has been
          verified and recorded on the {orgConfig.name} ledger.
        </p>

        {(receipt.amount || receipt.paymentId || receipt.orderId) && (
          <div className="bg-gray-50 border-2 border-black p-4 mb-6 space-y-2 text-xs font-mono">
            {receipt.amount && (
              <div className="flex justify-between">
                <span className="text-gray-500 uppercase">Amount</span>
                <span className="font-bold text-[#284D3D]">
                  {orgConfig.currency} {receipt.amount}
                </span>
              </div>
            )}
            {receipt.paymentId && (
              <div className="flex justify-between">
                <span className="text-gray-500 uppercase">Payment ID</span>
                <span className="font-bold break-all">{receipt.paymentId}</span>
              </div>
            )}
            {receipt.orderId && (
              <div className="flex justify-between">
                <span className="text-gray-500 uppercase">Order ID</span>
                <span className="font-bold break-all">{receipt.orderId}</span>
              </div>
            )}
          </div>
        )}

        <div className="text-green-700 py-1 mb-6 text-xs font-bold uppercase tracking-wider">
          Redirecting back to Donate Portal in {secondsLeft}s...
        </div>

        <button
          type="button"
          onClick={() => navigate('/donate', { replace: true })}
          className="w-full p-4 bg-[#284D3D] text-white font-bold uppercase tracking-widest border-2 border-black hover:bg-black transition-all duration-300"
        >
          Return to Donate Portal Now
        </button>
      </div>
    </div>
  );
}
