/**
 * Native humanoid proportions / AABB + slab fitting, inverse-distance skinning
 * and Laplacian post-pass adapted from QtMeshEditor 3.77.0:
 * src/AutoRig.cpp, src/SkinWeights.cpp, src/SkinWeightsPost.cpp.
 * Copyright (c) 2012-2023 QtMeshEditor. MIT, see third_party/QtMeshEditor-LICENSE.txt.
 * This is the deterministic heuristic backend, NOT Pinocchio or neural rigging.
 */
import { Bone, Quaternion, Vector3 } from 'three';

export interface JointData { names: string[]; parents: number[]; positions: number[][] }
export interface SkinData { indices: Uint16Array; weights: Float32Array }
export type Progress = (done: number, total: number) => void | boolean;
type TemplateJoint = [string, number, number, number, number, boolean];
const HUMANOID: TemplateJoint[] = [
  ['Hips', -1, .50, .52, .50, true], ['Spine', 0, .50, .62, .50, true],
  ['Chest', 1, .50, .72, .50, true], ['Neck', 2, .50, .84, .50, true],
  ['Head', 3, .50, .92, .50, true], ['LeftShoulder', 2, .60, .78, .50, true],
  ['LeftArm', 5, .70, .78, .50, false], ['LeftForeArm', 6, .82, .78, .50, false],
  ['LeftHand', 7, .93, .78, .50, false], ['RightShoulder', 2, .40, .78, .50, true],
  ['RightArm', 9, .30, .78, .50, false], ['RightForeArm', 10, .18, .78, .50, false],
  ['RightHand', 11, .07, .78, .50, false], ['LeftUpLeg', 0, .58, .50, .50, true],
  ['LeftLeg', 13, .58, .27, .50, false], ['LeftFoot', 14, .58, .04, .55, false],
  ['RightUpLeg', 0, .42, .50, .50, true], ['RightLeg', 16, .42, .27, .50, false],
  ['RightFoot', 17, .42, .04, .55, false],
];

function bounds(p: Float32Array) {
  if (!p.length || p.length % 3) throw new Error('В модели нет корректных координат вершин.');
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i++) {
    if (!Number.isFinite(p[i])) throw new Error('Координаты модели содержат недопустимое число.');
    const a = i % 3; min[a] = Math.min(min[a], p[i]); max[a] = Math.max(max[a], p[i]);
  }
  return { min, max, extent: max.map((v, a) => Math.max(1e-9, v - min[a])) };
}

/** Detect a clear toe/ankle depth offset using occupied cells, not tessellation. */
function facingFromFeet(p: Float32Array, min: number[], extent: number[]): number {
  const height = extent[1];
  function band(lo: number, hi: number) {
    const used = new Set<number>(), lowest = [Infinity, Infinity], highest = [-Infinity, -Infinity];
    let sum = 0;
    for (let i = 0; i < p.length; i += 3) {
      if (p[i + 1] < lo || p[i + 1] > hi) continue;
      const x = Math.max(0, Math.min(95, Math.floor((p[i] - min[0]) / extent[0] * 95)));
      const z = Math.max(0, Math.min(95, Math.floor((p[i + 2] - min[2]) / extent[2] * 95)));
      const key = x * 96 + z;
      if (used.has(key)) continue;
      used.add(key);
      const depth = min[2] + (z + .5) / 96 * extent[2], side = x < 48 ? 0 : 1;
      sum += depth; lowest[side] = Math.min(lowest[side], depth); highest[side] = Math.max(highest[side], depth);
    }
    return { mean: used.size ? sum / used.size : NaN, extent: Math.max(0, ...highest.map((v, i) => v - lowest[i])) };
  }
  const toes = band(min[1], min[1] + .03 * height);
  const ankles = band(min[1] + .07 * height, min[1] + .13 * height);
  const delta = toes.mean - ankles.mean;
  return !Number.isFinite(delta) || toes.extent > .35 * height || Math.abs(delta) < .01 * height ? 0 : Math.sign(delta);
}

