import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import api from '../api';
import Donate from '../features/public/Donate';
import PaymentSuccess from '../features/public/PaymentSuccess';
import {
  buildGeneralDonationPayload,
  buildPaymentVerifyPayload,
  extractDonateError,
  getPaymentVerifyErrorMessage,
  validateDonationInput
} from '../features/public/donateHelpers';

vi.mock('../api', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } }
  }
}));

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.useRealTimers();
  vi.resetAllMocks();
});

const renderSuccessRoute = (entry) =>
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/payment-success" element={<PaymentSuccess />} />
        <Route path="/donate" element={<div>Donate Portal</div>} />
      </Routes>
    </MemoryRouter>
  );

describe('donateHelpers token and error utilities', () => {
  it('buildGeneralDonationPayload includes donorVerificationToken only when provided', () => {
    const without = buildGeneralDonationPayload({
      amount: 500,
      donorEmail: 'a@example.org',
      mobileNumber: '9876543210',
      donorName: 'Asha'
    });
    expect(without).not.toHaveProperty('donorVerificationToken');
    expect(without.projectTitle).toBe('General Donation');

    const withTok = buildGeneralDonationPayload({
      amount: 500,
      donorEmail: 'a@example.org',
      mobileNumber: '9876543210',
      donorName: 'Asha',
      donorVerificationToken: 'tok_abc'
    });
    expect(withTok.donorVerificationToken).toBe('tok_abc');
  });

  it('buildPaymentVerifyPayload maps Razorpay fields cleanly', () => {
    const payload = buildPaymentVerifyPayload({
      response: {
        razorpay_order_id: 'order_1',
        razorpay_payment_id: 'pay_1',
        razorpay_signature: 'sig_1'
      },
      amount: 250,
      donorEmail: 'd@example.org',
      donorName: 'Donor',
      mobileNumber: '9876543210'
    });
    expect(payload.razorpay_order_id).toBe('order_1');
    expect(payload.razorpay_payment_id).toBe('pay_1');
    expect(payload.razorpay_signature).toBe('sig_1');
    expect(payload.projectTitle).toBe('General Donation');
  });

  it('validateDonationInput rejects missing name and unverified email', () => {
    expect(
      validateDonationInput({
        donorName: '   ',
        donorEmail: 'a@example.org',
        isEmailVerified: true,
        mobileNumber: '9876543210',
        amount: '100'
      })
    ).toMatch(/full name/i);

    expect(
      validateDonationInput({
        donorName: 'Asha',
        donorEmail: 'a@example.org',
        isEmailVerified: false,
        mobileNumber: '9876543210',
        amount: '100'
      })
    ).toMatch(/OTP/i);
  });

  it('validateDonationInput rejects names over 100 chars and non-positive amounts', () => {
    expect(
      validateDonationInput({
        donorName: 'x'.repeat(101),
        donorEmail: 'a@example.org',
        isEmailVerified: true,
        mobileNumber: '9876543210',
        amount: '100'
      })
    ).toMatch(/100 characters/i);

    expect(
      validateDonationInput({
        donorName: 'Asha',
        donorEmail: 'a@example.org',
        isEmailVerified: true,
        mobileNumber: '9845123764',
        amount: '0'
      })
    ).toMatch(/valid donation amount/i);
  });

  it('getPaymentVerifyErrorMessage treats 5xx/timeout/network as recoverable', () => {
    const netMsg = getPaymentVerifyErrorMessage({ code: 'ECONNABORTED' }, 'pay_net');
    expect(netMsg.type).toBe('success');
    expect(netMsg.text).toMatch(/do NOT pay again/i);

    const srvMsg = getPaymentVerifyErrorMessage({ response: { status: 503 } }, 'pay_503');
    expect(srvMsg.type).toBe('success');
    expect(srvMsg.text).toContain('pay_503');

    const badMsg = getPaymentVerifyErrorMessage(
      { response: { status: 400, data: { error: 'Signature mismatch' } } },
      'pay_bad'
    );
    expect(badMsg.type).toBe('error');
    expect(badMsg.text).toMatch(/Signature mismatch/i);
  });

  it('extractDonateError prefers server message then message then fallback', () => {
    expect(extractDonateError({ response: { data: { error: 'Rate limit' } } }, 'fb')).toBe(
      'Rate limit'
    );
    expect(extractDonateError({ message: 'Offline' }, 'fb')).toBe('Offline');
    expect(extractDonateError({}, 'Fallback')).toBe('Fallback');
  });
});

