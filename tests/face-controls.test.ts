import test from 'node:test';
import assert from 'node:assert/strict';
import { createFaceControlRig, evaluateFaceControls, solveFaceControls, type FaceControlPoint } from '../app/rig/face-controls.ts';

function fixture(scale = 1) {
  const positions = new Float32Array(Array.from({ length: 13 }, (_, i) => [((i % 3) - 1) * scale, Math.floor(i / 3) * scale, .2 * scale]).flat());
  const landmarks = Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`point${i}`, Array.from(positions.slice(i * 3, i * 3 + 3)) as [number, number, number]]));
  const deltas: Record<string, Float32Array> = {};
  for (let k = 0; k < 51; k++) deltas[`channel${k}`] = new Float32Array(positions.length);
  deltas.channel0[1] = -.4 * scale;
  deltas.channel0[4] = -.1 * scale;
  deltas.channel1[8] = .25 * scale;
  deltas.channel2[12] = -.3 * scale;
  return { positions, landmarks, deltas, rig: createFaceControlRig(positions, null, landmarks, deltas) };
}
function near(a: number, b: number, tolerance = 1e-4) { assert.ok(Math.abs(a - b) <= tolerance, `${a} ≠ ${b}`); }

test('13 controls anchor to actual referenced ROI vertices and copy immutable rest data', () => {
  const { positions, landmarks, deltas } = fixture();
  const indices = new Uint16Array(Array.from({ length: 11 }, (_, i) => [0, i + 1, i + 2]).flat());
  const before = positions.slice(), points = structuredClone(landmarks);
  const rig = createFaceControlRig(positions, indices, landmarks, deltas);
  assert.equal(rig.controls.length, 13); assert.equal(rig.morphNames.length, 51);
  assert.deepEqual(rig.controls.map(c => c.vertexIndex), Array.from({ length: 13 }, (_, i) => i));
  assert.equal(rig.matrix[51], deltas.channel0[1]);
  const mask = new Float32Array(13).fill(1); mask[0] = 0;
  const masked = createFaceControlRig(positions, indices, landmarks, deltas, { mask });
  assert.notEqual(masked.controls[0].vertexIndex, 0);
  solveFaceControls(rig, { point0: [positions[0], positions[1] - .2, positions[2]] });
  assert.deepEqual(positions, before); assert.deepEqual(landmarks, points);
});

test('recover identifiable morph weights among all 51 channels from known control positions', () => {
  const { rig } = fixture();
  const target = evaluateFaceControls(rig, { channel0: .65, channel1: .35, channel2: .82 });
  const result = solveFaceControls(rig, target);
  assert.ok(result.converged && result.reached);
  near(result.weightsByName.channel0, .65); near(result.weightsByName.channel1, .35); near(result.weightsByName.channel2, .82);
  assert.ok(result.weights.slice(3).every(v => v === 0));
  assert.ok(result.targetError < 1e-4);
});

test('dragged target drives mesh displacement from real deltas, not relocation of a rest landmark', () => {
  const { rig, positions, deltas, landmarks } = fixture();
  const initial = [...landmarks.point0];
  const target = [positions[0], positions[1] - .22, positions[2]] as FaceControlPoint;
  const result = solveFaceControls(rig, { point0: target }, undefined, { holdWeight: 0 });
  assert.ok(result.weightsByName.channel0 > .5);
  const actualMeshY = positions[1] + Object.entries(deltas).reduce((sum, [name, delta]) => sum + delta[1] * result.weightsByName[name], 0);
  near(actualMeshY, result.positions.point0[1], 1e-7); near(actualMeshY, target[1]);
  assert.deepEqual(landmarks.point0, initial);
});

test('opposing actual deltas support both directions without channel-name heuristics', () => {
  const p = new Float32Array([0, 0, 0]);
  const rig = createFaceControlRig(p, null, { brow: [0, 0, 0] }, { arbitraryA: new Float32Array([0, 1, 0]), arbitraryB: new Float32Array([0, -1, 0]) });
  const up = solveFaceControls(rig, { brow: [0, .7, 0] });
  const down = solveFaceControls(rig, { brow: [0, -.4, 0] });
  near(up.weightsByName.arbitraryA, .7); near(up.weightsByName.arbitraryB, 0);
  near(down.weightsByName.arbitraryB, .4); near(down.weightsByName.arbitraryA, 0);
});

