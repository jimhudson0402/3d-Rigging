import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Bone, Vector3 } from 'three';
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
