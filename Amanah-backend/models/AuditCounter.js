import mongoose from 'mongoose';

const AuditCounterSchema = new mongoose.Schema(
    {
        _id: { type: String, required: true },
        seq: { type: Number, required: true, default: 0 }
    },
    { timestamps: true }
);

const AuditCounter =
    mongoose.models.AuditCounter || mongoose.model('AuditCounter', AuditCounterSchema);

export default AuditCounter;