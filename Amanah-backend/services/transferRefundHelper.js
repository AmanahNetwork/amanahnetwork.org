import mongoose from 'mongoose';
import TransferAid from '../models/TransferAid.js';
import TreasuryReserve from '../models/TreasuryReserve.js';
import { toMinorUnits } from '../utils/money.js';

/**
 * Atomically fails a transfer once and refunds the reserve ONLY if the reserve
 * had already been debited (i.e. status transitioned from INITIATED -> FAILED).
 * Prevents both double-refunds and phantom refunds on pre-debit PENDING failures.
 * @param {{
 *   transferDoc: { _id: unknown },
 *   org: { reserveId: string },
 *   amount: number,
 *   error: { message?: string } | null | undefined
 * }} params
 */
export const refundDefinitiveFailure = async ({ transferDoc, org, amount, error }) => {
  const failureReason = error?.message || 'PAYOUT_REJECTED';
  let refunded = false;
  let alreadyFinalized = false;

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const prior = await TransferAid.findOneAndUpdate(
        { _id: transferDoc._id, status: { $in: ['PENDING', 'INITIATED'] } },
        { $set: { status: 'FAILED', failureReason } },
        { returnDocument: 'before', session }
      ).lean();

      if (!prior) {
        alreadyFinalized = true;
        return;
      }
      if (prior.status === 'INITIATED') {
        await TreasuryReserve.findOneAndUpdate(
          { _id: org.reserveId },
          { $inc: { balance: amount, balanceMinor: toMinorUnits(amount) } },
          { session }
        );
        refunded = true;
      }
    });
  } finally {
    await session.endSession();
  }

  let msg = 'Payout rejected before reserve debit.';
  if (refunded) msg = 'Payout rejected by provider; reserve refunded.';
  else if (alreadyFinalized) msg = 'Payout already finalized.';

  return {
    status: 502,
    body: {
      error: msg,
      status: 'FAILED',
      refunded,
      transactionId: transferDoc._id
    }
  };
};
