import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../../api';
import { useAuth } from '../../context/AuthContext';
import { logoutAndRedirect } from '../../utils/authLogout';
import { formatMoney, orgConfig } from '../../config/orgConfig';
import VaultUnlockForm from './VaultUnlockForm';
import LedgerPanel from './LedgerPanel';
import AidRequestsPanel from './AidRequestsPanel';

export default function Dashboard() {
  const navigate = useNavigate();
  const { vaultUnlocked, isCheckingSession, markVaultUnlocked, resetAuth } = useAuth();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState('ledger');
  const [loggingOut, setLoggingOut] = useState(false);
  const [filter, setFilter] = useState({ actionType: 'ALL' });
  const [dates, setDates] = useState({ from: '', to: '' });
  const [page, setPage] = useState(1);
  const [liveEnabled, setLiveEnabled] = useState(true);
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [vaultError, setVaultError] = useState('');
  const [vaultForm, setVaultForm] = useState({ email: '', totpCode: '' });
  const [recipientEmail, setRecipientEmail] = useState('');
  const [emailStatus, setEmailStatus] = useState({ type: '', msg: '' });
  const [isSendingEmail, setIsSendingEmail] = useState(false);

  /** @param {import('@tanstack/react-query').Query} query */
  const shouldPoll = (query) => {
    if (!vaultUnlocked || !liveEnabled) return false;
    const err = /** @type {import('../../types/domain').ApiErrorShape | null} */ (query.state.error);
    const status = err?.response?.status;
    return status === 401 || status === 428 ? false : 30000;
  };

  const analyticsQuery = useQuery({
    queryKey: ['admin', 'analytics'],
    queryFn: async () =>
      (await api.get('/api/admin/analytics')).data || {
        totalDonated: 0,
        totalSpent: 0,
        balance: 0
      },
    enabled: vaultUnlocked && activeTab === 'ledger',
    refetchInterval: shouldPoll,
    refetchIntervalInBackground: false
  });

  const ledgerQuery = useQuery({
    queryKey: ['admin', 'ledger', dates.from, dates.to, filter.actionType, page],
    queryFn: async () => {
      const res = await api.get('/api/admin/ledger', {
        params: { from: dates.from, to: dates.to, actionType: filter.actionType, page, limit: 50 }
      });
      if (Array.isArray(res.data?.items)) {
        return {
          items: res.data.items,
          pagination: res.data.pagination || {
            page,
            limit: 50,
            total: res.data.items.length,
            totalPages: 1
          }
        };
      }
      const items = Array.isArray(res.data) ? res.data : [];
      return { items, pagination: { page: 1, limit: 50, total: items.length, totalPages: 1 } };
    },
    enabled: vaultUnlocked && activeTab === 'ledger',
    refetchInterval: shouldPoll,
    refetchIntervalInBackground: false
  });

  /** @param {import('react').FormEvent<HTMLFormElement>} [e] */
  const handleUnlock = async (e) => {
    if (e) e.preventDefault();
    setVaultError('');
    const cleanEmail = (vaultForm.email || '').trim().toLowerCase();
    const cleanCode = (vaultForm.totpCode || '').replace(/\s+/g, '');
    if (!cleanEmail || !/^\d{6}$/.test(cleanCode)) {
      setVaultError('Please enter your admin email and a valid 6-digit TOTP code.');
      return;
    }
    setIsUnlocking(true);
    try {
      const response = await api.post('/api/admin/verify-vault', {
        email: cleanEmail,
        totpCode: cleanCode
      });
      if (response.data?.unlocked) {
        setVaultForm((prev) => ({ ...prev, totpCode: '' }));
        markVaultUnlocked({ email: cleanEmail, role: 'ADMIN' });
        queryClient.invalidateQueries({ queryKey: ['admin'] });
      }
    } catch (err) {
      const apiErr = /** @type {import('../../types/domain').ApiErrorShape & { request?: unknown }} */ (err);
      setVaultError(
        apiErr?.response?.data?.error ||
        (apiErr?.request ? 'Cannot connect to backend server.' : `Unlock error: ${apiErr?.message || 'Unknown error'}`)
      );
    } finally {
      setIsUnlocking(false);
    }
  };

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await logoutAndRedirect(navigate, {
        onReset: () => {
          queryClient.clear();
          resetAuth();
        }
      });
    } finally {
      setLoggingOut(false);
    }
  };

  const handleSendLedgerEmail = async () => {
    if (!recipientEmail) {
      setEmailStatus({ type: 'error', msg: 'Please enter a recipient email address.' });
      return;
    }
    setIsSendingEmail(true);
    setEmailStatus({ type: '', msg: '' });
    try {
      const response = await api.post('/api/admin/send-ledger-email', {
        recipientEmail,
        from: dates.from,
        to: dates.to,
        actionType: filter.actionType
      });
      setEmailStatus({ type: 'success', msg: response.data.message });
      setRecipientEmail('');
    } catch (err) {
      const apiErr = /** @type {import('../../types/domain').ApiErrorShape} */ (err);
      if (apiErr?.response?.status === 428 || apiErr?.response?.status === 401) resetAuth();
      setEmailStatus({
        type: 'error',
        msg: apiErr?.response?.data?.error || 'Failed to send ledger email.'
      });
    } finally {
      setIsSendingEmail(false);
    }
  };

  if (isCheckingSession) {
    return (
      <div className="flex flex-col items-center justify-center h-screen font-mono">
        <p className="text-sm uppercase tracking-widest text-gray-700">Checking Vault Session...</p>
      </div>
    );
  }

  if (!vaultUnlocked) {
    return (
      <div>
        {vaultError && (
          <div
            role="alert"
            className="max-w-md mx-auto mt-6 border-2 border-red-700 bg-red-50 p-3 text-xs font-mono font-bold text-red-700"
          >
            {vaultError}
          </div>
        )}
        <VaultUnlockForm
          vaultForm={vaultForm}
          setVaultForm={setVaultForm}
          isUnlocking={isUnlocking}
          onSubmit={handleUnlock}
        />
      </div>
    );
  }

  const analytics = analyticsQuery.data || { totalDonated: 0, totalSpent: 0, balance: 0 };
  const ledger = ledgerQuery.data?.items || [];
  const pagination = ledgerQuery.data?.pagination || {
    page,
    limit: 50,
    total: ledger.length,
    totalPages: 1
  };
  const dataError = /** @type {import('../../types/domain').ApiErrorShape | null} */ (
    analyticsQuery.error || ledgerQuery.error
  );

  return (
    <div className="p-8 max-w-6xl mx-auto font-mono bg-white min-h-screen">
      <header className="mb-8 border-b-2 border-black pb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-4xl font-black uppercase text-[#284D3D]">
            {orgConfig.shortName} Governance
          </h1>
          <p className="text-sm font-bold uppercase tracking-widest text-gray-600">
            Secure Workstation | Authorized
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => queryClient.invalidateQueries({ queryKey: ['admin'] })}
            className="border-2 border-black px-3 py-2 text-xs font-bold uppercase tracking-widest hover:bg-gray-100"
          >
            Refresh
          </button>
          <button
            type="button"
            onClick={() => setLiveEnabled((p) => !p)}
            className="border-2 border-black px-3 py-2 text-xs font-bold uppercase tracking-widest hover:bg-gray-100"
          >
            {liveEnabled ? '● Live (30s)' : '○ Paused'}
          </button>
          <button
            type="button"
            disabled={loggingOut}
            onClick={handleLogout}
            className="border-2 border-black bg-black text-white px-5 py-2 text-xs font-bold uppercase tracking-widest hover:bg-red-700 hover:border-red-700 disabled:opacity-50"
          >
            {loggingOut ? 'Locking...' : 'Lock Vault & Logout'}
          </button>
        </div>
      </header>

      {dataError && (
        <div
          role="alert"
          className="mb-6 border-2 border-red-600 bg-red-50 p-4 text-xs font-bold text-red-700 flex items-center justify-between gap-4"
        >
          <span>{dataError.response?.data?.error || 'Failed to load dashboard data.'}</span>
          <button
            type="button"
            onClick={() => queryClient.invalidateQueries({ queryKey: ['admin'] })}
            className="border border-red-700 px-3 py-1 uppercase hover:bg-red-700 hover:text-white"
          >
            Retry
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
        {[
          { label: 'Total Received', val: analytics.totalDonated, color: 'bg-green-800' },
          { label: 'Total Spent', val: analytics.totalSpent || 0, color: 'bg-red-800' },
          { label: 'Current Reserve', val: analytics.balance, color: 'bg-blue-800' }
        ].map((kpi) => (
          <div key={kpi.label} className={`${kpi.color} text-white p-6 shadow-lg`}>
            <h2 className="text-xs uppercase tracking-widest opacity-90">{kpi.label}</h2>
            <p className="text-3xl font-black mt-2">
              {analyticsQuery.isLoading ? '...' : formatMoney(kpi.val)}
            </p>
          </div>
        ))}
      </div>

      <nav aria-label="Governance sections" className="flex gap-2 mb-8 border-b-2 border-black pb-3">
        {[
          { id: 'ledger', label: 'Ledger & Reports' },
          { id: 'aid-requests', label: 'Aid Requests Queue' }
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-4 py-2 text-xs font-bold uppercase border-2 border-black ${activeTab === tab.id ? 'bg-black text-white' : 'bg-white text-black hover:bg-gray-100'
              }`}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      {activeTab === 'ledger' ? (
        <LedgerPanel
          dates={dates}
          setDates={setDates}
          filter={filter}
          setFilter={setFilter}
          setPage={setPage}
          recipientEmail={recipientEmail}
          setRecipientEmail={setRecipientEmail}
          emailStatus={emailStatus}
          isSendingEmail={isSendingEmail}
          onSendLedgerEmail={handleSendLedgerEmail}
          ledger={ledger}
          pagination={pagination}
          isLoading={ledgerQuery.isLoading}
        />
      ) : (
        <AidRequestsPanel enabled={vaultUnlocked} onAuthExpired={resetAuth} />
      )}
    </div>
  );
}
