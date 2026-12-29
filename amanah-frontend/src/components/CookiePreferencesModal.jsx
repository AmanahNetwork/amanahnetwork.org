import { orgConfig } from '../config/orgConfig';

/**
 * @param {{
 *   preferences: import('../types/domain').CookiePreferences;
 *   setPreferences: import('react').Dispatch<import('react').SetStateAction<import('../types/domain').CookiePreferences>>;
 *   onClose: () => void;
 *   onRejectAll: () => void;
 *   onSaveCustom: () => void;
 * }} props
 */
export default function CookiePreferencesModal({
  preferences,
  setPreferences,
  onClose,
  onRejectAll,
  onSaveCustom
}) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cookie-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
    >
      <div className="bg-white text-gray-900 rounded-2xl max-w-xl w-full p-6 md:p-8 shadow-2xl border border-gray-200 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-gray-200 pb-4 mb-6">
          <div>
            <span className="text-[#284D3D] font-mono tracking-widest text-xs font-bold uppercase">
              {orgConfig.name} Governance
            </span>
            <h2 id="cookie-modal-title" className="text-2xl font-black uppercase text-gray-900">
              Cookie Settings
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-gray-600 hover:text-gray-900 p-2 text-xl font-bold rounded-lg"
            aria-label="Close modal"
          >
            ✕
          </button>
        </div>

        <p className="text-sm text-gray-700 mb-6 leading-relaxed">
          Manage your cookie preferences. Essential cookies are required for fundamental governance,
          security, and administrative features and cannot be deactivated.
        </p>

        <div className="space-y-4 divide-y divide-gray-100">
          <div className="pt-3 first:pt-0 flex items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-bold text-gray-900 uppercase tracking-tight">
                1. Strictly Necessary Cookies
              </h3>
              <p className="text-xs text-gray-600 mt-1">
                Required for session verification, CSRF defense, and secure cryptographic ledger
                access.
              </p>
            </div>
            <span className="text-xs font-mono font-bold bg-[#284D3D]/10 text-[#284D3D] px-3 py-1 rounded-full shrink-0">
              Always Active
            </span>
          </div>

          <div className="pt-4 flex items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-bold text-gray-900 uppercase tracking-tight">
                2. Analytics &amp; Performance
              </h3>
              <p className="text-xs text-gray-600 mt-1">
                Helps us understand platform usage to optimize aid verification and donor
                experiences.
              </p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer shrink-0">
              <input
                type="checkbox"
                aria-label="Analytics and Performance cookies"
                checked={preferences.analytics}
                onChange={(e) =>
                  setPreferences((prev) => ({ ...prev, analytics: e.target.checked }))
                }
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-gray-300 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#284D3D]" />
            </label>
          </div>

          <div className="pt-4 flex items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-bold text-gray-900 uppercase tracking-tight">
                3. Functional &amp; UI Preferences
              </h3>
              <p className="text-xs text-gray-600 mt-1">
                Retains accessibility choices and UI state across platform interactions.
              </p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer shrink-0">
              <input
                type="checkbox"
                aria-label="Functional and UI Preference cookies"
                checked={preferences.functional}
                onChange={(e) =>
                  setPreferences((prev) => ({ ...prev, functional: e.target.checked }))
                }
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-gray-300 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#284D3D]" />
            </label>
          </div>
        </div>

        <div className="mt-8 pt-4 border-t border-gray-200 flex flex-col sm:flex-row justify-end gap-3">
          <button
            type="button"
            onClick={onRejectAll}
            className="px-4 py-2 text-xs font-bold uppercase tracking-wider text-gray-800 bg-gray-100 hover:bg-gray-200 rounded-lg transition-colors"
          >
            Reject All Non-Essential
          </button>
          <button
            type="button"
            onClick={onSaveCustom}
            className="px-6 py-2 text-xs font-bold uppercase tracking-wider bg-[#284D3D] hover:bg-[#1e382d] text-white rounded-lg transition-colors shadow-sm"
          >
            Save Preferences
          </button>
        </div>
      </div>
    </div>
  );
}
