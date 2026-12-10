// Deterministic, project-owned humanoid for CI. No uploaded user assets are used.
import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial, SphereGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

// GLTFExporter uses FileReader even when exporting geometry without images.
class Reader {
  result = null;
  onload = null;
  onloadend = null;
  readAsArrayBuffer(blob) {
    void blob.arrayBuffer().then(value => {
      this.result = value;
      this.onload?.();
      this.onloadend?.();
    });
  }
  readAsDataURL(blob) {
    void blob.arrayBuffer().then(value => {
      this.result = `data:${blob.type};base64,${Buffer.from(value).toString('base64')}`;
      this.onload?.();
      this.onloadend?.();
    });
  }
}
globalThis.FileReader = Reader;

const parts = [];
function part(geometry, x, y, z, zRotation = 0) {
  geometry.rotateZ(zRotation);
  geometry.translate(x, y, z);
  parts.push(geometry);
}
part(new SphereGeometry(0.13, 64, 48), 0, 1.67, 0);
part(new CylinderGeometry(0.055, 0.065, 0.12, 32, 16), 0, 1.49, 0);
part(new BoxGeometry(0.40, 0.44, 0.23, 32, 40, 24), 0, 1.24, 0);
part(new BoxGeometry(0.34, 0.20, 0.24, 28, 20, 20), 0, 0.94, 0);
for (const side of [-1, 1]) {
  part(new CylinderGeometry(0.065, 0.075, 0.60, 64, 52), side * 0.49, 1.40, 0, side * Math.PI / 2);
  part(new SphereGeometry(0.065, 24, 16), side * 0.83, 1.40, 0);
  part(new CylinderGeometry(0.09, 0.06, 0.80, 64, 52), side * 0.11, 0.49, 0);
  part(new BoxGeometry(0.14, 0.12, 0.25, 12, 8, 8), side * 0.11, 0.06, 0.05);
}
const geometry = mergeGeometries(parts);
if (!geometry) throw new Error('Failed to merge CI fixture geometry.');
const mesh = new Mesh(geometry, new MeshStandardMaterial({ color: 0x7db0c8, roughness: 0.7, metalness: 0.1 }));
mesh.name = 'CI_Humanoid';
const scene = new Group();
scene.name = 'CI_Synthetic_T_Pose';
scene.add(mesh);
scene.updateMatrixWorld(true);
const vertices = geometry.getAttribute('position').count;
if (vertices < 28000 || vertices > 35000) throw new Error(`Unexpected CI fixture vertex count ${vertices}.`);
const glb = await new GLTFExporter().parseAsync(scene, { binary: true, onlyVisible: true });
if (!(glb instanceof ArrayBuffer)) throw new Error('The CI fixture exporter did not return GLB bytes.');
const bytes = Buffer.from(glb);
if (bytes.toString('ascii', 0, 4) !== 'glTF') throw new Error('The generated fixture is not GLB.');
const directory = process.env.RIG_CI_FIXTURE_DIR || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'validation');
await mkdir(directory, { recursive: true });
await writeFile(path.join(directory, 'humanoid-unrigged.glb'), bytes);
const report = { generator: 'scripts/ci-smoke-fixture.mjs', projectOwned: true, userAssetsIncluded: false,
  vertices, bytes: bytes.length, boneCount: 0, externalResources: false, sha256: createHash('sha256').update(bytes).digest('hex') };
await writeFile(path.join(directory, 'ci-smoke-fixture.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
