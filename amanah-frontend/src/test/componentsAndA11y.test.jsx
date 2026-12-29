import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import axe from 'axe-core';
import Home from '../features/public/Home';
import Vision from '../features/public/Vision';
import Council from '../features/public/Council';
import Associates from '../features/public/Associates';
import Timeline from '../features/public/Timeline';
import PrivacyPolicy from '../features/public/PrivacyPolicy';
import NotFound from '../features/public/NotFound';
import PaymentSuccess from '../features/public/PaymentSuccess';
import DonateEmailVerification from '../features/public/DonateEmailVerification';
import CookiePreferencesModal from '../components/CookiePreferencesModal';
import ErrorBoundary from '../components/ErrorBoundary';
import Navbar from '../components/Navbar';

afterEach(() => {
  cleanup();
});

const runAxe = async (container) => {
  const results = await axe.run(container, {
    rules: {
      'color-contrast': { enabled: false },
      region: { enabled: false }
    }
  });
  expect(results.violations).toEqual([]);
};

describe('Additional routes & components axe-core accessibility', () => {
  it('Home has zero axe violations', async () => {
    const { container } = render(
      <MemoryRouter>
        <Home />
      </MemoryRouter>
    );
    await runAxe(container);
  });

  it('Vision has zero axe violations', async () => {
    const { container } = render(
      <MemoryRouter>
        <Vision />
      </MemoryRouter>
    );
    await runAxe(container);
  });

  it('Council has zero axe violations', async () => {
    const { container } = render(
      <MemoryRouter>
        <Council />
      </MemoryRouter>
    );
    await runAxe(container);
  });

  it('Associates has zero axe violations', async () => {
    const { container } = render(
      <MemoryRouter>
        <Associates />
      </MemoryRouter>
    );
    await runAxe(container);
  });

  it('Timeline has zero axe violations', async () => {
    const { container } = render(
      <MemoryRouter>
        <Timeline />
      </MemoryRouter>
    );
    await runAxe(container);
  });

  it('PrivacyPolicy has zero axe violations', async () => {
    const { container } = render(
      <MemoryRouter>
        <PrivacyPolicy />
      </MemoryRouter>
    );
    await runAxe(container);
  });

  it('NotFound has zero axe violations and renders 404 heading', async () => {
    const { container } = render(
      <MemoryRouter>
        <NotFound />
      </MemoryRouter>
    );
    expect(screen.getByRole('heading', { name: /404/i })).toBeVisible();
    await runAxe(container);
  });

  it('PaymentSuccess receipt state has zero axe violations', async () => {
    const { container } = render(
      <MemoryRouter
        initialEntries={[{ pathname: '/payment-success', state: { amount: 100, paymentId: 'pay_x' } }]}
      >
        <PaymentSuccess />
      </MemoryRouter>
    );
    await runAxe(container);
  });

  it('DonateEmailVerification OTP step has zero axe violations', async () => {
    const { container } = render(
      <DonateEmailVerification
        donorEmail="donor@example.org"
        setDonorEmail={() => {}}
        otp="123456"
        setOtp={() => {}}
        otpSent={true}
        setOtpSent={() => {}}
        isEmailVerified={false}
        setIsEmailVerified={() => {}}
        isSendingOtp={false}
        isVerifyingOtp={false}
        resendCooldown={0}
        setResendCooldown={() => {}}
        handleSendOtp={() => {}}
        handleVerifyOtp={() => {}}
        amount="500"
        setAmount={() => {}}
      />
    );
    expect(screen.getByLabelText(/Enter 6-Digit OTP/i)).toBeVisible();
    await runAxe(container);
  });

  it('DonateEmailVerification disables Send OTP during resend cooldown', () => {
    render(
      <DonateEmailVerification
        donorEmail="donor@example.org"
        setDonorEmail={() => {}}
        otp=""
        setOtp={() => {}}
        otpSent={true}
        setOtpSent={() => {}}
        isEmailVerified={false}
        setIsEmailVerified={() => {}}
        isSendingOtp={false}
        isVerifyingOtp={false}
        resendCooldown={18}
        setResendCooldown={() => {}}
        handleSendOtp={() => {}}
        handleVerifyOtp={() => {}}
        amount="500"
        setAmount={() => {}}
      />
    );
    const btn = screen.getByRole('button', { name: /Resend in 18s/i });
    expect(btn).toBeDisabled();
  });

  it('DonateEmailVerification shows verified badge when email is verified', () => {
    render(
      <DonateEmailVerification
        donorEmail="verified@example.org"
        setDonorEmail={() => {}}
        otp=""
        setOtp={() => {}}
        otpSent={true}
        setOtpSent={() => {}}
        isEmailVerified={true}
        setIsEmailVerified={() => {}}
        isSendingOtp={false}
        isVerifyingOtp={false}
        resendCooldown={0}
        setResendCooldown={() => {}}
        handleSendOtp={() => {}}
        handleVerifyOtp={() => {}}
        amount="500"
        setAmount={() => {}}
      />
    );
    expect(screen.getByText(/\[VERIFIED\] Email Verified: verified@example.org/i)).toBeVisible();
    expect(screen.getByLabelText(/Email Address/i)).toBeDisabled();
  });

  it('CookiePreferencesModal has zero axe violations and calls onSaveCustom', async () => {
    const onSaveCustom = vi.fn();
    const { container } = render(
      <CookiePreferencesModal
        preferences={{ essential: true, functional: true, analytics: false }}
        setPreferences={() => {}}
        onClose={() => {}}
        onRejectAll={() => {}}
        onSaveCustom={onSaveCustom}
      />
    );
    await runAxe(container);
    const saveBtn = screen.getByRole('button', { name: /Save Preferences/i });
    fireEvent.click(saveBtn);
    expect(onSaveCustom).toHaveBeenCalledTimes(1);
  });

  it('Navbar renders navigation landmark without axe violations', async () => {
    const { container } = render(
      <MemoryRouter>
        <Navbar />
      </MemoryRouter>
    );
    expect(screen.getByRole('navigation')).toBeVisible();
    await runAxe(container);
  });

  it('ErrorBoundary catches render errors and displays fallback UI', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const Boom = () => {
      throw new Error('Test boom');
    };
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>
    );
    expect(screen.getByRole('heading', { name: /Something Went Wrong/i })).toBeVisible();
    expect(screen.getByRole('button', { name: /Return Home/i })).toBeVisible();
    errSpy.mockRestore();
  });

  it('ErrorBoundary renders children normally when there is no error', () => {
    render(
      <ErrorBoundary>
        <div>Healthy UI</div>
      </ErrorBoundary>
    );
    expect(screen.getByText('Healthy UI')).toBeVisible();
  });
});
