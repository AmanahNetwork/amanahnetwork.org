import AuditLog from '../models/AuditLog.js';
import { verifyAuditChain } from './verifyAuditChain.js';

export async function auditChainHealthCheck({ allowSequenceGaps = false } = {}) {
    const logs = await AuditLog.find({ seq: { $exists: true, $ne: null } })
        .sort({ seq: 1 })
        .lean();

    return verifyAuditChain(logs, { allowSequenceGaps });
}