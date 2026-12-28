import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.MONGO_URI = '';
process.env.RESEND_API_KEY = '';
process.env.UPSTASH_REDIS_REST_URL = '';
process.env.UPSTASH_REDIS_REST_TOKEN = '';
process.env.JWT_SECRET = 'test_jwt_secret_workflows';
process.env.CRON_JOB_SECRET = 'test_cron_secret_12345';

const {
  AID_REQUEST_WORKFLOW,
  AGENT_WORKFLOW,
  DONATION_WORKFLOW,
  TRANSFER_WORKFLOW,
  assertTransition,
  findSlaBreaches
} = await import('../services/stateMachine.js');
const { checkLedgerReserveInvariant, computeReconciliationReport } =
  await import('../services/reconciliationService.js');
const { default: app } = await import('../api/server.js');

test('1. AID_REQUEST_WORKFLOW allows valid role-checked transitions and blocks invalid jumps', () => {
  assert.equal(assertTransition(AID_REQUEST_WORKFLOW, 'PENDING', 'UNDER_REVIEW', 'AGENT').ok, true);
  assert.equal(assertTransition(AID_REQUEST_WORKFLOW, 'PENDING', 'UNDER_REVIEW', 'ADMIN').ok, true);
  assert.equal(
    assertTransition(AID_REQUEST_WORKFLOW, 'UNDER_REVIEW', 'APPROVED', 'ADMIN').ok,
    true
  );
  assert.equal(assertTransition(AID_REQUEST_WORKFLOW, 'APPROVED', 'DISBURSED', 'AGENT').ok, true);

  // Role check: AGENT cannot approve or reject
  assert.equal(
    assertTransition(AID_REQUEST_WORKFLOW, 'UNDER_REVIEW', 'APPROVED', 'AGENT').code,
    'FORBIDDEN_ROLE'
  );
  assert.equal(
    assertTransition(AID_REQUEST_WORKFLOW, 'PENDING', 'REJECTED', 'AGENT').code,
    'FORBIDDEN_ROLE'
  );

  // State jump check: cannot skip straight from PENDING to DISBURSED or reopen REJECTED
  assert.equal(
    assertTransition(AID_REQUEST_WORKFLOW, 'PENDING', 'DISBURSED', 'ADMIN').code,
    'DISALLOWED_TRANSITION'
  );
  assert.equal(
    assertTransition(AID_REQUEST_WORKFLOW, 'REJECTED', 'APPROVED', 'ADMIN').code,
    'DISALLOWED_TRANSITION'
  );
  assert.equal(
    assertTransition(AID_REQUEST_WORKFLOW, 'DISBURSED', 'REJECTED', 'ADMIN').code,
    'DISALLOWED_TRANSITION'
  );
});

test('2. TRANSFER, DONATION, and AGENT workflows enforce terminal states and roles', () => {
  assert.equal(assertTransition(TRANSFER_WORKFLOW, 'PENDING', 'INITIATED', 'AGENT').ok, true);
  assert.equal(assertTransition(TRANSFER_WORKFLOW, 'INITIATED', 'SETTLED', 'SYSTEM').ok, true);
  assert.equal(
    assertTransition(TRANSFER_WORKFLOW, 'SETTLED', 'FAILED', 'ADMIN').code,
    'DISALLOWED_TRANSITION'
  );

  assert.equal(assertTransition(DONATION_WORKFLOW, 'PENDING', 'SUCCESS', 'SYSTEM').ok, true);
  assert.equal(assertTransition(DONATION_WORKFLOW, 'SUCCESS', 'REFUNDED', 'ADMIN').ok, true);
  assert.equal(
    assertTransition(DONATION_WORKFLOW, 'REFUNDED', 'CAPTURED', 'SYSTEM').code,
    'DISALLOWED_TRANSITION'
  );

  assert.equal(
    assertTransition(AGENT_WORKFLOW, 'PENDING_VERIFICATION', 'VERIFIED', 'ADMIN').ok,
    true
  );
  assert.equal(
    assertTransition(AGENT_WORKFLOW, 'VERIFIED', 'SUSPENDED', 'AGENT').code,
    'FORBIDDEN_ROLE'
  );
});

test('3. findSlaBreaches detects overdue non-escalated records only', () => {
  const now = Date.parse('2026-12-27T12:00:00.000Z');
  const records = [
    { _id: '1', status: 'PENDING', statusChangedAt: new Date(now - 50 * 3600 * 1000) },
    { _id: '2', status: 'PENDING', statusChangedAt: new Date(now - 10 * 3600 * 1000) },
    {
      _id: '3',
      status: 'PENDING',
      statusChangedAt: new Date(now - 60 * 3600 * 1000),
      slaEscalatedAt: new Date()
    },
    { _id: '4', status: 'APPROVED', statusChangedAt: new Date(now - 49 * 3600 * 1000) },
    { _id: '5', status: 'REJECTED', statusChangedAt: new Date(now - 200 * 3600 * 1000) }
  ];

  const breaches = findSlaBreaches(records, AID_REQUEST_WORKFLOW, now);
  assert.deepEqual(
    breaches.map((b) => b.id),
    ['1', '4']
  );
});

