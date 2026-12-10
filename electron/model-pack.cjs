'use strict';

// Optional, explicitly requested model installation. Import/create/status perform
// no network requests. Completed files are usable only after size + SHA-256 pass.
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');

function failure(message, code = 'MODEL_PACK_ERROR') { return Object.assign(new Error(message), { code }); }
function cancelled() { return failure('Загрузка моделей отменена. Проверенные файлы сохранены.', 'ABORT_ERR'); }
function fingerprint(stat) { return [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':'); }

function checkedUrl(raw, revision, file, redirect = false) {
  let url;
  try { url = new URL(raw); } catch { throw failure('Некорректный адрес пакета моделей.'); }
  const secure = url.protocol === 'https:' && !url.username && !url.password && !url.hash && (!url.port || url.port === '443');
  const publisher = url.hostname === 'huggingface.co' || url.hostname.endsWith('.huggingface.co') || url.hostname.endsWith('.hf.co');
  const expected = `/fernandotonon/QtMeshEditor-models/resolve/${revision}/skintokens/${file}`;
  if (!secure || !publisher || (!redirect && (url.hostname !== 'huggingface.co' || url.pathname !== expected || url.search))) {
    throw failure('Пакет моделей должен загружаться по закреплённому HTTPS-адресу издателя.');
  }
  return url.href;
}

function checkedManifest(value) {
  if (!value || !/^[a-f0-9]{40}$/i.test(value.revision) || !Array.isArray(value.files) || !value.files.length || value.files.length > 64) {
    throw failure('Некорректное описание пакета моделей.');
  }
  const names = new Set();
  const files = value.files.map(item => {
    // POSIX manifest paths also need to be safe on Windows: no drive/ADS,
    // backslash, reserved device, trailing dot, or alternate-case duplicate.
    if (!item || typeof item.file !== 'string' || item.file.length > 240 || item.file.endsWith('.part') ||
      !item.file.split('/').every(segment => /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(segment) && !segment.endsWith('.') &&
        !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment)) || names.has(item.file.toLowerCase()) ||
      !Number.isSafeInteger(item.bytes) || item.bytes <= 0 || !/^[a-f0-9]{64}$/i.test(item.sha256)) {
      throw failure('Некорректный путь, размер или контрольная сумма модели.');
    }
    names.add(item.file.toLowerCase());
    return Object.freeze({file: item.file, bytes: item.bytes, sha256: item.sha256.toLowerCase(), url: checkedUrl(item.url, value.revision, item.file)});
  });
  const totalBytes = files.reduce((total, file) => total + file.bytes, 0);
  if (!Number.isSafeInteger(totalBytes) || (value.totalBytes !== undefined && value.totalBytes !== totalBytes)) {
    throw failure('Общий размер пакета моделей не совпадает с описанием.');
  }
  return Object.freeze({revision: value.revision, totalBytes, files: Object.freeze(files)});
}

/** Refuse symlinks/junctions anywhere in the destination directory chain. */
async function safeDirectory(directory, create) {
  const absolute = path.resolve(directory), parsed = path.parse(absolute);
  let current = parsed.root;
  for (const segment of absolute.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    let stat;
    try { stat = await fs.lstat(current); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      if (!create) return false;
      try { await fs.mkdir(current); } catch (mkdirError) { if (mkdirError.code !== 'EEXIST') throw mkdirError; }
      stat = await fs.lstat(current);
    }
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw failure('Путь моделей содержит ссылку или не является папкой.');
  }
  return true;
}

/**
 * Owner lifecycle: status() verifies local files, install() explicitly downloads,
 * cancel() aborts the active installation. fetchImpl is injectable for local tests
 * only; the desktop must never accept it or a manifest from renderer IPC input.
 * onProgress({phase,file,done,total,fileDone,fileTotal,completedFiles,totalFiles})
 * reports bytes (including already verified files); no model data or URLs.
 */
