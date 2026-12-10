import {test, type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';

const require = createRequire(import.meta.url);
const {createModelPack} = require('../electron/model-pack.cjs');
const revision = 'a'.repeat(40);
const digest = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex');

async function fixture(t: TestContext, contents: Record<string, Buffer>) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'astra-model-pack-'));
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const modelsDirectory = path.join(directory, 'models'), manifestPath = path.join(directory, 'manifest.json');
  const files = Object.entries(contents).map(([file, data]) => ({file, bytes: data.length, sha256: digest(data),
    url: `https://huggingface.co/fernandotonon/QtMeshEditor-models/resolve/${revision}/skintokens/${file}`}));
  const manifest = {revision, totalBytes: files.reduce((sum, item) => sum + item.bytes, 0), files};
  await fs.writeFile(manifestPath, JSON.stringify(manifest));
  return {directory, modelsDirectory, manifestPath, manifest, contents};
}

async function server(t: TestContext, handler: http.RequestListener) {
  const listener = http.createServer(handler);
  await new Promise<void>(resolve => listener.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => {listener.close(() => resolve()); listener.closeAllConnections();}));
  const address = listener.address() as {port: number};
  return `http://127.0.0.1:${address.port}`;
}

function localFetch(url: string, calls: string[]) {
  return (source: string, options: RequestInit) => {
    const file = source.split('/skintokens/')[1]; calls.push(file);
    return fetch(`${url}/${file}`, options);
  };
}

test('model pack status only reads local files; a fully verified pack never fetches', async t => {
  const f = await fixture(t, {'model.onnx': Buffer.from('local verified model')});
  let requests = 0;
  const pack = createModelPack({...f, fetchImpl: () => {requests++; throw new Error('network must not be used');}});
  assert.equal((await pack.status()).ready, false);
  await assert.rejects(fs.stat(f.modelsDirectory), {code: 'ENOENT'}, 'status must not create download directories');
  await fs.mkdir(f.modelsDirectory);
  await fs.writeFile(path.join(f.modelsDirectory, 'model.onnx'), f.contents['model.onnx']);
  const status = await pack.status();
  assert.equal(status.ready, true); assert.equal(status.verifiedBytes, f.manifest.totalBytes);
  const installing = pack.install();
  const duringVerification = await pack.status();
  assert.equal(duringVerification.busy, true);
  assert.equal(duringVerification.ready, false, 'a concurrent caller must wait for current verification before inference');
  assert.equal((await installing).ready, true);
  assert.equal(requests, 0); assert.equal(pack.cancel(), false);
});

test('model pack streams real HTTP data, reports total bytes, atomically installs and detects changed cached files', async t => {
  const f = await fixture(t, {'first.onnx': Buffer.alloc(25000, 13), 'nested/second.onnx.data': Buffer.alloc(90000, 37)});
  const calls: string[] = [], events: any[] = [];
  const url = await server(t, (req, res) => {
    const data = f.contents[req.url!.slice(1)];
    res.writeHead(200, {'Content-Length': data.length}); res.write(data.subarray(0, 10000)); res.end(data.subarray(10000));
  });
  const pack = createModelPack({...f, fetchImpl: localFetch(url, calls), onProgress: (event: any) => events.push(event)});
  assert.equal((await pack.status()).verifiedBytes, 0); assert.equal(calls.length, 0);
  const result = await pack.install();
  assert.equal(result.ready, true); assert.equal(result.busy, false);
  assert.equal(result.progress.done, f.manifest.totalBytes); assert.equal(result.progress.total, f.manifest.totalBytes);
  assert.equal(result.progress.completedFiles, 2);
  assert.ok(events.some(event => event.phase === 'downloading' && event.file === 'nested/second.onnx.data' && event.done >= 25000));
  for (const [file, data] of Object.entries(f.contents)) assert.deepEqual(await fs.readFile(path.join(f.modelsDirectory, file)), data);
  assert.ok(!(await fs.readdir(f.modelsDirectory, {recursive: true})).some(file => String(file).endsWith('.part')));
  assert.equal((await pack.status()).ready, true); assert.equal(calls.length, 2);
  // Same file size, but a new stat fingerprint must invalidate the SHA cache.
  await fs.writeFile(path.join(f.modelsDirectory, 'first.onnx'), Buffer.alloc(25000, 99));
  const changed = await pack.status();
  assert.equal(changed.ready, false); assert.equal(changed.files[0].state, 'invalid');
  assert.equal((await pack.install()).ready, true);
  assert.deepEqual(calls, ['first.onnx', 'nested/second.onnx.data', 'first.onnx']);
});

test('wrong length, excessive stream and wrong SHA never replace a destination or leave a part file', async t => {
  for (const kind of ['length', 'stream', 'sha']) await t.test(kind, async child => {
    const data = Buffer.alloc(8192, 4), f = await fixture(child, {'model.onnx': data});
    await fs.mkdir(f.modelsDirectory);
    const old = Buffer.from('previous invalid file'); await fs.writeFile(path.join(f.modelsDirectory, 'model.onnx'), old);
    const url = await server(child, (_req, res) => {
      if (kind === 'length') {res.writeHead(200, {'Content-Length': data.length + 1}); res.end(Buffer.concat([data, Buffer.from('x')]));}
      if (kind === 'stream') {res.writeHead(200, {'Transfer-Encoding': 'chunked'}); res.write(data); res.end('excess');}
      if (kind === 'sha') {res.writeHead(200, {'Content-Length': data.length}); res.end(Buffer.alloc(data.length, 5));}
    });
    const pack = createModelPack({...f, fetchImpl: localFetch(url, [])});
    await assert.rejects(pack.install(), /размер|SHA-256/);
    assert.deepEqual(await fs.readFile(path.join(f.modelsDirectory, 'model.onnx')), old);
    assert.deepEqual(await fs.readdir(f.modelsDirectory), ['model.onnx']);
    assert.equal((await pack.status()).ready, false);
  });
});

