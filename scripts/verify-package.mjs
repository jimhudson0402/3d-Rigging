import { readFile, stat, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listPackage, extractFile } from '@electron/asar';
import { msvcRuntimeFiles } from './native-resources.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const directory = path.join(root, 'release', 'MasterRig-win32-x64');
const archive = path.join(root, 'release', `MasterRig-win32-x64.zip`);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const required = ['MasterRig.exe', 'resources/app.asar', 'locales/ru.pak', 'locales/en-US.pak',
  'LICENSE-project.txt', 'LICENSES.chromium.html', 'third_party/QtMeshEditor-LICENSE.txt', 'licenses/three-MIT.txt',
  'third_party/fflate-MIT.txt', 'third_party/earcut-ISC.txt',
  'd3dcompiler_47.dll', 'dxcompiler.dll', 'electron_wer.dll', 'ffmpeg.dll', 'vk_swiftshader.dll', 'vulkan-1.dll',
  'resources.pak', 'icudtl.dat', 'v8_context_snapshot.bin', 'snapshot_blob.bin'];
for (const name of required) {
  const file = await stat(path.join(directory, name));
  if (!file.isFile() || !file.size) throw new Error(`Отсутствует ${name}`);
}
const executable = await readFile(path.join(directory, 'MasterRig.exe'));
if (executable.toString('ascii', 0, 2) !== 'MZ') throw new Error('Нет заголовка MZ.');
const pe = executable.readUInt32LE(0x3c);
if (executable.toString('ascii', pe, pe + 4) !== 'PE\0\0' || executable.readUInt16LE(pe + 4) !== 0x8664) {
  throw new Error('EXE не является Windows PE x64.');
}
const asar = path.join(directory, 'resources', 'app.asar');
const contents = listPackage(asar).map(name => name.replaceAll('\\', '/'));
// asar's directory walker uses the host path separator, including on Windows.
const readArchived = name => extractFile(asar, path.join(...name.split('/')));
for (const name of ['/package.json', '/electron/main.cjs', '/electron/preload.cjs', '/dist/index.html']) {
  if (!contents.includes(name)) throw new Error(`В app.asar нет ${name}`);
}
const packagedJson = JSON.parse(readArchived('package.json').toString());
if (packagedJson.version !== pkg.version || packagedJson.main !== pkg.main) throw new Error('Неверная версия пакета.');
const electronSources = (await readdir(path.join(root, 'electron'))).filter(name => name.endsWith('.cjs')).map(name => `electron/${name}`);
for (const name of ['dist/index.html', ...electronSources, 'README.md', 'docs/acceptance.md', 'docs/performance.md', 'docs/build-and-package.md', 'docs/qa-computer-use.md']) {
  if (!readArchived(name).equals(await readFile(path.join(root, name)))) throw new Error(`В пакете устарел ${name}`);
}
const html = readArchived('dist/index.html').toString();
const rendererBundle = (html.match(/src="[^"]*\/(index-[^"]+\.js)"/) || [])[1];
if (!rendererBundle) throw new Error('Не найдена точка входа renderer.');
if (!readArchived(`dist/assets/${rendererBundle}`).equals(await readFile(path.join(root, 'dist', 'assets', rendererBundle)))) {
  throw new Error('В пакете устарел renderer.');
}
const nativeDirectory = path.join(directory, 'resources', 'facerig');
const native = JSON.parse(await readFile(path.join(nativeDirectory, 'manifest.json'), 'utf8'));
if (native.platform !== 'win32' || native.arch !== 'x64' || native.helper.file !== 'qtmesh-facerig.exe') {
  throw new Error('Неверная платформа нативного лицевого модуля.');
}
if (native.solver?.backend !== 'Eigen::SimplicialLDLT' || native.solver.regularization !== false || native.solver.relativeNormalTolerance !== 1e-9) {
  throw new Error('В кандидатной поставке неверный решатель исходной системы лицевого рига.');
}
if (native.nricp?.affineWarmStartCorrection !== true || native.nricp.sourceVerbatim !== false ||
    native.nricp.sameObjectiveAndSchedule !== true || native.nricp.cgIterations !== 400 || native.nricp.cgTolerance !== 1e-6) {
  throw new Error('В основной поставке отсутствует задокументированное исправление NRICP.');
}
const adaptations = JSON.parse(await readFile(path.join(root, 'native', 'facerig', 'ADAPTATIONS.json'), 'utf8'));
for (const name of ['ADAPTATIONS.json', ...adaptations.adaptations.map(item => item.patch)]) {
  if (!(await readFile(path.join(nativeDirectory, name))).equals(await readFile(path.join(root, 'native', 'facerig', name)))) {
    throw new Error(`В пакете устарела запись изменения исходного ядра: ${name}`);
  }
}
const helper = await readFile(path.join(nativeDirectory, native.helper.file));
if (helper.length !== native.helper.bytes || digest(helper) !== native.helper.sha256 ||
    !helper.equals(await readFile(path.join(root, 'native', 'facerig', 'build', native.helper.file)))) {
  throw new Error('Нативный лицевой модуль не соответствует текущей сборке.');
}
if (helper.toString('ascii', 0, 2) !== 'MZ' ||
    helper.toString('ascii', helper.readUInt32LE(0x3c), helper.readUInt32LE(0x3c) + 4) !== 'PE\0\0' ||
    helper.readUInt16LE(helper.readUInt32LE(0x3c) + 4) !== 0x8664) {
  throw new Error('Нативный лицевой модуль не является Windows PE x64.');
}
const expectedModels = ['arkit_template.bin', 'face_landmarks.onnx'];
if (native.models.length !== expectedModels.length || expectedModels.some(file => !native.models.some(model => model.file === file))) {
  throw new Error('В поставке должны присутствовать обе исходные лицевые модели.');
}
for (const model of native.models) {
  const bytes = await readFile(path.join(nativeDirectory, 'models', model.file));
  if (bytes.length !== model.bytes || digest(bytes) !== model.sha256 ||
      !bytes.equals(await readFile(path.join(root, 'models', model.file)))) {
    throw new Error(`Повреждена или подменена модель ${model.file}.`);
  }
}
for (const name of ['source-manifest.json', 'template-validation.json', 'face_landmarks.manifest.json']) {
  if (!(await readFile(path.join(nativeDirectory, 'models', name))).equals(await readFile(path.join(root, 'models', name)))) {
    throw new Error(`В пакете устарел манифест ${name}.`);
  }
}
if (!(await readFile(path.join(nativeDirectory, 'UPSTREAM.json'))).equals(await readFile(path.join(root, 'native', 'facerig', 'UPSTREAM.json')))) {
  throw new Error('В пакете устарела запись происхождения исходного ядра.');
}
const upstream = JSON.parse(await readFile(path.join(nativeDirectory, 'UPSTREAM.json'), 'utf8'));
const ort = native.onnxRuntime;
const expectedBinaries = ['onnxruntime_binding.node', 'onnxruntime.dll', ...msvcRuntimeFiles].sort();
if (ort.version !== pkg.dependencies['onnxruntime-node'] || ort.napi !== 6 || ort.executionProvider !== 'cpu' ||
    ort.cudaIncluded !== false || ort.directMLIncluded !== false ||
    JSON.stringify([...ort.binaries].sort()) !== JSON.stringify(expectedBinaries)) {
  throw new Error('В пакете неверная конфигурация ONNX Runtime CPU.');
}
const modules = path.join(nativeDirectory, 'onnx-runtime', 'node_modules');
if (JSON.stringify((await readdir(modules)).sort()) !== JSON.stringify(['onnxruntime-common', 'onnxruntime-node'])) {
  throw new Error('В пакете присутствуют лишние зависимости ONNX Runtime.');
}
for (const name of ['onnxruntime-node', 'onnxruntime-common']) {
  const metadata = JSON.parse(await readFile(path.join(modules, name, 'package.json'), 'utf8'));
  if (metadata.version !== ort.version) throw new Error(`Неверная версия ${name}.`);
}
const binariesRoot = path.join(modules, 'onnxruntime-node', 'bin', 'napi-v6');
if (JSON.stringify(await readdir(binariesRoot)) !== JSON.stringify(['win32']) ||
    JSON.stringify(await readdir(path.join(binariesRoot, 'win32'))) !== JSON.stringify(['x64'])) {
  throw new Error('В поставку попали нативные библиотеки другой платформы.');
}
const binariesDirectory = path.join(binariesRoot, 'win32', 'x64');
if (JSON.stringify((await readdir(binariesDirectory)).sort()) !== JSON.stringify(expectedBinaries)) {
  throw new Error('Неверный комплект CPU-библиотек ONNX Runtime/Visual C++.');
}
for (const name of expectedBinaries) {
  const file = await stat(path.join(binariesDirectory, name));
  if (!file.isFile() || !file.size) throw new Error(`Отсутствует ${name}.`);
}
for (const name of ['onnxruntime_binding.node', 'onnxruntime.dll']) {
  if (!(await readFile(path.join(binariesDirectory, name))).equals(await readFile(path.join(root, 'node_modules', 'onnxruntime-node', 'bin', 'napi-v6', 'win32', 'x64', name)))) {
    throw new Error(`Библиотека ${name} отличается от зафиксированной npm-зависимости.`);
  }
}
const nativeModelFiles = (await readdir(path.join(nativeDirectory, 'models'))).sort();
if (JSON.stringify(nativeModelFiles) !== JSON.stringify([...expectedModels, 'source-manifest.json', 'template-validation.json', 'face_landmarks.manifest.json'].sort())) {
  throw new Error('В папке моделей обнаружены посторонние файлы или исходные OBJ.');
}
for (const name of ['nlohmann-MIT.txt', 'QtMeshEditor-MIT.txt', 'MediaPipe-Apache-2.0.txt',
  'face-models/ICT-FaceKit-LICENSE.txt', 'onnxruntime/LICENSE', 'onnxruntime/ThirdPartyNotices.txt', 'eigen/COPYING.MPL2', 'eigen/COPYING.BSD', 'eigen/NOTICE.md']) {
  if (!(await stat(path.join(nativeDirectory, 'licenses', name))).size) throw new Error(`Не включена лицензия ${name}.`);
}
const bodyDirectory = path.join(directory, 'resources', 'bodyrig');
const nativeBody = JSON.parse(await readFile(path.join(bodyDirectory, 'manifest.json'), 'utf8'));
if (nativeBody.platform !== 'win32' || nativeBody.arch !== 'x64' || nativeBody.helper.file !== 'qtmesh-bodyrig.exe' || nativeBody.sourceCommit !== upstream.commit) {
  throw new Error('Неверная платформа или исходная версия модуля привязки тела.');
}
const bodyExecutable = await readFile(path.join(bodyDirectory, nativeBody.helper.file));
const bodyPe = bodyExecutable.readUInt32LE(0x3c);
if (bodyExecutable.toString('ascii', 0, 2) !== 'MZ' || bodyExecutable.toString('ascii', bodyPe, bodyPe + 4) !== 'PE\0\0' || bodyExecutable.readUInt16LE(bodyPe + 4) !== 0x8664 ||
    bodyExecutable.length !== nativeBody.helper.bytes || digest(bodyExecutable) !== nativeBody.helper.sha256 ||
    !bodyExecutable.equals(await readFile(path.join(root, 'native', 'bodyrig', 'build', nativeBody.helper.file)))) {
  throw new Error('Нативный модуль привязки тела не соответствует текущей сборке Windows x64.');
}
if (!(await readFile(path.join(bodyDirectory, 'UPSTREAM.json'))).equals(await readFile(path.join(root, 'native', 'bodyrig', 'UPSTREAM.json')))) {
  throw new Error('В пакете устарела запись происхождения ядра привязки тела.');
}
for (const name of ['nlohmann-MIT.txt', 'QtMeshEditor-MIT.txt']) {
  if (!(await stat(path.join(bodyDirectory, 'licenses', name))).size) throw new Error(`Не включена лицензия модуля тела ${name}.`);
}
const skinDirectory = path.join(directory, 'resources', 'skintokens');
const skinTokens = JSON.parse(await readFile(path.join(skinDirectory, 'manifest.json'), 'utf8'));
if (skinTokens.platform !== 'win32' || skinTokens.arch !== 'x64' || skinTokens.helper.file !== 'qtmesh-skintokens.exe' || skinTokens.modelWeightsBundled !== false ||
    skinTokens.onnxRuntime.version !== '1.31.1' || skinTokens.onnxRuntime.executionProvider !== 'cpu' || skinTokens.onnxRuntime.archiveSha256 !== '5869e26bb25314375f2d5ef1877e3ea06b1543d6c710e6e4a1ec2f7177ab4b2c') {
  throw new Error('Неверная конфигурация поставки SkinTokens/CPU SDK.');
}
const skinExecutable = await readFile(path.join(skinDirectory, skinTokens.helper.file));
const skinPe = skinExecutable.readUInt32LE(0x3c);
if (skinExecutable.toString('ascii', 0, 2) !== 'MZ' || skinExecutable.toString('ascii', skinPe, skinPe + 4) !== 'PE\0\0' || skinExecutable.readUInt16LE(skinPe + 4) !== 0x8664 ||
    skinExecutable.length !== skinTokens.helper.bytes || digest(skinExecutable) !== skinTokens.helper.sha256 ||
    !skinExecutable.equals(await readFile(path.join(root, 'native', 'skintokens', 'build', skinTokens.helper.file)))) {
  throw new Error('Нативный модуль SkinTokens не соответствует текущей сборке Windows x64.');
}
const skinRuntimeFiles = ['onnxruntime.dll', ...msvcRuntimeFiles].sort();
if (JSON.stringify(skinTokens.onnxRuntime.binaries.map(item => item.file).sort()) !== JSON.stringify(skinRuntimeFiles)) {
  throw new Error('Неверный комплект CPU-библиотек SkinTokens.');
}
for (const binary of skinTokens.onnxRuntime.binaries) {
  const bytes = await readFile(path.join(skinDirectory, binary.file));
  if (bytes.length !== binary.bytes || digest(bytes) !== binary.sha256) throw new Error(`Повреждена библиотека SkinTokens ${binary.file}.`);
}
if (!(await readFile(path.join(skinDirectory, 'onnxruntime.dll'))).equals(await readFile(path.join(root, '.cache', 'onnx-sdk', 'win32-x64-1.31.1', 'lib', 'onnxruntime.dll')))) {
  throw new Error('Библиотека SkinTokens отличается от проверенного официального CPU SDK.');
}
for (const [file, source] of [['UPSTREAM.json', 'native/skintokens/UPSTREAM.json'], ['manifest-pinned.json', 'models/skintokens/manifest-pinned.json']]) {
  if (!(await readFile(path.join(skinDirectory, file))).equals(await readFile(path.join(root, source)))) throw new Error(`Устарел манифест SkinTokens ${file}.`);
}
const skinFiles = (await readdir(skinDirectory)).sort();
if (JSON.stringify(skinFiles) !== JSON.stringify(['qtmesh-skintokens.exe', 'UPSTREAM.json', 'manifest-pinned.json', 'manifest.json', 'licenses', ...skinRuntimeFiles].sort())) {
  throw new Error('В основную поставку попали модели SkinTokens или посторонние файлы.');
}
for (const file of ['QtMeshEditor-MIT.txt', 'nlohmann-MIT.txt', 'onnxruntime/LICENSE', 'models/SkinTokens-LICENSE.txt', 'models/Qwen3-LICENSE.txt']) {
  if (!(await stat(path.join(skinDirectory, 'licenses', file))).size) throw new Error(`Отсутствует лицензия SkinTokens ${file}.`);
}
const zip = await readFile(archive);
const hash = createHash('sha256').update(zip).digest('hex');
if (!(await readFile(`${archive}.sha256`, 'utf8')).startsWith(hash + '  ')) throw new Error('SHA256 не совпадает.');
async function sizeOf(directory) {
  let bytes = 0;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    bytes += entry.isDirectory() ? await sizeOf(full) : (await stat(full)).size;
  }
  return bytes;
}
console.log(JSON.stringify({ architecture: 'Windows PE x64', packageVersion: pkg.version,
  rendererBundle, zipBytes: zip.length, extractedBytes: await sizeOf(directory), sha256: hash,
  native: { helper: native.helper, solver: native.solver, upstreamCommit: upstream.commit, upstreamFiles: Object.keys(upstream.files).length, models: native.models, onnxRuntime: ort },
  nativeBody,
  skinTokens,
  checks: 'PE headers, runtime DLLs, expected files, app.asar entries, package metadata, current source/docs match, original native helper and model bytes/SHA256, CPU-only ONNX Runtime and Visual C++ DLLs, provenance/licenses, ZIP SHA256',
  windowsExecution: 'not performed by this structural verification',
}, null, 2));
