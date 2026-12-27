import { z } from 'zod';

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().max(65535).default(5000),
  MONGO_URI: z.string().min(1).optional(),
  MONGO_MAX_POOL_SIZE: z.coerce.number().int().min(1).max(100).default(5),
  JWT_SECRET: z.string().min(16).optional(),
  OTP_SECRET: z.string().min(16).optional(),
  MFA_ENCRYPTION_KEY: z.string().min(16).optional(),
  CLIENT_URL: z.string().url().optional(),
  APP_URL: z.string().url().optional(),
  SECRET_TRANSFER_PATH: z.string().startsWith('/').optional(),
  ORG_CURRENCY: z.string().min(3).max(3).default('INR')
});

export const createOrderSchema = z.object({
  amount: z.coerce.number().finite().min(1).max(10000000),
  donorEmail: z.string().trim().email().max(254),
  donorName: z.string().trim().min(1).max(100),
  mobileNumber: z.string().trim().min(7).max(20),
  projectTitle: z.string().trim().min(1).max(120).default('General Donation')
});

export const aidRequestSchema = z.object({
  beneficiaryEmail: z.string().trim().email().max(254),
  projectTitle: z.string().trim().min(1).max(120),
  amountRequested: z.coerce.number().finite().min(1).max(10000000),
  justificationQuery: z.string().trim().min(1).max(2000)
});

export const aidTransitionSchema = z.object({
  toStatus: z.enum(['PENDING', 'UNDER_REVIEW', 'APPROVED', 'DISBURSED', 'REJECTED']),
  note: z.string().trim().max(1000).optional().default(''),
  linkedTransferId: z.string().regex(/^[0-9a-fA-F]{24}$/).optional()
});

export const contactSchema = z.object({
  name: z.string().trim().min(1).max(25),
  email: z.string().trim().email().max(254),
  mobile: z.string().trim().max(20).optional(),
  message: z.string().trim().min(1).max(500)
});

export function validateWithZod(schema, payload) {
  const result = schema.safeParse(payload);
  if (result.success) return { ok: true, data: result.data };
  return {
    ok: false,
    error: result.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
    issues: result.error.issues
  };
}