test('correlated identical channels reach a stable regularized minimum rather than arbitrary first-channel assignment', () => {
  const rig = createFaceControlRig(new Float32Array([0, 0, 0]), null, { mouth: [0, 0, 0] },
    { a: new Float32Array([1, 0, 0]), b: new Float32Array([1, 0, 0]) });
  const result = solveFaceControls(rig, { mouth: [.8, 0, 0] });
  assert.ok(result.converged);
  near(result.weightsByName.a, .4); near(result.weightsByName.b, .4);
});

test('bounds saturate unreachable requests, while a zero-influence point reports residual honestly', () => {
  const { rig } = fixture();
  const baseline = rig.controls[0].neutral;
  const result = solveFaceControls(rig, { point0: [baseline[0], baseline[1] - 10, baseline[2]] });
  assert.ok(result.converged && !result.reached);
  assert.ok(result.weights.every(v => Number.isFinite(v) && v >= 0 && v <= 1));
  assert.equal(result.weights[0], 1); assert.ok(result.targetError > 9);
  assert.equal(rig.controls[12].movable, false);
  const immovable = solveFaceControls(rig, { point12: [100, 100, 100] });
  assert.ok(immovable.converged && !immovable.reached); assert.ok(immovable.weights.every(v => v === 0));
});

test('drag-start prior holds unrelated expressions; empty requests and zero reset preserve the right state', () => {
  const { rig } = fixture();
  const prior = { channel0: .6, channel1: .7, channel2: .8 };
  const positions = evaluateFaceControls(rig, prior);
  const unchanged = solveFaceControls(rig, positions, prior);
  near(unchanged.weights[0], .6, 1e-7); near(unchanged.weights[1], .7, 1e-7);
  const moved = solveFaceControls(rig, { point0: [positions.point0[0], -.1, positions.point0[2]] }, prior);
  near(moved.weights[1], .7, 1e-7); near(moved.weights[2], .8, 1e-7);
  const empty = solveFaceControls(rig, {}, prior); assert.equal(empty.iterations, 0); near(empty.weights[2], .8, 1e-7);
  const neutral = evaluateFaceControls(rig, new Float32Array(51));
  for (const control of rig.controls) assert.deepEqual(neutral[control.id], control.neutral);
});

test('solution is scale-invariant between micrometre and large scene units', () => {
  for (const scale of [1e-6, 1, 1e6]) {
    const { rig } = fixture(scale);
    const result = solveFaceControls(rig, evaluateFaceControls(rig, { channel0: .3, channel1: .9, channel2: .4 }));
    near(result.weights[0], .3); near(result.weights[1], .9); near(result.weights[2], .4); assert.ok(result.reached);
  }
});

test('invalid geometry, ROI, morph data, unknown controls and nonfinite targets reject', () => {
  const { positions, landmarks, deltas, rig } = fixture();
  assert.throws(() => createFaceControlRig(positions, new Uint32Array([0, 1, 99]), landmarks, deltas), /Индекс/);
  assert.throws(() => createFaceControlRig(positions, null, landmarks, deltas, { mask: new Float32Array(13) }), /нет вершин/);
  assert.throws(() => createFaceControlRig(positions, null, landmarks, { bad: new Float32Array(2) }), /смещения/);
  assert.throws(() => solveFaceControls(rig, { missing: [0, 0, 0] }), /Неизвестная/);
  assert.throws(() => solveFaceControls(rig, { point0: [NaN, 0, 0] }), /Некорректная цель/);
  assert.throws(() => solveFaceControls(rig, {}, [1, 2]), /Число весов/);
  assert.throws(() => solveFaceControls(rig, {}, undefined, { holdWeight: -1 }), /параметры/);
});

