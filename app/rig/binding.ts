import { BufferAttribute, Mesh, Object3D, Skeleton, SkinnedMesh } from 'three';
import type { SkinData } from './body';

/** Commit a computed bind atomically after validation. Each mesh receives its own
 * geometry because instances sharing source geometry can require different weights.
 * Object transforms, child nodes, materials and morphs survive Mesh replacement.
 */
export function bindMeshSet(root: Object3D, meshes: Mesh[], skeleton: Skeleton, skin: SkinData): Map<Mesh, SkinnedMesh> {
  const count = meshes.reduce((sum, mesh) => sum + mesh.geometry.attributes.position.count, 0);
  if (skin.indices.length !== count * 4 || skin.weights.length !== count * 4)
    throw new Error('Результат привязки не соответствует числу вершин.');
  for (let i = 0; i < skin.indices.length; i++) {
    if (skin.indices[i] >= skeleton.bones.length || !Number.isFinite(skin.weights[i]) || skin.weights[i] < 0)
      throw new Error('Расчёт привязки вернул некорректное влияние кости.');
  }
  if (meshes.some(mesh => !mesh.parent)) throw new Error('Часть модели больше не находится в сцене.');
  const replacements = new Map<Mesh, SkinnedMesh>();
  let offset = 0;
  for (const mesh of meshes) {
    const n = mesh.geometry.attributes.position.count;
    // Clone BEFORE assigning attributes, including for previously skinned meshes.
    const geometry = mesh.geometry.clone();
    geometry.setAttribute('skinIndex', new BufferAttribute(skin.indices.slice(offset * 4, (offset + n) * 4), 4));
    geometry.setAttribute('skinWeight', new BufferAttribute(skin.weights.slice(offset * 4, (offset + n) * 4), 4));
    offset += n;
    let sk: SkinnedMesh;
    if (mesh instanceof SkinnedMesh) { sk = mesh; sk.geometry = geometry; }
    else {
      sk = new SkinnedMesh(geometry, mesh.material);
      sk.name = mesh.name;
      sk.position.copy(mesh.position); sk.quaternion.copy(mesh.quaternion); sk.scale.copy(mesh.scale);
      sk.matrix.copy(mesh.matrix); sk.matrixAutoUpdate = mesh.matrixAutoUpdate;
      sk.visible = mesh.visible; sk.renderOrder = mesh.renderOrder;
      sk.castShadow = mesh.castShadow; sk.receiveShadow = mesh.receiveShadow;
      sk.layers.mask = mesh.layers.mask; sk.userData = { ...mesh.userData };
      sk.animations = mesh.animations;
      sk.morphTargetDictionary = mesh.morphTargetDictionary ? { ...mesh.morphTargetDictionary } : undefined;
      sk.morphTargetInfluences = mesh.morphTargetInfluences?.slice();
      const parent = mesh.parent!;
      parent.add(sk);
      // add() preserves the children's local transforms, and the replacement has
      // exactly the old parent's transform. attach() would decompose/skew matrices.
      for (const child of [...mesh.children]) sk.add(child);
      mesh.removeFromParent();
    }
    sk.frustumCulled = false;
    replacements.set(mesh, sk);
  }
  root.updateMatrixWorld(true);
  skeleton.calculateInverses();
  for (const sk of replacements.values()) {
    // A rebind defines a new bind pose at the current object transform. An old
    // imported bindMatrix is not necessarily equal to this transform.
    sk.bindMode = 'attached';
    sk.bind(skeleton, sk.matrixWorld);
  }
  skeleton.update();
  for (const sk of replacements.values()) { sk.computeBoundingBox(); sk.computeBoundingSphere(); }
  return replacements;
}
