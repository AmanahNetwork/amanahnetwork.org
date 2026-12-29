import { z } from 'zod';

const objectIdSchema = z
  .string()
  .trim()
  .regex(/^[0-9a-fA-F]{24}$/, 'Invalid ID format.');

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
  projectTitle: z.string().trim().min(1).max(120).optional().default('General Donation'),
  donorVerificationToken: z.string().trim().min(1).max(1024).optional()
});

export const verifyPaymentSchema = z.object({
  razorpay_order_id: z.string().trim().min(1),
  razorpay_payment_id: z.string().trim().min(1),
  razorpay_signature: z.string().trim().min(1),
  donorEmail: z.string().trim().email().max(254).optional(),
  amount: z.coerce.number().finite().positive().optional(),
  donorName: z.string().trim().max(100).optional(),
  mobileNumber: z.string().trim().max(20).optional(),
  projectTitle: z.string().trim().max(120).optional()
});

export const verifyBankSchema = z.object({
  accountNumber: z
    .string()
    .trim()
    .regex(/^\d{9,18}$/, 'Account number must be 9-18 digits.'),
  ifsc: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/, 'Invalid IFSC code format.'),
  orgName: z.string().trim().max(150).optional()
});

export const transferRequestSchema = z.object({
  email: z.string().trim().email().max(254).optional(),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
  transferData: z.object({
    orgName: z.string().trim().min(1).max(150),
    address: z.string().trim().max(300).optional().default(''),
    ciaNumber: z.string().trim().max(64).optional().default(''),
    email: z.string().trim().email().max(254).optional(),
    accountNumber: z
      .string()
      .trim()
      .regex(/^\d{9,18}$/, 'Account number must be 9-18 digits.'),
    ifscCode: z
      .string()
      .trim()
      .regex(/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/, 'Invalid IFSC code format.'),
    amount: z.coerce.number().finite().positive()
  })
});

export const aidRequestSchema = z.object({
  beneficiaryEmail: z.string().trim().email().max(254),
  projectTitle: z.string().trim().min(1).max(120),
  amountRequested: z.coerce.number().finite().min(1).max(10000000),
  justificationQuery: z.string().trim().min(1).max(2000)
});

export const aidTransitionSchema = z.object({
  toStatus: z
    .string()
    .trim()
    .transform((s) => s.toUpperCase())
    .pipe(z.enum(['PENDING', 'UNDER_REVIEW', 'APPROVED', 'DISBURSED', 'REJECTED'])),
  note: z.string().trim().max(1000).optional().default(''),
  idempotencyKey: z.string().trim().max(128).optional(),
  linkedTransferId: objectIdSchema.optional()
});

export const contactSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Full Name must be between 1 and 25 characters.')
    .max(25, 'Full Name must be between 1 and 25 characters.'),
  email: z.string().trim().email().max(254),
  mobile: z.string().trim().max(20).optional().default(''),
  message: z
    .string()
    .trim()
    .min(1, 'Message is required.')
    .max(500, 'Why do you want to join section cannot exceed 500 characters.')
});

export const loginSchema = z.object({
  email: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(256)
});

export const sendOtpSchema = z.object({
  email: z.string().trim().email().max(254)
});

export const verifyOtpSchema = z.object({
  email: z.string().trim().email().max(254),
  otp: z.string().trim().min(4).max(10)
});

export const resetPasswordSchema = z.object({
  token: z
    .string()
    .trim()
    .regex(/^[a-f0-9]{64}$/i, 'Invalid or expired reset token.'),
  newPassword: z.string().min(12, 'New password must be at least 12 characters.').max(256),
  totpCode: z.string().trim().max(16).optional()
});

export const enrollAgentSchema = z.object({
  name: z.string().trim().min(1, 'Full Name must be between 1 and 100 characters.').max(100),
  email: z.string().trim().email('Valid email is required.').max(254),
  password: z.string().min(12),
  kyc: z.record(z.string(), z.unknown()).optional()
});

export const approveAgentSchema = z.object({
  email: z.string().trim().email('Valid email is required.').max(254).optional(),
  agentId: objectIdSchema.optional()
});

export const verifyVaultSchema = z.object({
  email: z.string().trim().email().max(254).optional(),
  totpCode: z.string().trim().max(16).optional(),
  recoveryCode: z.string().trim().max(32).optional()
});

