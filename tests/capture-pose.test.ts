import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Euler, Quaternion, Vector3} from 'three';
import {captureHeadLocalRotation} from '../app/rig/capture-pose';

const rotation = (x: number, y: number, z: number) => new Quaternion().setFromEuler(new Euler(x, y, z));
const sameRotation = (a: Quaternion, b: Quaternion) => {
  // Compare transformed basis vectors independently of quaternion signs.
  for (const axis of [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)]) {
    assert.ok(axis.clone().applyQuaternion(a).distanceTo(axis.clone().applyQuaternion(b)) < 1e-12);
  }
};

test('capture neutral with a nonidentity imported bind pose preserves the rest rotation', () => {
  const neutral = rotation(.5, -.8, .2), rest = rotation(-.7, .3, 1.1);
  const model = rotation(.2, .9, -.4), parent = model.clone().multiply(rotation(.8, -.2, .3));
  const result = captureHeadLocalRotation({
    current: neutral.toArray(), neutral: neutral.toArray(), restLocal: rest.toArray(),
    modelWorld: model.toArray(), parentWorld: parent.toArray(),
  });
  sameRotation(new Quaternion().fromArray(result), rest);
  assert.ok(Math.abs(Math.hypot(...result) - 1) < 1e-14);
});

test('capture uses current times inverse neutral and applies its delta before bind rotation', () => {
  const neutral = rotation(.5, -.4, .9), delta = rotation(.3, .7, -.2), rest = rotation(-.6, .2, .4);
  const current = delta.clone().multiply(neutral);
  const result = captureHeadLocalRotation({current: current.toArray(), neutral: neutral.toArray(), restLocal: rest.toArray()});
  sameRotation(new Quaternion().fromArray(result), delta.clone().multiply(rest));
  // The old neutral^-1 * current and rest * delta orders fail for these axes.
  assert.ok(new Quaternion().fromArray(result).angleTo(rest.clone().multiply(neutral.clone().invert().multiply(current))) > .1);
});

test('capture maps canonical model rotation through rotated root and parent without double-transforming', () => {
  const model = rotation(.3, 1.2, -.5), parent = model.clone().multiply(rotation(.8, -.6, .2));
  const neutral = rotation(-.5, .2, .9), delta = rotation(.4, -.7, .1), rest = rotation(.1, -.6, .8);
  const input = {
    current: delta.clone().multiply(neutral).toArray(), neutral: neutral.toArray(),
    restLocal: rest.toArray(), modelWorld: model.toArray(), parentWorld: parent.toArray(),
  };
  const snapshot = structuredClone(input), local = new Quaternion().fromArray(captureHeadLocalRotation(input));
  const deltaWorld = model.clone().multiply(delta).multiply(model.clone().invert());
  const expectedWorld = deltaWorld.multiply(parent.clone().multiply(rest));
  sameRotation(parent.clone().multiply(local), expectedWorld);
  assert.deepEqual(input, snapshot, 'capture must not mutate supplied rest/pose arrays');
});

test('antipodal packets preserve the preceding local quaternion sign', () => {
  const neutral = rotation(.4, -.1, .2), rest = rotation(-.7, .5, .9);
  const first = rotation(0, 179 * Math.PI / 180, 0).multiply(neutral);
  const previous = captureHeadLocalRotation({current: first.toArray(), neutral: neutral.toArray(), restLocal: rest.toArray()});
  const next = rotation(0, 181 * Math.PI / 180, 0).multiply(neutral);
  const pose = captureHeadLocalRotation({current: next.toArray(), neutral: neutral.toArray(), restLocal: rest.toArray(), previousLocal: previous});
  const antipodal = captureHeadLocalRotation({current: next.toArray().map(x => -x), neutral: neutral.toArray(), restLocal: rest.toArray(), previousLocal: previous});
  pose.forEach((value, i) => assert.ok(Math.abs(value - antipodal[i]) < 1e-14));
  assert.ok(pose.reduce((sum, value, i) => sum + value * previous[i], 0) > .999);
  sameRotation(new Quaternion().fromArray(pose), rotation(0, 181 * Math.PI / 180, 0).multiply(rest));
});

test('capture normalizes finite input and rejects invalid orientation without scene mutation', () => {
  const current = rotation(.3, .6, -.2), rest = rotation(.9, -.1, .4);
  const result = captureHeadLocalRotation({current: current.toArray().map(x => x * 2), restLocal: rest.toArray().map(x => x * .25)});
  sameRotation(new Quaternion().fromArray(result), current.clone().multiply(rest));
  for (const invalid of [[0, 0, 0, 0], [1e-12, 0, 0, 0], [NaN, 0, 0, 1], [Infinity, 0, 0, 1], [0, 0, 1]]) {
    assert.throws(() => captureHeadLocalRotation({current: invalid, restLocal: rest.toArray()}), /Некорректный поворот/);
    assert.throws(() => captureHeadLocalRotation({current: current.toArray(), restLocal: invalid}), /Некорректный поворот/);
  }
});
