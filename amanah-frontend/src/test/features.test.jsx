import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as Sentry from '@sentry/react';
import { AuthProvider, useAuth } from '../context/AuthContext';
import ErrorBoundary from '../components/ErrorBoundary';
import Contact from '../features/public/Contact';
import RequestAid from '../features/public/RequestAid';
import Donate from '../features/public/Donate';
import Dashboard from '../features/admin/Dashboard';
import api from '../api';

vi.mock('@sentry/react', () => ({
  captureException: vi.fn()
}));

vi.mock('../api', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } }
  }
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const renderWithProviders = (ui) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <AuthProvider>
        <MemoryRouter>{ui}</MemoryRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
};

function AuthProbe() {
  const auth = useAuth();
  return (
    <div>
      <span data-testid="auth-state">
        {auth.isCheckingSession ? 'loading' : auth.isAuthenticated ? 'yes' : 'no'}
      </span>
      <span data-testid="vault-state">{auth.vaultUnlocked ? 'unlocked' : 'locked'}</span>
      <span data-testid="gate-state">{auth.gatePassed ? 'open' : 'closed'}</span>
      <button onClick={() => auth.markGatePassed()}>pass-gate</button>
      <button onClick={() => auth.markLoggedIn({ email: 'a@b.org', role: 'AGENT' })}>
        login-agent
      </button>
      <button onClick={() => auth.endSession()}>end-session</button>
    </div>
  );
}

describe('AuthContext', () => {
  it('hydrates ADMIN session from /api/admin/check-access, reacts to step-up event, and logs out', async () => {
    api.get.mockResolvedValueOnce({
      data: { authorized: true, user: { email: 'admin@example.org', role: 'ADMIN' } }
    });
    api.post.mockResolvedValueOnce({ data: { message: 'ok' } });

    render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>
    );
    await waitFor(() => expect(screen.getByTestId('auth-state')).toHaveTextContent('yes'));
    expect(screen.getByTestId('vault-state')).toHaveTextContent('unlocked');

    act(() => {
      window.dispatchEvent(new Event('vault:step-up-required'));
    });
    expect(screen.getByTestId('vault-state')).toHaveTextContent('locked');

    fireEvent.click(screen.getByText('pass-gate'));
    expect(screen.getByTestId('gate-state')).toHaveTextContent('open');

    fireEvent.click(screen.getByText('end-session'));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/auth/logout'));
    expect(screen.getByTestId('auth-state')).toHaveTextContent('no');
  });

  it('throws when useAuth is used outside AuthProvider', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<AuthProbe />)).toThrow(/AuthProvider/);
    spy.mockRestore();
  });
});

describe('Contact feature', () => {
  it('submits inquiry, displays confirmation, and resets form', async () => {
    api.post.mockResolvedValueOnce({ data: { message: 'ok' } });
    const { container } = render(<Contact />);

    fireEvent.change(container.querySelector('input[name="name"]'), {
      target: { value: 'Amina Khan' }
    });
    fireEvent.change(container.querySelector('input[name="mobile"]'), {
      target: { value: '9876543210' }
    });
    fireEvent.change(container.querySelector('input[name="email"]'), {
      target: { value: 'amina@example.org' }
    });
    fireEvent.change(container.querySelector('textarea[name="message"]'), {
      target: { value: 'Want to volunteer.' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Submit Application/i }));

    await waitFor(() => expect(screen.getByText(/Application Received/i)).toBeVisible());
    fireEvent.click(screen.getByRole('button', { name: /Submit Another Application/i }));
    expect(container.querySelector('input[name="name"]')).toHaveValue('');
  });

  it('shows server error on failed submission', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    api.post.mockRejectedValueOnce({ response: { data: { error: 'Inbox unavailable' } } });
    const { container } = render(<Contact />);

    fireEvent.change(container.querySelector('input[name="name"]'), { target: { value: 'Bilal' } });
    fireEvent.change(container.querySelector('input[name="mobile"]'), {
      target: { value: '9876543210' }
    });
    fireEvent.change(container.querySelector('input[name="email"]'), {
      target: { value: 'bilal@example.org' }
    });
    fireEvent.change(container.querySelector('textarea[name="message"]'), {
      target: { value: 'Hello team' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Submit Application/i }));

    await waitFor(() => expect(screen.getByText(/Inbox unavailable/i)).toBeVisible());
    spy.mockRestore();
  });
});

