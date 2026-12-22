import 'dotenv/config';
import mongoose from 'mongoose';
import AuthorizedAgent from '../models/AuthorizedAgent.js';

const mongoUri = (process.env.MONGO_URI || '').trim();
const email = (process.argv[2] || '').trim().toLowerCase();
const password = process.argv[3] || '';
const name = (process.argv[4] || 'Amanah Admin').trim();

if (!mongoUri || !email || !password) {
    console.error('Usage: node scripts/seed-agent.mjs <email> <password> [name]');
    process.exit(1);
}

await mongoose.connect(mongoUri);

const existing = await AuthorizedAgent.findOne({ email });
if (existing) {
    await AuthorizedAgent.updateOne(
        { _id: existing._id },
        { $set: { name, isVerified: true, permissions: ['TRANSFER'] } }
    );
    console.log('Updated existing AuthorizedAgent and set isVerified=true:', email);
} else {
    const agent = new AuthorizedAgent({
        name,
        email,
        password,
        permissions: ['TRANSFER'],
        isVerified: true
    });
    await agent.save();
    console.log('Created AuthorizedAgent:', agent.email);
}

await mongoose.disconnect();