function createModelPack({manifestPath, modelsDirectory, onProgress = () => {}, fetchImpl = globalThis.fetch} = {}) {
  if (typeof manifestPath !== 'string' || typeof modelsDirectory !== 'string' || typeof fetchImpl !== 'function' || typeof onProgress !== 'function') {
    throw failure('Не настроен путь пакета моделей.');
  }
  const directory = path.resolve(modelsDirectory), cache = new Map();
  let manifest, manifestPromise, checking, operation = null, lastProgress = 0;
  const state = {revision: '', ready: false, busy: false, phase: 'idle', totalBytes: 0, verifiedBytes: 0, files: [], progress: null, error: null};
  // Never authorize an inference from stale cached state while an explicit
  // install/verification transaction is still checking or replacing files.
  const snapshot = () => structuredClone({...state, ready: state.ready && !state.busy});
  const ensureActive = signal => { if (signal?.aborted) throw cancelled(); };

  async function loadManifest() {
    if (!manifestPromise) manifestPromise = (async () => {
      let raw;
      try {
        if ((await fs.stat(manifestPath)).size > 1024 * 1024) throw failure('Описание пакета моделей слишком велико.');
        raw = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
      } catch (error) { throw error.code === 'MODEL_PACK_ERROR' ? error : failure('Не удалось прочитать описание пакета моделей.'); }
      manifest = checkedManifest(raw);
      state.revision = manifest.revision; state.totalBytes = manifest.totalBytes;
      state.files = manifest.files.map(file => ({file: file.file, bytes: file.bytes, state: 'missing'}));
      return manifest;
    })();
    return manifestPromise;
  }

  function progress(phase, file = null, fileDone = 0, force = false) {
    const ready = state.files.filter(item => item.state === 'ready');
    state.verifiedBytes = ready.reduce((sum, item) => sum + item.bytes, 0);
    state.ready = state.files.length > 0 && ready.length === state.files.length;
    state.phase = phase;
    state.progress = {phase, file: file?.file || null,
      done: Math.min(state.totalBytes, state.verifiedBytes + (file && !ready.some(item => item.file === file.file) ? fileDone : 0)),
      total: state.totalBytes, fileDone, fileTotal: file?.bytes || 0, completedFiles: ready.length, totalFiles: state.files.length};
    const now = performance.now();
    if (force || now - lastProgress >= 100) {
      lastProgress = now;
      // A detached UI must not invalidate an otherwise verified download.
      try { onProgress({...state.progress}); } catch {}
    }
  }

  async function inspect(file, signal) {
    ensureActive(signal);
    const destination = path.join(directory, file.file);
    if (!await safeDirectory(path.dirname(destination), false)) { cache.delete(file.file); return 'missing'; }
    let stat;
    try { stat = await fs.lstat(destination); }
    catch (error) { if (error.code === 'ENOENT') { cache.delete(file.file); return 'missing'; } throw error; }
    if (stat.isSymbolicLink() || !stat.isFile()) throw failure(`Файл модели «${file.file}» является ссылкой или папкой.`);
    if (stat.size !== file.bytes) { cache.delete(file.file); return 'invalid'; }
    const key = fingerprint(stat);
    if (cache.get(file.file) === key) return 'ready';
    const handle = await fs.open(destination, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    const hash = createHash('sha256'); let bytes = 0;
    try {
      for await (const chunk of handle.createReadStream({autoClose: false, highWaterMark: 1024 * 1024})) {
        ensureActive(signal); bytes += chunk.length; hash.update(chunk); progress('checking', file, bytes);
      }
      ensureActive(signal);
      const after = await handle.stat(), current = await fs.lstat(destination);
      if (current.isSymbolicLink() || fingerprint(after) !== key || fingerprint(current) !== key || bytes !== file.bytes || hash.digest('hex') !== file.sha256) {
        cache.delete(file.file); return 'invalid';
      }
      cache.set(file.file, key); return 'ready';
    } finally { await handle.close(); }
  }

  async function refresh(signal) {
    await loadManifest();
    for (let i = 0; i < manifest.files.length; i++) {
      ensureActive(signal);
      state.files[i].state = await inspect(manifest.files[i], signal);
      progress('checking', manifest.files[i], 0);
    }
    progress(state.files.every(file => file.state === 'ready') ? 'ready' : 'idle', null, 0, true);
  }

  async function status() {
    await loadManifest();
    if (operation) return snapshot();
    if (!checking) checking = refresh().finally(() => { checking = null; });
    await checking;
    return snapshot();
  }

  async function request(url, signal) {
    for (let redirects = 0; redirects < 6; redirects++) {
      ensureActive(signal);
      const response = await fetchImpl(url, {signal, redirect: 'manual', headers: {'Accept-Encoding': 'identity'}});
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location');
        await response.body?.cancel();
        if (!location) throw failure('Издатель вернул перенаправление без адреса.');
        url = checkedUrl(new URL(location, url).href, '', '', true);
        continue;
      }
      if (!response.ok || response.status !== 200 || !response.body) {
        await response.body?.cancel();
        throw failure(`Не удалось загрузить модель: сервер вернул HTTP ${response.status}.`);
      }
      return response;
    }
    throw failure('Слишком много перенаправлений при загрузке модели.');
  }

  async function download(file, index, active) {
    const {controller} = active, signal = controller.signal;
    const destination = path.join(directory, file.file);
    await safeDirectory(path.dirname(destination), true);
    // Recheck target before replacing: never follow or overwrite a link.
    try { const stat = await fs.lstat(destination); if (stat.isSymbolicLink() || !stat.isFile()) throw failure(`Недопустимый файл модели «${file.file}».`); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const temporary = path.join(path.dirname(destination), `.${path.basename(destination)}.${randomBytes(8).toString('hex')}.part`);
    let output, idleTimer, response;
    const heartbeat = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => { active.timedOut = true; controller.abort(); }, 60000);
      idleTimer.unref?.();
    };
    let bytes = 0; const hash = createHash('sha256');
    try {
      ensureActive(signal); progress('downloading', file, 0, true); heartbeat();
      response = await request(file.url, signal); heartbeat();
      const length = response.headers.get('content-length');
      if (length !== null && (!/^\d+$/.test(length) || Number(length) !== file.bytes)) throw failure(`Неверный размер модели «${file.file}».`);
      output = await fs.open(temporary, 'wx', 0o600);
      for await (const chunk of response.body) {
        ensureActive(signal); heartbeat(); bytes += chunk.length;
        if (bytes > file.bytes) throw failure(`Модель «${file.file}» превышает ожидаемый размер.`);
        hash.update(chunk); await output.writeFile(chunk); progress('downloading', file, bytes);
      }
      ensureActive(signal);
      if (bytes !== file.bytes || hash.digest('hex') !== file.sha256) throw failure(`Не совпадает размер или SHA-256 модели «${file.file}».`);
      await output.sync(); await output.close(); output = null;
      ensureActive(signal); await safeDirectory(path.dirname(destination), false);
      try { const target = await fs.lstat(destination); if (target.isSymbolicLink() || !target.isFile()) throw failure(`Недопустимый файл модели «${file.file}».`); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      await fs.rename(temporary, destination);
      cache.set(file.file, fingerprint(await fs.stat(destination)));
      state.files[index].state = 'ready'; progress('downloading', file, bytes, true);
    } finally {
      clearTimeout(idleTimer);
      if (output) await output.close();
      try { await response?.body?.cancel(); } catch {}
      await fs.rm(temporary, {force: true});
    }
  }

  function install() {
    if (operation) return operation.promise;
    const active = {controller: new AbortController(), timedOut: false, promise: null};
    operation = active; state.busy = true; state.error = null;
    active.promise = (async () => {
      try {
        if (checking) await checking;
        await refresh(active.controller.signal);
        for (let i = 0; i < manifest.files.length; i++) {
          ensureActive(active.controller.signal);
          if (state.files[i].state !== 'ready') await download(manifest.files[i], i, active);
        }
        ensureActive(active.controller.signal); progress('ready', null, 0, true);
        state.busy = false; return snapshot();
      } catch (error) {
        const reason = active.timedOut ? failure('Сервер моделей не отвечает более минуты. Повторите загрузку.') :
          active.controller.signal.aborted ? cancelled() :
          error.code === 'MODEL_PACK_ERROR' ? error : failure('Не удалось установить модели. Проверьте подключение и свободное место на диске.');
        state.error = reason.message; progress(reason.code === 'ABORT_ERR' ? 'cancelled' : 'error', null, 0, true);
        throw reason;
      } finally { state.busy = false; if (operation === active) operation = null; }
    })();
    return active.promise;
  }

  return Object.freeze({status, install, cancel: () => { if (!operation) return false; operation.controller.abort(); return true; }});
}

module.exports = {createModelPack};
