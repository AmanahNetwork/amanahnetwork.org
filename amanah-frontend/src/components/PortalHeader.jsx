import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { logoutAndRedirect } from "../utils/authLogout";

const PROTECTED_PREFIXES = [
    "/dashboard",
    "/admin-login",
    "/secure-aid-fund-transfer",
    "/transfer-aid",
    "/enroll-agent",
];

export function PortalHeader({ isAuthenticated, onAuthReset }) {
    const navigate = useNavigate();
    const { pathname } = useLocation();
    const [loggingOut, setLoggingOut] = useState(false);

    const isProtectedRoute = PROTECTED_PREFIXES.some((prefix) =>
        pathname.startsWith(prefix)
    );

    const triggerLogout = async () => {
        if (loggingOut) return;
        setLoggingOut(true);
        try {
            await logoutAndRedirect(navigate, { onReset: onAuthReset });
        } finally {
            setLoggingOut(false);
        }
    };

    const handleLogoClick = async () => {
        if (isAuthenticated || isProtectedRoute) {
            await triggerLogout();
            return;
        }
        navigate("/");
    };

    return (
        <header className="flex items-center justify-between px-4 py-3 border-b bg-white">
            <button
                type="button"
                disabled={loggingOut}
                onClick={handleLogoClick}
                className="flex items-center gap-2 text-left font-semibold disabled:opacity-60"
            >
                <img src="/logo.png" alt="Amanah Network" className="h-8 w-8" />
                <span>Amanah Network</span>
            </button>

            {isAuthenticated && (
                <button
                    type="button"
                    disabled={loggingOut}
                    onClick={triggerLogout}
                    className="rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-slate-100 disabled:opacity-60"
                >
                    {loggingOut ? "Logging out..." : "Logout"}
                </button>
            )}
        </header>
    );
}