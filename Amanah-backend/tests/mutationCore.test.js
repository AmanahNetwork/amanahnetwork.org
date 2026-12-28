import test from 'node:test';
import assert from 'node:assert/strict';
import Ledger from '../models/Ledger.js';
import { createLedgerEntry } from '../services/ledgerService.js';
import {
  AGENT_WORKFLOW,
  AID_REQUEST_WORKFLOW,
  DONATION_WORKFLOW,
  TRANSFER_WORKFLOW,
  assertTransition,
  findSlaBreaches
} from '../services/stateMachine.js';
import {
  checkLedgerReserveInvariant,
  computeReconciliationReport
} from '../services/reconciliationService.js';

// --- stateMachine.js exhaustive declarative & transition matrix tests ---
test('stateMachine definitions match exact names, states, terminals, and SLA maps', () => {
  assert.equal(AID_REQUEST_WORKFLOW.name, 'AID_REQUEST');
  assert.equal(AID_REQUEST_WORKFLOW.initial, 'PENDING');
  assert.deepEqual(AID_REQUEST_WORKFLOW.terminal, ['DISBURSED', 'REJECTED']);
  assert.deepEqual(AID_REQUEST_WORKFLOW.slaHours, { PENDING: 48, UNDER_REVIEW: 72, APPROVED: 48 });

  assert.equal(TRANSFER_WORKFLOW.name, 'TRANSFER');
  assert.equal(TRANSFER_WORKFLOW.initial, 'PENDING');
  assert.deepEqual(TRANSFER_WORKFLOW.terminal, ['SETTLED', 'FAILED']);
  assert.deepEqual(TRANSFER_WORKFLOW.slaHours, { PENDING: 1, INITIATED: 24 });

  assert.equal(DONATION_WORKFLOW.name, 'DONATION');
  assert.equal(DONATION_WORKFLOW.initial, 'PENDING');
  assert.deepEqual(DONATION_WORKFLOW.states, [
    'PENDING',
    'SUCCESS',
    'CAPTURED',
    'FAILED',
    'REFUNDED'
  ]);
  assert.deepEqual(DONATION_WORKFLOW.terminal, ['FAILED', 'REFUNDED']);

  assert.equal(AGENT_WORKFLOW.name, 'AGENT');
  assert.equal(AGENT_WORKFLOW.initial, 'PENDING_VERIFICATION');
  assert.deepEqual(AGENT_WORKFLOW.terminal, []);
});

test('assertTransition covers every allowed and forbidden role across all 4 workflows', () => {
  const workflows = [AID_REQUEST_WORKFLOW, TRANSFER_WORKFLOW, DONATION_WORKFLOW, AGENT_WORKFLOW];
  const allRoles = ['ADMIN', 'AGENT', 'SYSTEM', 'DONOR'];

  for (const wf of workflows) {
    for (const from of wf.states) {
      for (const to of wf.states) {
        const allowedRoles = wf.transitions[from]?.[to];
        for (const role of allRoles) {
          const res = assertTransition(
            wf,
            ` ${from.toLowerCase()} `,
            ` ${to.toLowerCase()} `,
            ` ${role.toLowerCase()} `
          );
          if (!allowedRoles) {
            assert.equal(res.ok, false);
            assert.equal(res.code, 'DISALLOWED_TRANSITION');
            assert.equal(
              res.error,
              `Transition ${from} -> ${to} is not allowed in ${wf.name} workflow.`
            );
          } else if (!allowedRoles.includes(role)) {
            assert.equal(res.ok, false);
            assert.equal(res.code, 'FORBIDDEN_ROLE');
            assert.equal(
              res.error,
              `Role ${role} cannot transition ${wf.name} from ${from} to ${to}.`
            );
          } else {
            assert.deepEqual(res, { ok: true, from, to, role });
          }
        }
      }
    }
  }
});

