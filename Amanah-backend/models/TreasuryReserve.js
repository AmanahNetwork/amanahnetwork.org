import mongoose from 'mongoose';

const TreasuryReserveSchema = new mongoose.Schema(
    {
        _id: { type: String, required: true }, // e.g., 'MAIN_INR'
        currency: { type: String, default: 'INR', trim: true },
        balance: { type: Number, required: true, default: 0, min: 0 },
        updatedBy: { type: String, default: null }
    },
    { timestamps: true }
);

const TreasuryReserve =
    mongoose.models.TreasuryReserve || mongoose.model('TreasuryReserve', TreasuryReserveSchema);

export default TreasuryReserve;