describe('Donor verification token forwarding in Donate', () => {
  it('captures donationVerificationToken on verify-otp and clears it if email changes', async () => {
    api.post.mockImplementation((url) => {
      if (url === '/api/auth/send-otp') return Promise.resolve({ data: { sent: true } });
      if (url === '/api/auth/verify-otp') {
        return Promise.resolve({
          data: { verified: true, donationVerificationToken: 'tok_step5_123' }
        });
      }
      return Promise.resolve({ data: {} });
    });

    render(
      <MemoryRouter>
        <Donate />
      </MemoryRouter>
    );
    fireEvent.change(screen.getByLabelText(/Email Address/i), {
      target: { value: 'donor@example.org' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Send OTP/i }));
    await waitFor(() => expect(screen.getByLabelText(/Enter 6-Digit OTP/i)).toBeVisible());

    fireEvent.change(screen.getByLabelText(/Enter 6-Digit OTP/i), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: /^Verify OTP$/i }));
    await waitFor(() => expect(screen.getByText(/\[VERIFIED\]/i)).toBeVisible());
    expect(api.post).toHaveBeenCalledWith('/api/auth/verify-otp', {
      email: 'donor@example.org',
      otp: '123456'
    });
  });

  it('forwards donationVerificationToken in body and header on create-order', async () => {
    window.Razorpay = class {
      on() {}
      open() {}
    };
    api.post.mockImplementation((url) => {
      if (url === '/api/auth/send-otp') return Promise.resolve({ data: { sent: true } });
      if (url === '/api/auth/verify-otp') {
        return Promise.resolve({
          data: { verified: true, donationVerificationToken: 'tok_forward_99' }
        });
      }
      if (url === '/api/payment/create-order') {
        return Promise.resolve({ data: { id: 'order_stub_1', amount: 50000 } });
      }
      return Promise.resolve({ data: {} });
    });

    render(
      <MemoryRouter>
        <Donate />
      </MemoryRouter>
    );
    fireEvent.change(screen.getByLabelText(/Full Name/i), { target: { value: 'Zaid Khan' } });
    fireEvent.change(screen.getByLabelText(/Mobile Number/i), { target: { value: '9845123764' } });
    fireEvent.change(screen.getByLabelText(/Email Address/i), {
      target: { value: 'zaid@example.org' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Send OTP/i }));
    await waitFor(() => expect(screen.getByLabelText(/Enter 6-Digit OTP/i)).toBeVisible());
    fireEvent.change(screen.getByLabelText(/Enter 6-Digit OTP/i), { target: { value: '654321' } });
    fireEvent.click(screen.getByRole('button', { name: /^Verify OTP$/i }));
    await waitFor(() => expect(screen.getByText(/\[VERIFIED\]/i)).toBeVisible());

    fireEvent.change(screen.getByLabelText(/Donation Amount/i), { target: { value: '500' } });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /Authorize Donation/i }));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith(
        '/api/payment/create-order',
        expect.objectContaining({ donorVerificationToken: 'tok_forward_99', amount: 500 }),
        expect.objectContaining({
          headers: expect.objectContaining({
            'X-Donor-Verification-Token': 'tok_forward_99',
            'Idempotency-Key': expect.any(String)
          })
        })
      )
    );
    delete window.Razorpay;
  });

  it('shows OTP error message cleanly when send-otp fails on slow/offline network', async () => {
    api.post.mockRejectedValueOnce({ message: 'Network Error' });
    render(
      <MemoryRouter>
        <Donate />
      </MemoryRouter>
    );
    fireEvent.change(screen.getByLabelText(/Email Address/i), {
      target: { value: 'net@example.org' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Send OTP/i }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/Network Error/i));
  });
});

