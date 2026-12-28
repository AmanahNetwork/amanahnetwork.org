import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import AdminGuard from '../components/AdminGuard';
import { GovernanceGuard } from '../components/GovernanceGuard';
import PaymentSuccess from '../features/public/PaymentSuccess';

const mockAuthState = {
  gatePassed: false,
  isAuthenticated: false,
  isCheckingSession: false
};

vi.mock('../context/AuthContext', () => ({
  useAuth: () => mockAuthState
}));

describe('Protected route guards', () => {
  it('GovernanceGuard redirects direct URL visits to / when gatePassed is false', () => {
    mockAuthState.gatePassed = false;
    mockAuthState.isCheckingSession = false;

    render(
      <MemoryRouter initialEntries={['/admin-login']}>
        <Routes>
          <Route path="/" element={<div>HOME_PAGE</div>} />
          <Route
            path="/admin-login"
            element={
              <GovernanceGuard>
                <div>SECRET_LOGIN</div>
              </GovernanceGuard>
            }
          />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByText('HOME_PAGE')).toBeInTheDocument();
    expect(screen.queryByText('SECRET_LOGIN')).not.toBeInTheDocument();
  });

  it('AdminGuard requires gatePassed and authentication', () => {
    mockAuthState.gatePassed = true;
    mockAuthState.isAuthenticated = false;

    render(
      <MemoryRouter initialEntries={['/transferaid']}>
        <Routes>
          <Route path="/admin-login" element={<div>AGENT_LOGIN</div>} />
          <Route
            path="/transferaid"
            element={
              <AdminGuard>
                <div>TRANSFER_PORTAL</div>
              </AdminGuard>
            }
          />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByText('AGENT_LOGIN')).toBeInTheDocument();
    expect(screen.queryByText('TRANSFER_PORTAL')).not.toBeInTheDocument();
  });

  it('PaymentSuccess renders confirmed receipt summary', () => {
    render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/payment-success',
            state: {
              donorName: 'Amina',
              amount: 500,
              paymentId: 'pay_test_1',
              orderId: 'order_test_1'
            }
          }
        ]}
      >
        <PaymentSuccess />
      </MemoryRouter>
    );

    expect(screen.getByText(/Payment Done/i)).toBeInTheDocument();
    expect(screen.getByText('pay_test_1')).toBeInTheDocument();
    expect(screen.getByText(/500/)).toBeInTheDocument();
  });
});
