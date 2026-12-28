/**
 * Auto-generates docs/openapi.json (OpenAPI 3.1.0) directly from Zod v4 schemas
 * in Amanah-backend/config/schemas.js using built-in z.toJSONSchema().
 *
 * Usage:
 *   node scripts/generate-openapi.mjs          # write docs/openapi.json
 *   node scripts/generate-openapi.mjs --check  # fail if docs/openapi.json drifted
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from '../Amanah-backend/node_modules/zod/index.js';
import { OPENAPI_SCHEMAS } from '../Amanah-backend/config/schemas.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outFile = path.join(rootDir, 'docs', 'openapi.json');

const jsonBody = (refName) => ({
  required: true,
  content: {
    'application/json': {
      schema: { $ref: `#/components/schemas/${refName}` }
    }
  }
});

const buildComponents = () => {
  const schemas = {};
  for (const [name, zodSchema] of Object.entries(OPENAPI_SCHEMAS)) {
    const converted = z.toJSONSchema(zodSchema, { unrepresentable: 'any' });
    delete converted.$schema;
    schemas[name] = converted;
  }
  return {
    securitySchemes: {
      sessionCookie: { type: 'apiKey', in: 'cookie', name: 'token' },
      csrfHeader: { type: 'apiKey', in: 'header', name: 'X-CSRF-Token' }
    },
    schemas
  };
};

const spec = {
  openapi: '3.1.0',
  info: {
    title: 'Aid Platform API',
    version: '1.0.0',
    description: 'Auto-generated from Amanah-backend/config/schemas.js (Zod v4). Do not edit by hand; run `npm run openapi:generate`.'
  },
  paths: {
    '/api/health': {
      get: { summary: 'Liveness check', responses: { 200: { description: 'Service status payload' } } }
    },
    '/api/ready': {
      get: { summary: 'Readiness & required unique-index check', responses: { 200: { description: 'Ready' }, 503: { description: 'Not ready' } } }
    },
    '/api/contact': {
      post: { summary: 'Submit contact/association inquiry', requestBody: jsonBody('ContactRequest'), responses: { 200: { description: 'Delivered' }, 400: { description: 'Validation error' }, 502: { description: 'Mail delivery failed' } } }
    },
    '/api/auth/login': {
      post: { summary: 'Agent/admin login', requestBody: jsonBody('LoginRequest'), responses: { 200: { description: 'Authenticated' }, 401: { description: 'Invalid credentials' }, 429: { description: 'Locked or rate limited' } } }
    },
    '/api/auth/logout': {
      post: { summary: 'Logout and revoke session tokenVersion', responses: { 200: { description: 'Logged out' } } }
    },
    '/api/auth/send-otp': {
      post: { summary: 'Send email OTP', requestBody: jsonBody('SendOtpRequest'), responses: { 200: { description: 'OTP sent' }, 400: { description: 'Validation error' }, 429: { description: 'Cooldown/rate limit' } } }
    },
    '/api/auth/verify-otp': {
      post: { summary: 'Verify email OTP', requestBody: jsonBody('VerifyOtpRequest'), responses: { 200: { description: 'Verified' }, 400: { description: 'Invalid/expired OTP' } } }
    },
    '/api/payment/create-order': {
      post: { summary: 'Create Razorpay donation order', requestBody: jsonBody('CreateOrderRequest'), responses: { 200: { description: 'Order created' }, 400: { description: 'Validation error' }, 503: { description: 'Gateway unconfigured' } } }
    },
    '/api/payment/verify': {
      post: { summary: 'Verify payment signature and reconcile with gateway', requestBody: jsonBody('VerifyPaymentRequest'), responses: { 200: { description: 'Donation verified' }, 400: { description: 'Invalid signature or mismatch' } } }
    },
    '/api/verify-bank': {
      post: { summary: 'Verify beneficiary bank account via RazorpayX', requestBody: jsonBody('VerifyBankRequest'), responses: { 200: { description: 'Valid account' }, 400: { description: 'Invalid details' }, 503: { description: 'Unconfigured' } } }
    },
    '/api/disbursements/request': {
      post: { summary: 'Submit public aid request', requestBody: jsonBody('AidRequestCreate'), responses: { 201: { description: 'Logged' }, 400: { description: 'Validation error' } } }
    },
    '/api/admin/disbursements/requests/{id}/transition': {
      post: {
        summary: 'Transition aid request state',
        security: [{ sessionCookie: [], csrfHeader: [] }],
        requestBody: jsonBody('AidTransitionRequest'),
        responses: { 200: { description: 'Transitioned' }, 403: { description: 'Forbidden role' }, 409: { description: 'Invalid/concurrent transition' } }
      }
    },
    '/api/privacy/consent': {
      post: { summary: 'Log DPDP cookie consent choice', requestBody: jsonBody('ConsentRequest'), responses: { 201: { description: 'Recorded' } } }
    },
    '/api/privacy/request': {
      post: { summary: 'Submit DPDP rights request', requestBody: jsonBody('PrivacyRequestCreate'), responses: { 201: { description: 'Created with SLA dueAt' }, 400: { description: 'Validation error' } } }
    },
    '/api/admin/privacy/requests/{id}': {
      patch: {
        summary: 'Update DPDP rights request status',
        security: [{ sessionCookie: [], csrfHeader: [] }],
        requestBody: jsonBody('PrivacyRequestUpdate'),
        responses: { 200: { description: 'Updated' }, 404: { description: 'Not found' } }
      }
    },
    '/api/admin/verify-vault': {
      post: { summary: 'Unlock admin vault with TOTP or single-use recovery code', requestBody: jsonBody('VerifyVaultRequest'), responses: { 200: { description: 'Unlocked' }, 401: { description: 'Invalid code' } } }
    },
    '/api/admin/mfa/recovery-codes/regenerate': {
      post: { summary: 'Rotate 10 single-use MFA recovery codes', security: [{ sessionCookie: [], csrfHeader: [] }], responses: { 200: { description: 'Codes returned once' } } }
    },
    '/api/admin/enroll-agent': {
      post: { summary: 'Enroll new agent (requires OTP verification)', security: [{ sessionCookie: [], csrfHeader: [] }], requestBody: jsonBody('EnrollAgentRequest'), responses: { 201: { description: 'Enrolled' } } }
    },
    '/api/admin/approve-agent': {
      post: { summary: 'Approve enrolled agent for login', security: [{ sessionCookie: [], csrfHeader: [] }], requestBody: jsonBody('ApproveAgentRequest'), responses: { 200: { description: 'Approved' } } }
    },
    '/api/admin/send-ledger-email': {
      post: { summary: 'Email formatted audit ledger report', security: [{ sessionCookie: [], csrfHeader: [] }], requestBody: jsonBody('SendLedgerEmailRequest'), responses: { 200: { description: 'Sent' } } }
    },
    '/api/admin/secure-aid-fund-transfer': {
      post: { summary: 'Execute idempotent aid transfer (path from SECRET_TRANSFER_PATH)', security: [{ sessionCookie: [], csrfHeader: [] }], requestBody: jsonBody('TransferRequest'), responses: { 200: { description: 'Settled' }, 409: { description: 'Insufficient reserve or duplicate key' } } }
    }
  },
  components: buildComponents()
};

const rendered = `${JSON.stringify(spec, null, 2)}\n`;
const isCheck = process.argv.includes('--check');

if (isCheck) {
  if (!fs.existsSync(outFile)) {
    console.error('OpenAPI check FAILED: docs/openapi.json is missing. Run `npm run openapi:generate`.');
    process.exit(1);
  }
  const existing = fs.readFileSync(outFile, 'utf8').replace(/\r\n/g, '\n');
  if (existing !== rendered) {
    console.error('OpenAPI check FAILED: docs/openapi.json drifted from Amanah-backend/config/schemas.js. Run `npm run openapi:generate`.');
    process.exit(1);
  }
  console.log(`OpenAPI check PASSED: ${Object.keys(spec.paths).length} paths, ${Object.keys(spec.components.schemas).length} schemas match Zod source.`);
} else {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, rendered, 'utf8');
  console.log(`Generated docs/openapi.json (${Object.keys(spec.paths).length} paths, ${Object.keys(spec.components.schemas).length} schemas).`);
}