export const sendLedgerEmailSchema = z.object({
  recipientEmail: z.string().trim().email().max(254),
  from: z.string().trim().optional(),
  to: z.string().trim().optional(),
  actionType: z.enum(['ALL', 'RECEIVED', 'SPENT']).optional()
});

export const ledgerQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10000).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  from: z.string().trim().max(32).optional(),
  to: z.string().trim().max(32).optional(),
  actionType: z.enum(['ALL', 'RECEIVED', 'SPENT', '']).optional()
});

export const consentSchema = z.object({
  subjectId: z.string().trim().max(256).optional(),
  policyVersion: z.string().trim().max(32).optional().default('1.0'),
  analytics: z.boolean().optional().default(false),
  functional: z.boolean().optional().default(false),
  action: z.string().trim().optional().default('GRANTED')
});

export const privacyRequestSchema = z.object({
  email: z.string().trim().email().max(254),
  requestType: z.enum(['ACCESS', 'CORRECTION', 'ERASURE', 'WITHDRAW_CONSENT']),
  details: z.string().trim().max(2000).optional().default('')
});

export const privacyUpdateSchema = z.object({
  status: z.enum(['OPEN', 'IN_PROGRESS', 'COMPLETED', 'REJECTED']),
  resolutionNote: z.string().trim().max(1000).optional().default('')
});

export const OPENAPI_SCHEMAS = Object.freeze({
  CreateOrderRequest: createOrderSchema,
  VerifyPaymentRequest: verifyPaymentSchema,
  VerifyBankRequest: verifyBankSchema,
  TransferRequest: transferRequestSchema,
  AidRequestCreate: aidRequestSchema,
  AidTransitionRequest: aidTransitionSchema,
  ContactRequest: contactSchema,
  LoginRequest: loginSchema,
  SendOtpRequest: sendOtpSchema,
  VerifyOtpRequest: verifyOtpSchema,
  EnrollAgentRequest: enrollAgentSchema,
  ApproveAgentRequest: approveAgentSchema,
  VerifyVaultRequest: verifyVaultSchema,
  SendLedgerEmailRequest: sendLedgerEmailSchema,
  ConsentRequest: consentSchema,
  PrivacyRequestCreate: privacyRequestSchema,
  PrivacyRequestUpdate: privacyUpdateSchema
});

/**
 * Single-source-of-truth request types inferred directly from Zod schemas.
 * @typedef {z.infer<typeof createOrderSchema>} CreateOrderInput
 * @typedef {z.infer<typeof verifyPaymentSchema>} VerifyPaymentInput
 * @typedef {z.infer<typeof verifyBankSchema>} VerifyBankInput
 * @typedef {z.infer<typeof transferRequestSchema>} TransferRequestInput
 * @typedef {z.infer<typeof aidRequestSchema>} AidRequestInput
 * @typedef {z.infer<typeof aidTransitionSchema>} AidTransitionInput
 * @typedef {z.infer<typeof contactSchema>} ContactInput
 * @typedef {z.infer<typeof loginSchema>} LoginInput
 * @typedef {z.infer<typeof sendOtpSchema>} SendOtpInput
 * @typedef {z.infer<typeof verifyOtpSchema>} VerifyOtpInput
 * @typedef {z.infer<typeof resetPasswordSchema>} ResetPasswordInput
 * @typedef {z.infer<typeof enrollAgentSchema>} EnrollAgentInput
 * @typedef {z.infer<typeof approveAgentSchema>} ApproveAgentInput
 * @typedef {z.infer<typeof verifyVaultSchema>} VerifyVaultInput
 * @typedef {z.infer<typeof sendLedgerEmailSchema>} SendLedgerEmailInput
 * @typedef {z.infer<typeof ledgerQuerySchema>} LedgerQueryInput
 */

/**
 * @template T
 * @param {import('zod').ZodType<T>} schema
 * @param {unknown} payload
 * @returns {{ ok: true, data: T } | { ok: false, error: string, issues: import('zod').ZodIssue[] }}
 */
export function validateWithZod(schema, payload) {
  const result = schema.safeParse(payload);
  if (result.success) return { ok: true, data: result.data };
  return {
    ok: false,
    error: result.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
    issues: result.error.issues
  };
}