test('assertTransition reports exact errors for invalid workflow, states, and empty role', () => {
  assert.deepEqual(assertTransition(null, 'A', 'B', 'ADMIN'), {
    ok: false,
    code: 'INVALID_WORKFLOW',
    error: 'Unknown workflow definition.'
  });
  assert.deepEqual(assertTransition({ states: [] }, 'A', 'B', 'ADMIN'), {
    ok: false,
    code: 'INVALID_WORKFLOW',
    error: 'Unknown workflow definition.'
  });
  assert.deepEqual(assertTransition(AID_REQUEST_WORKFLOW, '', 'UNDER_REVIEW', 'ADMIN'), {
    ok: false,
    code: 'INVALID_FROM_STATE',
    error: 'Invalid current state: '
  });
  assert.deepEqual(assertTransition(AID_REQUEST_WORKFLOW, 'PENDING', '', 'ADMIN'), {
    ok: false,
    code: 'INVALID_TO_STATE',
    error: 'Invalid target state: '
  });
  assert.deepEqual(assertTransition(AID_REQUEST_WORKFLOW, 'PENDING', 'UNDER_REVIEW', ''), {
    ok: false,
    code: 'FORBIDDEN_ROLE',
    error: 'Role UNKNOWN cannot transition AID_REQUEST from PENDING to UNDER_REVIEW.'
  });
});

test('findSlaBreaches covers exact boundary, rounding, defaults, escalated, and invalid records', () => {
  const now = Date.parse('2026-12-28T12:00:00Z');
  const exact48h = new Date(now - 48 * 3600 * 1000);
  const justUnder48h = new Date(now - 47.9 * 3600 * 1000);
  const over48h = new Date(now - 48.34 * 3600 * 1000);

  assert.deepEqual(findSlaBreaches(), []);
  assert.deepEqual(
    findSlaBreaches(
      [{ _id: '1', status: 'DISBURSED', createdAt: exact48h }],
      AID_REQUEST_WORKFLOW,
      now
    ),
    []
  );
  assert.deepEqual(
    findSlaBreaches(
      [{ _id: '2', status: 'PENDING', createdAt: exact48h, slaEscalatedAt: exact48h }],
      AID_REQUEST_WORKFLOW,
      now
    ),
    []
  );
  assert.deepEqual(
    findSlaBreaches(
      [{ _id: '3', status: 'PENDING', createdAt: 'not-a-date' }],
      AID_REQUEST_WORKFLOW,
      now
    ),
    []
  );
  assert.deepEqual(
    findSlaBreaches(
      [{ _id: '4', status: 'PENDING', createdAt: justUnder48h }],
      AID_REQUEST_WORKFLOW,
      now
    ),
    []
  );
  assert.deepEqual(findSlaBreaches([null, { _id: '5' }], AID_REQUEST_WORKFLOW, now), []);

  const breaches = findSlaBreaches(
    [
      { _id: 'exact', status: 'pending', statusChangedAt: exact48h },
      { _id: 'frac', status: 'PENDING', updatedAt: over48h }
    ],
    AID_REQUEST_WORKFLOW,
    now
  );
  assert.deepEqual(breaches, [
    { id: 'exact', status: 'PENDING', ageHours: 48, slaHours: 48 },
    { id: 'frac', status: 'PENDING', ageHours: 48.3, slaHours: 48 }
  ]);
  assert.deepEqual(
    findSlaBreaches(
      [{ _id: 'x', status: 'PENDING', createdAt: exact48h }],
      { slaHours: null },
      now
    ),
    []
  );
});

// --- reconciliationService.js boundary tests ---
test('checkLedgerReserveInvariant enforces strict < 0.01 drift tolerance', () => {
  assert.equal(
    checkLedgerReserveInvariant({ totalReceived: 100, totalSpent: 0, reserveBalance: 100.01 }).ok,
    false
  );
  assert.equal(
    checkLedgerReserveInvariant({ totalReceived: 100, totalSpent: 0, reserveBalance: 100.004 }).ok,
    true
  );
  assert.equal(checkLedgerReserveInvariant({}).ok, true);
});