/** Input positions must share one mesh-local coordinate frame, Y up. */
export function createHumanoid(positions: Float32Array): JointData {
  const { min, extent } = bounds(positions);
  if (extent[1] <= 1e-9) throw new Error('Для авторига тела нужна объёмная вертикальная модель.');
  const flip = facingFromFeet(positions, min, extent) < 0;
  const placed = HUMANOID.map(j => [j[2], j[3], j[4]].map((v, a) => min[a] + (flip && a !== 1 ? 1 - v : v) * extent[a]));
  for (let j = 0; j < placed.length; j++) {
    if (!HUMANOID[j][5]) continue;
    let x = 0, z = 0, count = 0;
    for (let i = 0; i < positions.length; i += 3) {
      if (Math.abs(positions[i + 1] - placed[j][1]) > .06 * extent[1]) continue;
      x += positions[i]; z += positions[i + 2]; count++;
    }
    if (count) { placed[j][0] = .75 * x / count + .25 * placed[j][0]; placed[j][2] = .75 * z / count + .25 * placed[j][2]; }
  }
  return { names: HUMANOID.map(j => j[0]), parents: HUMANOID.map(j => j[1]), positions: placed };
}

function distanceSq(p: Float32Array, offset: number, head: number[], tail: number[]) {
  const dx = tail[0] - head[0], dy = tail[1] - head[1], dz = tail[2] - head[2];
  const qx = p[offset] - head[0], qy = p[offset + 1] - head[1], qz = p[offset + 2] - head[2];
  const length = dx * dx + dy * dy + dz * dz;
  const t = length > 1e-20 ? Math.max(0, Math.min(1, (qx * dx + qy * dy + qz * dz) / length)) : 0;
  return (qx - t * dx) ** 2 + (qy - t * dy) ** 2 + (qz - t * dz) ** 2;
}

/** QtMeshEditor SkinWeightsPost::unifyCoLocated: quantized seam clusters,
 * averaged top-eight rows before the final four-influence prune. The native
 * epsilon is 1e-5 of the mesh diagonal (minimum 1e-9); llround rounds ties
 * away from zero, unlike JavaScript Math.round for negative coordinates.
 * This bind replaces weights, so there are no locked painted rows here.
 */
function unifyCoLocated(rows: Map<number, number>[], positions: Float32Array, extent: number[]) {
  const epsilon = Math.max(1e-9, 1e-5 * Math.hypot(...extent));
  const clusters = new Map<string, number[]>();
  const collapse = (row: Map<number, number>) => {
    const kept = [...row].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 8);
    const sum = kept.reduce((s, entry) => s + entry[1], 0);
    return new Map(kept.map(([bone, weight]) => [bone, sum > 0 ? weight / sum : 0]));
  };
  const round = (value: number) => Math.sign(value) * Math.floor(Math.abs(value) + .5);
  for (let v = 0; v < rows.length; v++) {
    // Native laplacianSmooth collapses its temporary sparse rows to eight.
    rows[v] = collapse(rows[v]);
    const key = [0, 1, 2].map(a => round(positions[v * 3 + a] / epsilon)).join(',');
    const members = clusters.get(key);
    if (members) members.push(v); else clusters.set(key, [v]);
  }
  for (const members of clusters.values()) {
    if (members.length < 2) continue;
    const average = new Map<number, number>();
    for (const v of members) for (const [bone, weight] of rows[v])
      average.set(bone, (average.get(bone) ?? 0) + weight / members.length);
    const unified = collapse(average);
    for (const v of members) rows[v] = unified;
  }
}

/** Offline inverse-distance bind + three adjacency smoothing passes.
 * This fallback can bleed between nearby disconnected limbs. It is not a
 * geodesic voxel implementation. Call in a worker for a responsive UI.
 */
