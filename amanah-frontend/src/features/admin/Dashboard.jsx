import { useState, useEffect, useCallback } from 'react';
import api from '../../api';

export default function Dashboard() {
  // 1. STATE MANAGEMENT (Hooks must be at the top level)
  const [ledger, setLedger] = useState([]);
  const [analytics, setAnalytics] = useState({ totalDonated: 0, totalSpent: 0, balance: 0 });
  const [filter, setFilter] = useState({ from: '', to: '', actionType: 'ALL' });
  const [dates, setDates] = useState({ from: '', to: '' });

  // TOTP Step-Up Vault state (cookie-backed; no static governanceKey storage)
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [isCheckingSession, setIsCheckingSession] = useState(true);
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [vaultForm, setVaultForm] = useState({
    email: '',
    totpCode: ''
  });

  const [recipientEmail, setRecipientEmail] = useState('');
  const [emailStatus, setEmailStatus] = useState({ type: '', msg: '' });
  const [isSendingEmail, setIsSendingEmail] = useState(false);

  const fetchVaultData = useCallback(async () => {
    const [analyticsRes, ledgerRes] = await Promise.all([
      api.get('/api/admin/analytics'),
      api.get('/api/admin/ledger', {
        params: { from: dates.from, to: dates.to, actionType: filter.actionType }
      })
    ]);

    setAnalytics(analyticsRes.data || { totalDonated: 0, totalSpent: 0, balance: 0 });
    const items = Array.isArray(ledgerRes.data?.items)
      ? ledgerRes.data.items
      : Array.isArray(ledgerRes.data)
        ? ledgerRes.data
        : [];
    setLedger(items);
  }, [dates.from, dates.to, filter.actionType]);

  // 2. SESSION RESTORE & FETCH LOGIC
  useEffect(() => {
    localStorage.removeItem('governanceKey');
    sessionStorage.removeItem('dashboardAuth');

    let active = true;
    const checkAccess = async () => {
      try {
        await api.get('/api/admin/check-access');
        await fetchVaultData();
        if (active) setIsUnlocked(true);
      } catch (err) {
        if (active) {
          setIsUnlocked(false);
          if (err.response?.status !== 401 && err.response?.status !== 428) {
            console.error('Session check failed:', err);
          }
        }
      } finally {
        if (active) setIsCheckingSession(false);
      }
    };

    checkAccess();
    return () => {
      active = false;
    };
  }, [fetchVaultData]);

  useEffect(() => {
    if (!isUnlocked) return;
    let active = true;
    const syncVaultData = async () => {
      try {
        const [analyticsRes, ledgerRes] = await Promise.all([
          api.get('/api/admin/analytics'),
          api.get('/api/admin/ledger', {
            params: { from: dates.from, to: dates.to, actionType: filter.actionType }
          })
        ]);
        if (!active) return;
        setAnalytics(analyticsRes.data || { totalDonated: 0, totalSpent: 0, balance: 0 });
        const items = Array.isArray(ledgerRes.data?.items)
          ? ledgerRes.data.items
          : Array.isArray(ledgerRes.data)
            ? ledgerRes.data
            : [];
        setLedger(items);
      } catch (err) {
        if (!active) return;
        const status = err.response?.status;
        if (status === 428 || status === 401 || status === 403) {
          setIsUnlocked(false);
        } else {
          console.error('Sync Error:', err);
        }
      }
    };
    syncVaultData();
    return () => {
      active = false;
    };
  }, [isUnlocked, dates.from, dates.to, filter.actionType]);

  // 3. THE VAULT GATE (TOTP Step-Up)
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
        setIsUnlocked(true);
        await fetchVaultData();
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
      if (err.response?.status === 428) {
        setIsUnlocked(false);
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

  if (!isUnlocked) {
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

  return (
    <div className="p-8 max-w-6xl mx-auto font-mono bg-white min-h-screen">
      <header className="mb-10 border-b-2 border-black pb-6">
        <h1 className="text-4xl font-black uppercase text-[#284D3D]">Amanah Governance</h1>
        <p className="text-sm font-bold uppercase tracking-widest text-gray-500">Secure Workstation | Authorized</p>
      </header>

      {/* KPI Section */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-10">
        {[
          { label: 'Total Received', val: analytics.totalDonated, color: 'bg-green-700' },
          { label: 'Total Spent', val: analytics.totalSpent || 0, color: 'bg-red-700' },
          { label: 'Current Reserve', val: analytics.balance, color: 'bg-blue-700' }
        ].map((kpi) => (
          <div key={kpi.label} className={`${kpi.color} text-white p-6 shadow-lg`}>
            <h3 className="text-xs uppercase tracking-widest opacity-80">{kpi.label}</h3>
            <p className="text-3xl font-black mt-2">₹{Number(kpi.val || 0).toLocaleString('en-IN')}</p>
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
              {ledger && ledger.length > 0 ? (
                ledger.map((entry, i) => (
                  <tr key={entry._id || entry.transactionId || i} className="border-b hover:bg-gray-50">
                    <td className="p-3">{new Date(entry.timestamp).toLocaleString('en-IN')}</td>
                    <td
                      className={`p-3 font-bold ${entry.actionType === 'RECEIVED' ? 'text-green-600' : 'text-red-600'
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