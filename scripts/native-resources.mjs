import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

export const msvcRuntimeFiles = ['msvcp140.dll', 'msvcp140_1.dll', 'msvcp140_atomic_wait.dll', 'vcruntime140.dll', 'vcruntime140_1.dll'];
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

async function findMsvcRedist() {
  if (process.env.RIG_MSVC_REDIST_DIR) return process.env.RIG_MSVC_REDIST_DIR;
  if (process.platform !== 'win32') throw new Error('Для упаковки Windows требуется каталог x64 Microsoft VC CRT в RIG_MSVC_REDIST_DIR.');
  const installer = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
  const found = spawnSync(installer, ['-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath'], { encoding: 'utf8' });
  if (found.status !== 0 || !found.stdout.trim()) throw new Error('Не найдены распространяемые библиотеки Visual Studio C++ x64.');
  const redist = path.join(found.stdout.trim(), 'VC', 'Redist', 'MSVC');
  const versions = (await readdir(redist)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  for (const version of versions) {
    const architecture = path.join(redist, version, 'x64');
    let entries;
    try { entries = await readdir(architecture); } catch { continue; }
    const crt = entries.find(name => /^Microsoft\.VC\d+\.CRT$/i.test(name));
    if (crt) return path.join(architecture, crt);
  }
  throw new Error('В установленной Visual Studio отсутствует x64 Microsoft VC CRT.');
}

export async function stageOnnxRuntime(root, platform, destination) {
  const modules = path.join(destination, 'onnx-runtime', 'node_modules');
  const ortSource = path.join(root, 'node_modules', 'onnxruntime-node');
  const commonSource = path.join(root, 'node_modules', 'onnxruntime-common');
  const ortVersion = JSON.parse(await readFile(path.join(ortSource, 'package.json'), 'utf8')).version;
  const commonVersion = JSON.parse(await readFile(path.join(commonSource, 'package.json'), 'utf8')).version;
  const expectedVersion = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).dependencies['onnxruntime-node'];
  if (ortVersion !== expectedVersion || commonVersion !== ortVersion) throw new Error('Версии ONNX Runtime не соответствуют зафиксированной зависимости.');
  for (const [name, source] of [['onnxruntime-node', ortSource], ['onnxruntime-common', commonSource]]) {
    const target = path.join(modules, name);
    await mkdir(target, { recursive: true });
    await cp(path.join(source, 'package.json'), path.join(target, 'package.json'));
    await cp(path.join(source, 'dist'), path.join(target, 'dist'), { recursive: true });
  }
  const relative = path.join('bin', 'napi-v6', platform, 'x64');
  const binaries = path.join(modules, 'onnxruntime-node', relative);
  await mkdir(binaries, { recursive: true });
  const files = platform === 'win32' ? ['onnxruntime_binding.node', 'onnxruntime.dll'] : ['onnxruntime_binding.node', 'libonnxruntime.so.1'];
  for (const file of files) await cp(path.join(ortSource, relative, file), path.join(binaries, file));
  if (platform === 'win32') {
    const redist = await findMsvcRedist();
    for (const file of msvcRuntimeFiles) await cp(path.join(redist, file), path.join(binaries, file));
    files.push(...msvcRuntimeFiles);
  }
  return { version: ortVersion, napi: 6, executionProvider: 'cpu', binaries: files, cudaIncluded: false, directMLIncluded: false };
}