test('computeReconciliationReport covers defaults, missing paymentId, and exact 0.01 mismatch boundary', () => {
  const empty = computeReconciliationReport({});
  assert.equal(empty.ok, true);
  assert.equal(empty.checkedGatewayPayments, 0);
  assert.equal(empty.checkedDbDonations, 0);

  const exactMismatch = computeReconciliationReport({
    totalReceived: 100,
    totalSpent: 0,
    reserveBalance: 100,
    gatewayPayments: [
      { id: 'pay_1', status: 'captured', amount: 10001 },
      { id: 'pay_2', status: 'failed', amount: 50000 },
      null
    ],
    dbDonations: [
      { paymentId: 'pay_1', amount: 100 },
      { paymentId: '', amount: 5 }
    ]
  });
  assert.equal(exactMismatch.ok, false);
  assert.equal(exactMismatch.discrepancies.length, 1);
  assert.equal(exactMismatch.discrepancies[0].type, 'AMOUNT_MISMATCH');

  const withinTolerance = computeReconciliationReport({
    totalReceived: 100,
    totalSpent: 0,
    reserveBalance: 100,
    gatewayPayments: [{ id: 'pay_1', status: 'captured', amount: 10000 }],
    dbDonations: [{ paymentId: 'pay_1', amount: 100.004 }]
  });
  assert.equal(withinTolerance.ok, true);
});

// --- ledgerService.js exhaustive unit tests (no MongoMemoryReplSet needed) ---
test('createLedgerEntry rejects every invalid required field individually', async () => {
  await assert.rejects(() => createLedgerEntry('', 'Alice', 10, 'tx1'), /Ledger Save Failed/);
  await assert.rejects(() => createLedgerEntry('RECEIVED', '', 10, 'tx1'), /Ledger Save Failed/);
  await assert.rejects(
    () => createLedgerEntry('RECEIVED', 'Alice', Number.NaN, 'tx1'),
    /Ledger Save Failed/
  );
  await assert.rejects(
    () => createLedgerEntry('RECEIVED', 'Alice', 0, 'tx1'),
    /Ledger Save Failed/
  );
  await assert.rejects(
    () => createLedgerEntry('RECEIVED', 'Alice', -5, 'tx1'),
    /Ledger Save Failed/
  );
  await assert.rejects(() => createLedgerEntry('RECEIVED', 'Alice', 10, ''), /Ledger Save Failed/);
});

test('createLedgerEntry persists normalized fields with and without session', async (t) => {
  const captured = [];
  t.mock.method(Ledger.prototype, 'save', async function saveStub(opts) {
    captured.push({ doc: this.toObject(), opts });
    return this;
  });

  await createLedgerEntry('RECEIVED', 'Donor A', '250.5', 12345);
  assert.equal(captured[0].opts, undefined);
  assert.equal(captured[0].doc.actionType, 'RECEIVED');
  assert.equal(captured[0].doc.target, 'Donor A');
  assert.equal(captured[0].doc.amount, 250.5);
  assert.equal(captured[0].doc.amountMinor, 25050);
  assert.equal(captured[0].doc.transactionId, '12345');
  assert.ok(captured[0].doc.timestamp instanceof Date);

  const fakeSession = { id: 's1', inTransaction: () => true };
  await createLedgerEntry('SPENT', 'Clinic B', 100, 'trf_1', fakeSession);
  assert.deepEqual(captured[1].opts, { session: fakeSession });
});

test('createLedgerEntry handles duplicate 11000 safely outside vs inside transaction', async (t) => {
  const dupErr = Object.assign(new Error('dup'), { code: 11000 });
  t.mock.method(Ledger.prototype, 'save', async () => {
    throw dupErr;
  });

  const existing = { actionType: 'RECEIVED', transactionId: 'tx_dup' };
  let capturedFilter = null;
  t.mock.method(Ledger, 'findOne', async (filter) => {
    capturedFilter = filter;
    return existing;
  });

  // Outside transaction: returns existing record via exact filter
  const outside = await createLedgerEntry('RECEIVED', 'Donor', 50, 'tx_dup', {
    inTransaction: () => false
  });
  assert.deepEqual(outside, existing);
  assert.deepEqual(capturedFilter, { actionType: 'RECEIVED', transactionId: 'tx_dup' });

  // Inside active transaction: rethrows immediately so caller aborts instead of code 251
  capturedFilter = null;
  await assert.rejects(
    () => createLedgerEntry('RECEIVED', 'Donor', 50, 'tx_dup', { inTransaction: () => true }),
    (err) => err.code === 11000
  );
  assert.equal(capturedFilter, null, 'must not query inside aborted transaction');
});

test('createLedgerEntry rethrows non-duplicate errors', async (t) => {
  t.mock.method(Ledger.prototype, 'save', async () => {
    throw new Error('disk full');
  });
  await assert.rejects(() => createLedgerEntry('SPENT', 'Org', 10, 'tx_err'), /disk full/);
});
