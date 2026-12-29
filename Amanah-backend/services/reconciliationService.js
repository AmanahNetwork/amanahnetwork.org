// @ts-check
/**
 * Pure invariant & reconciliation helpers for ledger, reserve, and gateway payments.
 */

/** @param {unknown} n */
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

/**
 * @param {Record<string, unknown>} payment
 * @param {Map<string, Record<string, unknown>>} donationByPaymentId
 */
const compareGatewayPayment = (payment, donationByPaymentId) => {
  if (!payment?.id || payment.status !== 'captured') return null;
  const paymentId = String(payment.id);
  const gatewayAmount = round2(Number(payment.amount) / 100);
  const dbRec = donationByPaymentId.get(paymentId);
  if (!dbRec) {
    return { type: 'MISSING_IN_DB', paymentId, gatewayAmount };
  }
  const dbAmount = round2(dbRec.amount);
  if (Math.abs(dbAmount - gatewayAmount) >= 0.01) {
    return { type: 'AMOUNT_MISMATCH', paymentId, gatewayAmount, dbAmount };
  }
  return null;
};

/**
 * @param {{
 *   totalReceived?: number,
 *   totalSpent?: number,
 *   reserveBalance?: number,
 *   gatewayPayments?: Array<Record<string, unknown>>,
 *   dbDonations?: Array<Record<string, unknown>>
 * }} input
 */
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

  /** @type {Array<Record<string, unknown>>} */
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
    const issue = compareGatewayPayment(p, donationByPaymentId);
    if (issue) discrepancies.push(issue);
  }

  return {
    ok: discrepancies.length === 0,
    checkedGatewayPayments: gatewayPayments.length,
    checkedDbDonations: dbDonations.length,
    invariant,
    discrepancies
  };
}
