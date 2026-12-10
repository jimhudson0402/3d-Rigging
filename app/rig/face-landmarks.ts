/** QtMeshEditor 3.77.0 FaceRigLandmarks.cpp / FaceRigAlign.cpp / FaceCapPose.cpp.
 * Copyright (c) 2012-2023 QtMeshEditor, MIT. See third_party/QtMeshEditor-LICENSE.txt.
 * The 13 editable anchors are NOT the 478 detector outputs. Internal IDs retain
 * the upstream MediaPipe convention; display sides follow the actual ARKit shapes.
 */
import { Quaternion, Vector3 } from 'three';
export type Point3 = [number, number, number];
export interface FaceMarkerDefinition { id: string; label: string; mediapipeIndex: number; templateVertex: number }
export const FACE_MARKER_CATALOG: readonly FaceMarkerDefinition[] = [
  { id: 'nose', label: 'Кончик носа', mediapipeIndex: 1, templateVertex: 4841 },
  { id: 'chin', label: 'Подбородок', mediapipeIndex: 152, templateVertex: 961 },
  { id: 'eyeOuterRight', label: 'Левый глаз — внешний угол', mediapipeIndex: 33, templateVertex: 2798 },
  { id: 'eyeOuterLeft', label: 'Правый глаз — внешний угол', mediapipeIndex: 263, templateVertex: 557 },
  { id: 'eyeInnerRight', label: 'Левый глаз — внутренний угол', mediapipeIndex: 133, templateVertex: 3585 },
  { id: 'eyeInnerLeft', label: 'Правый глаз — внутренний угол', mediapipeIndex: 362, templateVertex: 1370 },
  { id: 'mouthRight', label: 'Левый угол рта', mediapipeIndex: 61, templateVertex: 6156 },
  { id: 'mouthLeft', label: 'Правый угол рта', mediapipeIndex: 291, templateVertex: 5651 },
  { id: 'upperLip', label: 'Верхняя губа', mediapipeIndex: 13, templateVertex: 5829 },
  { id: 'lowerLip', label: 'Нижняя губа', mediapipeIndex: 14, templateVertex: 5945 },
  { id: 'browRight', label: 'Левая бровь', mediapipeIndex: 105, templateVertex: 2590 },
  { id: 'browLeft', label: 'Правая бровь', mediapipeIndex: 334, templateVertex: 349 },
  { id: 'forehead', label: 'Лоб', mediapipeIndex: 10, templateVertex: 2138 },
];
export const FACE_MARKER_LABELS = Object.fromEntries(FACE_MARKER_CATALOG.map(m => [m.id, m.label]));
export const ICT_TEMPLATE_VERTEX_COUNT = 26719;
const PAIRS = [[33, 263], [133, 362], [61, 291], [105, 334]];
const MIDLINE = new Set([1, 152, 13, 14, 10]);
export interface FaceMarker extends FaceMarkerDefinition { userPos: Point3; placed: boolean }
export interface FaceAnchor { tmplVertex: number; target: Point3 }
export interface SurfaceLandmarks { points: Point3[]; valid: ArrayLike<number>; confidence: number; ok: boolean; faceDirLocal?: Point3; faceDirValid?: boolean }
export function canonicalTemplateVertex(mp: number): number { return FACE_MARKER_CATALOG.find(m => m.mediapipeIndex === mp)?.templateVertex ?? -1; }
export function pairedMediaPipeIndex(mp: number): number { const p = PAIRS.find(p => p.includes(mp)); return p ? (p[0] === mp ? p[1] : p[0]) : -1; }
export function pointAt(v: ArrayLike<number>, index: number): Point3 { return [v[index * 3], v[index * 3 + 1], v[index * 3 + 2]]; }
function finite(p: Point3) { return p.every(Number.isFinite); }
function distance(a: Point3, b: Point3) { return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); }
export function nearestVertex(v: ArrayLike<number>, p: Point3): number {
  let best = -1, d = Infinity;
  for (let i = 0; i + 2 < v.length; i += 3) { const ds = (v[i] - p[0]) ** 2 + (v[i + 1] - p[1]) ** 2 + (v[i + 2] - p[2]) ** 2; if (ds < d) { d = ds; best = i / 3; } }
  return best;
}
export interface Similarity { ok: boolean; quaternion: Quaternion; scale: number; translation: Point3; residual: number; count: number }
function maxEigenvector4(m: number[][]): number[] {
  const v: number[][] = Array.from({ length: 4 }, (_, i) => Array.from({ length: 4 }, (_, j) => +(i === j)));
  for (let sweep = 0; sweep < 32; sweep++) {
    let off = 0; for (let p = 0; p < 4; p++) for (let q = p + 1; q < 4; q++) off += m[p][q] ** 2;
    if (off < 1e-24) break;
    for (let p = 0; p < 4; p++) for (let q = p + 1; q < 4; q++) {
      if (Math.abs(m[p][q]) < 1e-30) continue;
      const theta = (m[q][q] - m[p][p]) / (2 * m[p][q]);
      const t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 4; k++) { const a = m[k][p], b = m[k][q]; m[k][p] = c * a - s * b; m[k][q] = s * a + c * b; }
      for (let k = 0; k < 4; k++) { const a = m[p][k], b = m[q][k]; m[p][k] = c * a - s * b; m[q][k] = s * a + c * b; }
      for (let k = 0; k < 4; k++) { const a = v[k][p], b = v[k][q]; v[k][p] = c * a - s * b; v[k][q] = s * a + c * b; }
    }
  }
  let best = 0; for (let i = 1; i < 4; i++) if (m[i][i] > m[best][best]) best = i;
  return v.map(row => row[best]);
}
export function transformPoint(fit: Similarity, p: Point3): Point3 { return new Vector3(...p).applyQuaternion(fit.quaternion).multiplyScalar(fit.scale).add(new Vector3(...fit.translation)).toArray() as Point3; }
/** Proper rotation + scale + translation, same Horn/Jacobi solve as upstream. */
export function alignPoints(source: Point3[], destination: Point3[]): Similarity {
  const n = Math.min(source.length, destination.length), result: Similarity = { ok: false, quaternion: new Quaternion(), scale: 1, translation: [0, 0, 0], residual: 1e9, count: n };
  if (n < 3 || source.slice(0, n).some(p => !finite(p)) || destination.slice(0, n).some(p => !finite(p))) return result;
  const cs = [0, 0, 0], cd = [0, 0, 0];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { cs[k] += source[i][k] / n; cd[k] += destination[i][k] / n; }
  const cov = Array.from({ length: 3 }, () => [0, 0, 0]); let variance = 0;
  for (let i = 0; i < n; i++) { const s = source[i].map((x, k) => x - cs[k]), d = destination[i].map((x, k) => x - cd[k]); for (let a = 0; a < 3; a++) { variance += s[a] ** 2; for (let b = 0; b < 3; b++) cov[a][b] += s[a] * d[b]; } }
  if (variance <= 0) return result;
  const [[xx, xy, xz], [yx, yy, yz], [zx, zy, zz]] = cov;
  const e = maxEigenvector4([[xx + yy + zz, yz - zy, zx - xz, xy - yx], [yz - zy, xx - yy - zz, xy + yx, zx + xz], [zx - xz, xy + yx, -xx + yy - zz, yz + zy], [xy - yx, zx + xz, yz + zy, -xx - yy + zz]]);
  result.quaternion.set(e[1], e[2], e[3], e[0]).normalize();
  let dot = 0; for (let i = 0; i < n; i++) { const rs = new Vector3(...source[i]).sub(new Vector3(...cs)).applyQuaternion(result.quaternion); dot += rs.dot(new Vector3(...destination[i]).sub(new Vector3(...cd))); }
  result.scale = dot / variance; if (!Number.isFinite(result.scale) || result.scale <= 0) return result;
  result.translation = new Vector3(...cd).sub(new Vector3(...cs).applyQuaternion(result.quaternion).multiplyScalar(result.scale)).toArray() as Point3;
  let error = 0, spread = 0; for (let i = 0; i < n; i++) { error += distance(destination[i], transformPoint(result, source[i])); spread += distance(destination[i], cd as Point3); }
  if (spread < 1e-12) return result; result.residual = error / spread; result.ok = Number.isFinite(result.residual); return result;
}
export function constellationResidual(source: Point3[], destination: Point3[]): number { if (Math.min(source.length, destination.length) < 4) return 1e9; return alignPoints(source, destination).residual; }
export function markersFromPositions(positions: Record<string, Point3>, templateVertexCount = ICT_TEMPLATE_VERTEX_COUNT): FaceMarker[] {
  return FACE_MARKER_CATALOG.map(m => ({ ...m, templateVertex: templateVertexCount === ICT_TEMPLATE_VERTEX_COUNT ? m.templateVertex : -1, userPos: positions[m.id] ?? [0, 0, 0], placed: !!positions[m.id] && finite(positions[m.id]) }));
}
/** Manual catalog mapping, including upstream's conservative L/R swap test. */
export function anchorsFromMarkers(markers: FaceMarker[], template: ArrayLike<number>): { anchors: FaceAnchor[]; mirrored: boolean; residual: number } {
  const build = (swap: boolean): FaceAnchor[] => markers.filter(m => m.placed && m.templateVertex >= 0 && m.templateVertex * 3 + 2 < template.length && finite(m.userPos)).map(m => {
    const pair = swap ? markers.find(o => o.mediapipeIndex === pairedMediaPipeIndex(m.mediapipeIndex) && o.placed) : undefined;
    return { tmplVertex: m.templateVertex, target: [...(pair?.userPos ?? m.userPos)] as Point3 };
  });
  const residual = (a: FaceAnchor[]) => constellationResidual(a.map(x => pointAt(template, x.tmplVertex)), a.map(x => x.target));
  const normal = build(false), swapped = build(true), rn = residual(normal), rs = residual(swapped), mirrored = rs < .5 * rn;
  return { anchors: mirrored ? swapped : normal, mirrored, residual: mirrored ? rs : rn };
}
/** Pair every actually detected MediaPipe index. Never inflate 13 manual anchors to 478.
 * Calibration adapts the original 13-marker detector-bias transport to dense
 * pairs: snapping the template hit to a vertex must also transport that offset
 * to the user target. Otherwise even corresponding surfaces impose a false warp.
 * Both the original raw gate and the calibrated gate remain strict < .15.
 */
