import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../../api';
import { formatMoney, orgConfig } from '../../config/orgConfig';

const STATUS_FILTERS = ['ALL', 'PENDING', 'UNDER_REVIEW', 'APPROVED', 'DISBURSED', 'REJECTED'];

/** @type {Record<string, Array<{ toStatus: string; label: string; style: string }>>} */
const NEXT_ACTIONS = {
  PENDING: [
    { toStatus: 'UNDER_REVIEW', label: 'Start Review', style: 'bg-blue-800 text-white' },
    { toStatus: 'REJECTED', label: 'Reject', style: 'bg-red-800 text-white' }
  ],
  UNDER_REVIEW: [
    { toStatus: 'APPROVED', label: 'Approve', style: 'bg-green-800 text-white' },
    { toStatus: 'REJECTED', label: 'Reject', style: 'bg-red-800 text-white' }
  ],
  APPROVED: [
    { toStatus: 'DISBURSED', label: 'Mark Disbursed', style: 'bg-[#284D3D] text-white' },
    { toStatus: 'REJECTED', label: 'Reject', style: 'bg-red-800 text-white' }
  ]
};

const makeKey = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `tr_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

/** @type {Record<string, string>} */
const STATUS_BADGE = {
  PENDING: 'bg-amber-100 text-amber-900',
  UNDER_REVIEW: 'bg-blue-100 text-blue-900',
  APPROVED: 'bg-emerald-100 text-emerald-900',
  DISBURSED: 'bg-green-800 text-white',
  REJECTED: 'bg-red-100 text-red-900'
};

/** @param {{ enabled: boolean; onAuthExpired?: () => void }} props */
export default function AidRequestsPanel({ enabled, onAuthExpired }) {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [page, setPage] = useState(1);
  /** @type {[Record<string, string>, import('react').Dispatch<import('react').SetStateAction<Record<string, string>>>]} */
  const [notes, setNotes] = useState({});
  const [feedback, setFeedback] = useState({ type: '', text: '' });

  const requestsQuery = useQuery({
    queryKey: ['admin', 'aid-requests', statusFilter, page],
    queryFn: async () => {
      /** @type {{ page: number; limit: number; status?: string }} */
      const params = { page, limit: 10 };
      if (statusFilter !== 'ALL') params.status = statusFilter;
      const res = await api.get('/api/admin/disbursements/requests', { params });
      /** @type {Array<{ _id: string; projectTitle: string; beneficiaryEmail: string; status: string; amountRequested?: number; justificationQuery?: string; createdAt?: string }>} */
      const list = Array.isArray(res.data?.items) ? res.data.items : [];
      return {
        items: list,
        pagination: res.data?.pagination || { page: 1, limit: 10, total: 0, totalPages: 1 }
      };
    },
    enabled
  });

  const transitionMutation = useMutation({
    /** @param {{ id: string; toStatus: string; note?: string }} vars */
    mutationFn: async ({ id, toStatus, note }) =>
      api.post(
        `/api/admin/disbursements/requests/${id}/transition`,
        { toStatus, note: note || '' },
        { headers: { 'Idempotency-Key': makeKey() } }
      ),
    onSuccess: (res, vars) => {
      setNotes((prev) => ({ ...prev, [vars.id]: '' }));
      setFeedback({
        type: 'success',
        text: `Request moved to ${res.data?.status || vars.toStatus}.`
      });
      queryClient.invalidateQueries({ queryKey: ['admin', 'aid-requests'] });
    },
    onError: (err) => {
      const apiErr = /** @type {import('../../types/domain').ApiErrorShape} */ (err);
      if (apiErr?.response?.status === 401 || apiErr?.response?.status === 428) {
        onAuthExpired?.();
        return;
      }
      setFeedback({
        type: 'error',
        text: apiErr?.response?.data?.error || 'Failed to update aid request status.'
      });
    }
  });

  const items = requestsQuery.data?.items || [];
  const pagination = requestsQuery.data?.pagination || { page, total: 0, totalPages: 1 };

  return (
    <section aria-label="Aid Requests Review Queue">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <h2 className="text-xl font-bold uppercase">Aid Requests Queue</h2>
        <select
          aria-label="Filter aid requests by status"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="border-2 border-black p-2 text-xs font-bold uppercase font-mono"
        >
          {STATUS_FILTERS.map((s) => (
            <option key={s} value={s}>
              {s.replace(/_/g, ' ')}
            </option>
          ))}
        </select>
      </div>

      {feedback.text && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          className={`mb-4 border-2 p-3 text-xs font-bold ${
            feedback.type === 'success'
              ? 'border-green-700 bg-green-50 text-green-800'
              : 'border-red-700 bg-red-50 text-red-700'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {requestsQuery.error && (
        <div role="alert" className="mb-4 border-2 border-red-700 bg-red-50 p-3 text-xs font-bold">
          {(/** @type {import('../../types/domain').ApiErrorShape} */ (requestsQuery.error))?.response?.data?.error ||
            'Failed to load aid requests.'}
        </div>
      )}

      <div className="space-y-4">
        {requestsQuery.isLoading ? (
          <p className="border-2 border-black p-6 text-center text-sm text-gray-600">
            Loading aid requests...
          </p>
        ) : items.length === 0 ? (
          <p className="border-2 border-black p-6 text-center text-sm text-gray-600">
            No aid requests found for this filter.
          </p>
        ) : (
          items.map((reqItem) => {
            const actions = NEXT_ACTIONS[reqItem.status] || [];
            const id = String(reqItem._id);
            return (
              <article key={id} className="border-2 border-black p-5 bg-white">
                <div className="flex flex-wrap items-start justify-between gap-3 mb-2">
                  <div>
                    <h3 className="font-black text-base uppercase">{reqItem.projectTitle}</h3>
                    <p className="text-xs text-gray-600">
                      {reqItem.beneficiaryEmail} &bull; Ref: {id}
                    </p>
                  </div>
                  <div className="text-right">
                    <span
                      className={`inline-block px-2 py-1 text-[10px] font-bold uppercase ${STATUS_BADGE[reqItem.status] || 'bg-gray-100 text-gray-800'}`}
                    >
                      {String(reqItem.status || 'PENDING').replace(/_/g, ' ')}
                    </span>
                    <p className="font-black text-sm mt-1">
                      {formatMoney(reqItem.amountRequested || 0)}
                    </p>
                  </div>
                </div>
                <p className="text-xs text-gray-700 mb-3">{reqItem.justificationQuery}</p>
                {reqItem.createdAt && (
                  <p className="text-[11px] text-gray-500 mb-3">
                    Submitted {new Date(reqItem.createdAt).toLocaleString(orgConfig.locale)}
                  </p>
                )}
                {actions.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-gray-200">
                    <input
                      type="text"
                      aria-label={`Decision note for ${reqItem.projectTitle}`}
                      placeholder="Optional reviewer note..."
                      value={notes[id] || ''}
                      onChange={(e) => setNotes((prev) => ({ ...prev, [id]: e.target.value }))}
                      className="border border-black px-2 py-1 text-xs flex-1 min-w-[180px]"
                    />
                    {actions.map((act) => (
                      <button
                        key={act.toStatus}
                        type="button"
                        disabled={transitionMutation.isPending}
                        onClick={() =>
                          transitionMutation.mutate({
                            id,
                            toStatus: act.toStatus,
                            note: notes[id] || ''
                          })
                        }
                        className={`px-3 py-1 text-xs font-bold uppercase border border-black hover:bg-black hover:text-white disabled:opacity-50 ${act.style}`}
                      >
                        {act.label}
                      </button>
                    ))}
                  </div>
                )}
              </article>
            );
          })
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs font-bold uppercase">
        <span>
          Page {pagination.page} of {pagination.totalPages} ({pagination.total} requests)
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={pagination.page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="border-2 border-black px-3 py-1 hover:bg-black hover:text-white disabled:opacity-40"
          >
            Prev
          </button>
          <button
            type="button"
            disabled={pagination.page >= pagination.totalPages}
            onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
            className="border-2 border-black px-3 py-1 hover:bg-black hover:text-white disabled:opacity-40"
          >
            Next
          </button>
        </div>
      </div>
    </section>
  );
}
