let logoutInFlight = null;

export async function logoutAndRedirect(navigate, { onReset } = {}) {
    if (logoutInFlight) return logoutInFlight;

    logoutInFlight = (async () => {
        try {
            await fetch("/api/auth/logout", {
                method: "POST",
                credentials: "include",
                headers: { "Content-Type": "application/json" },
            });
        } catch {
            // Clear client state and redirect even if the network call fails
        } finally {
            if (typeof onReset === "function") {
                onReset();
            }
            sessionStorage.removeItem("vaultUnlocked");
            localStorage.removeItem("amanah_user");
            navigate("/", { replace: true });
            logoutInFlight = null;
        }
    })();

    return logoutInFlight;
}