describe('RequestAid feature', () => {
  it('submits valid aid request and handles API failures', async () => {
    api.post.mockResolvedValueOnce({ data: { requestId: 'r1' } });
    const { container } = render(<RequestAid />);

    fireEvent.change(container.querySelector('input[type="email"]'), {
      target: { value: 'school@example.org' }
    });
    fireEvent.change(container.querySelector('input[type="text"]'), {
      target: { value: 'Winter Coats' }
    });
    fireEvent.change(container.querySelector('input[type="number"]'), {
      target: { value: '2500' }
    });
    fireEvent.change(container.querySelector('textarea'), {
      target: { value: 'Warm clothes for students.' }
    });
    fireEvent.click(screen.getByRole('button', { name: /File Allocation Request/i }));

    await waitFor(() => expect(screen.getByText(/\[SUCCESS\]/i)).toBeVisible());

    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    api.post.mockRejectedValueOnce(new Error('network down'));
    fireEvent.change(container.querySelector('input[type="email"]'), {
      target: { value: 's2@example.org' }
    });
    fireEvent.change(container.querySelector('input[type="text"]'), { target: { value: 'Books' } });
    fireEvent.change(container.querySelector('input[type="number"]'), { target: { value: '500' } });
    fireEvent.change(container.querySelector('textarea'), { target: { value: 'Need books.' } });
    fireEvent.click(screen.getByRole('button', { name: /File Allocation Request/i }));
    await waitFor(() => expect(screen.getByText(/\[ERROR\]/i)).toBeVisible());
    spy.mockRestore();
  });
});

describe('Donate feature', () => {
  it('verifies email via OTP before enabling donation submission', async () => {
    api.get.mockResolvedValueOnce({ data: { authorized: false } });
    api.post
      .mockResolvedValueOnce({ data: { message: 'OTP Sent' } })
      .mockResolvedValueOnce({ data: { verified: true } });

    renderWithProviders(<Donate />);
    fireEvent.change(screen.getByLabelText(/Email Address/i), {
      target: { value: 'donor@example.org' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Send OTP/i }));

    await waitFor(() => expect(screen.getByLabelText(/Enter 6-Digit OTP/i)).toBeVisible());
    fireEvent.change(screen.getByLabelText(/Enter 6-Digit OTP/i), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: /Verify OTP/i }));

    await waitFor(() => expect(screen.getByText(/\[VERIFIED\]/i)).toBeVisible());
    fireEvent.click(screen.getByLabelText(/I agree to the/i));
    expect(screen.getByRole('button', { name: /Authorize Donation/i })).toBeEnabled();
  });
});

describe('Dashboard feature', () => {
  it('unlocks vault via TOTP, displays KPIs + ledger, toggles polling, and emails report', async () => {
    api.get.mockImplementation((url) => {
      if (url === '/api/admin/check-access')
        return Promise.resolve({ data: { authorized: false } });
      if (url === '/api/admin/analytics')
        return Promise.resolve({ data: { totalDonated: 5000, totalSpent: 1200, balance: 3800 } });
      if (url === '/api/admin/ledger') {
        return Promise.resolve({
          data: {
            items: [
              {
                _id: 'l1',
                timestamp: '2026-12-28T10:00:00Z',
                actionType: 'RECEIVED',
                target: 'Amina',
                amount: 5000,
                transactionId: 'pay_1'
              }
            ]
          }
        });
      }
      return Promise.resolve({ data: {} });
    });
    api.post.mockImplementation((url) => {
      if (url === '/api/admin/verify-vault') return Promise.resolve({ data: { unlocked: true } });
      if (url === '/api/admin/send-ledger-email')
        return Promise.resolve({ data: { message: 'Ledger report sent successfully' } });
      return Promise.resolve({ data: {} });
    });

    renderWithProviders(<Dashboard />);
    await waitFor(() => expect(screen.getByPlaceholderText(/6-Digit TOTP Code/i)).toBeVisible());

    fireEvent.change(screen.getByPlaceholderText(/admin/i), {
      target: { value: 'admin@example.org' }
    });
    fireEvent.change(screen.getByPlaceholderText(/6-Digit TOTP Code/i), {
      target: { value: '123456' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Unlock/i }));

    await waitFor(() => expect(screen.getByText('Amina')).toBeVisible());
    expect(screen.getByText('pay_1')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: /Live \(30s\)/i }));
    expect(screen.getByRole('button', { name: /Paused/i })).toBeVisible();

    fireEvent.change(screen.getByLabelText(/Recipient email/i), {
      target: { value: 'audit@example.org' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Send Email/i }));
    await waitFor(() => expect(screen.getByText(/Ledger report sent successfully/i)).toBeVisible());
  });
});

describe('ErrorBoundary', () => {
  it('captures render errors in Sentry and displays fallback UI', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    function Boom() {
      throw new Error('Render crash test');
    }

    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>
    );

    expect(screen.getByRole('heading', { name: /Something Went Wrong/i })).toBeVisible();
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
    expect(Sentry.captureException.mock.calls[0][0]).toBeInstanceOf(Error);
    expect(Sentry.captureException.mock.calls[0][0].message).toBe('Render crash test');
    expect(Sentry.captureException.mock.calls[0][1]).toHaveProperty('extra.componentStack');

    errorSpy.mockRestore();
  });
});