test('dense underdetermined 13-point/51-morph fitting converges and remains bounded', () => {
  const { positions, landmarks } = fixture();
  let seed = 1931;
  const random = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 0x100000000; };
  const deltas = Object.fromEntries(Array.from({ length: 51 }, (_, k) => [`dense${k}`, Float32Array.from(positions, () => (random() - .5) * .1)]));
  const rig = createFaceControlRig(positions, null, landmarks, deltas);
  const truth = Float32Array.from({ length: 51 }, (_, i) => i % 4 === 0 ? 0 : i % 7 === 0 ? 1 : random());
  const targets = evaluateFaceControls(rig, truth);
  const result = solveFaceControls(rig, targets);
  assert.ok(result.converged, `iterations ${result.iterations}`);
  assert.ok(result.weights.every(v => Number.isFinite(v) && v >= 0 && v <= 1));
  assert.ok(result.targetError < 3e-4, `residual ${result.targetError}`);
  // Check optimality against the mathematical objective, not exact coefficients:
  // 39 measurements cannot identify every one of 51 correlated weights uniquely.
  for (let k = 0; k < 51; k++) {
    let gradient = 0, energy = 0;
    for (let c = 0; c < rig.controls.length; c++) for (let axis = 0; axis < 3; axis++) {
      const a = rig.matrix[(c * 3 + axis) * 51 + k];
      gradient += a * (result.positions[rig.controls[c].id][axis] - targets[rig.controls[c].id][axis]);
      energy += a * a;
    }
    gradient += 1e-4 * energy * result.weights[k];
    const w = result.weights[k];
    if (w < 1e-6) assert.ok(gradient / energy > -2e-6);
    else if (w > 1 - 1e-6) assert.ok(gradient / energy < 2e-6);
    else assert.ok(Math.abs(gradient / energy) < 2e-6);
  }
  const neutral = solveFaceControls(rig, evaluateFaceControls(rig, new Float32Array(51)), new Float32Array(51));
  assert.ok(neutral.weights.every(v => v === 0));
  assert.equal(neutral.targetError, 0);
});

test('Projected pointer fitting permits natural depth motion without activating a cancellation morph', () => {
  const rig=createFaceControlRig(new Float32Array([0,0,0]),null,{point:[0,0,0]},
    {movement:new Float32Array([0,-1,-1]),depthCancellation:new Float32Array([0,0,1])});
  const target={point:[0,-.5,0] as FaceControlPoint};
  const fixedDepth=solveFaceControls(rig,target);
  assert.ok(fixedDepth.weightsByName.depthCancellation>.49);
  const projected=solveFaceControls(rig,target,undefined,{targetProjection:{point:[[1,0,0],[0,1,0]]}});
  assert.ok(projected.weightsByName.movement>.49&&projected.weightsByName.movement<.5);
  assert.equal(projected.weightsByName.depthCancellation,0);
  assert.ok(projected.positions.point[2]<-.49,'The actual point is free to move in depth');
  assert.ok(projected.targetError<.01,'Residual must measure the requested screen movement');
  assert.ok(Math.hypot(...projected.weights)<Math.hypot(...fixedDepth.weights));
});

test('Uniform projected regularization prevents weak channels from saturating to cancel a strong movement',()=>{
  const rig=createFaceControlRig(new Float32Array([0,0,0]),null,{point:[0,0,0]},
    {strong:new Float32Array([0,-1,-1]),weak:new Float32Array([0,-.01,1])});
  const target={point:[0,-.5,0] as FaceControlPoint},projection={point:[[1,0,0],[0,1,0]] as const};
  const column=solveFaceControls(rig,target,undefined,{targetProjection:projection,ridgeScale:'column'});
  const uniform=solveFaceControls(rig,target,undefined,{targetProjection:projection});
  assert.ok(column.weightsByName.weak>.9);
  assert.ok(uniform.weightsByName.weak<.01);
  assert.ok(uniform.weightsByName.strong>.49&&uniform.targetError<.01);
});

test('Perspective measurement rows fit an oblique screen ray and preserve drag-start priors',()=>{
  const rig=createFaceControlRig(new Float32Array([0,0,0]),null,{point:[0,0,0]},
    {movement:new Float32Array([0,-1,-1])});
  const target={point:[.3,-.48,0] as FaceControlPoint};
  for(const factor of [1,7]) {
    const projection={point:[[factor,0,-.5*factor],[0,factor,-.2*factor]] as const};
    const result=solveFaceControls(rig,target,{movement:.2},{targetProjection:projection,regularization:1e-4});
    near(result.weightsByName.movement,.6);
    assert.ok(result.targetError<.001);
    assert.ok(result.positions.point[2]<-.59);
  }
  assert.throws(()=>solveFaceControls(rig,target,undefined,{targetProjection:{point:[[1,0,0],[2,0,0]]}}),/независимыми/);
  assert.throws(()=>solveFaceControls(rig,{},undefined,{targetProjection:{point:[[1,0,0],[0,1,0]]}}),/запрошенной/);
});
