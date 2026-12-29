import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import axe from 'axe-core';
import { AuthProvider } from '../context/AuthContext';
import TransferAid from '../components/TransferAid';
import CookieConsent from '../components/CookieConsent';
import AdminEntryPortal from '../features/admin/AdminEntryPortal';
import EnrollAgent from '../features/admin/EnrollAgent';
import AidRequestsPanel from '../features/admin/AidRequestsPanel';
import ForgotPasswordPanel from '../features/admin/ForgotPasswordPanel';
import AccessPortal from '../features/public/AccessPortal';
import Contact from '../features/public/Contact';
import RequestAid from '../features/public/RequestAid';
import Terms from '../features/public/Terms';
import { getCookieConsentStorageKey, orgConfig } from '../config/orgConfig';
import api from '../api';

vi.mock('../api', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } }
  }
}));

const renderWithProviders = (ui, { initialEntries = ['/'] } = {}) => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false }
    }
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
};

const setupDefaultGetMock = (overrides) => {
  api.get.mockImplementation((url, config) => {
    if (url === '/api/admin/check-access') {
      return Promise.resolve({
        data: { authorized: true, user: { email: 'admin@example.org', role: 'ADMIN' } }
      });
    }
    if (overrides) return overrides(url, config);
    return Promise.resolve({ data: {} });
  });
};

const fillValidTransferForm = () => {
  fireEvent.change(screen.getByLabelText(/Receiving Org Name/i), {
    target: { value: 'Hope Relief Foundation' }
  });
  fireEvent.change(screen.getByLabelText(/Complete Address/i), {
    target: { value: '12 Charity Lane, Lucknow' }
  });
  fireEvent.change(screen.getByLabelText(/Registration, CSR, or CIN Number/i), {
    target: { value: 'CSR00012345' }
  });
  fireEvent.change(screen.getByLabelText(/Amount/i), {
    target: { value: '2500' }
  });
  fireEvent.change(screen.getByLabelText(/Account Number/i), {
    target: { value: '123456789012' }
  });
  fireEvent.change(screen.getByLabelText(/IFSC Code/i), {
    target: { value: 'sbin0001234' }
  });
  fireEvent.change(screen.getByLabelText(/Receiving Org Email/i), {
    target: { value: 'finance@hoperelief.org' }
  });
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
  localStorage.clear();
});