export function computeWeights(positions: Float32Array, triangles: ArrayLike<number> | null,
  joints: JointData, progress?: Progress): SkinData {
  const { extent } = bounds(positions), n = positions.length / 3, nb = joints.positions.length;
  if (!nb || nb > 65535 || joints.parents.length !== nb || joints.names.length !== nb)
    throw new Error('Скелет не содержит корректного набора костей.');
  for (let b = 0; b < nb; b++) {
    if (joints.positions[b].length !== 3 || !joints.positions[b].every(Number.isFinite) ||
      !Number.isInteger(joints.parents[b]) || joints.parents[b] < -1 || joints.parents[b] >= nb || joints.parents[b] === b)
      throw new Error('Скелет содержит некорректный сустав.');
  }
  const total = n * 4;
  function report(done: number) { if (progress?.(done, total) === false) throw new Error('Расчёт весов отменён.'); }
  report(0);
  const children: number[][] = Array.from({ length: nb }, () => []);
  joints.parents.forEach((p, b) => { if (p >= 0) children[p].push(b); });
  const tails = joints.positions.map((p, b) => children[b].length ?
    [0, 1, 2].map(a => children[b].reduce((sum, c) => sum + joints.positions[c][a], 0) / children[b].length) : p);
  const capSq = .25 * extent.reduce((sum, x) => sum + x * x, 0);
  const epsilon = Math.max(1e-24, capSq * 1e-12);
  let rows: Map<number, number>[] = new Array(n);
  for (let v = 0; v < n; v++) {
    const candidates: [number, number][] = [];
    let nearest = 0, nearestDistance = Infinity;
    for (let b = 0; b < nb; b++) {
      const d = distanceSq(positions, 3 * v, joints.positions[b], tails[b]);
      if (d < nearestDistance) { nearestDistance = d; nearest = b; }
      if (d <= capSq) candidates.push([b, 1 / (d + epsilon) ** 2]);
    }
    candidates.sort((a, b) => b[1] - a[1]);
    const keep = candidates.slice(0, 4), sum = keep.reduce((s, x) => s + x[1], 0);
    rows[v] = new Map(sum ? keep.map(([b, w]) => [b, w / sum]) : [[nearest, 1]]);
    if ((v & 255) === 0) report(v);
  }
  const adjacency: Set<number>[] = Array.from({ length: n }, () => new Set());
  const indexCount = triangles ? triangles.length : n;
  function link(a: number, b: number) { if (a !== b) { adjacency[a].add(b); adjacency[b].add(a); } }
  if (indexCount % 3) throw new Error('Сетка содержит неполный треугольник.');
  for (let i = 0; i < indexCount; i += 3) {
    const a = triangles ? triangles[i] : i, b = triangles ? triangles[i + 1] : i + 1, c = triangles ? triangles[i + 2] : i + 2;
    if (![a, b, c].every(v => Number.isInteger(v) && v >= 0 && v < n)) throw new Error('Индекс треугольника выходит за пределы сетки.');
    link(a, b); link(b, c); link(c, a);
  }
  for (let pass = 0; pass < 3; pass++) {
    const next: Map<number, number>[] = new Array(n);
    for (let v = 0; v < n; v++) {
      if (!adjacency[v].size) { next[v] = rows[v]; continue; }
      const row = new Map([...rows[v]].map(([b, w]) => [b, w * .5]));
      const scale = .5 / adjacency[v].size;
      for (const neighbor of adjacency[v]) for (const [b, w] of rows[neighbor]) row.set(b, (row.get(b) ?? 0) + w * scale);
      next[v] = row;
      if ((v & 255) === 0) report(n * (pass + 1) + v);
    }
    rows = next;
  }
  unifyCoLocated(rows, positions, extent);
  const out: SkinData = { indices: new Uint16Array(n * 4), weights: new Float32Array(n * 4) };
  for (let v = 0; v < n; v++) {
    const row = [...rows[v]].sort((a, b) => b[1] - a[1]).slice(0, 4), sum = row.reduce((s, x) => s + x[1], 0);
    row.forEach(([b, w], i) => { out.indices[v * 4 + i] = b; out.weights[v * 4 + i] = w / sum; });
  }
  report(total);
  return out;
}

