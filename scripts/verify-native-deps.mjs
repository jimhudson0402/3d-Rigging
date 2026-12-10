import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const directory = path.join(root, 'native', 'facerig', 'vendor', 'eigen');
const manifest = JSON.parse(await readFile(path.join(directory, 'UPSTREAM.json'), 'utf8'));
if (manifest.version !== '3.4.0' || manifest.commit !== '3147391d946bb4b6c68edd901f2add6ac1f31f8c' ||
    manifest.archiveSha256 !== '8586084f71f9bde545ee7fa6d00288b264a2b7ac3607b974e54d13e7162c1c72') {
  throw new Error('Неожиданная версия Eigen.');
}
for (const [file, expected] of Object.entries(manifest.files)) {
  if (path.isAbsolute(file) || file.split('/').includes('..')) throw new Error('Некорректный путь в манифесте Eigen.');
  const actual = createHash('sha256').update(await readFile(path.join(directory, file))).digest('hex');
  if (actual !== expected) throw new Error(`Изменён исходный файл Eigen: ${file}`);
}
console.log(JSON.stringify({ passed: true, dependency: 'Eigen', version: manifest.version, commit: manifest.commit,
  unmodifiedFiles: Object.keys(manifest.files).length, licenseMode: 'EIGEN_MPL2_ONLY required' }));
