import { packager } from '@electron/packager';
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareNativeResources, prepareBodyResources, prepareSkinTokensResources } from './native-resources.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const platform = process.argv[2] || 'win32';
if (!['win32', 'linux'].includes(platform)) throw new Error('Поддерживаются win32 и linux.');
const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const stage = path.join(root, '.cache', `package-${platform}`);
await rm(stage, { recursive: true, force: true });
await mkdir(stage, { recursive: true });
await stat(path.join(root, 'dist', 'index.html'));
for (const name of ['dist', 'electron', 'LICENSE', 'licenses', 'third_party', 'README.md', 'docs']) {
  try { await cp(path.join(root, name), path.join(stage, name), { recursive: true }); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
await mkdir(path.join(stage, 'licenses'), { recursive: true });
await cp(path.join(root, 'node_modules', 'three', 'LICENSE'), path.join(stage, 'licenses', 'three-MIT.txt'));
await writeFile(path.join(stage, 'package.json'), JSON.stringify({
  name: pkg.name, version: pkg.version, description: pkg.description,
  main: pkg.main, author: pkg.author, license: pkg.license,
}, null, 2));

const nativeStage = path.join(root, '.cache', `native-${platform}`, 'facerig');
await rm(nativeStage, { recursive: true, force: true });
const nativeManifest = await prepareNativeResources(root, platform, nativeStage);
const bodyStage = path.join(root, '.cache', `native-${platform}`, 'bodyrig');
await rm(bodyStage, { recursive: true, force: true });
const bodyManifest = await prepareBodyResources(root, platform, bodyStage);
const skinTokensStage = path.join(root, '.cache', `native-${platform}`, 'skintokens');
await rm(skinTokensStage, { recursive: true, force: true });
const skinTokensManifest = await prepareSkinTokensResources(root, platform, skinTokensStage);

const packaged = await packager({
  dir: stage,
  out: path.join(root, 'release'),
  name: 'MasterRig',
  executableName: 'MasterRig',
  appVersion: pkg.version,
  appCopyright: '3d-Rigging contributors; QtMeshEditor portions © 2012–2023 QtMeshEditor',
  platform,
  arch: 'x64',
  electronVersion: pkg.devDependencies.electron,
  overwrite: true,
  asar: true,
  prune: false,
  extraResource: [nativeStage, bodyStage, skinTokensStage],
  download: { cacheRoot: path.join(root, '..', '.electron-cache') },
});

const output = packaged[0];
// Electron licenses remain alongside the executable. Include the project
// notices outside app.asar so they can be read without extraction tooling.
for (const name of ['LICENSE', 'README.md', 'licenses', 'third_party']) {
  try { await cp(path.join(stage, name), path.join(output, name === 'LICENSE' ? 'LICENSE-project.txt' : name), { recursive: true }); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
// The UI is Russian. Retain the English fallback used internally by Chromium.
const localeDirectory = path.join(output, 'locales');
for (const name of await readdir(localeDirectory)) {
  if (!['ru.pak', 'en-US.pak'].includes(name)) await rm(path.join(localeDirectory, name));
}

const archiveName = `MasterRig-${platform}-x64.zip`;
const archive = path.join(root, 'release', archiveName);
await rm(archive, { force: true });
if (process.platform === 'win32') {
  const escapedArchive = archive.replaceAll("'", "''");
  const escapedOutput = output.replaceAll("'", "''");
  const result = spawnSync('powershell.exe', ['-NoProfile', '-Command', `Compress-Archive -LiteralPath '${escapedOutput}' -DestinationPath '${escapedArchive}'`], { stdio: 'inherit' });
  if (result.status !== 0) throw new Error('Не удалось создать ZIP.');
} else {
  const result = spawnSync('zip', ['-q', '-r', '-9', archive, path.basename(output)], { cwd: path.dirname(output), stdio: 'inherit' });
  if (result.status !== 0) throw new Error('Не удалось создать ZIP. Установите zip.');
}
const bytes = await readFile(archive);
const hash = createHash('sha256').update(bytes).digest('hex');
await writeFile(`${archive}.sha256`, `${hash}  ${archiveName}\n`);
console.log(JSON.stringify({ directory: output, archive, bytes: bytes.length, sha256: hash, native: nativeManifest, nativeBody: bodyManifest, skinTokens: skinTokensManifest }, null, 2));
