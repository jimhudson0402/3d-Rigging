/** QtMeshEditor 3.77.0 FaceLandmarkDetector.cpp / FaceRigLandmarks.cpp port.
 * Copyright (c) 2012-2023 QtMeshEditor, MIT. See third_party/QtMeshEditor-LICENSE.txt.
 * Inference is injected so the renderer does not import Node or download models.
 */
import { Camera, Matrix4, Triangle, Vector3 } from 'three';
import { FACE_MARKER_CATALOG, ICT_TEMPLATE_VERTEX_COUNT, pointAt, type FaceMarker, type Point3, type SurfaceLandmarks } from './face-landmarks';
export interface FaceImage { width: number; height: number; data: Uint8Array | Uint8ClampedArray; channels?: 3 | 4 }
export interface Crop { ox: number; oy: number; side: number }
export interface TensorOutput { name?: string; data: ArrayLike<number>; shape?: readonly number[] }
export type FaceInference = (input: Float32Array, shape: readonly number[]) => Promise<TensorOutput[]>;
export interface ImageLandmarks { points: Point3[]; confidence: number; presenceLogit: number; ok: boolean }
const emptyDetection = (): ImageLandmarks => ({ points: [], confidence: 0, presenceLogit: -1e9, ok: false });
function validateImage(image: FaceImage) {
  if (!Number.isInteger(image.width) || !Number.isInteger(image.height) || image.width <= 0 || image.height <= 0 || image.data.length !== image.width * image.height * (image.channels ?? 4)) throw new Error('Некорректное изображение для поиска ориентиров лица.');
}
function clamp(x: number, lo: number, hi: number) { return Math.min(hi, Math.max(lo, x)); }
/** qGray weights, as used by QImage's grayscale conversion. */
export function grayscale(image: FaceImage): Uint8Array {
  validateImage(image); const c = image.channels ?? 4, out = new Uint8Array(image.width * image.height);
  for (let i = 0; i < out.length; i++) out[i] = Math.floor((11 * image.data[i * c] + 16 * image.data[i * c + 1] + 5 * image.data[i * c + 2]) / 32);
  return out;
}
/** Original silhouette crop candidates, then full center square. */
export function landmarkCropCandidates(image: FaceImage): Crop[] {
  const { width: w, height: h } = image, gray = grayscale(image), rowMin = new Int32Array(h).fill(w), rowMax = new Int32Array(h).fill(-1), candidates: Crop[] = [];
  let top = h, bottom = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (gray[y * w + x] > 12) { top = Math.min(top, y); bottom = Math.max(bottom, y); rowMin[y] = Math.min(rowMin[y], x); rowMax[y] = Math.max(rowMax[y], x); }
  if (bottom > top + 16) {
    const rows = Math.max(8, Math.floor((bottom - top) * 35 / 100)); let min = w, max = -1, sum = 0, count = 0;
    for (let y = top + Math.floor(rows / 4); y < top + rows; y++) { if (rowMax[y] < 0) continue; min = Math.min(min, rowMin[y]); max = Math.max(max, rowMax[y]); sum += Math.floor((rowMin[y] + rowMax[y]) / 2); count++; }
    if (max > min + 16 && count > 0) {
      const headWidth = max - min, center = Math.floor(sum / count);
      for (const factor of [.9, 1.15, 1.45]) {
        const side = Math.min(Math.floor(headWidth * factor), w, h); if (side < 32) continue;
        const cy = top + Math.floor(side * .62);
        candidates.push({ ox: clamp(center - Math.floor(side / 2), 0, w - side), oy: clamp(cy - Math.floor(side / 2), 0, h - side), side });
      }
    }
  }
  const side = Math.min(w, h); candidates.push({ ox: Math.floor((w - side) / 2), oy: Math.floor((h - side) / 2), side }); return candidates;
}
/** RGB888 smooth resize to NHWC float [0,1]. Area resampling on shrink and
 * bilinear on enlargement mirror Qt SmoothTransformation's filtering. Rounding
 * to RGB8 occurs before division, matching upstream's intermediate QImage. */
