import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildSurfaceRegionMap, connectedSurfaceVertices, surfaceVerticesAtFace} from '../app/rig/mask-regions';

test('skin and two separate eyeballs select only their own connected triangle surfaces', () => {
  // Three simple closed tetrahedra represent skin and embedded separate globes.
  const positions: number[] = [], indices: number[] = [];
  for (const [x, scale] of [[0, 3], [-.8, .2], [.8, .2]]) {
    const base = positions.length / 3;
    positions.push(x, 0, 0, x + scale, 0, 0, x, scale, 0, x, 0, scale);
    indices.push(base, base+1, base+2, base, base+3, base+1, base, base+2, base+3, base+1, base+3, base+2);
  }
  const map = buildSurfaceRegionMap(positions, indices);
  assert.equal(map.componentCount, 3); assert.equal(map.triangleCount, 12);
  assert.deepEqual(Array.from(surfaceVerticesAtFace(map, 0)), [0, 1, 2, 3]);
  assert.deepEqual(Array.from(surfaceVerticesAtFace(map, 4)), [4, 5, 6, 7]);
  assert.deepEqual(Array.from(surfaceVerticesAtFace(map, 8)), [8, 9, 10, 11]);
  const mask = new Float32Array(12).fill(1);
  for (const vertex of surfaceVerticesAtFace(map, 4)) mask[vertex] = 0;
  assert.deepEqual(Array.from(mask), [1,1,1,1,0,0,0,0,1,1,1,1]);
});

test('UV and normal seam copies join surfaces while preserving all exact source vertex IDs', () => {
  const positions = new Float32Array([0,0,0,1,0,0,0,1,0, 1,0,0,1,1,0,0,1,0, 1,0,0]);
  const indices = new Uint32Array([0,1,2,3,4,5]);
  const before = positions.slice(), map = buildSurfaceRegionMap(positions, indices);
  assert.equal(map.componentCount, 1); assert.equal(map.weldCount, 4); assert.equal(map.weldedVertexCount, 3);
  assert.deepEqual(Array.from(map.weldRepresentative), [0,1,2,1,4,2,1]);
  // Even the unused coincident source copy must receive the same painted mask.
  assert.deepEqual(Array.from(surfaceVerticesAtFace(map, 1)), [0,1,2,3,4,5,6]);
  assert.deepEqual(positions, before); assert.deepEqual(Array.from(indices), [0,1,2,3,4,5]);
});

test('quantized near-coincident touching vertices connect but adjacent bins remain separate', () => {
  const epsilon = Math.sqrt(3) * 1e-5;
  const positions = [0,0,0, 1,0,0, 0,1,1,
    epsilon*.4,0,0, .3,.1,.2, .4,.2,.3,
    epsilon*.6,0,0, .6,.1,.2, .7,.2,.3];
  const map = buildSurfaceRegionMap(positions, [0,1,2,3,4,5,6,7,8]);
  assert.ok(Math.abs(map.tolerance - epsilon) < 1e-15);
  assert.deepEqual(Array.from(surfaceVerticesAtFace(map, 0)), [0,1,2,3,4,5]);
  assert.deepEqual(Array.from(surfaceVerticesAtFace(map, 2)), [6,7,8]);
  assert.equal(map.weldRepresentative[3], 0); assert.equal(map.weldRepresentative[6], 6);
});

test('negative half-bin quantization follows C++ round-away-from-zero and tiny meshes use the original floor', () => {
  // All coordinates fit below the 1e-9 epsilon floor, making halfway exact.
  const positions = [-.5e-9,0,0, -1e-9,0,0, -1e-9,1e-10,0,
    .5e-9,0,0, 1e-9,0,0, 1e-9,1e-10,0];
  const map = buildSurfaceRegionMap(positions, null);
  assert.equal(map.tolerance, 1e-9); assert.equal(map.componentCount, 2);
  assert.deepEqual(Array.from(map.weldRepresentative), [0,0,0,3,3,3]);
  assert.deepEqual(Array.from(connectedSurfaceVertices(positions, null, 1)), [3,4,5]);
});

test('shared vertex connects triangles independent of winding or visibility', () => {
  const p = [0,0,0,1,0,0,0,1,0, 0,0,-1,1,1,-1];
  const map = buildSurfaceRegionMap(p, [0,1,2,4,3,0]);
  assert.deepEqual(Array.from(surfaceVerticesAtFace(map, 1)), [0,1,2,3,4]);
  assert.equal(map.weldCount, 5);
});

test('invalid geometry, triangle indices and raycast face indices fail explicitly', () => {
  const p = [0,0,0,1,0,0,0,1,0];
  for (const indices of [[0,1], [], [0,1,3], [0,1,-1], [0,1,.5], [0,1,NaN]]) {
    assert.throws(() => buildSurfaceRegionMap(p, indices), /треугольник|Индекс/);
  }
  assert.throws(() => buildSurfaceRegionMap([0,0,0], null), /вершины/);
  assert.throws(() => buildSurfaceRegionMap([...p,1,1,1], null), /треугольник/);
  assert.throws(() => buildSurfaceRegionMap([NaN,...p.slice(1)], [0,1,2]), /координаты/);
  const map = buildSurfaceRegionMap(p, [0,1,2]);
  for (const face of [-1,1,.5,NaN,Infinity]) assert.throws(() => surfaceVerticesAtFace(map, face), /треугольник/);
});
