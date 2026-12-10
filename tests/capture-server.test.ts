import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import http from 'node:http';
const require = createRequire(import.meta.url);
const { startCaptureServer, ARKIT_NAMES, MAX_BODY_BYTES } = require('../electron/capture-server.cjs');

function frame(sequence = 0, timestampMs = sequence * 16) {
  return { version: 1, sessionId: 'phone-session-1', sequence, timestampMs,
    blendshapes: { jawOpen: .7, eyeBlinkLeft: .25 }, headRotation: [0, 0, 2, 2] };
}
async function post(server: any, body: unknown, token = server.token) {
  return fetch(`${server.url}/v1/frame`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

test('capture receiver binds loopback, exposes token-free health, authenticates and delivers normalized frames', async () => {
  const received: any[] = [];
  const server = await startCaptureServer({ port: 0, onFrame: (f: any) => received.push(f) });
  try {
    assert.equal(server.host, '127.0.0.1');
    assert.equal(ARKIT_NAMES.length, 52);
    const health = await fetch(`${server.url}/v1/health`);
    assert.deepEqual(await health.json(), { protocol: 'masterrig-face', version: 1, ready: true });
    assert.equal(health.headers.get('access-control-allow-origin'), null);
    assert.equal((await post(server, frame(), 'bad-token')).status, 401);
    assert.equal((await post(server, frame(), '')).status, 401);
    assert.equal(received.length, 0);
    const response = await post(server, frame());
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, sequence: 0 });
    assert.equal(received.length, 1);
    assert.equal(received[0].blendshapes.jawOpen, .7);
    assert.equal(received[0].blendshapes.eyeBlinkLeft, .25);
    assert.equal(received[0].blendshapes.eyeBlinkRight, 0);
    assert.equal(Object.keys(received[0].blendshapes).length, 52);
    assert.ok(Math.abs(Math.hypot(...received[0].headRotation) - 1) < 1e-12);
    assert.ok(received[0].receivedAtMs > 0);
    assert.equal(server.getStatus().acceptedFrames, 1);
  } finally { await server.close(); }
});

test('capture rejects bad types, bounds, channels, nonfinite JSON values and degenerate head rotation', async () => {
  const received: any[] = [];
  const server = await startCaptureServer({ port: 0, onFrame: (f: any) => received.push(f) });
  try {
    const invalid = [
      null, [], {}, { ...frame(), version: 2 }, { ...frame(), sessionId: '../device' },
      { ...frame(), sequence: -.1 }, { ...frame(), timestampMs: -1 },
      { ...frame(), blendshapes: { jawOpen: 1.01 } },
      { ...frame(), blendshapes: { jawOpen: '0.5' } },
      { ...frame(), blendshapes: { inventedControl: .2 } },
      { ...frame(), headRotation: [0, 0, 0, 0] },
      { ...frame(), headRotation: [0, 0, 1] },
      JSON.stringify(frame()).replace('"jawOpen":0.7', '"jawOpen":1e999'),
      JSON.stringify(frame()).replace('"timestampMs":0', '"timestampMs":1e999'),
    ];
    for (const item of invalid) assert.equal((await post(server, item)).status, 400);
    assert.equal((await post(server, '{')).status, 400);
    const wrongType = await fetch(`${server.url}/v1/frame`, { method: 'POST', headers: { Authorization: `Bearer ${server.token}` }, body: JSON.stringify(frame()) });
    assert.equal(wrongType.status, 415);
    assert.equal(received.length, 0);
    // Invalid requests must not consume the sequence or poison the next frame.
    assert.equal((await post(server, frame())).status, 200);
  } finally { await server.close(); }
});

test('capture rejects stale sequence/timestamp without advancing accepted session state', async () => {
  const received: any[] = [];
  const server = await startCaptureServer({ port: 0, onFrame: (f: any) => received.push(f) });
  try {
    assert.equal((await post(server, frame(5, 100))).status, 200);
    assert.equal((await post(server, frame(5, 100))).status, 409);
    assert.equal((await post(server, frame(4, 101))).status, 409);
    assert.equal((await post(server, frame(6, 99))).status, 409);
    assert.equal((await post(server, frame(6, 100))).status, 200);
    assert.deepEqual(received.map(f => f.sequence), [5, 6]);
    assert.equal((await post(server, { ...frame(0, 0), sessionId: 'new-phone-take' })).status, 200);
  } finally { await server.close(); }
});

test('capture body limit covers declared length and chunked transport', async () => {
  let delivered = 0;
  const server = await startCaptureServer({ port: 0, onFrame: () => delivered++ });
  try {
    const huge = ' '.repeat(MAX_BODY_BYTES + 1);
    assert.equal((await post(server, huge)).status, 413);
    const result = await new Promise<number>((resolve, reject) => {
      const request = http.request(`${server.url}/v1/frame`, { method: 'POST', headers: {
        'Content-Type': 'application/json', Authorization: `Bearer ${server.token}`, 'Transfer-Encoding': 'chunked',
      } }, response => { response.resume(); response.once('end', () => resolve(response.statusCode!)); });
      request.once('error', reject);
      request.write(' '.repeat(32000)); request.write(' '.repeat(32000)); request.end(' '.repeat(2000));
    });
    assert.equal(result, 413);
    assert.equal(delivered, 0);
    assert.equal((await post(server, frame())).status, 200);
  } finally { await server.close(); }
});

test('capture throttles bursts, serializes async delivery and does not commit failed callbacks', async () => {
  const throttled = await startCaptureServer({ port: 0, maxFps: 1, onFrame: () => {} });
  try {
    assert.equal((await post(throttled, frame())).status, 200);
    const response = await post(throttled, frame(1));
    assert.equal(response.status, 429);
    assert.equal(response.headers.get('retry-after'), '1');
  } finally { await throttled.close(); }

  let release!: () => void;
  let entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  let calls = 0;
  const serial = await startCaptureServer({ port: 0, onFrame: async () => {
    calls++; if (calls === 1) { entered(); await gate; throw new Error('synthetic failure'); }
  } });
  try {
    const first = post(serial, frame());
    await started;
    assert.equal((await post(serial, frame(1))).status, 429);
    release();
    assert.equal((await first).status, 500);
    assert.equal((await post(serial, frame())).status, 200);
    assert.equal(serial.getStatus().acceptedFrames, 1);
  } finally { release(); await serial.close(); }
});

test('capture stop closes the socket, is idempotent and next start uses a new token', async () => {
  const server = await startCaptureServer({ port: 0, onFrame: () => {} });
  const previousToken = server.token;
  await server.close(); await server.close();
  assert.equal(server.getStatus().running, false);
  await assert.rejects(fetch(`${server.url}/v1/health`));
  const next = await startCaptureServer({ port: 0, onFrame: () => {} });
  try {
    assert.notEqual(next.token, previousToken);
    assert.equal((await post(next, frame(), previousToken)).status, 401);
    assert.equal((await post(next, frame())).status, 200);
  } finally { await next.close(); }
  await assert.rejects(startCaptureServer({ host: 'example.com', port: 0, onFrame: () => {} }), /локальный/);
});