export function prepareLandmarkInput(image: FaceImage, crop: Crop): Float32Array {
  validateImage(image); const { ox, oy, side } = crop, w = image.width, channels = image.channels ?? 4;
  if (![ox, oy, side].every(Number.isInteger) || side <= 0 || ox < 0 || oy < 0 || ox + side > w || oy + side > image.height) throw new Error('Область поиска лица выходит за границы изображения.');
  const out = new Float32Array(256 * 256 * 3), scale = side / 256;
  const sample = (x: number, y: number, c: number) => image.data[((oy + clamp(y, 0, side - 1)) * w + ox + clamp(x, 0, side - 1)) * channels + c];
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) for (let c = 0; c < 3; c++) {
    let value = 0;
    if (scale > 1) {
      const x0 = x * scale, x1 = (x + 1) * scale, y0 = y * scale, y1 = (y + 1) * scale;
      for (let sy = Math.floor(y0); sy < Math.ceil(y1); sy++) for (let sx = Math.floor(x0); sx < Math.ceil(x1); sx++) value += sample(sx, sy, c) * (Math.min(sx + 1, x1) - Math.max(sx, x0)) * (Math.min(sy + 1, y1) - Math.max(sy, y0));
      value /= scale * scale;
    } else {
      const fx = (x + .5) * scale - .5, fy = (y + .5) * scale - .5, sx = Math.floor(fx), sy = Math.floor(fy), dx = fx - sx, dy = fy - sy;
      value = sample(sx, sy, c) * (1 - dx) * (1 - dy) + sample(sx + 1, sy, c) * dx * (1 - dy) + sample(sx, sy + 1, c) * (1 - dx) * dy + sample(sx + 1, sy + 1, c) * dx * dy;
    }
    out[(y * 256 + x) * 3 + c] = Math.round(value) / 255;
  }
  return out;
}
export function decodeLandmarkOutputs(outputs: TensorOutput[], crop: Crop): ImageLandmarks {
  let raw: ArrayLike<number> | undefined, presence: number | undefined;
  for (const output of outputs) { if (output.data.length >= 468 * 3) raw = output.data; else if (output.data.length === 1 && presence === undefined) presence = output.data[0]; }
  if (!raw || raw.length % 3 || (presence !== undefined && !Number.isFinite(presence))) throw new Error('Модель вернула некорректные ориентиры лица.');
  const points: Point3[] = [], scale = crop.side / 256;
  for (let i = 0; i < raw.length; i += 3) { const p: Point3 = [raw[i] * scale + crop.ox, raw[i + 1] * scale + crop.oy, raw[i + 2] * scale]; if (!p.every(Number.isFinite)) throw new Error('Модель вернула недопустимые координаты ориентиров.'); points.push(p); }
  return { points, confidence: presence === undefined ? 1 : 1 / (1 + Math.exp(-clamp(presence, -50, 50))), presenceLogit: presence ?? 0, ok: true };
}
export async function detectImageLandmarks(image: FaceImage, runInference: FaceInference): Promise<ImageLandmarks> {
  let best = emptyDetection();
  const run = async (crop: Crop) => decodeLandmarkOutputs(await runInference(prepareLandmarkInput(image, crop), [1, 256, 256, 3]), crop);
  for (const crop of landmarkCropCandidates(image)) { const r = await run(crop); if (r.ok && r.points.length && r.presenceLogit > best.presenceLogit) best = r; }
  if (!best.ok || !best.points.length) return best;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of best.points) { minX = Math.min(minX, p[0]); minY = Math.min(minY, p[1]); maxX = Math.max(maxX, p[0]); maxY = Math.max(maxY, p[1]); }
  let side = Math.floor(Math.max(maxX - minX, maxY - minY) * 1.6);
  if (side >= 32) { side = Math.min(side, image.width, image.height); const ox = clamp(Math.trunc((minX + maxX - side) / 2), 0, image.width - side), oy = clamp(Math.trunc((minY + maxY - side) / 2), 0, image.height - side); const refined = await run({ ox, oy, side }); if (refined.ok && refined.points.length && refined.presenceLogit >= best.presenceLogit) best = refined; }
  return best;
}
export function faceImageDetail(image: FaceImage): { variance: number; foreground: number; depthDetail: number; usable: boolean } {
  const gray = grayscale(image), w = image.width, h = image.height; let sum = 0, sum2 = 0, count = 0, detail = 0, detailCount = 0;
  for (const g of gray) if (g > 12) { sum += g; sum2 += g * g; count++; }
  for (let y = 1; y + 1 < h; y++) for (let x = 1; x + 1 < w; x++) { const i = y * w + x; if (gray[i] <= 12) continue; detail += Math.abs(4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - w] - gray[i + w]); detailCount++; }
  const variance = count ? sum2 / count - (sum / count) ** 2 : 0;
  return { variance, foreground: count, depthDetail: detailCount ? detail / detailCount : -1, usable: count >= 64 && variance >= 36 };
}
export interface DetectionView { name: 'front' | 'back' | 'left' | 'right'; lookDirection: Point3 }
export const FACE_DETECTION_VIEWS: readonly DetectionView[] = [
  { name: 'front', lookDirection: [0, 0, 1] }, { name: 'back', lookDirection: [0, 0, -1] },
  { name: 'left', lookDirection: [1, 0, 0] }, { name: 'right', lookDirection: [-1, 0, 0] },
];
export interface DetectionFrame { image: FaceImage; camera: Camera }
export interface ViewAttempt { view: string; mode: 'shaded' | 'depth'; usable: boolean; variance: number; presenceLogit?: number }
export type RenderDetectionView = (view: DetectionView, mode: 'shaded' | 'depth') => Promise<DetectionFrame | null>;
export async function chooseDetectionViews(render: RenderDetectionView, runInference: FaceInference) {
  let detection = emptyDetection(), frame: DetectionFrame | null = null, bestLook: Point3 | null = null, shadedLook: Point3 | null = null, shadedLogit = -1e9, detailLook: Point3 | null = null, detail = -1;
  const attempts: ViewAttempt[] = [];
  for (const mode of ['shaded', 'depth'] as const) {
    if (mode === 'depth' && detection.presenceLogit >= 6) break;
    for (const view of FACE_DETECTION_VIEWS) {
      const current = await render(view, mode); if (!current) continue;
      const stats = faceImageDetail(current.image), look = current.camera.getWorldDirection(new Vector3()).toArray() as Point3;
      if (mode === 'depth' && stats.depthDetail > detail) { detail = stats.depthDetail; detailLook = look; }
      const attempt: ViewAttempt = { view: view.name, mode, usable: stats.usable, variance: stats.variance }; attempts.push(attempt);
      if (!stats.usable) continue;
      const result = await detectImageLandmarks(current.image, runInference); attempt.presenceLogit = result.presenceLogit;
      if (!result.ok || !result.points.length) continue;
      if (mode === 'shaded' && result.presenceLogit > shadedLogit) { shadedLogit = result.presenceLogit; shadedLook = look; }
      if (result.presenceLogit > detection.presenceLogit) { detection = result; frame = current; bestLook = look; }
    }
  }
  return { detection, frame, bestLook, shadedLook, shadedLogit, detailLook, attempts };
}
/** Exact upstream double-sided Möller–Trumbore tolerance and nearest-hit rule. */
export function raySurface(origin: Vector3, direction: Vector3, vertices: ArrayLike<number>, indices: ArrayLike<number>): Point3 | null {
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), e1 = new Vector3(), e2 = new Vector3(), p = new Vector3(), tv = new Vector3(), q = new Vector3(); let best = Infinity;
  for (let f = 0; f + 2 < indices.length; f += 3) {
    const ia = indices[f], ib = indices[f + 1], ic = indices[f + 2]; if ([ia, ib, ic].some(i => !Number.isInteger(i) || i < 0 || i * 3 + 2 >= vertices.length)) continue;
    a.fromArray(vertices, ia * 3); b.fromArray(vertices, ib * 3); c.fromArray(vertices, ic * 3); e1.subVectors(b, a); e2.subVectors(c, a); p.crossVectors(direction, e2);
    const det = e1.dot(p); if (Math.abs(det) < 1e-9) continue; const inv = 1 / det; tv.subVectors(origin, a); const u = tv.dot(p) * inv; if (u < -1e-4 || u > 1.0001) continue;
    q.crossVectors(tv, e1); const v = direction.dot(q) * inv; if (v < -1e-4 || u + v > 1.0001) continue;
    const t = e2.dot(q) * inv; if (t > 1e-5 && t < best) best = t;
  }
  return Number.isFinite(best) ? origin.clone().addScaledVector(direction, best).toArray() as Point3 : null;
}
export function projectLandmarks(detection: ImageLandmarks, frame: DetectionFrame, positions: ArrayLike<number>, indices: ArrayLike<number>, worldMatrix = new Matrix4()): SurfaceLandmarks {
  const out: SurfaceLandmarks = { points: detection.points.map(() => [0, 0, 0]), valid: new Uint8Array(detection.points.length), confidence: detection.confidence, ok: false };
  if (!detection.ok) return out;
  const world = new Float32Array(positions.length), v = new Vector3();
  for (let i = 0; i + 2 < positions.length; i += 3) { v.fromArray(positions, i).applyMatrix4(worldMatrix); world.set(v.toArray(), i); }
  const inverse = worldMatrix.clone().invert(); frame.camera.updateMatrixWorld(true);
  const vpInv = new Matrix4().multiplyMatrices(frame.camera.projectionMatrix, frame.camera.matrixWorldInverse).invert(); let hits = 0;
  detection.points.forEach((p, i) => { const x = p[0] / frame.image.width * 2 - 1, y = 1 - p[1] / frame.image.height * 2, near = new Vector3(x, y, -1).applyMatrix4(vpInv), far = new Vector3(x, y, 1).applyMatrix4(vpInv), dir = far.sub(near).normalize(); const hit = raySurface(near, dir, world, indices); if (!hit) return; out.points[i] = new Vector3(...hit).applyMatrix4(inverse).toArray() as Point3; (out.valid as Uint8Array)[i] = 1; hits++; });
  out.ok = hits >= 20; return out;
}
export interface MeshDetectionOptions { positions: ArrayLike<number>; indices: ArrayLike<number>; worldMatrix?: Matrix4; render: RenderDetectionView; runInference: FaceInference; viewportLookDirection?: Point3; feetFaceDirection?: Point3 }
export async function detectMeshLandmarks(options: MeshDetectionOptions): Promise<SurfaceLandmarks & { attempts: ViewAttempt[]; presenceLogit: number }> {
  const ranked = await chooseDetectionViews(options.render, options.runInference), matrix = options.worldMatrix ?? new Matrix4();
  const out: SurfaceLandmarks = ranked.frame ? projectLandmarks(ranked.detection, ranked.frame, options.positions, options.indices, matrix) : { points: [], valid: new Uint8Array(), confidence: 0, ok: false };
  let look = ranked.shadedLogit >= 6 ? ranked.shadedLook : options.viewportLookDirection ?? null;
  if (!look && options.feetFaceDirection) look = options.feetFaceDirection.map(v => -v) as Point3;
  look ??= ranked.detailLook ?? ranked.bestLook;
  if (look && new Vector3(...look).lengthSq() > 0) { const face = new Vector3(...look).negate().transformDirection(matrix.clone().invert()); out.faceDirLocal = face.toArray() as Point3; out.faceDirValid = true; }
  return { ...out, attempts: ranked.attempts, presenceLogit: ranked.detection.presenceLogit };
}
/** Project a 3D seed to the closest selected surface, preserving a seed that
 * already lies on it. A front ray would jump from an eyelid to an overlapping
 * eye surface even when the proportional seed is already correct. */
