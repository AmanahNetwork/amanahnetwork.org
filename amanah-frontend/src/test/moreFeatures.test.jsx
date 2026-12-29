import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import PaymentSuccess from '../features/public/PaymentSuccess';
import VaultUnlockForm from '../features/admin/VaultUnlockForm';

afterEach(() => {
  cleanup();
});

describe('Additional frontend feature tests', () => {
  it('PaymentSuccess keeps receipt visible without auto-redirect and lets donor return manually', () => {
    render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/payment-success',
            state: {
              donorName: 'Amina Khan',
              amount: 1500,
              paymentId: 'pay_receipt_1',
              orderId: 'order_receipt_1'
            }
          }
        ]}
      >
        <Routes>
          <Route path="/payment-success" element={<PaymentSuccess />} />
          <Route path="/donate" element={<div>Donate Portal Destination</div>} />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByText(/Amina Khan/i)).toBeVisible();
    expect(screen.getByText('pay_receipt_1')).toBeVisible();
    expect(screen.getByText('order_receipt_1')).toBeVisible();
    expect(screen.queryByText(/Redirecting back/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Return to Donate Portal/i }));
    expect(screen.getByText('Donate Portal Destination')).toBeVisible();
  });

  it('VaultUnlockForm renders inputs and submits credentials cleanly', () => {
    const onSubmit = vi.fn((e) => e.preventDefault());
    const setVaultForm = vi.fn();
    render(
      <VaultUnlockForm
        vaultForm={{ email: 'admin@example.org', totpCode: '123456' }}
        setVaultForm={setVaultForm}
        isUnlocking={false}
        onSubmit={onSubmit}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Unlock/i }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});
