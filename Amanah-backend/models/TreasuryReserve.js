import mongoose from 'mongoose';
import { toMinorUnits } from '../utils/money.js';

const TreasuryReserveSchema = new mongoose.Schema(
    {
        _id: { type: String, required: true }, // e.g., 'MAIN_INR'
        currency: { type: String, default: 'INR', trim: true },
        balance: { type: Number, required: true, default: 0, min: 0 },
        balanceMinor: {
            type: Number,
            default: 0,
            validate: {
                validator: (v) => v === null || v === undefined || (Number.isSafeInteger(v) && v >= 0),
                message: 'balanceMinor must be a non-negative safe integer'
            }
        },
        updatedBy: { type: String, default: null }
    },
    { timestamps: true }
);

TreasuryReserveSchema.pre('save', function () {
    if (Number.isFinite(this.balance)) {
        this.balanceMinor = toMinorUnits(this.balance);
    }
});

const TreasuryReserve =
    mongoose.models.TreasuryReserve || mongoose.model('TreasuryReserve', TreasuryReserveSchema);

export default TreasuryReserve;