export async function prepareNativeResources(root, platform, destination) {
  const executableName = `qtmesh-facerig${platform === 'win32' ? '.exe' : ''}`;
  const executable = await readFile(path.join(root, 'native', 'facerig', 'build', executableName));
  if (platform === 'win32') {
    if (executable.toString('ascii', 0, 2) !== 'MZ' || executable.readUInt16LE(executable.readUInt32LE(0x3c) + 4) !== 0x8664) {
      throw new Error('Нативный лицевой модуль должен быть собран для Windows x64.');
    }
  } else if (executable.toString('hex', 0, 4) !== '7f454c46' || executable.readUInt16LE(18) !== 0x3e) {
    throw new Error('Нативный лицевой модуль должен быть собран для Linux x64.');
  }
  if (process.platform !== platform) throw new Error('Проверка и упаковка нативного helper выполняется на целевой платформе.');
  const inspected = spawnSync(path.join(root, 'native', 'facerig', 'build', executableName), ['--version'], { encoding: 'utf8', timeout: 10000 });
  if (inspected.status !== 0) throw new Error('Не удалось проверить версию нативного лицевого модуля.');
  const engine = JSON.parse(inspected.stdout);
  if (engine.commit !== 'c27032eb4378b50ea73c05b290a6b3ef34dab2ac' || engine.solver?.backend !== 'Eigen::SimplicialLDLT' || engine.solver.regularization !== false) {
    throw new Error('Для кандидатной сборки требуется проверенный адаптер исходной точной системы, без регуляризации.');
  }
  if (engine.nricp?.affineWarmStartCorrection !== true || engine.nricp.sourceVerbatim !== false ||
      engine.nricp.sameObjectiveAndSchedule !== true || engine.nricp.cgIterations !== 400 || engine.nricp.cgTolerance !== 1e-6) {
    throw new Error('Основная сборка требует задокументированного исправления начального состояния NRICP.');
  }
  const provenance = spawnSync(process.execPath, [path.join(root, 'scripts', 'verify-native-deps.mjs')], { cwd: root, encoding: 'utf8' });
  if (provenance.status !== 0) throw new Error(`Не прошла проверка происхождения нативных адаптаций: ${provenance.stderr || provenance.stdout}`);
  const modelDirectory = path.join(root, 'models');
  const templateReport = JSON.parse(await readFile(path.join(modelDirectory, 'template-validation.json'), 'utf8'));
  const detectorReport = JSON.parse(await readFile(path.join(modelDirectory, 'face_landmarks.manifest.json'), 'utf8'));
  const modelRecords = [];
  for (const [name, report] of [['arkit_template.bin', templateReport], ['face_landmarks.onnx', detectorReport]]) {
    const bytes = await readFile(path.join(modelDirectory, name));
    if (bytes.length !== report.bytes || digest(bytes) !== report.sha256) throw new Error(`Не совпадает контрольная сумма модели ${name}.`);
    modelRecords.push({ file: name, bytes: bytes.length, sha256: digest(bytes) });
  }
  await mkdir(path.join(destination, 'models'), { recursive: true });
  await cp(path.join(root, 'native', 'facerig', 'build', executableName), path.join(destination, executableName));
  await cp(path.join(root, 'native', 'facerig', 'UPSTREAM.json'), path.join(destination, 'UPSTREAM.json'));
  await cp(path.join(root, 'native', 'facerig', 'ADAPTATIONS.json'), path.join(destination, 'ADAPTATIONS.json'));
  await cp(path.join(root, 'native', 'facerig', 'patches'), path.join(destination, 'patches'), { recursive: true });
  for (const name of ['arkit_template.bin', 'face_landmarks.onnx', 'source-manifest.json', 'template-validation.json', 'face_landmarks.manifest.json']) {
    await cp(path.join(modelDirectory, name), path.join(destination, 'models', name));
  }
  await mkdir(path.join(destination, 'licenses'), { recursive: true });
  await cp(path.join(root, 'native', 'facerig', 'vendor', 'nlohmann', 'LICENSE.MIT'), path.join(destination, 'licenses', 'nlohmann-MIT.txt'));
  await cp(path.join(root, 'native', 'facerig', 'vendor', 'QtMeshEditor', 'License'), path.join(destination, 'licenses', 'QtMeshEditor-MIT.txt'));
  await cp(path.join(root, 'native', 'facerig', 'vendor', 'QtMeshEditor', 'MEDIAPIPE-LICENSE'), path.join(destination, 'licenses', 'MediaPipe-Apache-2.0.txt'));
  await cp(path.join(root, 'native', 'facerig', 'README.md'), path.join(destination, 'README.md'));
  await cp(path.join(root, 'third_party', 'face-models'), path.join(destination, 'licenses', 'face-models'), { recursive: true });
  await cp(path.join(root, 'third_party', 'onnxruntime'), path.join(destination, 'licenses', 'onnxruntime'), { recursive: true });
  await cp(path.join(root, 'third_party', 'eigen'), path.join(destination, 'licenses', 'eigen'), { recursive: true });
  const onnxRuntime = await stageOnnxRuntime(root, platform, destination);
  const manifest = { platform, arch: 'x64', helper: { file: executableName, bytes: executable.length, sha256: digest(executable) },
    solver: engine.solver, nricp: engine.nricp, models: modelRecords, onnxRuntime };
  await writeFile(path.join(destination, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return manifest;
}

export async function prepareBodyResources(root, platform, destination) {
  const executableName = `qtmesh-bodyrig${platform === 'win32' ? '.exe' : ''}`;
  const source = path.join(root, 'native', 'bodyrig');
  const executable = await readFile(path.join(source, 'build', executableName));
  if (platform === 'win32') {
    const pe = executable.readUInt32LE(0x3c);
    if (executable.toString('ascii', 0, 2) !== 'MZ' || executable.toString('ascii', pe, pe + 4) !== 'PE\0\0' || executable.readUInt16LE(pe + 4) !== 0x8664) {
      throw new Error('Нативный модуль привязки тела должен быть собран для Windows x64.');
    }
  } else if (executable.toString('hex', 0, 4) !== '7f454c46' || executable.readUInt16LE(18) !== 0x3e) {
    throw new Error('Нативный модуль привязки тела должен быть собран для Linux x64.');
  }
  await mkdir(path.join(destination, 'licenses'), { recursive: true });
  await cp(path.join(source, 'build', executableName), path.join(destination, executableName));
  await cp(path.join(source, 'UPSTREAM.json'), path.join(destination, 'UPSTREAM.json'));
  await cp(path.join(source, 'vendor', 'QtMeshEditor', 'License'), path.join(destination, 'licenses', 'QtMeshEditor-MIT.txt'));
  await cp(path.join(root, 'native', 'facerig', 'vendor', 'nlohmann', 'LICENSE.MIT'), path.join(destination, 'licenses', 'nlohmann-MIT.txt'));
  const upstream = JSON.parse(await readFile(path.join(source, 'UPSTREAM.json'), 'utf8'));
  const manifest = { platform, arch: 'x64', helper: { file: executableName, bytes: executable.length, sha256: digest(executable) },
    sourceCommit: upstream.commit, algorithm: 'original GeodesicVoxelBind + original SkinWeightsPost, explicit original inverse-distance fallback' };
  await writeFile(path.join(destination, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return manifest;
}

export async function stageSkinTokensRuntime(root, platform, destination) {
  const sdk = path.join(root, '.cache', 'onnx-sdk', `${platform}-x64-1.31.1`);
  const manifest = JSON.parse(await readFile(path.join(sdk, 'manifest.json'), 'utf8'));
  if (manifest.version !== '1.31.1' || manifest.platform !== platform) throw new Error('Неверная версия C++ ONNX Runtime SDK.');
  const sources = platform === 'win32' ? [['lib/onnxruntime.dll', 'onnxruntime.dll']] :
    [['lib/libonnxruntime.so.1.31.1', 'libonnxruntime.so.1'], ['lib/libonnxruntime_providers_shared.so', 'libonnxruntime_providers_shared.so']];
  await mkdir(destination, { recursive: true });
  const binaries = [];
  for (const [source, file] of sources) {
    const bytes = await readFile(path.join(sdk, source));
    if (digest(bytes) !== manifest.files[source]) throw new Error(`Повреждена CPU-библиотека SDK ${source}.`);
    await cp(path.join(sdk, source), path.join(destination, file));
    binaries.push({ file, bytes: bytes.length, sha256: digest(bytes) });
  }
  if (platform === 'win32') {
    const redist = await findMsvcRedist();
    for (const file of msvcRuntimeFiles) {
      const bytes = await readFile(path.join(redist, file));
      await cp(path.join(redist, file), path.join(destination, file));
      binaries.push({ file, bytes: bytes.length, sha256: digest(bytes) });
    }
  }
  return { version: manifest.version, executionProvider: 'cpu', archiveSha256: manifest.archiveSha256, binaries };
}

export async function prepareSkinTokensResources(root, platform, destination) {
  const source = path.join(root, 'native', 'skintokens');
  const file = `qtmesh-skintokens${platform === 'win32' ? '.exe' : ''}`;
  const bytes = await readFile(path.join(source, 'build', file));
  if (platform === 'win32') {
    const pe = bytes.readUInt32LE(0x3c);
    if (bytes.toString('ascii', 0, 2) !== 'MZ' || bytes.toString('ascii', pe, pe + 4) !== 'PE\0\0' || bytes.readUInt16LE(pe + 4) !== 0x8664) {
      throw new Error('Нативный модуль SkinTokens должен быть собран для Windows x64.');
    }
  } else if (bytes.toString('hex', 0, 4) !== '7f454c46' || bytes.readUInt16LE(18) !== 0x3e) {
    throw new Error('Нативный модуль SkinTokens должен быть собран для Linux x64.');
  }
  const onnxRuntime = await stageSkinTokensRuntime(root, platform, destination);
  await cp(path.join(source, 'build', file), path.join(destination, file));
  await cp(path.join(source, 'UPSTREAM.json'), path.join(destination, 'UPSTREAM.json'));
  await cp(path.join(root, 'models', 'skintokens', 'manifest-pinned.json'), path.join(destination, 'manifest-pinned.json'));
  await mkdir(path.join(destination, 'licenses'), { recursive: true });
  await cp(path.join(source, 'vendor', 'QtMeshEditor', 'License'), path.join(destination, 'licenses', 'QtMeshEditor-MIT.txt'));
  await cp(path.join(root, 'native', 'facerig', 'vendor', 'nlohmann', 'LICENSE.MIT'), path.join(destination, 'licenses', 'nlohmann-MIT.txt'));
  await cp(path.join(root, 'third_party', 'skintokens'), path.join(destination, 'licenses', 'models'), { recursive: true });
  await cp(path.join(root, 'third_party', 'onnxruntime'), path.join(destination, 'licenses', 'onnxruntime'), { recursive: true });
  const manifest = { platform, arch: 'x64', helper: { file, bytes: bytes.length, sha256: digest(bytes) }, onnxRuntime, modelWeightsBundled: false };
  await writeFile(path.join(destination, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return manifest;
}