test('cancel aborts a live HTTP stream, keeps completed files, and retry fetches only unfinished files', async t => {
  const f = await fixture(t, {'first.onnx': Buffer.alloc(1024, 6), 'second.onnx': Buffer.alloc(512000, 7)});
  let slow = true;
  const calls: string[] = [];
  const url = await server(t, (req, res) => {
    const data = f.contents[req.url!.slice(1)]; res.writeHead(200, {'Content-Length': data.length});
    if (req.url === '/first.onnx' || !slow) {res.end(data); return;}
    let offset = 0;
    const interval = setInterval(() => {
      res.write(data.subarray(offset, offset + 8192)); offset += 8192;
      if (offset >= data.length) {clearInterval(interval); res.end();}
    }, 20);
    res.on('close', () => clearInterval(interval));
  });
  let didCancel = false;
  const pack = createModelPack({...f, fetchImpl: localFetch(url, calls), onProgress: (event: any) => {
    if (!didCancel && event.phase === 'downloading' && event.file === 'second.onnx' && event.fileDone > 0) {
      didCancel = true; assert.equal(pack.cancel(), true);
    }
  }});
  await assert.rejects(pack.install(), {code: 'ABORT_ERR'});
  assert.equal(didCancel, true);
  assert.deepEqual(await fs.readdir(f.modelsDirectory), ['first.onnx']);
  assert.deepEqual(await fs.readFile(path.join(f.modelsDirectory, 'first.onnx')), f.contents['first.onnx']);
  const stopped = await pack.status(); assert.equal(stopped.ready, false); assert.equal(stopped.verifiedBytes, 1024);
  assert.equal(pack.cancel(), false);
  slow = false; assert.equal((await pack.install()).ready, true);
  assert.deepEqual(calls, ['first.onnx', 'second.onnx', 'second.onnx']);
});

test('manifest rejects traversal, Windows devices and unpinned/non-HTTPS URLs before network access', async t => {
  const f = await fixture(t, {'model.onnx': Buffer.from('content')});
  const cases = [
    {file: '../outside'}, {file: '/absolute'}, {file: 'nested/../outside'}, {file: 'C:\\model'}, {file: 'a\\b'},
    {file: 'CON.onnx'}, {file: 'model.onnx:stream'}, {file: 'model.onnx.'},
    {url: f.manifest.files[0].url.replace('https:', 'http:')},
    {url: f.manifest.files[0].url.replace(revision, 'main')},
    {url: f.manifest.files[0].url.replace('huggingface.co', 'example.com')},
    {sha256: 'unverified'},
  ];
  let requested = false;
  for (const change of cases) {
    await fs.writeFile(f.manifestPath, JSON.stringify({...f.manifest, files: [{...f.manifest.files[0], ...change}]}));
    const pack = createModelPack({...f, fetchImpl: () => {requested = true; throw new Error('must not fetch');}});
    await assert.rejects(pack.install(), /путь|размер|сумма|HTTPS/);
  }
  assert.equal(requested, false);
  await assert.rejects(fs.stat(f.modelsDirectory), {code: 'ENOENT'});
});

test('destination symlinks are refused without following or overwriting them', async t => {
  const f = await fixture(t, {'nested/model.onnx': Buffer.from('new content')});
  const outside = path.join(f.directory, 'outside'); await fs.mkdir(outside); await fs.mkdir(f.modelsDirectory);
  await fs.writeFile(path.join(outside, 'model.onnx'), 'keep this');
  try {await fs.symlink(outside, path.join(f.modelsDirectory, 'nested'), process.platform === 'win32' ? 'junction' : 'dir');}
  catch (error: any) {if (error.code === 'EPERM') {t.skip('symlink creation unavailable'); return;} throw error;}
  let requested = false;
  const pack = createModelPack({...f, fetchImpl: () => {requested = true; throw new Error('must not fetch');}});
  await assert.rejects(pack.install(), /ссылку/);
  assert.equal(await fs.readFile(path.join(outside, 'model.onnx'), 'utf8'), 'keep this'); assert.equal(requested, false);
});

test('redirects must remain HTTPS on publisher CDN hosts', async t => {
  for (const location of ['http://huggingface.co/insecure', 'https://example.com/model']) await t.test(location, async child => {
    const f = await fixture(child, {'model.onnx': Buffer.from('content')});
    let requests = 0;
    const pack = createModelPack({...f, fetchImpl: async () => {requests++; return new Response(null, {status: 302, headers: {Location: location}});}});
    await assert.rejects(pack.install(), /HTTPS/); assert.equal(requests, 1);
    assert.deepEqual(await fs.readdir(f.modelsDirectory), []);
  });
});