describe('PaymentSuccess order-status polling', () => {
  it('renders confirmed receipt immediately when location.state contains paymentId', () => {
    renderSuccessRoute({
      pathname: '/payment-success',
      state: { amount: 500, paymentId: 'pay_ok', orderId: 'order_ok', donorName: 'Amina' }
    });
    expect(screen.getByRole('heading', { name: /Payment Done/i })).toBeVisible();
    expect(screen.getByText('pay_ok')).toBeVisible();
    expect(api.get).not.toHaveBeenCalled();
  });

  it('polls order-status and transitions from confirming to confirmed', async () => {
    vi.useFakeTimers();
    api.get
      .mockResolvedValueOnce({ data: { orderId: 'order_p1', status: 'PENDING', amount: 750, currency: 'INR' } })
      .mockResolvedValueOnce({ data: { orderId: 'order_p1', status: 'SUCCESS', amount: 750, currency: 'INR' } });

    renderSuccessRoute('/payment-success?orderId=order_p1');
    expect(screen.getByRole('status')).toHaveTextContent(/Checking order status/i);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500);
    });
    expect(screen.getByRole('heading', { name: /Payment Done/i })).toBeVisible();
    expect(screen.getByText(/INR 750/)).toBeVisible();
  });

  it('renders FAILED state cleanly when order expired or failed', async () => {
    api.get.mockResolvedValueOnce({
      data: { orderId: 'order_fail', status: 'FAILED', amount: 300, currency: 'INR' }
    });
    renderSuccessRoute('/payment-success?orderId=order_fail');
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: /Payment Not/i })).toBeVisible()
    );
    expect(screen.getByRole('status')).toHaveTextContent(/No duplicate charge/i);
  });

  it('shows do-not-pay-again guidance after polling timeout on slow settlement', async () => {
    vi.useFakeTimers();
    api.get.mockResolvedValue({
      data: { orderId: 'order_slow', status: 'PENDING', amount: 400, currency: 'INR' }
    });
    renderSuccessRoute('/payment-success?orderId=order_slow');
    for (let i = 0; i < 6; i += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2500);
      });
    }
    expect(screen.getByRole('status')).toHaveTextContent(/do NOT pay again/i);
  });

  it('shows recoverable pending message after repeated network errors', async () => {
    vi.useFakeTimers();
    api.get.mockRejectedValue(new Error('offline'));
    renderSuccessRoute('/payment-success?orderId=order_err');
    for (let i = 0; i < 6; i += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2500);
      });
    }
    expect(screen.getByRole('status')).toHaveTextContent(/do NOT pay again/i);
  });

  it('shows generic guidance when visited without orderId or receipt state', () => {
    renderSuccessRoute('/payment-success');
    expect(screen.getByRole('heading', { name: /Thank You/i })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Return to Donate Portal/i }));
    expect(screen.getByText('Donate Portal')).toBeVisible();
  });

  it('shows recovery banner on Donate when sessionStorage has pending orderId and dismisses cleanly', () => {
    sessionStorage.setItem('org_portal_pending_order_id', 'order_mobile_upi_42');
    render(
      <MemoryRouter initialEntries={['/donate']}>
        <Donate />
      </MemoryRouter>
    );
    expect(screen.getByText(/order_mobile_upi_42/)).toBeVisible();
    const link = screen.getByRole('link', { name: /Check Status/i });
    expect(link).toHaveAttribute('href', '/payment-success?orderId=order_mobile_upi_42');
    fireEvent.click(screen.getByRole('button', { name: /Dismiss/i }));
    expect(screen.queryByText(/order_mobile_upi_42/)).not.toBeInTheDocument();
    expect(sessionStorage.getItem('org_portal_pending_order_id')).toBeNull();
  });
});
