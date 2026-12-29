// @ts-check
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

/**
 * @typedef {{
 *   name: string,
 *   initial: string,
 *   states: readonly string[],
 *   terminal: readonly string[],
 *   slaHours?: Record<string, number>,
 *   transitions: Record<string, Record<string, readonly string[]>>
 * }} WorkflowDefinition
 */

/**
 * @param {unknown} value
 * @returns {string}
 */
const normalizeToken = (value) =>
  String(value || '')
    .trim()
    .toUpperCase();

/**
 * @param {WorkflowDefinition} workflow
 * @param {string} fromState
 * @param {string} toState
 * @param {string} actorRole
 */
export function assertTransition(workflow, fromState, toState, actorRole) {
  if (!workflow || !workflow.transitions) {
    return { ok: false, code: 'INVALID_WORKFLOW', error: 'Unknown workflow definition.' };
  }
  const from = normalizeToken(fromState);
  const to = normalizeToken(toState);
  const role = normalizeToken(actorRole);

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

/**
 * @param {Record<string, unknown>} record
 * @param {Record<string, number>} slaMap
 * @param {number} nowMs
 */
const evaluateSlaBreach = (record, slaMap, nowMs) => {
  const state = normalizeToken(record?.status);
  const limitHours = slaMap[state];
  if (!limitHours || record.slaEscalatedAt) return null;

  const enteredAtRaw = record.statusChangedAt || record.updatedAt || record.createdAt;
  const enteredAtMs = new Date(String(enteredAtRaw || '')).getTime();
  if (!Number.isFinite(enteredAtMs)) return null;

  const ageHours = (nowMs - enteredAtMs) / (60 * 60 * 1000);
  if (ageHours < limitHours) return null;

  return {
    id: String(record._id),
    status: state,
    ageHours: Math.round(ageHours * 10) / 10,
    slaHours: limitHours
  };
};

/**
 * @param {Array<Record<string, unknown>>} [records]
 * @param {WorkflowDefinition} [workflow]
 * @param {number} [nowMs]
 */
export function findSlaBreaches(records = [], workflow = AID_REQUEST_WORKFLOW, nowMs = Date.now()) {
  /** @type {Array<{ id: string, status: string, ageHours: number, slaHours: number }>} */
  const breaches = [];
  const slaMap = workflow.slaHours || {};

  for (const record of records) {
    const breach = evaluateSlaBreach(record, slaMap, nowMs);
    if (breach) breaches.push(breach);
  }

  return breaches;
}