export function buildAutomaticAnchors(template: ArrayLike<number>, templateDetection: SurfaceLandmarks, userDetection: SurfaceLandmarks): { anchors: FaceAnchor[]; residual: number; rawResidual: number; rejected: boolean; calibrationApplied: boolean } {
  const reject = (residual = 1e9, rawResidual = residual, calibrationApplied = false) => ({ anchors: [] as FaceAnchor[], residual, rawResidual, rejected: true, calibrationApplied });
  if (!templateDetection.ok || !userDetection.ok) return reject();
  const anchors: FaceAnchor[] = [];
  const detectedTemplate: Point3[] = [], detectedUser: Point3[] = [];
  for (let i = 0; i < Math.min(templateDetection.points.length, userDetection.points.length); i++) {
    if (!templateDetection.valid[i] || !userDetection.valid[i]) continue;
    const v = nearestVertex(template, templateDetection.points[i]);
    if (v >= 0 && finite(templateDetection.points[i]) && finite(userDetection.points[i])) {
      anchors.push({ tmplVertex: v, target: [...userDetection.points[i]] });
      detectedTemplate.push(templateDetection.points[i]); detectedUser.push(userDetection.points[i]);
    }
  }
  if (anchors.length < 20) return reject();
  const vertices = anchors.map(a => pointAt(template, a.tmplVertex));
  const rawResidual = constellationResidual(vertices, detectedUser);
  if (!(rawResidual < .15)) return reject(rawResidual);
  const fit = alignPoints(detectedTemplate, detectedUser);
  const centroid = (points: Point3[]) => points.reduce((c, p) => c.map((v, k) => v + p[k] / points.length) as Point3, [0, 0, 0] as Point3);
  const ct = centroid(detectedTemplate), cu = centroid(detectedUser);
  const templateSpread = detectedTemplate.reduce((sum, p) => sum + distance(p, ct), 0);
  const userSpread = detectedUser.reduce((sum, p) => sum + distance(p, cu), 0);
  const ratio = userSpread / templateSpread;
  if (!fit.ok || !(templateSpread > 1e-9) || !Number.isFinite(ratio) || ratio <= 0) return reject(rawResidual);
  const calibrated = anchors.map((anchor, i) => {
    const bias = new Vector3(...detectedTemplate[i]).sub(new Vector3(...vertices[i])).applyQuaternion(fit.quaternion).multiplyScalar(ratio);
    return { tmplVertex: anchor.tmplVertex, target: new Vector3(...anchor.target).sub(bias).toArray() as Point3 };
  });
  const residual = constellationResidual(vertices, calibrated.map(a => a.target));
  if (!(residual < .15)) return reject(residual, rawResidual, true);
  return { anchors: calibrated, residual, rawResidual, rejected: false, calibrationApplied: true };
}
/** Symmetry correction on template detections used for 13-marker seeding only. */
export function symmetricTemplateMarkers(detection: SurfaceLandmarks): Map<number, Point3> {
  const out = new Map<number, Point3>();
  if (!detection.ok) return out;
  for (const m of FACE_MARKER_CATALOG) {
    const i = m.mediapipeIndex; if (!detection.valid[i] || !detection.points[i]) continue;
    let p: Point3 = [...detection.points[i]];
    if (MIDLINE.has(i)) p[0] = 0;
    else { const pair = pairedMediaPipeIndex(i), q = detection.points[pair]; if (detection.valid[pair] && q) { const sign = p[0] > q[0] ? 1 : p[0] < q[0] ? -1 : [33, 133, 61, 105].includes(i) ? 1 : -1; p = [sign * .5 * (Math.abs(p[0]) + Math.abs(q[0])), .5 * (p[1] + q[1]), .5 * (p[2] + q[2])]; } }
    out.set(i, p);
  }
  return out;
}
/** Seed the exact 13 markers with upstream detector-bias compensation and strict
 * constellation gate. Untrusted detections return no seeded positions, allowing
 * caller to show explicitly labelled proportional/manual defaults. */
