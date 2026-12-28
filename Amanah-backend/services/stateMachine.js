/**
 * Declarative finite state machines for core workflows (zero external dependencies).
 * Enforces explicit states, role-checked transitions, and SLA deadlines.
 */

export const AID_REQUEST_WORKFLOW = Object.freeze({
  name: 'AID_REQUEST',
  initial: 'PENDING',
  states: ['PENDING', 'UNDER_REVIEW', 'APPROVED', 'DISBURSED', 'REJECTED'],
  terminal: ['DISBURSED', 'REJECTED'],
  slaHours: {
    PENDING: 48,
    UNDER_REVIEW: 72,
    APPROVED: 48
  },
  transitions: {
    PENDING: {
      UNDER_REVIEW: ['ADMIN', 'AGENT'],
      REJECTED: ['ADMIN']
    },
    UNDER_REVIEW: {
      APPROVED: ['ADMIN'],
      REJECTED: ['ADMIN']
    },
    APPROVED: {
      DISBURSED: ['ADMIN', 'AGENT'],
      REJECTED: ['ADMIN']
    },
    DISBURSED: {},
    REJECTED: {}
  }
});

export const TRANSFER_WORKFLOW = Object.freeze({
  name: 'TRANSFER',
  initial: 'PENDING',
  states: ['PENDING', 'INITIATED', 'SETTLED', 'FAILED'],
  terminal: ['SETTLED', 'FAILED'],
  slaHours: {
    PENDING: 1,
    INITIATED: 24
  },
  transitions: {
    PENDING: {
      INITIATED: ['ADMIN', 'AGENT', 'SYSTEM'],
      FAILED: ['ADMIN', 'AGENT', 'SYSTEM']
    },
    INITIATED: {
      SETTLED: ['ADMIN', 'SYSTEM'],
      FAILED: ['ADMIN', 'SYSTEM']
    },
    SETTLED: {},
    FAILED: {}
  }
});

export const DONATION_WORKFLOW = Object.freeze({
  name: 'DONATION',
  initial: 'PENDING',
  states: ['PENDING', 'SUCCESS', 'CAPTURED', 'FAILED', 'REFUNDED'],
  terminal: ['FAILED', 'REFUNDED'],
  transitions: {
    PENDING: {
      SUCCESS: ['SYSTEM'],
      CAPTURED: ['SYSTEM'],
      FAILED: ['SYSTEM']
    },
    SUCCESS: {
      CAPTURED: ['SYSTEM'],
      REFUNDED: ['ADMIN', 'SYSTEM']
    },
    CAPTURED: {
      REFUNDED: ['ADMIN', 'SYSTEM']
    },
    FAILED: {},
    REFUNDED: {}
  }
});

export const AGENT_WORKFLOW = Object.freeze({
  name: 'AGENT',
  initial: 'PENDING_VERIFICATION',
  states: ['PENDING_VERIFICATION', 'VERIFIED', 'SUSPENDED'],
  terminal: [],
  transitions: {
    PENDING_VERIFICATION: {
      VERIFIED: ['ADMIN'],
      SUSPENDED: ['ADMIN']
    },
    VERIFIED: {
      SUSPENDED: ['ADMIN']
    },
    SUSPENDED: {
      VERIFIED: ['ADMIN']
    }
  }
});

export function assertTransition(workflow, fromState, toState, actorRole) {
  if (!workflow || !workflow.transitions) {
    return { ok: false, code: 'INVALID_WORKFLOW', error: 'Unknown workflow definition.' };
  }
  const from = String(fromState || '')
    .trim()
    .toUpperCase();
  const to = String(toState || '')
    .trim()
    .toUpperCase();
  const role = String(actorRole || '')
    .trim()
    .toUpperCase();

  if (!workflow.states.includes(from)) {
    return { ok: false, code: 'INVALID_FROM_STATE', error: `Invalid current state: ${from}` };
  }
  if (!workflow.states.includes(to)) {
    return { ok: false, code: 'INVALID_TO_STATE', error: `Invalid target state: ${to}` };
  }

  const allowedRoles = workflow.transitions[from]?.[to];
  if (!allowedRoles) {
    return {
      ok: false,
      code: 'DISALLOWED_TRANSITION',
      error: `Transition ${from} -> ${to} is not allowed in ${workflow.name} workflow.`
    };
  }
  if (!allowedRoles.includes(role)) {
    return {
      ok: false,
      code: 'FORBIDDEN_ROLE',
      error: `Role ${role || 'UNKNOWN'} cannot transition ${workflow.name} from ${from} to ${to}.`
    };
  }

  return { ok: true, from, to, role };
}

export function findSlaBreaches(records = [], workflow = AID_REQUEST_WORKFLOW, nowMs = Date.now()) {
  const breaches = [];
  const slaMap = workflow.slaHours || {};

  for (const record of records) {
    const state = String(record?.status || '').toUpperCase();
    const limitHours = slaMap[state];
    if (!limitHours) continue;
    if (record.slaEscalatedAt) continue;

    const enteredAtRaw = record.statusChangedAt || record.updatedAt || record.createdAt;
    const enteredAtMs = new Date(enteredAtRaw).getTime();
    if (!Number.isFinite(enteredAtMs)) continue;

    const ageHours = (nowMs - enteredAtMs) / (60 * 60 * 1000);
    if (ageHours >= limitHours) {
      breaches.push({
        id: String(record._id),
        status: state,
        ageHours: Math.round(ageHours * 10) / 10,
        slaHours: limitHours
      });
    }
  }

  return breaches;
}
