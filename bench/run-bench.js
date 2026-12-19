#!/usr/bin/env node
// Concurrency benchmark for the file server.
//
// Usage:
//   BENCH_KEY=fs_... BENCH_FILE_ID=<uuid> [BENCH_VARIANT_URL=...] node bench/run-bench.js
//
// Scenarios: health (floor), download (1MB stream), upload (32KB multipart),
// variant (image derivative). Each runs at connections = 10 / 50 / 100.

import autocannon from 'autocannon';

const BASE = process.env.BENCH_URL ?? 'http://localhost:3000';
const KEY = process.env.BENCH_KEY;
const FILE_ID = process.env.BENCH_FILE_ID;
const VARIANT_PATH = process.env.BENCH_VARIANT_PATH;
const DURATION = Number.parseInt(process.env.BENCH_DURATION ?? '10', 10);
const LEVELS = (process.env.BENCH_CONNECTIONS ?? '10,50,100')
  .split(',')
  .map((n) => Number.parseInt(n.trim(), 10))
  .filter(Boolean);

if (!KEY || !FILE_ID) {
  console.error('Set BENCH_KEY and BENCH_FILE_ID (a ~1MB file works best).');
  process.exit(1);
}

function multipartBody(sizeKb) {
  const boundary = '----benchboundary42';
  const payload = Buffer.alloc(sizeKb * 1024, 0x61);
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="bench.bin"\r\n` +
      `Content-Type: application/octet-stream\r\n\r\n`
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return {
    body: Buffer.concat([head, payload, tail]),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

const scenarios = [
  { name: 'health    GET /health', method: 'GET', path: '/health' },
  { name: 'download  GET /v1/files/:id (1MB)', method: 'GET', path: `/v1/files/${FILE_ID}` },
  {
    name: 'upload    POST /v1/files/upload (32KB)',
    method: 'POST',
    path: '/v1/files/upload',
    auth: true,
    ...multipartBody(32),
  },
];
if (VARIANT_PATH) {
  scenarios.push({
    name: 'variant   GET image thumb.webp',
    method: 'GET',
    path: VARIANT_PATH,
  });
}

function fmt(n) {
  return n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(Math.round(n));
}

async function run(scenario, connections) {
  const request = { method: scenario.method, path: scenario.path, headers: {} };
  if (scenario.body) {
    request.body = scenario.body;
    request.headers['content-type'] = scenario.contentType;
  }
  if (scenario.auth) {
    request.headers.authorization = `Bearer ${KEY}`;
  }
  const r = await autocannon({
    url: BASE,
    connections,
    duration: DURATION,
    requests: [request],
  });
  return {
    connections,
    rps: r.requests.average,
    p50: r.latency.p50,
    p99: r.latency.p99,
    mbps: (r.throughput.average / (1024 * 1024)).toFixed(1),
    errors: r.errors + r.timeouts + r.non2xx,
  };
}

console.log(`benchmarking ${BASE} | ${DURATION}s per level | levels: ${LEVELS.join(', ')}\n`);
console.log('scenario'.padEnd(38) + 'conn'.padStart(5) + 'req/s'.padStart(9) + 'p50(ms)'.padStart(9) + 'p99(ms)'.padStart(9) + 'MB/s'.padStart(8) + 'errors'.padStart(8));
console.log('-'.repeat(86));

for (const scenario of scenarios) {
  for (const c of LEVELS) {
    const row = await run(scenario, c);
    console.log(
      scenario.name.padEnd(38) +
        String(row.connections).padStart(5) +
        fmt(row.rps).padStart(9) +
        row.p50.toFixed(1).padStart(9) +
        row.p99.toFixed(1).padStart(9) +
        String(row.mbps).padStart(8) +
        String(row.errors).padStart(8)
    );
  }
  console.log('');
}