export function seedDetectedMarkers(template: ArrayLike<number>, templateDetection: SurfaceLandmarks, userDetection: SurfaceLandmarks, userVertices?: ArrayLike<number>) {
  const markers = markersFromPositions({}, template.length / 3), symmetric = symmetricTemplateMarkers(templateDetection);
  if (template.length / 3 !== ICT_TEMPLATE_VERTEX_COUNT) for (const m of markers) { const p = symmetric.get(m.mediapipeIndex); if (p) m.templateVertex = nearestVertex(template, p); }
  const source: Point3[] = [], destination: Point3[] = [];
  for (const m of markers) { const i = m.mediapipeIndex, p = symmetric.get(i); if (p && userDetection.valid[i]) { source.push(p); destination.push(userDetection.points[i]); } }
  const biasFit = alignPoints(source, destination);
  const centroid = (p: Point3[]) => p.reduce((c, p) => c.map((v, k) => v + p[k] / p.length) as Point3, [0, 0, 0] as Point3);
  let ratio = 0;
  if (source.length >= 4 && template.length / 3 === ICT_TEMPLATE_VERTEX_COUNT && templateDetection.ok) { const ct = centroid(source), cu = centroid(destination); const st = source.reduce((s, p) => s + distance(p, ct), 0); if (st > 1e-9) ratio = destination.reduce((s, p) => s + distance(p, cu), 0) / st; }
  const corrected = new Map<number, Point3>();
  if (userDetection.ok) for (const m of markers) {
    const i = m.mediapipeIndex; if (!userDetection.valid[i] || !userDetection.points[i]) continue;
    const u = new Vector3(...userDetection.points[i]), p = symmetric.get(i);
    if (ratio > 0 && p && m.templateVertex >= 0) { const bias = new Vector3(...p).sub(new Vector3(...pointAt(template, m.templateVertex))); if (biasFit.ok) bias.applyQuaternion(biasFit.quaternion); u.addScaledVector(bias, -ratio); }
    corrected.set(i, u.toArray() as Point3);
  }
  const valid = markers.filter(m => m.templateVertex >= 0 && corrected.has(m.mediapipeIndex));
  const c = valid.map(m => pointAt(template, m.templateVertex)), u = valid.map(m => corrected.get(m.mediapipeIndex)!);
  const residual = constellationResidual(c, u), confident = userDetection.ok && valid.length >= Math.floor(markers.length * 3 / 4) && residual < .12;
  if (!confident) return { markers, confident, residual };
  const consensus = alignPoints(c, u), dev = valid.map((m, i) => distance(u[i], transformPoint(consensus, c[i]))), sorted = [...dev].sort((a, b) => a - b), outlierAt = Math.max(2 * (sorted[Math.floor(sorted.length / 2)] ?? 0), 1e-9);
  valid.forEach((m, i) => { let p = u[i]; if (consensus.ok && dev[i] > outlierAt) { p = transformPoint(consensus, c[i]); if (userVertices?.length) { const v = nearestVertex(userVertices, p); if (v >= 0) p = pointAt(userVertices, v); } } m.userPos = p; m.placed = true; });
  return { markers, confident, residual };
}
