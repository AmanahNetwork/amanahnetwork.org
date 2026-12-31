import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from '../context/AuthContext';
import RequestAid from '../features/public/RequestAid';
import TransferAid from '../components/TransferAid';
import Donate from '../features/public/Donate';
import Dashboard from '../features/admin/Dashboard';
import AidRequestsPanel from '../features/admin/AidRequestsPanel';
import api from '../api';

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

describe('Real-world UX upgrades', () => {
  it('RequestAid prevents double-submit, binds labels, shows reference ID, and surfaces API error', async () => {
    let resolvePost;
    api.post.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePost = resolve;
        })
    );

    render(<RequestAid />);
    fireEvent.change(screen.getByLabelText(/Email Address/i), {
      target: { value: 'school@example.org' }
    });
    fireEvent.change(screen.getByLabelText(/Initiative Project Title/i), {
      target: { value: 'Solar Study Lamps' }
    });
    fireEvent.change(screen.getByLabelText(/Target Funding Required/i), {
      target: { value: '4500' }
    });
    fireEvent.change(screen.getByLabelText(/Detailed Request Query/i), {
      target: { value: 'Evening study support for 30 students.' }
    });

    const btn = screen.getByRole('button', { name: /File Allocation Request/i });
    fireEvent.click(btn);
    expect(btn).toBeDisabled();
    expect(btn).toHaveTextContent(/Submitting/i);
    fireEvent.click(btn);
    expect(api.post).toHaveBeenCalledTimes(1);

    resolvePost({ data: { requestId: 'req_abc123' } });
    await waitFor(() => expect(screen.getByText(/req_abc123/i)).toBeVisible());

    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    api.post.mockRejectedValueOnce({ response: { data: { error: 'Justification too brief.' } } });
    fireEvent.change(screen.getByLabelText(/Email Address/i), {
      target: { value: 'school2@example.org' }
    });
    fireEvent.change(screen.getByLabelText(/Initiative Project Title/i), {
      target: { value: 'Books' }
    });
    fireEvent.change(screen.getByLabelText(/Target Funding Required/i), {
      target: { value: '500' }
    });
    fireEvent.change(screen.getByLabelText(/Detailed Request Query/i), {
      target: { value: 'Short' }
    });
    fireEvent.click(screen.getByRole('button', { name: /File Allocation Request/i }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/Justification too brief/i));
    errSpy.mockRestore();
  });

  it('TransferAid shows inline errors, handles 503 bank check neutrally, and resets form on success', async () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
    api.post.mockImplementation((url) => {
      if (url === '/api/verify-bank') {
        return Promise.reject({ response: { status: 503 } });
      }
      return Promise.resolve({
        data: { transactionId: 'tx_999', payoutMode: 'MANUAL_BOOKKEEPING' }
      });
    });

    render(
      <MemoryRouter>
        <TransferAid onAuthReset={() => {}} />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole('button', { name: /EXECUTE SECURE TRANSFER/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/valid receiving organization email/i);
    expect(alertSpy).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Receiving Org Name/i), {
      target: { value: 'Relief Trust' }
    });
    fireEvent.change(screen.getByLabelText(/Amount/i), { target: { value: '1200' } });
    fireEvent.change(screen.getByLabelText(/Account Number/i), {
      target: { value: '123456789012' }
    });
    fireEvent.change(screen.getByLabelText(/IFSC Code/i), { target: { value: 'SBIN0001234' } });
    fireEvent.blur(screen.getByLabelText(/IFSC Code/i));

    await waitFor(() =>
      expect(screen.getByText(/Automated bank verification is unavailable/i)).toBeVisible()
    );

    fireEvent.change(screen.getByLabelText(/Receiving Org Email/i), {
      target: { value: 'relief@example.org' }
    });
    fireEvent.click(screen.getByRole('button', { name: /EXECUTE SECURE TRANSFER/i }));

    await waitFor(() => expect(screen.getByText(/tx_999/i)).toBeVisible());
    expect(screen.getByText(/complete bank transfer manually/i)).toBeVisible();
    expect(screen.getByLabelText(/Receiving Org Name/i)).toHaveValue('');
    expect(alertSpy).not.toHaveBeenCalled();
    alertSpy.mockRestore();
  });

  it('Donate accepts full names longer than 25 characters', async () => {
    api.get.mockResolvedValueOnce({ data: { authorized: false } });
    renderWithProviders(<Donate />);
    await waitFor(() => expect(api.get).toHaveBeenCalled());
    const longName = 'Mohammad Abdul Rahman Khan Siddiqui';
    const input = screen.getByLabelText(/Full Name/i);
    fireEvent.change(input, { target: { value: longName } });
    expect(input).toHaveValue(longName);
    expect(screen.getByText(`${longName.length}/100`)).toBeVisible();
  });

  it('Dashboard renders inline vault error without alert() and supports ledger pagination', async () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
    api.get.mockImplementation((url, config) => {
      if (url === '/api/admin/check-access') {
        return Promise.resolve({
          data: { authorized: true, user: { email: 'admin@example.org', role: 'ADMIN' } }
        });
      }
      if (url === '/api/admin/analytics') {
        return Promise.resolve({ data: { totalDonated: 10000, totalSpent: 2000, balance: 8000 } });
      }
      if (url === '/api/admin/ledger') {
        const page = config?.params?.page || 1;
        return Promise.resolve({
          data: {
            items: [
              {
                _id: `l-${page}`,
                timestamp: '2026-12-28T10:00:00Z',
                actionType: 'RECEIVED',
                target: `Donor Page ${page}`,
                amount: 100,
                transactionId: `pay_p${page}`
              }
            ],
            pagination: { page, limit: 50, total: 120, totalPages: 3 }
          }
        });
      }
      return Promise.resolve({ data: {} });
    });

    renderWithProviders(<Dashboard />);
    await waitFor(() => expect(screen.getByText(/Page 1 of 3 \(120 entries\)/i)).toBeVisible());
    expect(screen.getByText('Donor Page 1')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: /^Next$/i }));
    await waitFor(() => expect(screen.getByText('Donor Page 2')).toBeVisible());
    expect(screen.getByText(/Page 2 of 3 \(120 entries\)/i)).toBeVisible();
    expect(alertSpy).not.toHaveBeenCalled();
    alertSpy.mockRestore();
  });

  it('AidRequestsPanel lists requests, filters by status, and runs workflow transition with Idempotency-Key', async () => {
    api.get.mockImplementation((url) => {
      if (url === '/api/admin/check-access') {
        return Promise.resolve({
          data: { authorized: true, user: { email: 'admin@example.org', role: 'ADMIN' } }
        });
      }
      return Promise.resolve({
        data: {
          items: [
            {
              _id: '507f1f77bcf86cd799439011',
              projectTitle: 'Medical Aid Camp',
              beneficiaryEmail: 'clinic@example.org',
              amountRequested: 3000,
              justificationQuery: 'Supplies for 50 patients.',
              status: 'PENDING',
              createdAt: '2026-12-28T08:00:00Z'
            }
          ],
          pagination: { page: 1, limit: 10, total: 1, totalPages: 1 }
        }
      });
    });
    api.post.mockResolvedValueOnce({ data: { status: 'UNDER_REVIEW' } });

    renderWithProviders(<AidRequestsPanel enabled={true} onAuthExpired={() => {}} />);
    await waitFor(() => expect(screen.getByText('Medical Aid Camp')).toBeVisible());

    fireEvent.change(screen.getByLabelText(/Decision note for Medical Aid Camp/i), {
      target: { value: 'Checking receipts' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Start Review/i }));

    await waitFor(() =>
      expect(screen.getByText(/Request moved to UNDER_REVIEW/i)).toBeVisible()
    );
    expect(api.post).toHaveBeenCalledWith(
      '/api/admin/disbursements/requests/507f1f77bcf86cd799439011/transition',
      { toStatus: 'UNDER_REVIEW', note: 'Checking receipts' },
      expect.objectContaining({
        headers: expect.objectContaining({ 'Idempotency-Key': expect.any(String) })
      })
    );
  });
});
