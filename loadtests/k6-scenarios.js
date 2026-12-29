/**
 * Real-flow k6 load test suite for Amanah Network (P1 / Step 4 v2).
 *
 * SAFETY:
 * - Hard-blocks production domains (amanahnetwork.org / amanahnetwork.in).
 * - Run ONLY against local ephemeral DB+stub or an isolated preview environment.
 * - Reports 2xx, non-429 4xx, 429, and 5xx SEPARATELY — a 429 is never counted as success.
 *
 * Usage:
 *   k6 run -e BASE_URL=http://127.0.0.1:5055 -e SCENARIO=all --summary-export=out.json loadtests/k6-scenarios.js
 */
import http from 'k6/http';
import crypto from 'k6/crypto';
import { check, sleep } from 'k6';
import { Counter, Trend } from 'k6/metrics';

const BASE_URL = (__ENV.BASE_URL || 'http://127.0.0.1:5055').replace(/\/$/, '');
const SCENARIO = (__ENV.SCENARIO || 'all').toLowerCase();

if (/^https?:\/\/(www\.)?amanahnetwork\.(org|in)(\/|$)/i.test(BASE_URL)) {
  throw new Error(`Refusing to run load test against production URL: ${BASE_URL}`);
}

const status2xx = new Counter('status_2xx');
const status4xxNon429 = new Counter('status_4xx_non429');
const status429 = new Counter('status_429');
const status5xx = new Counter('status_5xx');
const publicLatency = new Trend('public_duration_ms', true);
const donorLatency = new Trend('donor_duration_ms', true);
const webhookLatency = new Trend('webhook_duration_ms', true);
const adminLatency = new Trend('admin_duration_ms', true);

function recordStatus(res, trend) {
  if (trend) trend.add(res.timings.duration);
  if (res.status >= 200 && res.status < 300) status2xx.add(1);
  else if (res.status === 429) status429.add(1);
  else if (res.status >= 400 && res.status < 500) status4xxNon429.add(1);
  else if (res.status >= 500) status5xx.add(1);
}

const allScenarios = {
  public_cached: {
    executor: 'constant-vus',
    vus: Number(__ENV.PUBLIC_VUS || 50),
    duration: __ENV.DURATION || '15s',
    exec: 'publicCached'
  },
  donor_flow: {
    executor: 'constant-vus',
    vus: Number(__ENV.DONOR_VUS || 10),
    duration: __ENV.DURATION || '15s',
    exec: 'donorFlow'
  },
  webhook_dup: {
    executor: 'constant-arrival-rate',
    rate: Number(__ENV.WEBHOOK_RPS || 100),
    timeUnit: '1s',
    duration: __ENV.WEBHOOK_DURATION || '5s',
    preAllocatedVUs: 25,
    maxVUs: 100,
    exec: 'webhookDuplicate'
  },
  admin_reads: {
    executor: 'constant-vus',
    vus: Number(__ENV.ADMIN_VUS || 10),
    duration: __ENV.DURATION || '15s',
    exec: 'adminReads'
  }
};

export const options = {
  scenarios:
    SCENARIO === 'all'
      ? allScenarios
      : allScenarios[SCENARIO]
        ? { [SCENARIO]: allScenarios[SCENARIO] }
        : { public_cached: allScenarios.public_cached },
  thresholds: {
    status_5xx: ['count==0']
  }
};

function syntheticIp(vu, iter) {
  return `10.${(vu % 250) + 1}.${(iter % 250) + 1}.${((vu + iter) % 250) + 1}`;
}

export function publicCached() {
  const banner = http.get(`${BASE_URL}/`);
  recordStatus(banner, publicLatency);
  check(banner, {
    'banner 200': (r) => r.status === 200,
    'banner s-maxage': (r) => String(r.headers['Cache-Control'] || '').includes('s-maxage=60'),
    'banner server-timing': (r) => Boolean(r.headers['Server-Timing'])
  });

  const health = http.get(`${BASE_URL}/api/health`);
  recordStatus(health, publicLatency);
  check(health, { 'health 200': (r) => r.status === 200 });
  sleep(0.1);
}

