const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const root = path.resolve(__dirname, '..');
process.env.ORT_DISABLE_TELEMETRY = '1';

(async () => {
  const resources = process.env.RIG_NATIVE_RESOURCE_DIR;
  const modelDirectory = resources ? path.join(resources, 'models') : path.join(root, 'models');
  const runtimePath = resources ? path.join(resources, 'onnx-runtime', 'node_modules', 'onnxruntime-node') : 'onnxruntime-node';
  const ort = require(runtimePath);
  const bytes = await fs.readFile(path.join(modelDirectory, 'face_landmarks.onnx'));
  const modelManifest = JSON.parse(await fs.readFile(path.join(modelDirectory, 'face_landmarks.manifest.json'), 'utf8'));
  const modelSha256 = createHash('sha256').update(bytes).digest('hex');
  assert.equal(bytes.length, modelManifest.bytes);
  assert.equal(modelSha256, modelManifest.sha256);
  const started = performance.now();
  const session = await ort.InferenceSession.create(bytes, {executionProviders: ['cpu'], intraOpNumThreads: 2, interOpNumThreads: 1});
  try {
    assert.equal(session.inputNames.length, 1);
    // The unmodified QtMeshEditor detector feeds MediaPipe FaceMesh V2 NHWC 256x256 RGB.
    const shape = [1, 256, 256, 3];
    const output = await session.run({[session.inputNames[0]]: new ort.Tensor('float32', new Float32Array(256 * 256 * 3), shape)});
    const outputs = Object.entries(output).map(([name, tensor]) => {
      assert.equal(tensor.type, 'float32', `Unexpected output type for ${name}.`);
      assert.ok(Array.from(tensor.data).every(Number.isFinite), `Nonfinite output ${name}.`);
      return {name, dims: tensor.dims, values: tensor.data.length};
    });
    assert.ok(outputs.some(tensor => tensor.values >= 478 * 3), 'No full landmark tensor returned by the original model.');
    const normalize = value => process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value);
    const packaged = !!resources && !!process.versions.electron &&
      normalize(resources) === normalize(path.join(path.dirname(process.execPath), 'resources', 'facerig'));
    const report = {passed: true, platform: process.platform, electron: process.versions.electron || null,
      napi: process.versions.napi, executionProvider: 'cpu', packaged, executable: process.execPath,
      resourceLayout: resources ? 'external' : 'development', modelSha256,
      inputNames: session.inputNames, inputShape: shape, outputs, elapsedMs: performance.now() - started,
      scope: 'Original-model load and CPU inference on a blank image. This is not a positive face-detection accuracy test.'};
    await fs.mkdir(path.join(root, 'validation'), {recursive: true});
    await fs.writeFile(path.join(root, 'validation', 'onnx-runtime-check.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally { await session.release(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
