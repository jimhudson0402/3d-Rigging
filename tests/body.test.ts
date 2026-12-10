import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Bone, BufferAttribute, BufferGeometry, Skeleton, SkinnedMesh, Vector3 } from 'three';
import { createHumanoid, computeWeights, solveCCD } from '../app/rig/body.ts';

const vertices = new Float32Array([
  -1, 0, -.2, 1, 0, -.2, -1, 2, -.2, 1, 2, -.2,
  -1, 0, .2, 1, 0, .2, -1, 2, .2, 1, 2, .2,
]);
const indices = new Uint16Array([0, 1, 2, 1, 3, 2, 4, 6, 5, 5, 6, 7]);

test('Native template fitting keeps hierarchy and finite joints', () => {
  const rig = createHumanoid(vertices);
  assert.equal(rig.names.length, 19);
  assert.equal(rig.names[4], 'Head');
  assert.equal(rig.parents[0], -1);
  for (let b = 1; b < rig.parents.length; b++) assert.ok(rig.parents[b] < b);
  for (const p of rig.positions) assert.ok(p.every(Number.isFinite));
  assert.ok(rig.positions[8][0] > rig.positions[12][0]);
  assert.ok(rig.positions[4][1] > rig.positions[0][1]);
});

test('Skinning has four finite normalized influences and is repeatable', () => {
  const rig = createHumanoid(vertices);
  let done = 0;
  const skin = computeWeights(vertices, indices, rig, (d) => { done = d; });
  assert.equal(done, vertices.length / 3 * 4);
  assert.equal(skin.weights.length, vertices.length / 3 * 4);
  for (let v = 0; v < vertices.length / 3; v++) {
    const weights = [...skin.weights.slice(v * 4, v * 4 + 4)];
    assert.ok(weights.every(w => Number.isFinite(w) && w >= 0));
    assert.ok(Math.abs(weights.reduce((a, b) => a + b) - 1) < 1e-6);
    assert.ok([...skin.indices.slice(v * 4, v * 4 + 4)].every(i => i < rig.names.length));
  }
  assert.deepEqual(computeWeights(vertices, indices, rig), skin);
});

test('Cancelled skinning returns no partial result and preserves input', () => {
  const rig = createHumanoid(vertices), saved = structuredClone(rig), copy = vertices.slice();
  assert.throws(() => computeWeights(vertices, indices, rig, () => false), /отменён/);
  assert.deepEqual(vertices, copy); assert.deepEqual(rig, saved);
});

test('Invalid geometry and topology are rejected', () => {
  assert.throws(() => createHumanoid(new Float32Array([0, NaN, 0])), /недопустимое/);
  assert.throws(() => computeWeights(vertices, [0, 1, 99], createHumanoid(vertices)), /Индекс/);
});

test('CCD reaches wrist target without modifying local bone lengths', () => {
  const root = new Bone(), elbow = new Bone(), hand = new Bone();
  root.add(elbow); elbow.add(hand); elbow.position.set(1, 0, 0); hand.position.set(1, 0, 0);
  root.updateMatrixWorld(true);
  const result = solveCCD([root, elbow, hand], 2, new Vector3(1, 1, 0), { iterations: 60 });
  assert.ok(result.reached, String(result.distance));
  assert.equal(elbow.position.length(), 1); assert.equal(hand.position.length(), 1);
  root.quaternion.identity(); elbow.quaternion.identity(); hand.quaternion.identity(); root.updateMatrixWorld(true);
  assert.ok(hand.getWorldPosition(new Vector3()).distanceTo(new Vector3(2, 0, 0)) < 1e-6);
});

test('Stretch is explicit and can be reset from captured rest positions', () => {
  const root = new Bone(), elbow = new Bone(), hand = new Bone();
  root.add(elbow); elbow.add(hand); elbow.position.x = 1; hand.position.x = 1;
  const bones = [root, elbow, hand], rest = bones.map(b => b.position.clone()); root.updateMatrixWorld(true);
  const target = new Vector3(2.4, .2, 0);
  assert.equal(solveCCD(bones, 2, target).reached, false);
  const result = solveCCD(bones, 2, target, { stretch: true, iterations: 80 });
  assert.ok(result.distance < .02, String(result.distance));
  bones.forEach((b, i) => { b.position.copy(rest[i]); b.quaternion.identity(); }); root.updateMatrixWorld(true);
  assert.ok(hand.getWorldPosition(new Vector3()).distanceTo(new Vector3(2, 0, 0)) < 1e-6);
});


test('UV seam duplicates remain coincident when differently adjacent triangles bend', () => {
  // Vertex 0 and 3 share a position, but each side of the UV seam has its own
  // triangle and neighbours. Laplacian smoothing alone favours different bones.
  const positions = new Float32Array([0,0,0, -1,0,0, -1,.1,0, 0,0,0, 1,0,0, 1,.1,0]);
  const triangles = [0,1,2, 3,4,5];
  const skin = computeWeights(positions, triangles, {
    names: ['Left', 'Right'], parents: [-1, -1], positions: [[-1,0,0], [1,0,0]],
  });
  const geometry = new BufferGeometry();geometry.setAttribute('position',new BufferAttribute(positions,3));geometry.setIndex(triangles);
  geometry.setAttribute('skinIndex',new BufferAttribute(skin.indices,4));geometry.setAttribute('skinWeight',new BufferAttribute(skin.weights,4));
  const mesh = new SkinnedMesh(geometry), left = new Bone(), right = new Bone();
  left.position.x = -1;right.position.x = 1;mesh.add(left,right);mesh.updateMatrixWorld(true);mesh.bind(new Skeleton([left,right]));
  left.rotation.z = Math.PI / 2;mesh.updateMatrixWorld(true);mesh.skeleton.update();
  const a = mesh.getVertexPosition(0,new Vector3()), b = mesh.getVertexPosition(3,new Vector3());
  assert.ok(a.distanceTo(b) < 1e-7, `UV seam opened by ${a.distanceTo(b)}`);
  assert.ok(a.distanceTo(new Vector3()) > .1, 'The regression must exercise an actually deformed seam');
  assert.ok(a.distanceTo(new Vector3(-.5,.5,0)) < 1e-6);
});


test('Repeated IK pointer updates cap stretch against edited rest and retract it', () => {
  const root = new Bone(), elbow = new Bone(), hand = new Bone();
  root.add(elbow);elbow.add(hand);elbow.position.x = 1.2;hand.position.x = .8;
  const bones = [root,elbow,hand], restLengths = bones.map(b => b.position.length());root.updateMatrixWorld(true);
  for(let update=0;update<20;update++)solveCCD(bones,2,new Vector3(4,.2,0),{stretch:true,maxStretch:1.5,restLengths});
  assert.ok(Math.abs(elbow.position.length()/restLengths[1]-1.5)<1e-6);
  assert.ok(Math.abs(hand.position.length()/restLengths[2]-1.5)<1e-6);
  solveCCD(bones,2,new Vector3(2.1,.2,0),{stretch:true,maxStretch:1.5,restLengths});
  assert.ok(elbow.position.length()/restLengths[1]<1.1,'Dragging the stretched hand inward should reduce extension');
  assert.ok(hand.position.length()>=restLengths[2],'The stretch operation should not shorten below rest');
});
