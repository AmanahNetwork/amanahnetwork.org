import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../../api';
import { useAuth } from '../../context/AuthContext';
import { logoutAndRedirect } from '../../utils/authLogout';
import { formatMoney, orgConfig } from '../../config/orgConfig';

export default function Dashboard() {
  const navigate = useNavigate();
  const { vaultUnlocked, isCheckingSession, markVaultUnlocked, resetAuth } = useAuth();
  const queryClient = useQueryClient();
  const [loggingOut, setLoggingOut] = useState(false);

  const [filter, setFilter] = useState({ actionType: 'ALL' });
  const [dates, setDates] = useState({ from: '', to: '' });
  const [liveEnabled, setLiveEnabled] = useState(true);

  const shouldPoll = (query) => {
    if (!vaultUnlocked || !liveEnabled) return false;
    const status = query.state.error?.response?.status;
    if (status === 401 || status === 428) return false;
    return 5000;
  };

  const [isUnlocking, setIsUnlocking] = useState(false);
  const [vaultForm, setVaultForm] = useState({ email: '', totpCode: '' });

  const [recipientEmail, setRecipientEmail] = useState('');
  const [emailStatus, setEmailStatus] = useState({ type: '', msg: '' });
  const [isSendingEmail, setIsSendingEmail] = useState(false);

  const analyticsQuery = useQuery({
    queryKey: ['admin', 'analytics'],
    queryFn: async () => {
      const res = await api.get('/api/admin/analytics');
      return res.data || { totalDonated: 0, totalSpent: 0, balance: 0 };
    },
    enabled: vaultUnlocked,
    refetchInterval: shouldPoll,
    refetchIntervalInBackground: false
  });

  const ledgerQuery = useQuery({
    queryKey: ['admin', 'ledger', dates.from, dates.to, filter.actionType],
    queryFn: async () => {
      const res = await api.get('/api/admin/ledger', {
        params: { from: dates.from, to: dates.to, actionType: filter.actionType }
      });
      if (Array.isArray(res.data?.items)) return res.data.items;
      if (Array.isArray(res.data)) return res.data;
      return [];
    },
    enabled: vaultUnlocked,
    refetchInterval: shouldPoll,
    refetchIntervalInBackground: false
  });

  const handleUnlock = async (e) => {
    if (e) e.preventDefault();
    const cleanEmail = (vaultForm.email || '').trim().toLowerCase();
    const cleanCode = (vaultForm.totpCode || '').replace(/\s+/g, '');

    if (!cleanEmail || !/^\d{6}$/.test(cleanCode)) {
      alert('Please enter your admin email and a valid 6-digit TOTP code.');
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
      console.error('Vault Unlock Error:', err);
      if (err.response) {
        alert(err.response.data?.error || 'Invalid or expired TOTP code.');
      } else if (err.request) {
        alert('Cannot connect to backend server. Please verify the backend API is running.');
      } else {
        alert('Unlock error: ' + err.message);
      }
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
      if (err.response?.status === 428 || err.response?.status === 401) {
        resetAuth();
      }
      setEmailStatus({ type: 'error', msg: err.response?.data?.error || 'Failed to send ledger email.' });
    } finally {
      setIsSendingEmail(false);
    }
  };

  if (isCheckingSession) {
    return (
      <div className="flex flex-col items-center justify-center h-screen font-mono">
        <p className="text-sm uppercase tracking-widest text-gray-600">Checking Vault Session...</p>
      </div>
    );
  }

  if (!vaultUnlocked) {
    return (
      <div className="flex flex-col items-center justify-center h-screen font-mono p-4">
        <form onSubmit={handleUnlock} className="flex flex-col items-center gap-3 w-72 border-2 border-black p-6">
          <h1 className="text-2xl mb-1 font-bold">DASHBOARD VAULT</h1>
          <p className="text-xs text-gray-600 text-center">
            Enter your enrolled admin email and 6-digit authenticator code.
          </p>
          <input
            type="email"
            className="border-2 border-black p-2 w-full text-sm"
            value={vaultForm.email}
            onChange={(e) => setVaultForm({ ...vaultForm, email: e.target.value })}
            placeholder="Admin Email"
            required
          />
          <input
            type="text"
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
            className="bg-black text-white px-6 py-2 w-full uppercase font-bold disabled:bg-gray-400"
          >
            {isUnlocking ? 'Verifying...' : 'Unlock Access'}
          </button>
        </form>
      </div>
    );
  }

  const analytics = analyticsQuery.data || { totalDonated: 0, totalSpent: 0, balance: 0 };
  const ledger = ledgerQuery.data || [];
  const dataError = analyticsQuery.error || ledgerQuery.error;

  return (
    <div className="p-8 max-w-6xl mx-auto font-mono bg-white min-h-screen">
      <header className="mb-10 border-b-2 border-black pb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-4xl font-black uppercase text-[#284D3D]">{orgConfig.shortName} Governance</h1>
          <p className="text-sm font-bold uppercase tracking-widest text-gray-500">Secure Workstation | Authorized</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setLiveEnabled((prev) => !prev)}
            className="border-2 border-black px-3 py-2 text-xs font-bold uppercase tracking-widest hover:bg-gray-100 transition-colors"
          >
            {liveEnabled ? '● Live (5s)' : '○ Paused'}
          </button>
          <button
            type="button"
            disabled={loggingOut}
            onClick={handleLogout}
            className="border-2 border-black bg-black text-white px-5 py-2 text-xs font-bold uppercase tracking-widest hover:bg-red-700 hover:border-red-700 transition-colors disabled:opacity-50"
          >
            {loggingOut ? 'Locking...' : 'Lock Vault & Logout'}
          </button>
        </div>
      </header>

      {dataError && (
        <div className="mb-6 border-2 border-red-600 bg-red-50 p-4 text-xs font-bold text-red-700 flex items-center justify-between gap-4">
          <span>{dataError.response?.data?.error || 'Failed to load dashboard data.'}</span>
          <button
            type="button"
            onClick={() => queryClient.invalidateQueries({ queryKey: ['admin'] })}
            className="border border-red-700 px-3 py-1 uppercase hover:bg-red-700 hover:text-white transition-colors"
          >
            Retry
          </button>
        </div>
      )}

      {/* KPI Section */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-10">
        {[
          { label: 'Total Received', val: analytics.totalDonated, color: 'bg-green-700' },
          { label: 'Total Spent', val: analytics.totalSpent || 0, color: 'bg-red-700' },
          { label: 'Current Reserve', val: analytics.balance, color: 'bg-blue-700' }
        ].map((kpi) => (
          <div key={kpi.label} className={`${kpi.color} text-white p-6 shadow-lg`}>
            <h3 className="text-xs uppercase tracking-widest opacity-80">{kpi.label}</h3>
            <p className="text-3xl font-black mt-2">
              {analyticsQuery.isLoading ? '...' : formatMoney(kpi.val)}
            </p>
          </div>
        ))}
      </div>

      {/* Filter & Email Ledger Interface */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-10">
        <div className="border-2 border-black p-6">
          <h2 className="font-bold mb-4 uppercase">Filter Ledger</h2>
          <div className="flex flex-wrap gap-2">
            <input
              type="date"
              className="border-2 border-black p-2 text-sm"
              onChange={(e) => setDates({ ...dates, from: e.target.value })}
            />
            <input
              type="date"
              className="border-2 border-black p-2 text-sm"
              onChange={(e) => setDates({ ...dates, to: e.target.value })}
            />
            <select
              className="border-2 border-black p-2 text-sm font-mono"
              onChange={(e) => setFilter({ ...filter, actionType: e.target.value })}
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
              placeholder="auditor@email.com"
              value={recipientEmail}
              onChange={(e) => setRecipientEmail(e.target.value)}
              className="border-2 border-black p-2 text-sm flex-1 outline-none"
            />
            <button
              onClick={handleSendLedgerEmail}
              disabled={isSendingEmail}
              className="bg-[#284D3D] text-white px-4 py-2 text-xs font-bold uppercase tracking-wider hover:bg-black transition-colors disabled:bg-gray-400"
            >
              {isSendingEmail ? 'Sending...' : 'Send Email'}
            </button>
          </div>
          {emailStatus.msg && (
            <p className={`text-xs font-bold mt-2 ${emailStatus.type === 'success' ? 'text-green-700' : 'text-red-600'}`}>
              <span className="font-mono mr-1">{emailStatus.type === 'success' ? '[SUCCESS]' : '[ERROR]'}</span>{' '}
              {emailStatus.msg}
            </p>
          )}
        </div>
      </div>

      {/* Audit Ledger */}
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
              {ledgerQuery.isLoading ? (
                <tr>
                  <td colSpan="5" className="p-4 text-center text-gray-500">
                    Loading ledger entries...
                  </td>
                </tr>
              ) : ledger.length > 0 ? (
                ledger.map((entry, i) => (
                  <tr key={entry._id || entry.transactionId || i} className="border-b hover:bg-gray-50">
                    <td className="p-3">{new Date(entry.timestamp).toLocaleString('en-IN')}</td>
                    <td
                      className={`p-3 font-bold ${
                        entry.actionType === 'RECEIVED' ? 'text-green-600' : 'text-red-600'
                      }`}
                    >
                      {entry.actionType}
                    </td>
                    <td className="p-3">{entry.target}</td>
                    <td className="p-3">₹{Number(entry.amount || 0).toLocaleString('en-IN')}</td>
                    <td className="p-3 text-xs font-mono text-gray-500">{entry.transactionId}</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan="5" className="p-4 text-center text-gray-500">
                    No ledger entries found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
