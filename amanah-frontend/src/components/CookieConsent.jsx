import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getCookieConsentStorageKey, orgConfig } from '../config/orgConfig';
import CookiePreferencesModal from './CookiePreferencesModal';

const STORAGE_KEY = getCookieConsentStorageKey();

/** @returns {import('../types/domain').CookiePreferences} */
const loadInitialPreferences = () => {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return { essential: true, analytics: false, functional: false, marketing: false };
    const parsed = JSON.parse(stored);
    if (parsed && typeof parsed.analytics === 'boolean') {
      return {
        essential: true,
        analytics: parsed.analytics,
        functional: parsed.functional ?? false,
        marketing: parsed.marketing ?? false
      };
    }
  } catch {
    // Fall back to safe defaults if stored JSON is malformed
  }
  return { essential: true, analytics: false, functional: false, marketing: false };
};

const shouldShowBannerInitially = () => {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return true;
    JSON.parse(stored);
    return false;
  } catch {
    return true;
  }
};

export default function CookieConsent() {
  const [showBanner, setShowBanner] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [preferences, setPreferences] = useState(loadInitialPreferences);

  useEffect(() => {
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    if (shouldShowBannerInitially()) timer = setTimeout(() => setShowBanner(true), 800);
    const handleOpenSettings = () => {
      setShowModal(true);
      setShowBanner(false);
    };
    window.addEventListener('open-cookie-settings', handleOpenSettings);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('open-cookie-settings', handleOpenSettings);
    };
  }, []);

  /** @param {import('../types/domain').CookiePreferences} prefs */
  const saveConsent = (prefs) => {
    const data = { ...prefs, essential: true, timestamp: new Date().toISOString(), version: '1.0' };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    setPreferences(prefs);
    setShowBanner(false);
    setShowModal(false);
    window.dispatchEvent(
      new CustomEvent(`${orgConfig.storagePrefix}-consent-updated`, { detail: data })
    );
  };

  if (!showBanner && !showModal) return null;

  return (
    <>
      {showBanner && !showModal && (
        <aside
          role="region"
          aria-label="Cookie and Privacy Consent"
          className="fixed bottom-4 left-4 right-4 md:left-8 md:right-8 lg:max-w-4xl lg:left-auto lg:right-8 z-50"
        >
          <div className="bg-[#1e382d] text-white p-6 md:p-7 rounded-2xl shadow-2xl border border-[#C5A059]/40">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
              <div className="space-y-2 max-w-2xl">
                <div className="flex items-center gap-2">
                  <span className="inline-block w-2.5 h-2.5 rounded-full bg-[#C5A059]" />
                  <h3 className="text-base font-bold tracking-wide uppercase text-[#e6c782] font-mono">
                    Privacy &amp; Cookie Preferences
                  </h3>
                </div>
                <p className="text-sm text-gray-100 leading-relaxed">
                  We use strictly necessary cookies for secure authentication, session resilience,
                  and fraud prevention. With your consent, we also use optional analytics cookies.
                </p>
                <div className="pt-1">
                  <Link
                    to="/privacy"
                    className="text-xs font-semibold text-[#e6c782] hover:underline underline-offset-4 tracking-wide"
                  >
                    Read our full Privacy Policy →
                  </Link>
                </div>
              </div>
              <div className="flex flex-col sm:flex-row md:flex-col lg:flex-row gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    saveConsent({
                      essential: true,
                      analytics: true,
                      functional: true,
                      marketing: false
                    })
                  }
                  className="px-5 py-2.5 text-xs font-bold uppercase tracking-wider bg-[#C5A059] hover:bg-[#b08e4d] text-black rounded-lg"
                >
                  Accept All
                </button>
                <button
                  type="button"
                  onClick={() =>
                    saveConsent({
                      essential: true,
                      analytics: false,
                      functional: false,
                      marketing: false
                    })
                  }
                  className="px-5 py-2.5 text-xs font-bold uppercase tracking-wider bg-black/40 hover:bg-black/60 text-white rounded-lg border border-gray-400"
                >
                  Reject Non-Essential
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowBanner(false);
                    setShowModal(true);
                  }}
                  className="px-4 py-2.5 text-xs font-medium uppercase tracking-wider text-gray-100 hover:text-white underline underline-offset-4"
                >
                  Customize
                </button>
              </div>
            </div>
          </div>
        </aside>
      )}
      {showModal && (
        <CookiePreferencesModal
          preferences={preferences}
          setPreferences={setPreferences}
          onClose={() => setShowModal(false)}
          onRejectAll={() =>
            saveConsent({ essential: true, analytics: false, functional: false, marketing: false })
          }
          onSaveCustom={() => saveConsent(preferences)}
        />
      )}
    </>
  );
}
