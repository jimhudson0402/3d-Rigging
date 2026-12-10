import { readFile, stat, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listPackage, extractFile } from '@electron/asar';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const directory = path.join(root, 'release', 'MasterRig-win32-x64');
const archive = path.join(root, 'release', `MasterRig-win32-x64.zip`);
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
for (const name of ['dist/index.html', 'electron/main.cjs', 'electron/preload.cjs', 'README.md', 'docs/acceptance.md', 'docs/performance.md']) {
  if (!readArchived(name).equals(await readFile(path.join(root, name)))) throw new Error(`В пакете устарел ${name}`);
}
const html = readArchived('dist/index.html').toString();
const rendererBundle = (html.match(/src="[^"]*\/(index-[^"]+\.js)"/) || [])[1];
if (!rendererBundle) throw new Error('Не найдена точка входа renderer.');
if (!readArchived(`dist/assets/${rendererBundle}`).equals(await readFile(path.join(root, 'dist', 'assets', rendererBundle)))) {
  throw new Error('В пакете устарел renderer.');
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
  checks: 'PE header, runtime DLLs, expected files, app.asar entries, package metadata, current source/docs match, ZIP SHA256',
  windowsExecution: 'not performed by this structural verification',
}, null, 2));
