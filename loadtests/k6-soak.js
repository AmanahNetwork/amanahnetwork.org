/**
 * 30-minute k6 soak test for preview/staging ONLY (hard-blocks production domains).
 * Detects memory leaks, connection pool exhaustion, and latency drift over time.
 *
 * Usage:
 *   k6 run -e BASE_URL=https://<your-preview>.vercel.app loadtests/k6-soak.js
 */
import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = (__ENV.BASE_URL || 'http://127.0.0.1:5050').replace(/\/$/, '');
if (/^https?:\/\/(www\.)?amanahnetwork\.(org|in)(\/|$)/i.test(BASE_URL)) {
  throw new Error(`Refusing to run soak test against production URL: ${BASE_URL}`);
}

export const options = {
  stages: [
    { duration: '2m', target: 50 },
    { duration: '26m', target: 100 },
    { duration: '2m', target: 0 }
  ],
  thresholds: {
    http_req_duration: ['p(95)<500'],
    http_req_failed: ['rate<0.01']
  }
};

export default function () {
  const health = http.get(`${BASE_URL}/api/health`);
  check(health, { 'health 200': (r) => r.status === 200 });

  const csrf = http.get(`${BASE_URL}/api/csrf-token`);
  check(csrf, { 'csrf 200 or 429': (r) => r.status === 200 || r.status === 429 });

  sleep(1);
}
