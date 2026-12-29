import { formatMoney, orgConfig } from '../../config/orgConfig';

/**
 * @param {{
 *   dates: { from: string; to: string };
 *   setDates: import('react').Dispatch<import('react').SetStateAction<{ from: string; to: string }>>;
 *   filter: { actionType: string };
 *   setFilter: import('react').Dispatch<import('react').SetStateAction<{ actionType: string }>>;
 *   setPage: import('react').Dispatch<import('react').SetStateAction<number>>;
 *   recipientEmail: string;
 *   setRecipientEmail: (val: string) => void;
 *   emailStatus: { type: string; msg: string };
 *   isSendingEmail: boolean;
 *   onSendLedgerEmail: () => void;
 *   ledger: Array<{ _id?: string; transactionId?: string; timestamp: string | number; actionType: string; target: string; amount: number }>;
 *   pagination: { page: number; limit?: number; total: number; totalPages: number };
 *   isLoading: boolean;
 * }} props
 */
export default function LedgerPanel({
  dates,
  setDates,
  filter,
  setFilter,
  setPage,
  recipientEmail,
  setRecipientEmail,
  emailStatus,
  isSendingEmail,
  onSendLedgerEmail,
  ledger,
  pagination,
  isLoading
}) {
  return (
    <>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-10">
        <div className="border-2 border-black p-6">
          <h2 className="font-bold mb-4 uppercase">Filter Ledger</h2>
          <div className="flex flex-wrap gap-2">
            <input
              aria-label="From date"
              type="date"
              className="border-2 border-black p-2 text-sm"
              onChange={(e) => {
                setDates({ ...dates, from: e.target.value });
                setPage(1);
              }}
            />
            <input
              aria-label="To date"
              type="date"
              className="border-2 border-black p-2 text-sm"
              onChange={(e) => {
                setDates({ ...dates, to: e.target.value });
                setPage(1);
              }}
            />
            <select
              aria-label="Action type filter"
              className="border-2 border-black p-2 text-sm font-mono"
              onChange={(e) => {
                setFilter({ ...filter, actionType: e.target.value });
                setPage(1);
              }}
            >
              <option value="ALL">All Actions</option>
              <option value="RECEIVED">Received</option>
              <option value="SPENT">Spent</option>
            </select>
          </div>
        </div>
        <div className="border-2 border-black p-6">
          <h2 className="font-bold mb-4 uppercase">Email Audit Ledger Report</h2>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="email"
              aria-label="Recipient email"
              placeholder="auditor@email.com"
              value={recipientEmail}
              onChange={(e) => setRecipientEmail(e.target.value)}
              className="border-2 border-black p-2 text-sm flex-1 outline-none"
            />
            <button
              type="button"
              onClick={onSendLedgerEmail}
              disabled={isSendingEmail}
              className="bg-[#284D3D] text-white px-4 py-2 text-xs font-bold uppercase tracking-wider hover:bg-black disabled:bg-gray-600"
            >
              {isSendingEmail ? 'Sending...' : 'Send Email'}
            </button>
          </div>
          {emailStatus.msg && (
            <p
              role={emailStatus.type === 'error' ? 'alert' : 'status'}
              className={`text-xs font-bold mt-2 ${emailStatus.type === 'success' ? 'text-green-800' : 'text-red-700'}`}
            >
              <span className="font-mono mr-1">
                {emailStatus.type === 'success' ? '[SUCCESS]' : '[ERROR]'}
              </span>
              {emailStatus.msg}
            </p>
          )}
        </div>
      </div>

      <section>
        <h2 className="text-xl font-bold mb-4 uppercase">System Audit Ledger</h2>
        <div className="overflow-x-auto border-2 border-black">
          <table className="w-full text-sm">
            <thead className="bg-black text-white">
              <tr>
                {['Date', 'Action', 'Target', 'Amount', 'Txn ID'].map((h) => (
                  <th key={h} className="p-3 text-left">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={5} className="p-4 text-center text-gray-600">
                    Loading ledger entries...
                  </td>
                </tr>
              ) : ledger.length > 0 ? (
                ledger.map((entry, i) => (
                  <tr
                    key={entry._id || entry.transactionId || i}
                    className="border-b hover:bg-gray-50"
                  >
                    <td className="p-3">
                      {new Date(entry.timestamp).toLocaleString(orgConfig.locale)}
                    </td>
                    <td
                      className={`p-3 font-bold ${entry.actionType === 'RECEIVED' ? 'text-green-800' : 'text-red-700'}`}
                    >
                      {entry.actionType}
                    </td>
                    <td className="p-3">{entry.target}</td>
                    <td className="p-3">{formatMoney(entry.amount)}</td>
                    <td className="p-3 text-xs font-mono text-gray-600">{entry.transactionId}</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={5} className="p-4 text-center text-gray-600">
                    No ledger entries found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs font-bold uppercase">
          <span>
            Page {pagination.page} of {pagination.totalPages} ({pagination.total} entries)
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={pagination.page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="border-2 border-black px-3 py-1 hover:bg-black hover:text-white disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Prev
            </button>
            <button
              type="button"
              disabled={pagination.page >= pagination.totalPages}
              onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
              className="border-2 border-black px-3 py-1 hover:bg-black hover:text-white disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Next
            </button>
          </div>
        </div>
      </section>
    </>
  );
}
