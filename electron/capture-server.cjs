'use strict';

// Local bridge for a future Android face-capture client. Nothing starts merely
// by importing this module. The desktop owner must explicitly enable/disable it.
const http = require('node:http');
const { randomBytes, timingSafeEqual } = require('node:crypto');

const PROTOCOL = 'masterrig-face';
const VERSION = 1;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_SESSIONS = 16;
const SESSION_TTL_MS = 5 * 60 * 1000;
const ARKIT_NAMES = Object.freeze([
  'browDownLeft', 'browDownRight', 'browInnerUp', 'browOuterUpLeft', 'browOuterUpRight',
  'cheekPuff', 'cheekSquintLeft', 'cheekSquintRight',
  'eyeBlinkLeft', 'eyeBlinkRight', 'eyeLookDownLeft', 'eyeLookDownRight',
  'eyeLookInLeft', 'eyeLookInRight', 'eyeLookOutLeft', 'eyeLookOutRight',
  'eyeLookUpLeft', 'eyeLookUpRight', 'eyeSquintLeft', 'eyeSquintRight', 'eyeWideLeft', 'eyeWideRight',
  'jawForward', 'jawLeft', 'jawOpen', 'jawRight',
  'mouthClose', 'mouthDimpleLeft', 'mouthDimpleRight', 'mouthFrownLeft', 'mouthFrownRight',
  'mouthFunnel', 'mouthLeft', 'mouthLowerDownLeft', 'mouthLowerDownRight',
  'mouthPressLeft', 'mouthPressRight', 'mouthPucker', 'mouthRight',
  'mouthRollLower', 'mouthRollUpper', 'mouthShrugLower', 'mouthShrugUpper',
  'mouthSmileLeft', 'mouthSmileRight', 'mouthStretchLeft', 'mouthStretchRight',
  'mouthUpperUpLeft', 'mouthUpperUpRight', 'noseSneerLeft', 'noseSneerRight', 'tongueOut',
]);
const CHANNELS = new Set(ARKIT_NAMES);
const FRAME_KEYS = new Set(['version', 'sessionId', 'sequence', 'timestampMs', 'blendshapes', 'headRotation']);

function protocolError(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}
function invalid(message) { throw protocolError(400, 'INVALID_FRAME', message); }
function object(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }

/** Validate a frame without trusting any application or model-specific names.
 * Omitted expression channels mean zero: each packet is a complete snapshot.
 * Head rotation is optional and its absence means "do not drive the head".
 */
function validateCaptureFrame(value) {
  if (!object(value)) invalid('Кадр должен быть JSON-объектом.');
  for (const key of Object.keys(value)) if (!FRAME_KEYS.has(key)) invalid(`Неизвестное поле кадра: ${key}.`);
  if (value.version !== VERSION) invalid('Неподдерживаемая версия протокола захвата.');
  if (typeof value.sessionId !== 'string' || !/^[A-Za-z0-9._-]{1,64}$/.test(value.sessionId)) {
    invalid('Укажите идентификатор сеанса: 1–64 латинских буквы, цифры, точка, дефис или подчёркивание.');
  }
  if (!Number.isSafeInteger(value.sequence) || value.sequence < 0) invalid('Номер кадра должен быть неотрицательным целым числом.');
  if (!Number.isFinite(value.timestampMs) || value.timestampMs < 0) invalid('Некорректное время кадра.');
  if (!object(value.blendshapes)) invalid('Отсутствуют коэффициенты мимики.');
  const weights = Object.fromEntries(ARKIT_NAMES.map(name => [name, 0]));
  for (const [name, weight] of Object.entries(value.blendshapes)) {
    if (!CHANNELS.has(name)) invalid(`Неизвестный канал мимики: ${name}.`);
    if (typeof weight !== 'number' || !Number.isFinite(weight) || weight < 0 || weight > 1) {
      invalid(`Значение ${name} должно быть конечным числом от 0 до 1.`);
    }
    weights[name] = weight;
  }
  let rotation;
  if (value.headRotation !== undefined) {
    if (!Array.isArray(value.headRotation) || value.headRotation.length !== 4 ||
        !value.headRotation.every(n => typeof n === 'number' && Number.isFinite(n))) {
      invalid('Поворот головы должен содержать четыре конечных числа [x, y, z, w].');
    }
    const length = Math.hypot(...value.headRotation);
    if (!Number.isFinite(length) || length < 1e-8) invalid('Кватернион поворота головы имеет нулевую или недопустимую длину.');
    rotation = Object.freeze(value.headRotation.map(n => n / length));
  }
  return Object.freeze({
    version: VERSION, sessionId: value.sessionId, sequence: value.sequence,
    timestampMs: value.timestampMs, blendshapes: Object.freeze(weights),
    ...(rotation ? { headRotation: rotation } : {}),
  });
}