describe('Admin and core user flows', () => {
  describe('TransferAid', () => {
    it('validates missing fields, handles 503 bank check neutrally on blur, and resets on MANUAL_BOOKKEEPING success', async () => {
      setupDefaultGetMock();
      api.post.mockImplementation((url) => {
        if (url === '/api/verify-bank') {
          return Promise.reject({ response: { status: 503 } });
        }
        return Promise.resolve({
          data: { transactionId: 'tx_manual_01', payoutMode: 'MANUAL_BOOKKEEPING' }
        });
      });

      renderWithProviders(<TransferAid onAuthReset={() => {}} />);

      // Missing email validation
      fireEvent.click(screen.getByRole('button', { name: /EXECUTE SECURE TRANSFER/i }));
      expect(screen.getByRole('alert')).toHaveTextContent(/valid receiving organization email/i);

      // Valid email, missing required fields validation
      fireEvent.change(screen.getByLabelText(/Receiving Org Email/i), {
        target: { value: 'finance@hoperelief.org' }
      });
      fireEvent.click(screen.getByRole('button', { name: /EXECUTE SECURE TRANSFER/i }));
      expect(screen.getByRole('alert')).toHaveTextContent(
        /fill in all required fields with a valid amount greater than 0/i
      );

      // Fill full valid form and trigger 503 bank verification on blur
      fillValidTransferForm();
      fireEvent.blur(screen.getByLabelText(/IFSC Code/i));

      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent(
          /Automated bank verification is unavailable/i
        )
      );

      // Execute transfer -> MANUAL_BOOKKEEPING receipt + form reset
      fireEvent.click(screen.getByRole('button', { name: /EXECUTE SECURE TRANSFER/i }));

      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent(/tx_manual_01/i)
      );
      expect(screen.getByRole('status')).toHaveTextContent(/complete bank transfer manually/i);
      expect(screen.getByLabelText(/Receiving Org Name/i)).toHaveValue('');
      expect(screen.getByLabelText(/Receiving Org Email/i)).toHaveValue('');
      expect(screen.getByLabelText(/Account Number/i)).toHaveValue('');
    });

    it('opens VaultStepUpModal on 428 and retries transfer with the same Idempotency-Key after verification', async () => {
      setupDefaultGetMock();
      const transferKeys = [];
      let transferCalls = 0;

      api.post.mockImplementation((url, _body, config) => {
        if (url === '/api/admin/verify-vault') {
          return Promise.resolve({ data: { unlocked: true } });
        }
        if (url.includes('transfer')) {
          transferCalls += 1;
          transferKeys.push(config?.headers?.['Idempotency-Key']);
          if (transferCalls === 1) {
            return Promise.reject({ response: { status: 428 } });
          }
          return Promise.resolve({ data: { transactionId: 'tx_stepup_02' } });
        }
        return Promise.resolve({ data: {} });
      });

      renderWithProviders(<TransferAid onAuthReset={() => {}} />);
      fillValidTransferForm();
      fireEvent.click(screen.getByRole('button', { name: /EXECUTE SECURE TRANSFER/i }));

      const dialog = await screen.findByRole('dialog', { name: /Vault Step-Up Required/i });
      expect(dialog).toBeVisible();

      fireEvent.change(screen.getByLabelText(/Admin Email/i), {
        target: { value: 'admin@example.org' }
      });
      fireEvent.change(screen.getByLabelText(/6-Digit TOTP Code/i), {
        target: { value: '123456' }
      });
      fireEvent.click(screen.getByRole('button', { name: /Verify & Retry/i }));

      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent(/tx_stepup_02/i)
      );
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(api.post).toHaveBeenCalledWith('/api/admin/verify-vault', {
        email: 'admin@example.org',
        totpCode: '123456'
      });
      expect(transferKeys).toHaveLength(2);
      expect(transferKeys[0]).toBeTruthy();
      expect(transferKeys[1]).toBe(transferKeys[0]);
      expect(screen.getByLabelText(/Receiving Org Name/i)).toHaveValue('');
    });
  });

  describe('AdminEntryPortal', () => {
    it('shows inline role="alert" for invalid email, missing password, and failed login', async () => {
      api.get.mockImplementation((url) => {
        if (url === '/api/admin/check-access') {
          return Promise.resolve({ data: { authorized: false } });
        }
        return Promise.resolve({ data: {} });
      });
      api.post.mockImplementation((url) => {
        if (url === '/api/auth/login') {
          return Promise.reject({ response: { data: { error: 'Invalid credentials provided.' } } });
        }
        return Promise.resolve({ data: {} });
      });

      renderWithProviders(<AdminEntryPortal />, { initialEntries: ['/admin-login'] });

      fireEvent.change(screen.getByLabelText(/Email Address/i), {
        target: { value: 'not-an-email' }
      });
      fireEvent.click(screen.getByRole('button', { name: /Authorize Entry/i }));
      expect(screen.getByRole('alert')).toHaveTextContent(/valid email address/i);

      fireEvent.change(screen.getByLabelText(/Email Address/i), {
        target: { value: 'agent@example.org' }
      });
      fireEvent.click(screen.getByRole('button', { name: /Authorize Entry/i }));
      expect(screen.getByRole('alert')).toHaveTextContent(/enter your access password/i);

      fireEvent.change(screen.getByPlaceholderText(/ACCESS PASSWORD/i), {
        target: { value: 'WrongPass!123' }
      });
      fireEvent.click(screen.getByRole('button', { name: /Authorize Entry/i }));
      await waitFor(() =>
        expect(screen.getByRole('alert')).toHaveTextContent(/Invalid credentials provided/i)
      );
    });

    it('redirects to /transferaid on successful login and toggles to ForgotPasswordPanel', async () => {
      api.get.mockImplementation((url) => {
        if (url === '/api/admin/check-access') {
          return Promise.resolve({ data: { authorized: false } });
        }
        return Promise.resolve({ data: {} });
      });
      api.post.mockImplementation((url) => {
        if (url === '/api/auth/login') {
          return Promise.resolve({
            data: { user: { email: 'agent@example.org', role: 'AGENT' } }
          });
        }
        return Promise.resolve({ data: {} });
      });

      renderWithProviders(
        <Routes>
          <Route path="/admin-login" element={<AdminEntryPortal />} />
          <Route path="/transferaid" element={<div>Transfer Aid Destination</div>} />
        </Routes>,
        { initialEntries: ['/admin-login'] }
      );

      // Toggle to ForgotPasswordPanel and back
      fireEvent.click(screen.getByRole('button', { name: /Forgot Password\?/i }));
      expect(screen.getByRole('heading', { name: /Reset Admin Password/i })).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: /Back to login/i }));
      expect(screen.getByRole('heading', { name: /Agent Login/i })).toBeVisible();

      // Login redirects cleanly
      fireEvent.change(screen.getByLabelText(/Email Address/i), {
        target: { value: 'agent@example.org' }
      });
      fireEvent.change(screen.getByPlaceholderText(/ACCESS PASSWORD/i), {
        target: { value: 'StrongPass!123' }
      });
      fireEvent.click(screen.getByRole('button', { name: /Authorize Entry/i }));

      await waitFor(() =>
        expect(screen.getByText('Transfer Aid Destination')).toBeVisible()
      );
      expect(api.post).toHaveBeenCalledWith('/api/auth/login', {
        email: 'agent@example.org',
        password: 'StrongPass!123'
      });
    });
  });

  describe('EnrollAgent', () => {
    it('completes inline OTP verification, validates password strength, and submits enrollment', async () => {
      setupDefaultGetMock();
      api.post.mockImplementation((url) => {
        if (url === '/api/auth/send-otp') {
          return Promise.resolve({ data: { sent: true } });
        }
        if (url === '/api/auth/verify-otp') {
          return Promise.resolve({ data: { verified: true } });
        }
        if (url === '/api/admin/enroll-agent') {
          return Promise.resolve({ data: { enrolled: true } });
        }
        return Promise.resolve({ data: {} });
      });

      renderWithProviders(
        <Routes>
          <Route path="/enrollment" element={<EnrollAgent />} />
          <Route path="/admin-login" element={<div>Admin Login Destination</div>} />
        </Routes>,
        { initialEntries: ['/enrollment'] }
      );

      // Step 1: Send & verify OTP
      fireEvent.change(screen.getByLabelText(/Email Address/i), {
        target: { value: 'NewAgent@Example.org' }
      });
      fireEvent.click(screen.getByRole('button', { name: /Send Verification OTP/i }));

      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent(/OTP sent to your email/i)
      );
      expect(api.post).toHaveBeenCalledWith('/api/auth/send-otp', {
        email: 'newagent@example.org'
      });

      fireEvent.change(screen.getByLabelText(/Enter 6-Digit OTP/i), {
        target: { value: '654321' }
      });
      fireEvent.click(screen.getByRole('button', { name: /Verify OTP/i }));

      await waitFor(() => expect(screen.getByText(/Step 2 of 2/i)).toBeVisible());
      expect(api.post).toHaveBeenCalledWith('/api/auth/verify-otp', {
        email: 'newagent@example.org',
        otp: '654321'
      });

      // Step 2: Password strength inline error
      fireEvent.change(screen.getByLabelText(/Full Name/i), {
        target: { value: 'Zaid Ansari' }
      });
      fireEvent.change(screen.getByLabelText(/Set Account Password/i), {
        target: { value: 'weakpass' }
      });
      fireEvent.click(screen.getByRole('button', { name: /Complete Enrollment/i }));

      expect(screen.getByRole('alert')).toHaveTextContent(
        /at least 12 characters long and contain at least 1 uppercase letter/i
      );

      // Step 2: Valid password submits enrollment and redirects
      fireEvent.change(screen.getByLabelText(/Set Account Password/i), {
        target: { value: 'StrongPass@2026' }
      });
      fireEvent.click(screen.getByRole('button', { name: /Complete Enrollment/i }));

      await waitFor(() =>
        expect(screen.getByText('Admin Login Destination')).toBeVisible()
      );
      expect(api.post).toHaveBeenCalledWith('/api/admin/enroll-agent', {
        name: 'Zaid Ansari',
        email: 'newagent@example.org',
        password: 'StrongPass@2026'
      });
    });
  });

  describe('AidRequestsPanel', () => {
    it('loads queue, filters by status, transitions with Idempotency-Key, and surfaces API error inline', async () => {
      setupDefaultGetMock((url, config) => {
        if (url === '/api/admin/disbursements/requests') {
          const status = config?.params?.status;
          if (status === 'APPROVED') {
            return Promise.resolve({
              data: {
                items: [
                  {
                    _id: 'req_approved_1',
                    projectTitle: 'Clean Water Borewell',
                    beneficiaryEmail: 'water@example.org',
                    amountRequested: 8000,
                    justificationQuery: 'Community borewell restoration.',
                    status: 'APPROVED',
                    createdAt: '2026-12-28T09:00:00Z'
                  }
                ],
                pagination: { page: 1, limit: 10, total: 1, totalPages: 1 }
              }
            });
          }
          return Promise.resolve({
            data: {
              items: [
                {
                  _id: 'req_pending_1',
                  projectTitle: 'Winter Blanket Drive',
                  beneficiaryEmail: 'relief@example.org',
                  amountRequested: 5000,
                  justificationQuery: 'Warm blankets for 100 families.',
                  status: 'PENDING',
                  createdAt: '2026-12-28T08:00:00Z'
                }
              ],
              pagination: { page: 1, limit: 10, total: 1, totalPages: 1 }
            }
          });
        }
        return Promise.resolve({ data: {} });
      });

      let transitionCalls = 0;
      api.post.mockImplementation((url) => {
        if (url.includes('/transition')) {
          transitionCalls += 1;
          if (transitionCalls === 1) {
            return Promise.resolve({ data: { status: 'UNDER_REVIEW' } });
          }
          return Promise.reject({
            response: { status: 409, data: { error: 'Invalid state transition.' } }
          });
        }
        return Promise.resolve({ data: {} });
      });

      renderWithProviders(<AidRequestsPanel enabled={true} onAuthExpired={() => {}} />);

      await waitFor(() => expect(screen.getByText('Winter Blanket Drive')).toBeVisible());

      // Transition with Idempotency-Key
      fireEvent.change(screen.getByLabelText(/Decision note for Winter Blanket Drive/i), {
        target: { value: 'Verified invoices' }
      });
      fireEvent.click(screen.getByRole('button', { name: /Start Review/i }));

      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent(/Request moved to UNDER_REVIEW/i)
      );
      expect(api.post).toHaveBeenCalledWith(
        '/api/admin/disbursements/requests/req_pending_1/transition',
        { toStatus: 'UNDER_REVIEW', note: 'Verified invoices' },
        expect.objectContaining({
          headers: expect.objectContaining({ 'Idempotency-Key': expect.any(String) })
        })
      );

      // Change status filter
      fireEvent.change(screen.getByLabelText(/Filter aid requests by status/i), {
        target: { value: 'APPROVED' }
      });
      await waitFor(() => expect(screen.getByText('Clean Water Borewell')).toBeVisible());
      expect(api.get).toHaveBeenCalledWith('/api/admin/disbursements/requests', {
        params: { page: 1, limit: 10, status: 'APPROVED' }
      });

      // Handle transition API error inline
      fireEvent.click(screen.getByRole('button', { name: /Mark Disbursed/i }));
      await waitFor(() =>
        expect(screen.getByRole('alert')).toHaveTextContent(/Invalid state transition/i)
      );
    });
  });

  describe('AccessPortal', () => {
    it('shows inline error on invalid TOTP and unlocks via /api/admin/verify-vault', async () => {
      api.get.mockImplementation((url) => {
        if (url === '/api/admin/check-access') {
          return Promise.resolve({ data: { authorized: false } });
        }
        return Promise.resolve({ data: {} });
      });
      api.post.mockImplementation((url, body) => {
        if (url === '/api/admin/verify-vault') {
          if (body.totpCode === '000000') {
            return Promise.reject({
              response: { data: { error: 'Invalid authenticator code.' } }
            });
          }
          return Promise.resolve({ data: { unlocked: true } });
        }
        return Promise.resolve({ data: {} });
      });

      renderWithProviders(
        <Routes>
          <Route path="/governance-access" element={<AccessPortal />} />
          <Route path="/admin-login" element={<div>Unlocked Admin Login</div>} />
        </Routes>,
        { initialEntries: ['/governance-access'] }
      );

      fireEvent.change(screen.getByPlaceholderText(/Admin Email/i), {
        target: { value: 'admin@example.org' }
      });

      // Client-side invalid TOTP
      fireEvent.change(screen.getByPlaceholderText(/6-Digit TOTP Code/i), {
        target: { value: '123' }
      });
      fireEvent.click(screen.getByRole('button', { name: /VERIFY & PROCEED/i }));
      expect(screen.getByText(/valid 6-digit authenticator code/i)).toBeVisible();

      // Server-side invalid TOTP
      fireEvent.change(screen.getByPlaceholderText(/6-Digit TOTP Code/i), {
        target: { value: '000000' }
      });
      fireEvent.click(screen.getByRole('button', { name: /VERIFY & PROCEED/i }));
      await waitFor(() =>
        expect(screen.getByText(/Invalid authenticator code/i)).toBeVisible()
      );

      // Valid unlock flow
      fireEvent.change(screen.getByPlaceholderText(/6-Digit TOTP Code/i), {
        target: { value: '246810' }
      });
      fireEvent.click(screen.getByRole('button', { name: /VERIFY & PROCEED/i }));

      await waitFor(() =>
        expect(screen.getByText('Unlocked Admin Login')).toBeVisible()
      );
      expect(api.post).toHaveBeenCalledWith('/api/admin/verify-vault', {
        email: 'admin@example.org',
        totpCode: '246810'
      });
    });
  });

  describe('ForgotPasswordPanel', () => {
    it('requests a reset token, transitions to password-update mode, and resets password', async () => {
      api.post.mockImplementation((url) => {
        if (url === '/api/auth/forgot-password') {
          return Promise.resolve({ data: { ok: true } });
        }
        if (url === '/api/auth/reset-password') {
          return Promise.resolve({ data: { ok: true } });
        }
        return Promise.resolve({ data: {} });
      });

      const onBackToLogin = vi.fn();
      render(<ForgotPasswordPanel onBackToLogin={onBackToLogin} />);

      fireEvent.change(screen.getByPlaceholderText(/Account Email/i), {
        target: { value: 'Admin@Example.org' }
      });
      fireEvent.click(screen.getByRole('button', { name: /Send Reset Token/i }));

      await waitFor(() =>
        expect(screen.getByRole('heading', { name: /Set New Password/i })).toBeVisible()
      );
      expect(api.post).toHaveBeenCalledWith('/api/auth/forgot-password', {
        email: 'admin@example.org'
      });
      expect(screen.getByText(/15-minute reset token has been sent/i)).toBeVisible();

      fireEvent.change(screen.getByPlaceholderText(/Paste reset token/i), {
        target: { value: 'reset_tok_abc123' }
      });
      fireEvent.change(screen.getByPlaceholderText(/6-Digit TOTP Code/i), {
        target: { value: '112233' }
      });
      fireEvent.change(screen.getByPlaceholderText(/New Password/i), {
        target: { value: 'NewStrongPass!99' }
      });
      fireEvent.click(screen.getByRole('button', { name: /Update Password/i }));

      await waitFor(() =>
        expect(screen.getByText(/Password updated\. Sign in with your new password/i)).toBeVisible()
      );
      expect(api.post).toHaveBeenCalledWith('/api/auth/reset-password', {
        token: 'reset_tok_abc123',
        totpCode: '112233',
        newPassword: 'NewStrongPass!99'
      });
      expect(screen.getByRole('heading', { name: /Reset Admin Password/i })).toBeVisible();
    });
  });

  describe('CookieConsent', () => {
    it('opens preferences modal, toggles options, saves preferences, and rejects non-essential', () => {
      vi.useFakeTimers();
      const storageKey = getCookieConsentStorageKey();
      const events = [];
      const listener = (e) => events.push(e.detail);
      const eventName = `${orgConfig.storagePrefix}-consent-updated`;
      window.addEventListener(eventName, listener);

      try {
        render(
          <MemoryRouter>
            <CookieConsent />
          </MemoryRouter>
        );

        act(() => {
          vi.advanceTimersByTime(800);
        });

        expect(screen.getByRole('region', { name: /Cookie and Privacy Consent/i })).toBeVisible();

        // Open preferences modal from banner
        fireEvent.click(screen.getByRole('button', { name: /Customize/i }));
        expect(screen.getByRole('dialog', { name: /Cookie Settings/i })).toBeVisible();

        const analyticsBox = screen.getByLabelText(/Analytics and Performance cookies/i);
        const functionalBox = screen.getByLabelText(/Functional and UI Preference cookies/i);
        expect(analyticsBox).not.toBeChecked();
        expect(functionalBox).not.toBeChecked();

        fireEvent.click(analyticsBox);
        fireEvent.click(functionalBox);
        expect(analyticsBox).toBeChecked();
        expect(functionalBox).toBeChecked();

        // Save custom preferences
        fireEvent.click(screen.getByRole('button', { name: /Save Preferences/i }));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

        const saved = JSON.parse(localStorage.getItem(storageKey) || '{}');
        expect(saved.essential).toBe(true);
        expect(saved.analytics).toBe(true);
        expect(saved.functional).toBe(true);
        expect(events).toHaveLength(1);

        // Reopen modal via event and reject all non-essential
        act(() => {
          window.dispatchEvent(new Event('open-cookie-settings'));
        });
        expect(screen.getByRole('dialog', { name: /Cookie Settings/i })).toBeVisible();
        fireEvent.click(screen.getByRole('button', { name: /Reject All Non-Essential/i }));

        const rejected = JSON.parse(localStorage.getItem(storageKey) || '{}');
        expect(rejected.essential).toBe(true);
        expect(rejected.analytics).toBe(false);
        expect(rejected.functional).toBe(false);
        expect(rejected.marketing).toBe(false);
        expect(events).toHaveLength(2);
      } finally {
        window.removeEventListener(eventName, listener);
      }
    });
  });
});

