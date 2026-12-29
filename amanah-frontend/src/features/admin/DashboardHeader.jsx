import { formatMoney, orgConfig } from '../../config/orgConfig';

/**
 * @param {{
 *   liveEnabled: boolean;
 *   loggingOut: boolean;
 *   dataError: import('../../types/domain').ApiErrorShape | null;
 *   analytics: { totalDonated: number; totalSpent: number; balance: number };
 *   isAnalyticsLoading: boolean;
 *   activeTab: string;
 *   onRefresh: () => void;
 *   onToggleLive: () => void;
 *   onLogout: () => void;
 *   onSelectTab: (tabId: string) => void;
 * }} props
 */
export default function DashboardHeader({
  liveEnabled,
  loggingOut,
  dataError,
  analytics,
  isAnalyticsLoading,
  activeTab,
  onRefresh,
  onToggleLive,
  onLogout,
  onSelectTab
}) {
  return (
    <>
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
            onClick={onRefresh}
            className="border-2 border-black px-3 py-2 text-xs font-bold uppercase tracking-widest hover:bg-gray-100"
          >
            Refresh
          </button>
          <button
            type="button"
            onClick={onToggleLive}
            className="border-2 border-black px-3 py-2 text-xs font-bold uppercase tracking-widest hover:bg-gray-100"
          >
            {liveEnabled ? '● Live (30s)' : '○ Paused'}
          </button>
          <button
            type="button"
            disabled={loggingOut}
            onClick={onLogout}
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
            onClick={onRefresh}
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
              {isAnalyticsLoading ? '...' : formatMoney(kpi.val)}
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
            onClick={() => onSelectTab(tab.id)}
            className={`px-4 py-2 text-xs font-bold uppercase border-2 border-black ${
              activeTab === tab.id ? 'bg-black text-white' : 'bg-white text-black hover:bg-gray-100'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </nav>
    </>
  );
}