test('4. Ledger-vs-reserve invariant detects exact matches and drift', () => {
  assert.equal(
    checkLedgerReserveInvariant({ totalReceived: 1000, totalSpent: 350, reserveBalance: 650 }).ok,
    true
  );
  const drifted = checkLedgerReserveInvariant({
    totalReceived: 1000,
    totalSpent: 350,
    reserveBalance: 600
  });
  assert.equal(drifted.ok, false);
  assert.equal(drifted.drift, -50);
});

test('5. computeReconciliationReport flags MISSING_IN_DB, AMOUNT_MISMATCH, and RESERVE_DRIFT', () => {
  const report = computeReconciliationReport({
    totalReceived: 500,
    totalSpent: 0,
    reserveBalance: 450,
    gatewayPayments: [
      { id: 'pay_ok', status: 'captured', amount: 20000 },
      { id: 'pay_missing', status: 'captured', amount: 15000 },
      { id: 'pay_mismatch', status: 'captured', amount: 30000 },
      { id: 'pay_failed', status: 'failed', amount: 5000 }
    ],
    dbDonations: [
      { paymentId: 'pay_ok', amount: 200 },
      { paymentId: 'pay_mismatch', amount: 250 }
    ]
  });

  assert.equal(report.ok, false);
  assert.deepEqual(report.discrepancies.map((d) => d.type).sort(), [
    'AMOUNT_MISMATCH',
    'MISSING_IN_DB',
    'RESERVE_DRIFT'
  ]);
});

test('6. AidRequest transition route requires authentication (401)', async () => {
  const id = '507f1f77bcf86cd799439011';
  const res = await request(app)
    .post(`/api/admin/disbursements/requests/${id}/transition`)
    .send({ toStatus: 'UNDER_REVIEW' });
  assert.equal(res.status, 401);
});

test('7. QStash/Cron job endpoints reject unauthenticated or forged requests with 401', async () => {
  const noAuth = await request(app).post('/api/jobs/reconcile').send({});
  assert.equal(noAuth.status, 401);

  const badSecret = await request(app)
    .post('/api/jobs/sla-escalate')
    .set('x-job-secret', 'wrong_secret')
    .send({});
  assert.equal(badSecret.status, 401);

  // Verify forged HS256 upstash-signature is rejected
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({ iss: 'Upstash', exp: Math.floor(Date.now() / 1000) + 60 })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', 'wrong_key')
    .update(`${header}.${payload}`)
    .digest('base64url');
  const forged = await request(app)
    .post('/api/jobs/reconcile')
    .set('upstash-signature', `${header}.${payload}.${sig}`)
    .send({});
  assert.equal(forged.status, 401);

  // Verify QStash body hash mismatch is rejected even with valid signing key
  process.env.QSTASH_CURRENT_SIGNING_KEY = 'qstash_test_key';
  const bodyObj = { lookbackHours: 24 };
  const bodyHash = crypto
    .createHash('sha256')
    .update(JSON.stringify({ lookbackHours: 99 }))
    .digest('base64url');
  const badBodyPayload = Buffer.from(
    JSON.stringify({ iss: 'Upstash', exp: Math.floor(Date.now() / 1000) + 60, body: bodyHash })
  ).toString('base64url');
  const badBodySig = crypto
    .createHmac('sha256', 'qstash_test_key')
    .update(`${header}.${badBodyPayload}`)
    .digest('base64url');
  const tampered = await request(app)
    .post('/api/jobs/reconcile')
    .set('upstash-signature', `${header}.${badBodyPayload}.${badBodySig}`)
    .send(bodyObj);
  assert.equal(tampered.status, 401);
});

test('8. verifyJobRequest accepts valid QStash JWT and valid CRON_JOB_SECRET', async () => {
  const { verifyJobRequest } = await import('../routes/jobs.js');
  process.env.QSTASH_CURRENT_SIGNING_KEY = 'qstash_valid_key';
  const bodyObj = { lookbackHours: 24 };
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const bodyHash = crypto.createHash('sha256').update(JSON.stringify(bodyObj)).digest('base64url');
  const payload = Buffer.from(
    JSON.stringify({ iss: 'Upstash', exp: Math.floor(Date.now() / 1000) + 60, body: bodyHash })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', 'qstash_valid_key')
    .update(`${header}.${payload}`)
    .digest('base64url');

  let called = false;
  let statusCode = 200;
  verifyJobRequest(
    { headers: { 'upstash-signature': `${header}.${payload}.${sig}` }, body: bodyObj },
    {
      status(c) {
        statusCode = c;
        return { json() {} };
      }
    },
    () => {
      called = true;
    }
  );
  assert.equal(called, true);
  assert.equal(statusCode, 200);

  let calledCron = false;
  verifyJobRequest(
    { headers: { 'x-job-secret': 'test_cron_secret_12345' }, body: {} },
    {
      status() {
        return { json() {} };
      }
    },
    () => {
      calledCron = true;
    }
  );
  assert.equal(calledCron, true);
});