export interface IKOptions { chainLength?: number; iterations?: number; tolerance?: number; stretch?: boolean; maxStretch?: number; restLengths?: readonly number[] }
/** CCD changes only the live pose. Rest transforms/inverse bind stay untouched.
 * targetWorld is in world coordinates. Stretch, when explicitly enabled,
 * elongates local bone translations; the caller records translation keys.
 * Pass restLengths aligned to bones to cap every drag event against the same
 * edited rest pose, rather than multiplying the previous event's stretch.
 */
export function solveCCD(bones: Bone[], endIndex: number, targetWorld: Vector3, options: IKOptions = {}) {
  const end = bones[endIndex];
  if (!end || ![targetWorld.x, targetWorld.y, targetWorld.z].every(Number.isFinite))
    throw new Error('Не удалось определить цель конечности.');
  const chain: Bone[] = [];
  let parent = end.parent;
  while (parent instanceof Bone && chain.length < (options.chainLength ?? 2)) { chain.push(parent); parent = parent.parent; }
  if (!chain.length) return { reached: false, distance: end.getWorldPosition(new Vector3()).distanceTo(targetWorld) };
  const root = chain[chain.length - 1]; root.updateWorldMatrix(true, true);
  const rootPosition = root.getWorldPosition(new Vector3());
  if (options.stretch) {
    const segments = [end, ...chain.slice(0, -1)];
    const references = segments.map(b => options.restLengths?.[bones.indexOf(b)] ?? b.position.length());
    if (!references.every(length => Number.isFinite(length) && length >= 0))
      throw new Error('Исходные длины конечности некорректны.');
    // Convert each rest-local length into this pose's world scale, retaining
    // imported parent transforms. Stretch itself changes translation only.
    const length = segments.reduce((sum, b, i) => {
      const local = b.position.length();
      return sum + (local > 1e-10 ? b.getWorldPosition(new Vector3()).distanceTo(b.parent!.getWorldPosition(new Vector3())) * references[i] / local : 0);
    }, 0);
    const reach = targetWorld.distanceTo(rootPosition);
    if (length > 1e-10) {
      const ratio = Math.max(1, Math.min(Math.max(1, options.maxStretch ?? 1.5), reach / length));
      segments.forEach((bone, i) => {const current = bone.position.length();if (current > 1e-10) bone.position.multiplyScalar(references[i] * ratio / current);});
      root.updateWorldMatrix(true, true);
    }
  }
  const tolerance = options.tolerance ?? 1e-3;
  const endPosition = new Vector3(), jointPosition = new Vector3(), a = new Vector3(), b = new Vector3();
  const delta = new Quaternion(), world = new Quaternion(), parentRotation = new Quaternion();
  let distance = Infinity;
  for (let iteration = 0; iteration < (options.iterations ?? 20); iteration++) {
    for (const joint of chain) {
      end.getWorldPosition(endPosition); joint.getWorldPosition(jointPosition);
      a.subVectors(endPosition, jointPosition); b.subVectors(targetWorld, jointPosition);
      if (a.lengthSq() < 1e-16 || b.lengthSq() < 1e-16) continue;
      delta.setFromUnitVectors(a.normalize(), b.normalize());
      joint.getWorldQuaternion(world); world.premultiply(delta);
      if (joint.parent) { joint.parent.getWorldQuaternion(parentRotation); world.premultiply(parentRotation.invert()); }
      joint.quaternion.copy(world).normalize(); joint.updateWorldMatrix(false, true);
    }
    distance = end.getWorldPosition(endPosition).distanceTo(targetWorld);
    if (distance <= tolerance) break;
  }
  return { reached: distance <= tolerance, distance };
}