export function closestSurfacePoint(target: Point3, vertices: ArrayLike<number>, indices: ArrayLike<number>): Point3 | null {
  const query = new Vector3(...target), triangle = new Triangle(), hit = new Vector3(), normal = new Vector3(); let best = Infinity, result: Point3 | null = null;
  for (let f = 0; f + 2 < indices.length; f += 3) {
    const ia = indices[f], ib = indices[f + 1], ic = indices[f + 2];
    if ([ia, ib, ic].some(i => !Number.isInteger(i) || i < 0 || i * 3 + 2 >= vertices.length)) continue;
    triangle.a.fromArray(vertices, ia * 3); triangle.b.fromArray(vertices, ib * 3); triangle.c.fromArray(vertices, ic * 3);
    if (triangle.getNormal(normal).lengthSq() === 0) continue;
    triangle.closestPointToPoint(query, hit); const distance = hit.distanceToSquared(query);
    if (Number.isFinite(distance) && distance < best) { best = distance; result = hit.toArray() as Point3; }
  }
  return result;
}
/** Canonical template proportions and cardinal facing provide manual defaults.
 * Closest-surface projection retains their 3D depth across overlapping layers.
 * These are initial manual landmarks, not detector results. */
export function seedProportionalMarkers(template: ArrayLike<number>, user: ArrayLike<number>, indices: ArrayLike<number>, faceDirection: Point3 = [0, 0, 1]): FaceMarker[] {
  if (template.length !== ICT_TEMPLATE_VERTEX_COUNT * 3 || user.length < 9) throw new Error('Для исходных ориентиров нужен оригинальный шаблон ICT и область головы.');
  const [fx, , fz] = faceDirection, yaw = Math.abs(fz) >= Math.abs(fx) ? (fz >= 0 ? 0 : 1) : fx >= 0 ? 2 : 3;
  const rotate = (p: Point3): Point3 => yaw === 1 ? [-p[0], p[1], -p[2]] : yaw === 2 ? [p[2], p[1], -p[0]] : yaw === 3 ? [-p[2], p[1], p[0]] : p;
  const bounds = (v: ArrayLike<number>, rotated: boolean) => { const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]; for (let i = 0; i + 2 < v.length; i += 3) { const p = rotated ? rotate(pointAt(v, i / 3)) : pointAt(v, i / 3); for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]); } } return { min, max }; };
  const tb = bounds(template, true), ub = bounds(user, false);
  return FACE_MARKER_CATALOG.map(m => { const p = rotate(pointAt(template, m.templateVertex)); const target = p.map((v, k) => ub.min[k] + (tb.max[k] - tb.min[k] > 1e-6 ? (v - tb.min[k]) / (tb.max[k] - tb.min[k]) : .5) * (ub.max[k] - ub.min[k])) as Point3; return { ...m, userPos: closestSurfacePoint(target, user, indices) ?? target, placed: true }; });
}
