// k6 scenario: sustained read/load against a single stored file.
//
// Usage:
//   k6 run -e BASE_URL=http://localhost:3000 -e FILE_ID=<uuid> -e RPS=100 -e DURATION=30 bench/k6/scenario.js
//
// Env vars:
//   BASE_URL  - target base URL (default http://localhost:3000)
//   FILE_ID   - UUID of a stored file to fetch (public or owner-signed)
//   RPS       - target requests per second (default 100)
//   DURATION  - how long to run (default 30 seconds)
//   VUS       - max virtual users (default 50)

import http from 'k6/http';
import { check } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const FILE_ID = __ENV.K6_FILE_ID || __ENV.FILE_ID;
const RPS = Number(__ENV.RPS || 100);
const DURATION = __ENV.DURATION || '30';
const VUS = Number(__ENV.VUS || 50);

if (!FILE_ID) {
  throw new Error('Set K6_FILE_ID (or FILE_ID) to a stored file UUID.');
}

export const options = {
  scenarios: {
    sustained_download: {
      executor: 'constant-arrival-rate',
      rate: RPS,
      timeUnit: '1s',
      duration: DURATION,
      preAllocatedVUs: Math.min(VUS, 20),
      maxVUs: VUS,
    },
  },
};

export default function () {
  const res = http.get(`${BASE_URL}/v1/files/${FILE_ID}`);
  check(res, {
    'status is 200': (r) => r.status === 200,
    'content-type ok': (r) => r.headers['content-type'] !== '',
  });
}