export function donorFlow() {
  const ip = syntheticIp(__VU, __ITER);
  const res = http.post(
    `${BASE_URL}/api/payment/create-order`,
    JSON.stringify({
      amount: 500,
      donorEmail: `donor_${__VU}_${__ITER}@example.com`,
      donorName: 'Load Test Donor',
      mobileNumber: '9876543210',
      projectTitle: 'General Education'
    }),
    {
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': ip
      },
      responseCallback: http.expectedStatuses(200, 429)
    }
  );
  recordStatus(res, donorLatency);
  check(res, { 'create-order 200': (r) => r.status === 200 });
  sleep(0.2);
}

export function webhookDuplicate() {
  const secret = __ENV.WEBHOOK_SECRET || '';
  if (!secret) return;
  const eventId = __ENV.DUP_EVENT_ID || 'evt_step4_dup_001';
  const payload = JSON.stringify({
    event: 'payment.captured',
    payload: {
      payment: {
        entity: {
          id: __ENV.DUP_PAYMENT_ID || 'pay_step4_dup_001',
          order_id: __ENV.DUP_ORDER_ID || 'order_step4_dup_001',
          amount: 50000,
          currency: 'INR',
          email: 'dup-webhook@example.com',
          notes: { donorName: 'Dup Webhook Donor', projectTitle: 'General Education' }
        }
      }
    }
  });
  const sig = crypto.hmac('sha256', secret, payload, 'hex');
  const res = http.post(`${BASE_URL}/api/webhooks/razorpay`, payload, {
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': sig,
      'x-razorpay-event-id': eventId,
      'X-Forwarded-For': syntheticIp(__VU, __ITER)
    },
    responseCallback: http.expectedStatuses(200, 429)
  });
  recordStatus(res, webhookLatency);
  check(res, { 'webhook ack 200': (r) => r.status === 200 });
}

export function adminReads() {
  const token = __ENV.ADMIN_TOKEN || '';
  const vault = __ENV.VAULT_TOKEN || '';
  if (!token) return;
  const headers = {
    Authorization: `Bearer ${token}`,
    ...(vault ? { Cookie: `stepUpToken=${vault}` } : {}),
    'X-Forwarded-For': `198.51.100.${(__VU % 10) + 1}`
  };
  const ledger = http.get(`${BASE_URL}/api/admin/ledger?page=1&limit=25`, {
    headers,
    responseCallback: http.expectedStatuses(200, 429)
  });
  recordStatus(ledger, adminLatency);
  check(ledger, { 'ledger 200': (r) => r.status === 200 });

  const analytics = http.get(`${BASE_URL}/api/admin/analytics`, {
    headers,
    responseCallback: http.expectedStatuses(200, 429)
  });
  recordStatus(analytics, adminLatency);
  check(analytics, { 'analytics 200': (r) => r.status === 200 });
  sleep(0.2);
}

export function handleSummary(data) {
  const m = data.metrics || {};
  const count = (k) => (m[k] && m[k].values ? m[k].values.count : 0);
  const pct = (k, p) => (m[k] && m[k].values && m[k].values[p] != null ? m[k].values[p].toFixed(1) : 'n/a');
  const lines = [
    `=== k6 Step 4 Scenario Summary (${SCENARIO}) ===`,
    `status_2xx:        ${count('status_2xx')}`,
    `status_4xx_non429: ${count('status_4xx_non429')}`,
    `status_429:        ${count('status_429')}`,
    `status_5xx:        ${count('status_5xx')}`,
    `public_ms  p95=${pct('public_duration_ms', 'p(95)')} p99=${pct('public_duration_ms', 'p(99)')} max=${pct('public_duration_ms', 'max')}`,
    `donor_ms   p95=${pct('donor_duration_ms', 'p(95)')} p99=${pct('donor_duration_ms', 'p(99)')} max=${pct('donor_duration_ms', 'max')}`,
    `webhook_ms p95=${pct('webhook_duration_ms', 'p(95)')} p99=${pct('webhook_duration_ms', 'p(99)')} max=${pct('webhook_duration_ms', 'max')}`,
    `admin_ms   p95=${pct('admin_duration_ms', 'p(95)')} p99=${pct('admin_duration_ms', 'p(99)')} max=${pct('admin_duration_ms', 'max')}`
  ];
  return {
    stdout: `${lines.join('\n')}\n`,
    ...(__ENV.SUMMARY_OUT ? { [__ENV.SUMMARY_OUT]: JSON.stringify(data, null, 2) } : {})
  };
}
