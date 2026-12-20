import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import { enrollAgentTotp } from '../services/totpEnrollmentService.js';

const args = process.argv.slice(2);
const issuerFlagIndex = args.indexOf('--issuer');
let issuer = 'Amanah Network Vault';

if (issuerFlagIndex !== -1) {
    issuer = args[issuerFlagIndex + 1] || issuer;
    args.splice(issuerFlagIndex, 2);
}

const email = (args[0] || '').trim().toLowerCase();
if (!email) {
    throw new Error('Usage: node scripts/setup-totp.js <admin-email> [BASE32_SECRET]');
}

const providedSecret = args[1]
    ? args[1].replace(/\s+/g, '').toUpperCase()
    : undefined;

const run = async () => {
    if (!process.env.MFA_ENCRYPTION_KEY) {
        throw new Error('MFA_ENCRYPTION_KEY is missing. Set it to the same value used in Vercel Production.');
    }
    if (!process.env.MONGO_URI && !process.env.MONGODB_URI) {
        throw new Error('MONGO_URI (or MONGODB_URI) is missing in your environment.');
    }

    await connectDB();

    const result = await enrollAgentTotp({
        email,
        secretBase32: providedSecret,
        issuer
    });

    console.log(
        JSON.stringify(
            {
                enrolled: true,
                adminId: String(result.adminId),
                email: result.email,
                totpEnabled: result.totpEnabled
            },
            null,
            2
        )
    );
    console.log('Base32 Secret (add to authenticator):', result.secretBase32);
    console.log('otpauth URI:', result.otpauthUri);
};

run()
    .catch((err) => {
        console.error('TOTP enrollment failed:', err.message);
        process.exitCode = 1;
    })
    .finally(async () => {
        if (mongoose.connection.readyState !== 0) {
            await mongoose.disconnect().catch(() => { });
        }
    });