describe('Accessibility (axe-core) audits', () => {
  const runAxe = async (container) => {
    const results = await axe.run(container, {
      rules: {
        'color-contrast': { enabled: false }
      }
    });
    expect(results.violations).toEqual([]);
  };

  it('Contact has zero axe-core violations', async () => {
    const { container } = render(
      <MemoryRouter>
        <Contact />
      </MemoryRouter>
    );
    await runAxe(container);
  });

  it('RequestAid has zero axe-core violations', async () => {
    const { container } = render(
      <MemoryRouter>
        <RequestAid />
      </MemoryRouter>
    );
    await runAxe(container);
  });

  it('AdminEntryPortal has zero axe-core violations', async () => {
    api.get.mockImplementation((url) => {
      if (url === '/api/admin/check-access') {
        return Promise.resolve({ data: { authorized: false } });
      }
      return Promise.resolve({ data: {} });
    });
    const { container } = renderWithProviders(<AdminEntryPortal />, {
      initialEntries: ['/admin-login']
    });
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/admin/check-access'));
    await act(async () => {
      await Promise.resolve();
    });
    await runAxe(container);
  });

  it('EnrollAgent has zero axe-core violations', async () => {
    const { container } = render(
      <MemoryRouter>
        <EnrollAgent />
      </MemoryRouter>
    );
    await runAxe(container);
  });

  it('Terms has zero axe-core violations', async () => {
    const { container } = render(
      <MemoryRouter>
        <Terms />
      </MemoryRouter>
    );
    await runAxe(container);
  });
});
