import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AnimationMixer, Bone, BoxGeometry, Float32BufferAttribute, Group, LoopOnce, Mesh, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import { applyKey, captureKey, ensureUniqueNames, makeClip } from '../app/scene.ts';

function fixture() {
  const root = new Group();
  const hip = new Bone(); hip.name = 'Hips';
  const arm = new Bone(); arm.name = 'Arm'; arm.position.set(1, 0, 0);
  hip.add(arm); root.add(hip);
  const geometry = new BoxGeometry();
  geometry.morphAttributes.position = [new Float32BufferAttribute(new Float32Array(geometry.getAttribute('position').count * 3), 3)];
  geometry.morphTargetsRelative = true;
  const mesh = new Mesh(geometry, new MeshStandardMaterial()); mesh.name = 'Face'; mesh.updateMorphTargets();
  mesh.morphTargetDictionary = { jawOpen: 0 };
  root.add(mesh);
  return { root, hip, arm, mesh };
}

test('one clip interpolates a bone rotation, limb stretch and face morph together', () => {
  const { root, arm, mesh } = fixture();
  const first = captureKey(root, 0);
  arm.quaternion.setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2);
  arm.scale.set(1.5, 1, 1);
  mesh.morphTargetInfluences![0] = 1;
  const last = captureKey(root, 30);
  applyKey(root, first);
  const clip = makeClip(root, [last, first], 30);
  assert.equal(clip.duration, 1);
  const mixer = new AnimationMixer(root);
  const action = mixer.clipAction(clip).setLoop(LoopOnce, 1);
  action.clampWhenFinished = true; action.play();
  mixer.setTime(0.5);
  assert.ok(Math.abs(arm.quaternion.clone().normalize().angleTo(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 4))) < 1e-6);
  assert.ok(Math.abs(arm.scale.x - 1.25) < 1e-6);
  assert.ok(Math.abs(mesh.morphTargetInfluences![0] - 0.5) < 1e-6);
  mixer.stopAllAction(); applyKey(root, first);
  assert.deepEqual(arm.scale.toArray(), [1, 1, 1]);
  assert.deepEqual(arm.quaternion.toArray(), [0, 0, 0, 1]);
  assert.equal(mesh.morphTargetInfluences![0], 0);
});

test('duplicate-frame replacement and quaternion sign continuity prevent long-path interpolation', () => {
  const { root, arm } = fixture();
  const first = captureKey(root, 0);
  arm.quaternion.setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 3);
  const duplicate = captureKey(root, 30);
  arm.quaternion.set(-arm.quaternion.x, -arm.quaternion.y, -arm.quaternion.z, -arm.quaternion.w);
  const last = captureKey(root, 30);
  const clip = makeClip(root, [first, duplicate, last]);
  const track = clip.tracks.find(track => track.name === `${arm.uuid}.quaternion`)!;
  assert.equal(track.times.length, 2);
  assert.ok(track.values[7] > 0);
});

test('names used for saved keys remain stable and distinguish duplicate mesh names', () => {
  const root = new Group();
  const first = new Group(); first.name = 'Model'; root.add(first);
  const second = new Group(); second.name = 'Model'; root.add(second);
  ensureUniqueNames(root);
  const names = [first.name, second.name];
  ensureUniqueNames(root);
  assert.deepEqual([first.name, second.name], names);
  assert.notEqual(first.name, second.name);
});

test('GLB round-trip retains skin, morph names, UV and combined animation; project retains editor metadata', async () => {
  // The exporter uses the browser FileReader API even for geometry-only exports.
  class Reader {
    result: ArrayBuffer | string | null = null;
    onloadend: (() => void) | null = null;
    onload: (() => void) | null = null;
    readAsArrayBuffer(blob: Blob) { void blob.arrayBuffer().then(value => { this.result = value; this.onload?.(); this.onloadend?.(); }); }
    readAsDataURL(blob: Blob) { void blob.arrayBuffer().then(value => { this.result = `data:${blob.type};base64,${Buffer.from(value).toString('base64')}`; this.onload?.(); this.onloadend?.(); }); }
  }
  Object.assign(globalThis, { FileReader: Reader });
  const { Skeleton, SkinnedMesh, Uint16BufferAttribute } = await import('three');
  const { exportGlb, exportScene, importModel, importScene } = await import('../app/scene.ts');
  const { root, hip, arm, mesh } = fixture();
  root.remove(mesh);
  const count = mesh.geometry.getAttribute('position').count;
  mesh.geometry.setAttribute('skinIndex', new Uint16BufferAttribute(new Uint16Array(count * 4).map((_, i) => i % 4 === 0 ? 1 : 0), 4));
  mesh.geometry.setAttribute('skinWeight', new Float32BufferAttribute(new Float32Array(count * 4).map((_, i) => i % 4 === 0 ? 1 : 0), 4));
  const skinned = new SkinnedMesh(mesh.geometry, mesh.material); skinned.name = 'Face';
  skinned.morphTargetDictionary = { jawOpen: 0 };
  root.add(skinned); root.updateMatrixWorld(true);
  skinned.bind(new Skeleton([hip, arm]));
  const first = captureKey(root, 0);
  arm.rotation.z = Math.PI / 3; skinned.morphTargetInfluences![0] = 0.8;
  const second = captureKey(root, 30);
  applyKey(root, first);
  const clip = makeClip(root, [first, second]);
  const glb = await exportGlb(root, [clip]);
  const view = new DataView(glb);
  const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, view.getUint32(12, true))));
  assert.equal(meta.skins.length, 1);
  assert.ok(meta.skins[0].inverseBindMatrices >= 0);
  assert.deepEqual(meta.meshes[0].extras.targetNames, ['jawOpen']);
  assert.ok(meta.animations[0].channels.some((channel: any) => channel.target.path === 'rotation'));
  assert.ok(meta.animations[0].channels.some((channel: any) => channel.target.path === 'weights'));
  const imported = await importModel(glb, 'test.glb');
  const importedMesh = imported.getObjectByName('Face') as import('three').SkinnedMesh;
  assert.ok(importedMesh.isSkinnedMesh);
  assert.deepEqual(importedMesh.morphTargetDictionary, { jawOpen: 0 });
  assert.deepEqual(Array.from(importedMesh.geometry.getAttribute('uv').array), Array.from(skinned.geometry.getAttribute('uv').array));
  assert.equal(imported.animations.length, 1);
  const importedMixer = new AnimationMixer(imported);
  importedMixer.clipAction(imported.animations[0]).play();
  importedMixer.setTime(0.5);
  assert.ok(Math.abs(importedMesh.morphTargetInfluences![0] - 0.4) < 1e-6);
  const importedArm = imported.getObjectByName('Arm') as Bone;
  assert.ok(importedArm.quaternion.clone().normalize().angleTo(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 6)) < 1e-6);
  const project = await exportScene(root, [clip], { keys: [first, second], faceMask: new Float32Array([0, 0.5, 1]) });
  const loaded = await importScene(project);
  assert.deepEqual(loaded.editorState.faceMask, [0, 0.5, 1]);
  assert.deepEqual(loaded.editorState.keys, [first, second]);
  assert.equal(loaded.clips.length, 1);
});
