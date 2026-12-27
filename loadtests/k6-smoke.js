/**
 * k6 load test for Amanah Network API.
 * SAFETY: Refuses to run against production domains. Run ONLY against local or a Vercel preview
 * configured with Razorpay TEST keys and an isolated TEST database.
 *
 * Example:
 *   k6 run -e BASE_URL=http://localhost:5000 -e STAGE=500 loadtests/k6-smoke.js
 *   k6 run -e BASE_URL=https://amanahnetwork-preview.vercel.app -e ADMIN_EMAIL=test@example.com -e ADMIN_PASSWORD=... loadtests/k6-smoke.js
 */
import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = (__ENV.BASE_URL || 'http://localhost:5000').replace(/\/$/, '');
const STAGE = __ENV.STAGE || '100';

// Hard guardrail against accidentally load-testing production
if (/^https?:\/\/(www\.)?amanahnetwork\.(org|in)(\/|$)/i.test(BASE_URL)) {
  throw new Error(`Refusing to run load test against production URL: ${BASE_URL}`);
}

const stageProfiles = {
  '100': [
    { duration: '15s', target: 100 },
    { duration: '30s', target: 100 },
    { duration: '15s', target: 0 }
  ],
  '500': [
    { duration: '20s', target: 250 },
    { duration: '40s', target: 500 },
    { duration: '20s', target: 0 }
  ],
  '1000': [
    { duration: '30s', target: 500 },
    { duration: '45s', target: 1000 },
    { duration: '20s', target: 0 }
  ]
};

export const options = {
  stages: stageProfiles[STAGE] || stageProfiles['100'],
  thresholds: {
    http_req_duration: ['p(95)<500'],
    http_req_failed: ['rate<0.01']
  }
};

export default function () {
  // 1. Health check
  const healthRes = http.get(`${BASE_URL}/api/health`);
  check(healthRes, {
    'health 200': (r) => r.status === 200
  });

  // 2. Login (uses test account if provided)
  if (__ENV.ADMIN_EMAIL && __ENV.ADMIN_PASSWORD) {
    const loginRes = http.post(
      `${BASE_URL}/api/auth/login`,
      JSON.stringify({ email: __ENV.ADMIN_EMAIL, password: __ENV.ADMIN_PASSWORD }),
      { headers: { 'Content-Type': 'application/json' } }
    );
    check(loginRes, {
      'login 200 or 429': (r) => r.status === 200 || r.status === 429
    });
  }

  // 3. Create payment order (only when explicitly enabled with Razorpay TEST keys)
  if (__ENV.TEST_CREATE_ORDER === 'true') {
    const orderRes = http.post(
      `${BASE_URL}/api/payment/create-order`,
      JSON.stringify({
        amount: 100,
        donorEmail: 'loadtest@example.com',
        donorName: 'Load Test Donor',
        mobileNumber: '9876543210',
        projectTitle: 'Load Test'
      }),
      { headers: { 'Content-Type': 'application/json' } }
    );
    check(orderRes, {
      'create-order 200 or 429 or 503': (r) => [200, 429, 503].includes(r.status)
    });
  }

  // 4. Admin ledger list (requires valid session cookie/header; 429 confirms rate limiting works under single-IP load)
  const ledgerRes = http.get(`${BASE_URL}/api/admin/ledger?page=1&limit=50`, {
    responseCallback: http.expectedStatuses(200, 401, 428, 429)
  });
  check(ledgerRes, {
    'ledger reachable (200, 401, 428, or 429)': (r) => [200, 401, 428, 429].includes(r.status)
  });

  sleep(1);
}