/** Start an explicitly enabled receiver. host=0.0.0.0 is a separate, deliberate
 * LAN opt-in. The token must be displayed only in the owner's connection UI.
 * This HTTP transport is intended for a trusted local network, not the Internet.
 * onFrame may be async; only one delivery is in flight to bound memory and order.
 */
async function startCaptureServer({ host = '127.0.0.1', port = 8765, maxFps = 120, onFrame } = {}) {
  if (!['127.0.0.1', '::1', '0.0.0.0'].includes(host)) throw new Error('Допустим только локальный адрес или явно включённая локальная сеть.');
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Некорректный порт приёмника мимики.');
  if (!Number.isFinite(maxFps) || maxFps < 1 || maxFps > 120) throw new Error('Частота приёмника должна быть от 1 до 120 кадров/с.');
  if (typeof onFrame !== 'function') throw new Error('Не указан обработчик кадров мимики.');
  const token = randomBytes(32).toString('base64url');
  const expectedAuth = Buffer.from(`Bearer ${token}`);
  const sessions = new Map();
  const capacity = Math.min(12, maxFps);
  let tokens = capacity, lastRefill = performance.now();
  let closed = false, pending = false, closePromise;
  let acceptedFrames = 0, rejectedRequests = 0, lastFrameAtMs = null;

  function reply(res, status, payload) {
    if (res.destroyed || res.writableEnded) return;
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...(status === 429 ? { 'Retry-After': '1' } : {}),
    });
    res.end(JSON.stringify(payload));
  }
  function reject(res, error) {
    rejectedRequests++;
    reply(res, error.status || 500, { ok: false, error: error.code || 'RECEIVER_ERROR', message: error.message });
  }
  function authenticated(req) {
    const header = req.headers.authorization;
    if (typeof header !== 'string') return false;
    const actual = Buffer.from(header);
    return actual.length === expectedAuth.length && timingSafeEqual(actual, expectedAuth);
  }
  function readBody(req) {
    return new Promise((resolve, rejectRead) => {
      let bytes = 0, chunks = [], settled = false;
      function fail(error) {
        if (settled) return;
        settled = true; chunks = [];
        rejectRead(error);
      }
      if (Number(req.headers['content-length']) > MAX_BODY_BYTES) {
        req.resume();
        fail(protocolError(413, 'FRAME_TOO_LARGE', 'Кадр превышает допустимые 64 КиБ.'));
        return;
      }
      req.on('data', chunk => {
        if (settled) return;
        bytes += chunk.length;
        if (bytes > MAX_BODY_BYTES) { fail(protocolError(413, 'FRAME_TOO_LARGE', 'Кадр превышает допустимые 64 КиБ.')); return; }
        chunks.push(chunk);
      });
      req.on('end', () => {
        if (settled) return;
        settled = true;
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch { rejectRead(protocolError(400, 'INVALID_JSON', 'Не удалось прочитать JSON кадра.')); }
      });
      req.on('aborted', () => fail(protocolError(400, 'INCOMPLETE_FRAME', 'Передача кадра прервана.')));
      req.on('error', () => fail(protocolError(400, 'INCOMPLETE_FRAME', 'Не удалось получить кадр.')));
    });
  }

  const server = http.createServer({ maxHeaderSize: 8192 }, async (req, res) => {
    if (closed) { req.resume(); reject(res, protocolError(503, 'STOPPED', 'Приём мимики выключен.')); return; }
    if (req.method === 'GET' && req.url === '/v1/health') {
      req.resume(); reply(res, 200, { protocol: PROTOCOL, version: VERSION, ready: true }); return;
    }
    // No CORS grant/preflight: ordinary web pages must not control this receiver.
    if (req.method !== 'POST' || req.url !== '/v1/frame') {
      req.resume(); reject(res, protocolError(404, 'NOT_FOUND', 'Неизвестный запрос приёмника мимики.')); return;
    }
    if (!authenticated(req)) {
      req.resume(); reject(res, protocolError(401, 'UNAUTHORIZED', 'Неверный код подключения.')); return;
    }
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
      req.resume(); reject(res, protocolError(415, 'CONTENT_TYPE', 'Передавайте кадр с типом application/json.')); return;
    }
    try {
      const frame = validateCaptureFrame(await readBody(req));
      if (closed) throw protocolError(503, 'STOPPED', 'Приём мимики выключен.');
      const now = performance.now();
      for (const [id, state] of sessions) if (now - state.receivedAt > SESSION_TTL_MS) sessions.delete(id);
      const previous = sessions.get(frame.sessionId);
      if (previous && (frame.sequence <= previous.sequence || frame.timestampMs < previous.timestampMs)) {
        throw protocolError(409, 'STALE_FRAME', 'Получен повторный или устаревший кадр.');
      }
      if (!previous && sessions.size >= MAX_SESSIONS) throw protocolError(429, 'TOO_MANY_SESSIONS', 'Слишком много активных сеансов захвата.');
      tokens = Math.min(capacity, tokens + Math.max(0, now - lastRefill) * maxFps / 1000);
      lastRefill = now;
      if (pending || tokens < 1) throw protocolError(429, 'FRAME_RATE', 'Кадры приходят слишком часто.');
      tokens -= 1; pending = true;
      const receivedAtMs = Date.now();
      try { await onFrame(Object.freeze({ ...frame, receivedAtMs })); }
      catch { throw protocolError(500, 'APPLY_FAILED', 'Не удалось применить кадр мимики.'); }
      finally { pending = false; }
      if (closed) throw protocolError(503, 'STOPPED', 'Приём мимики выключен.');
      sessions.set(frame.sessionId, { sequence: frame.sequence, timestampMs: frame.timestampMs, receivedAt: now });
      acceptedFrames++; lastFrameAtMs = receivedAtMs;
      reply(res, 200, { ok: true, sequence: frame.sequence });
    } catch (error) {
      reject(res, error.status ? error : protocolError(500, 'RECEIVER_ERROR', 'Ошибка приёма мимики.'));
    }
  });
  server.requestTimeout = 10000;
  server.headersTimeout = 5000;
  server.keepAliveTimeout = 2000;
  await new Promise((resolve, rejectStart) => {
    const failed = error => {
      const message = error.code === 'EADDRINUSE' ? `Порт ${port} уже занят.` : 'Не удалось включить приём мимики.';
      rejectStart(new Error(message));
    };
    server.once('error', failed);
    server.listen(port, host, () => { server.removeListener('error', failed); resolve(); });
  });
  // Handle later transport errors without exposing raw networking details/tokens.
  server.on('error', () => {});
  const boundPort = server.address().port;
  const urlHost = host === '::1' ? '[::1]' : host === '0.0.0.0' ? '127.0.0.1' : host;
  return Object.freeze({
    protocol: PROTOCOL, version: VERSION, host, port: boundPort,
    url: `http://${urlHost}:${boundPort}`, token,
    getStatus: () => ({ running: !closed, acceptedFrames, rejectedRequests, lastFrameAtMs }),
    close: () => {
      if (closePromise) return closePromise;
      closed = true; sessions.clear();
      closePromise = new Promise(resolve => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
      return closePromise;
    },
  });
}

module.exports = { startCaptureServer, validateCaptureFrame, ARKIT_NAMES, MAX_BODY_BYTES, PROTOCOL, VERSION };
