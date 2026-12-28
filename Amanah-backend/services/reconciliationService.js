/**
 * Pure invariant & reconciliation helpers for ledger, reserve, and gateway payments.
 */

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

export function checkLedgerReserveInvariant({
  totalReceived = 0,
  totalSpent = 0,
  reserveBalance = 0
}) {
  const ledgerNet = round2(Number(totalReceived) - Number(totalSpent));
  const reserve = round2(Number(reserveBalance));
  const drift = round2(reserve - ledgerNet);
  return {
    ok: Math.abs(drift) < 0.01,
    totalReceived: round2(totalReceived),
    totalSpent: round2(totalSpent),
    ledgerNet,
    reserveBalance: reserve,
    drift
  };
}

export function computeReconciliationReport({
  totalReceived = 0,
  totalSpent = 0,
  reserveBalance = 0,
  gatewayPayments = [],
  dbDonations = []
}) {
  const invariant = checkLedgerReserveInvariant({ totalReceived, totalSpent, reserveBalance });
  const donationByPaymentId = new Map(
    dbDonations.filter((d) => d?.paymentId).map((d) => [String(d.paymentId), d])
  );

  const discrepancies = [];
  if (!invariant.ok) {
    discrepancies.push({
      type: 'RESERVE_DRIFT',
      ledgerNet: invariant.ledgerNet,
      reserveBalance: invariant.reserveBalance,
      drift: invariant.drift
    });
  }

  for (const p of gatewayPayments) {
    if (!p?.id || p.status !== 'captured') continue;
    const gatewayAmount = round2(Number(p.amount) / 100);
    const dbRec = donationByPaymentId.get(String(p.id));
    if (!dbRec) {
      discrepancies.push({
        type: 'MISSING_IN_DB',
        paymentId: String(p.id),
        gatewayAmount
      });
      continue;
    }
    const dbAmount = round2(dbRec.amount);
    if (Math.abs(dbAmount - gatewayAmount) >= 0.01) {
      discrepancies.push({
        type: 'AMOUNT_MISMATCH',
        paymentId: String(p.id),
        gatewayAmount,
        dbAmount
      });
    }
  }

  return {
    ok: discrepancies.length === 0,
    checkedGatewayPayments: gatewayPayments.length,
    checkedDbDonations: dbDonations.length,
    invariant,
    discrepancies
  };
}
