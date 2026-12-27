import mongoose from 'mongoose';

const ReconciliationRunSchema = new mongoose.Schema(
  {
    ok: { type: Boolean, required: true, index: true },
    windowStart: { type: Date, required: true },
    windowEnd: { type: Date, required: true },
    checkedGatewayPayments: { type: Number, default: 0 },
    checkedDbDonations: { type: Number, default: 0 },
    invariant: { type: mongoose.Schema.Types.Mixed, default: {} },
    discrepancies: { type: [mongoose.Schema.Types.Mixed], default: [] },
    gatewayError: { type: String, default: null },
    alertSent: { type: Boolean, default: false }
  },
  { timestamps: true }
);

ReconciliationRunSchema.index({ createdAt: -1 });

const ReconciliationRun =
  mongoose.models.ReconciliationRun || mongoose.model('ReconciliationRun', ReconciliationRunSchema);
export default ReconciliationRun;
