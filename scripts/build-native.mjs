import { spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { readFile, mkdir, rename } from 'node:fs/promises';
import { stageSkinTokensRuntime } from './native-resources.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = process.argv.slice(2).find(argument => !argument.startsWith('--')) || process.platform;
const reference = process.argv.includes('--reference');
const direct = !reference;
const faceOnly = reference || process.argv.includes('--direct');
if (!['win32', 'linux'].includes(target)) throw new Error('Нативная сборка поддерживает Windows x64 и Linux x64.');
if (target !== process.platform || process.arch !== 'x64') throw new Error(`Соберите нативный модуль на ${target} x64 или используйте соответствующий CI runner.`);
function run(command, args, extraEnvironment = {}) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...extraEnvironment } });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
if (direct) run(process.execPath, ['scripts/verify-native-deps.mjs']);
if (target === 'win32') {
  const cmake = process.env.CMAKE_COMMAND || 'cmake';
  run(cmake, ['-S', 'native/facerig', '-B', 'native/facerig/build', '-G', 'Visual Studio 17 2022', '-A', 'x64', `-DFACERIG_DIRECT_SOLVER=${direct ? 'ON' : 'OFF'}`]);
  run(cmake, ['--build', 'native/facerig/build', '--config', 'Release', '--parallel', String(Math.min(4, os.availableParallelism()))]);
  if (!faceOnly) {
    run(cmake, ['-S', 'native/bodyrig', '-B', 'native/bodyrig/build', '-G', 'Visual Studio 17 2022', '-A', 'x64']);
    run(cmake, ['--build', 'native/bodyrig/build', '--config', 'Release', '--parallel', String(Math.min(4, os.availableParallelism()))]);
  }
} else {
  run('bash', ['native/facerig/build.sh'], { FACERIG_DIRECT_SOLVER: direct ? '1' : '0' });
  if (!faceOnly) {
    run('bash', ['native/facerig/build.sh'], { FACERIG_DIRECT_SOLVER: '0' });
    run('bash', ['native/bodyrig/build.sh']);
  }
}
if (!faceOnly) {
  run(process.env.RIG_PYTHON_COMMAND || (target === 'win32' ? 'python' : 'python3'), ['scripts/fetch-onnx-sdk.py', '--platform', target]);
  const sdk = JSON.parse(await readFile(path.join(root, '.cache', 'onnx-sdk', `${target}-x64-1.31.1`, 'manifest.json'), 'utf8'));
  if (target === 'win32') {
    const cmake = process.env.CMAKE_COMMAND || 'cmake';
    run(cmake, ['-S', 'native/skintokens', '-B', 'native/skintokens/build', '-G', 'Visual Studio 17 2022', '-A', 'x64',
      `-DONNXRUNTIME_INCLUDE_DIR=${sdk.includeDirectory}`, `-DONNXRUNTIME_LIBRARY=${sdk.library}`]);
    run(cmake, ['--build', 'native/skintokens/build', '--config', 'Release', '--parallel', String(Math.min(4, os.availableParallelism()))]);
  } else {
    await mkdir(path.join(root, 'native/skintokens/build'), { recursive: true });
    const temporary = `native/skintokens/build/qtmesh-skintokens.new-${process.pid}`;
    run(process.env.CXX || 'g++', ['-std=c++17', '-O2', '-Wall', '-Wextra', '-Inative/skintokens/adapter', '-Inative/facerig/vendor',
      `-I${sdk.includeDirectory}`, 'native/skintokens/main.cpp', 'native/skintokens/adapter/SkinTokensPredictor.cpp', sdk.library,
      '-pthread', '-Wl,-rpath,$ORIGIN', '-o', temporary]);
    await rename(path.join(root, temporary), path.join(root, 'native/skintokens/build/qtmesh-skintokens'));
  }
  await stageSkinTokensRuntime(root, target, path.join(root, 'native', 'skintokens', 'build'));
}
