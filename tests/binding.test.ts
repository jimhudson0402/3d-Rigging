import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Bone, BufferAttribute, BufferGeometry, Group, Mesh, MeshBasicMaterial, Skeleton, SkinnedMesh, Vector3 } from 'three';
import { bindMeshSet } from '../app/rig/binding.ts';

function triangle() {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3));
  geometry.setIndex([0, 1, 2]);
  const morph = new BufferAttribute(new Float32Array([0, .2, 0, 0, .1, 0, 0, 0, 0]), 3); morph.name = 'jawOpen';
  geometry.morphAttributes.position = [morph]; geometry.morphTargetsRelative = true;
  return geometry;
}
function skin(count: number, bone = 0) {
  const indices = new Uint16Array(count * 4), weights = new Float32Array(count * 4);
  for (let v = 0; v < count; v++) { indices[v * 4] = bone; weights[v * 4] = 1; }
  return { indices, weights };
}
function vertex(mesh: Mesh, index = 0) { return mesh.getVertexPosition(index, new Vector3()).applyMatrix4(mesh.matrixWorld); }
function near(a: Vector3, b: Vector3) { assert.ok(a.distanceTo(b) < 1e-6, `${a.toArray()} != ${b.toArray()}`); }

test('Binding retains nested mesh hierarchy, transforms and face morphs', () => {
  const root = new Group(); root.position.set(3, 1, -2); root.rotation.y = .3;
  const parent = new Mesh(triangle(), new MeshBasicMaterial()); parent.position.set(2, 0, 1); parent.rotation.z = .4; parent.scale.set(2, 1, .5);
  const child = new Mesh(triangle(), new MeshBasicMaterial()); child.position.set(.5, 1, 0);
  parent.add(child); root.add(parent);
  const bone = new Bone(); root.add(bone); root.updateMatrixWorld(true);
  parent.morphTargetInfluences![0] = .7;
  const before = [vertex(parent), vertex(child)];
  const result = bindMeshSet(root, [parent, child], new Skeleton([bone]), skin(6));
  const a = result.get(parent)!, b = result.get(child)!;
  assert.equal(b.parent, a); assert.equal(a.parent, root);
  assert.equal(a.morphTargetDictionary?.jawOpen, 0); assert.equal(a.morphTargetInfluences?.[0], .7);
  near(vertex(a), before[0]); near(vertex(b), before[1]);
  assert.equal(parent.parent, null); assert.equal(child.parent, null);
});

test('Geometry instances receive separate skin attributes and source is retained', () => {
  const root = new Group(), geometry = triangle();
  const a = new Mesh(geometry), b = new Mesh(geometry); b.position.x = 5; root.add(a, b);
  const one = new Bone(), two = new Bone(); two.position.x = 5; root.add(one, two); root.updateMatrixWorld(true);
  const data = skin(6); data.indices[12] = data.indices[16] = data.indices[20] = 1;
  const result = bindMeshSet(root, [a, b], new Skeleton([one, two]), data);
  const sa = result.get(a)!, sb = result.get(b)!;
  assert.notEqual(sa.geometry, sb.geometry); assert.equal(geometry.getAttribute('skinIndex'), undefined);
  assert.equal(sa.geometry.getAttribute('skinIndex').getX(0), 0);
  assert.equal(sb.geometry.getAttribute('skinIndex').getX(0), 1);
  one.position.y = 1; root.updateMatrixWorld(true); sa.skeleton.update();
  near(vertex(sa), new Vector3(0, 1, 0)); near(vertex(sb), new Vector3(5, 0, 0));
});

test('Rebind after joint rest edit retains geometry, then reset returns new bind', () => {
  const root = new Group(), mesh = new Mesh(triangle()), bone = new Bone(); root.add(mesh, bone);
  mesh.position.set(2, 3, 0); root.updateMatrixWorld(true);
  const sk = bindMeshSet(root, [mesh], new Skeleton([bone]), skin(3)).get(mesh)!;
  const expected = vertex(sk);
  bone.position.set(.6, 1, .2); root.updateMatrixWorld(true);
  bindMeshSet(root, [sk], sk.skeleton, skin(3));
  near(vertex(sk), expected);
  const restP = bone.position.clone(), restQ = bone.quaternion.clone();
  bone.rotation.z = .5; root.updateMatrixWorld(true); sk.skeleton.update();
  assert.ok(vertex(sk).distanceTo(expected) > .1);
  bone.position.copy(restP); bone.quaternion.copy(restQ); root.updateMatrixWorld(true); sk.skeleton.update();
  near(vertex(sk), expected);
});

test('Rebind handles imported historical bindMatrix and retains child bones', () => {
  const root = new Group(), mesh = new Mesh(triangle()), bone = new Bone(); mesh.add(bone); root.add(mesh); root.updateMatrixWorld(true);
  const sk = bindMeshSet(root, [mesh], new Skeleton([bone]), skin(3)).get(mesh)!;
  assert.equal(bone.parent, sk);
  sk.position.x = 4; root.updateMatrixWorld(true);
  bindMeshSet(root, [sk], sk.skeleton, skin(3));
  near(vertex(sk, 1), new Vector3(5, 0, 0));
});

test('Face-before-body and body-before-face both combine morph and bone motion', () => {
  for (const faceFirst of [true, false]) {
    const root = new Group(), geometry = triangle(), bone = new Bone();
    const morph = geometry.morphAttributes.position[0];
    if (!faceFirst) geometry.morphAttributes.position = [];
    const mesh = new Mesh(geometry); root.add(mesh, bone); root.updateMatrixWorld(true);
    const sk = bindMeshSet(root, [mesh], new Skeleton([bone]), skin(3)).get(mesh)!;
    if (!faceFirst) { sk.geometry.morphAttributes.position = [morph]; sk.updateMorphTargets(); }
    sk.morphTargetInfluences![0] = .5;
    bone.position.x = 2; root.updateMatrixWorld(true); sk.skeleton.update();
    near(vertex(sk), new Vector3(2, .1, 0));
    assert.equal(sk.morphTargetDictionary?.jawOpen, 0);
  }
});
