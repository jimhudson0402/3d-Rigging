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

const faceDirectory = path.join(root, 'native', 'facerig');
const adaptations = JSON.parse(await readFile(path.join(faceDirectory, 'ADAPTATIONS.json'), 'utf8'));
if (adaptations.upstreamCommit !== 'c27032eb4378b50ea73c05b290a6b3ef34dab2ac' ||
    !adaptations.adaptations.some(item => item.id === 'nricp-affine-warm-start')) {
  throw new Error('Отсутствует запись исправления начального состояния NRICP.');
}
for (const item of adaptations.adaptations) {
  for (const [file, expected] of [[item.source, item.sourceSha256], [item.adaptedSource, item.adaptedSha256]]) {
    if (path.isAbsolute(file) || file.split('/').includes('..')) throw new Error('Некорректный путь адаптации.');
    const actual = createHash('sha256').update(await readFile(path.join(faceDirectory, file))).digest('hex');
    if (actual !== expected) throw new Error(`Изменён задокументированный исходник адаптации: ${file}`);
  }
  if (path.isAbsolute(item.patch) || item.patch.split('/').includes('..') ||
      !(await readFile(path.join(faceDirectory, item.patch), 'utf8')).startsWith(`--- ${item.source}\n+++ ${item.adaptedSource}\n`)) {
    throw new Error(`Отсутствует явный патч адаптации ${item.id}.`);
  }
}
console.log(JSON.stringify({ passed: true, adaptations: adaptations.adaptations.map(item => item.id),
  sourceCommit: adaptations.upstreamCommit, originalReferencePreserved: true }));
