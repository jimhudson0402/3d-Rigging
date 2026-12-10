/**
 * Inverse facial controls over the mesh's actual relative morph deltas.
 * Rest landmarks remain immutable. A posed control is its neutral surface
 * vertex plus the same weighted morph deltas that deform the rendered mesh.
 * Coordinates are mesh-local, BEFORE skinning. The viewport converts pointer
 * targets into this frame and applies returned weights to the mesh and keys.
 */
export type FaceControlPoint = readonly [number, number, number];
export type FaceControlWeights = ArrayLike<number> | Readonly<Record<string, number>>;
export interface FaceControlAnchor {
  readonly id: string;
  readonly vertexIndex: number;
  readonly neutral: FaceControlPoint;
  /** False means the supplied morphs cannot move this vertex. */
  readonly movable: boolean;
}
export interface FaceControlRig {
  readonly controls: readonly FaceControlAnchor[];
  readonly morphNames: readonly string[];
  /** Row-major (control * 3 + xyz) × morph count, in mesh units. */
  readonly matrix: Float64Array;
  readonly scale: number;
  readonly matrixScale: number;
}
export interface FaceControlBuildOptions {
  /** Optional explicit face ROI. Anchors only use referenced vertices > 0. */
  mask?: ArrayLike<number>;
}
export interface FaceControlSolveOptions {
  /** Two mesh-local measurement rows per requested control. Dot products fit
   * screen-plane displacement while freeing motion along the viewing ray.
   * For world/skinning linear map A, pass A-transpose times the world rows. */
  targetProjection?: Readonly<Record<string, readonly [FaceControlPoint, FaceControlPoint]>>;
  /** Dimensionless ridge toward drag-start weights. Projected default .01,
   * otherwise 1e-4 for full 3D landmark fitting. */
  regularization?: number;
  /** Projected fitting uses a uniform coefficient prior so a weak channel is
   * not almost unpenalized. Full 3D fitting keeps its column-scaled default. */
  ridgeScale?: 'column' | 'uniform';
  /** Soft hold of unmentioned controls. Projected default .01, otherwise .1. */
  holdWeight?: number;
  iterations?: number;
  /** Dimensionless projected-coordinate optimality tolerance. Default 1e-7. */
  tolerance?: number;
  /** Max requested point distance in mesh units considered reached. */
  targetTolerance?: number;
}
export interface FaceControlSolution {
  /** In rig.morphNames order, not necessarily the mesh's morph index order. */
  weights: Float32Array;
  weightsByName: Record<string, number>;
  positions: Record<string, [number, number, number]>;
  /** Max residual in each requested control's measurement space. With a
   * projection this is screen-plane error, not the unconstrained depth error. */
  targetError: number;
  /** Weighted RMS of requested measurements and soft-held 3D controls. */
  rmsError: number;
  /** Solver optimality, distinct from whether a target lies inside the morph span. */
  converged: boolean;
  reached: boolean;
  iterations: number;
}

const clamp = (v: number) => Math.min(1, Math.max(0, v));
function finiteArray(values: ArrayLike<number>, length: number, message: string): void {
  if (!values || values.length !== length) throw new Error(message);
  for (let i = 0; i < length; i++) if (!Number.isFinite(values[i])) throw new Error(message);
}
function validPoint(point: ArrayLike<number>, message: string): void { finiteArray(point, 3, message); }

/** Build once after morph generation, rest landmark edits or geometry changes.
 * Nearest vertex selection is deterministic (lowest index wins equal distances).
 * All supplied morph channels participate. No channel-name or ARKit heuristics.
 */
export function createFaceControlRig(
  positions: ArrayLike<number>,
  indices: ArrayLike<number> | null,
  landmarks: Readonly<Record<string, FaceControlPoint>>,
  morphDeltas: Readonly<Record<string, ArrayLike<number>>>,
  options: FaceControlBuildOptions = {},
): FaceControlRig {
  if (!positions || positions.length < 3 || positions.length % 3) throw new Error('Некорректная геометрия для точек лица.');
  finiteArray(positions, positions.length, 'В геометрии лица найдены некорректные координаты.');
  const count = positions.length / 3;
  const eligible = new Uint8Array(count);
  if (indices !== null) {
    if (!indices || !indices.length || indices.length % 3) throw new Error('Некорректные треугольники лица.');
    for (let i = 0; i < indices.length; i++) {
      const index = indices[i];
      if (!Number.isSafeInteger(index) || index < 0 || index >= count) throw new Error('Индекс вершины лица выходит за пределы сетки.');
      eligible[index] = 1;
    }
  } else eligible.fill(1);
  if (options.mask) {
    finiteArray(options.mask, count, 'Маска не соответствует геометрии лица.');
    for (let i = 0; i < count; i++) if (options.mask[i] <= 0) eligible[i] = 0;
  }
  if (!eligible.some(Boolean)) throw new Error('В области лица нет вершин для управляющих точек.');
  const entries = Object.entries(landmarks);
  if (!entries.length) throw new Error('Сначала расставьте ориентиры лица.');
  const morphNames = Object.keys(morphDeltas);
  if (!morphNames.length) throw new Error('Сначала создайте или импортируйте лицевые морфы.');
  for (const name of morphNames) finiteArray(morphDeltas[name], positions.length, `Некорректные смещения морфа «${name}».`);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) if (eligible[i]) for (let axis = 0; axis < 3; axis++) {
    lo[axis] = Math.min(lo[axis], positions[i * 3 + axis]);
    hi[axis] = Math.max(hi[axis], positions[i * 3 + axis]);
  }
  const scale = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  if (!Number.isFinite(scale)) throw new Error('Диапазон координат лица слишком велик.');
  const matrix = new Float64Array(entries.length * 3 * morphNames.length);
  let matrixScale = 0;
  const controls = entries.map(([id, point], control) => {
    validPoint(point, `Некорректное положение ориентира «${id}».`);
    let vertexIndex = -1, distance = Infinity;
    for (let i = 0; i < count; i++) if (eligible[i]) {
      const candidate = Math.hypot(positions[i * 3] - point[0], positions[i * 3 + 1] - point[1], positions[i * 3 + 2] - point[2]);
      if (candidate < distance) { distance = candidate; vertexIndex = i; }
    }
    if (vertexIndex < 0) throw new Error(`Не удалось привязать точку «${id}» к поверхности лица.`);
    let movable = false;
    for (let channel = 0; channel < morphNames.length; channel++) for (let axis = 0; axis < 3; axis++) {
      const value = morphDeltas[morphNames[channel]][vertexIndex * 3 + axis];
      matrix[(control * 3 + axis) * morphNames.length + channel] = value;
      matrixScale = Math.max(matrixScale, Math.abs(value));
      movable ||= value !== 0;
    }
    return { id, vertexIndex, neutral: [positions[vertexIndex * 3], positions[vertexIndex * 3 + 1], positions[vertexIndex * 3 + 2]] as FaceControlPoint, movable };
  });
  return { controls, morphNames, matrix, scale, matrixScale };
}

function readWeights(rig: FaceControlRig, weights?: FaceControlWeights): Float64Array {
  const result = new Float64Array(rig.morphNames.length);
  if (!weights) return result;
  const ordered = typeof (weights as ArrayLike<number>).length === 'number';
  if (ordered && (weights as ArrayLike<number>).length !== result.length) throw new Error('Число весов не соответствует лицевым морфам.');
  for (let i = 0; i < result.length; i++) {
    const value = ordered ? (weights as ArrayLike<number>)[i] : (Object.hasOwn(weights, rig.morphNames[i]) ? (weights as Readonly<Record<string, number>>)[rig.morphNames[i]] : 0);
    if (!Number.isFinite(value)) throw new Error('Вес лицевого морфа должен быть конечным числом.');
    result[i] = clamp(value);
  }
  return result;
}

/** The markers follow the deformed model, not an independently moved landmark. */
export function evaluateFaceControls(rig: FaceControlRig, weights?: FaceControlWeights): Record<string, [number, number, number]> {
  const values = readWeights(rig, weights), count = values.length;
  const result: Record<string, [number, number, number]> = Object.create(null);
  rig.controls.forEach((control, index) => {
    const point = [...control.neutral] as [number, number, number];
    for (let axis = 0; axis < 3; axis++) for (let channel = 0; channel < count; channel++) {
      point[axis] += rig.matrix[(index * 3 + axis) * count + channel] * values[channel];
    }
    result[control.id] = point;
  });
  return result;
}

/** Solve bounded linear least squares with a diagonal Tikhonov prior.
 * Pass weights captured at drag START for stable soft holds across pointer moves.
 * The result changes the real morph channels. Rest positions/deltas are untouched.
 * Unreachable requests saturate smoothly at bounds and report a nonzero residual.
 */
export function solveFaceControls(
  rig: FaceControlRig,
  targets: Readonly<Record<string, FaceControlPoint>>,
  priorWeights?: FaceControlWeights,
  options: FaceControlSolveOptions = {},
): FaceControlSolution {
  const projected = !!Object.keys(options.targetProjection ?? {}).length;
  const regularization = options.regularization ?? (projected ? .01 : 1e-4), holdWeight = options.holdWeight ?? (projected ? .01 : .1);
  const ridgeScale = options.ridgeScale ?? (projected ? 'uniform' : 'column');
  const maxIterations = options.iterations ?? 300, tolerance = options.tolerance ?? 1e-7;
  const targetTolerance = options.targetTolerance ?? Math.max(rig.scale, rig.matrixScale, 1e-12) * 1e-3;
  if (!Number.isFinite(regularization) || regularization < 0 || !Number.isFinite(holdWeight) || holdWeight < 0 ||
    !Number.isSafeInteger(maxIterations) || maxIterations < 1 || maxIterations > 10000 ||
    !Number.isFinite(tolerance) || tolerance <= 0 || !Number.isFinite(targetTolerance) || targetTolerance < 0 ||
    !['column','uniform'].includes(ridgeScale)) {
    throw new Error('Некорректные параметры управления лицом.');
  }
  const names = new Set(rig.controls.map(c => c.id));
  for (const [id, point] of Object.entries(targets)) {
    if (!names.has(id)) throw new Error(`Неизвестная управляющая точка «${id}».`);
    validPoint(point, `Некорректная цель управляющей точки «${id}».`);
  }
  for (const [id, axes] of Object.entries(options.targetProjection ?? {})) {
    if (!Object.hasOwn(targets,id) || !Array.isArray(axes) || axes.length !== 2) throw new Error('Проекция должна относиться к запрошенной точке лица.');
    for (const axis of axes) validPoint(axis,'Некорректная проекция управляющей точки.');
    const [u,v]=axes, uu=u.reduce((sum,value)=>sum+value*value,0), vv=v.reduce((sum,value)=>sum+value*value,0), uv=u.reduce((sum,value,i)=>sum+value*v[i],0);
    if (!Number.isFinite(uu*vv) || uu<=0 || vv<=0 || (uu*vv-uv*uv)/(uu*vv)<1e-8) throw new Error('Оси проекции управляющей точки должны быть независимыми.');
  }
  const prior = readWeights(rig, priorWeights), x = prior.slice();
  const priorPositions = evaluateFaceControls(rig, prior);
  const rows = rig.controls.length * 3, columns = x.length;
  // Scaling avoids sensitivity to centimetres/metres and very small morph deltas.
  const unit = rig.matrixScale || 1;
  const a = Float64Array.from(rig.matrix, value => value / unit);
  const rowWeight = new Float64Array(rows), residual = new Float64Array(rows);
  const requested = rig.controls.map(control => Object.hasOwn(targets, control.id));
  rig.controls.forEach((control, index) => {
    const target = requested[index] ? targets[control.id] : priorPositions[control.id];
    const projection = requested[index] ? options.targetProjection?.[control.id] : undefined;
    for (let axis = 0; axis < 3; axis++) {
      const row = index * 3 + axis;
      rowWeight[row] = projection ? (axis<2 ? 1 : 0) : requested[index] ? 1 : holdWeight;
      if (projection) {
        const measurement = projection[axis];residual[row]=0;
        for(let channel=0;channel<columns;channel++) {
          let value=0;if(measurement)for(let k=0;k<3;k++)value+=measurement[k]*rig.matrix[(index*3+k)*columns+channel];
          a[row*columns+channel]=value/unit;
        }
        if(measurement)for(let k=0;k<3;k++)residual[row]+=measurement[k]*(target[k]-priorPositions[control.id][k])/unit;
      } else residual[row] = (target[axis] - priorPositions[control.id][axis]) / unit;
      if (!Number.isFinite(residual[row])) throw new Error('Цель управляющей точки слишком далеко от модели.');
    }
  });
  const normal = new Float64Array(columns * columns);
  for (let row = 0; row < rows; row++) if (rowWeight[row]) {
    for (let i = 0; i < columns; i++) {
      const left = rowWeight[row] * a[row * columns + i];
      if (!left) continue;
      for (let j = 0; j <= i; j++) normal[i * columns + j] += left * a[row * columns + j];
    }
  }
  const norms = Float64Array.from({ length: columns }, (_, i) => normal[i * columns + i]);
  const maxNorm = Math.max(...norms, 0);
  // Even explicitly unregularized fitting needs a tiny numerical stabilizer
  // for indistinguishable morph columns. It is far below the drag tolerance.
  const effectiveRidge = Math.max(regularization, 1e-10);
  for (let i = 0; i < columns; i++) {
    for (let j = 0; j < i; j++) normal[j * columns + i] = normal[i * columns + j];
    normal[i * columns + i] += effectiveRidge * (ridgeScale==='uniform' ? maxNorm : Math.max(norms[i], maxNorm * 1e-8));
  }
  const rhs = new Float64Array(columns);
  for (let i = 0; i < columns; i++) {
    for (let j = 0; j < columns; j++) rhs[i] += normal[i * columns + j] * prior[j];
    for (let row = 0; row < rows; row++) rhs[i] += rowWeight[row] * a[row * columns + i] * residual[row];
  }
  if (!normal.every(Number.isFinite) || !rhs.every(Number.isFinite)) throw new Error('Параметры управления лицом превышают численный диапазон.');
  // Bounded active-set least squares. State -1/1 is a lower/upper bound,
  // 0 is free and 2 freezes an unobservable channel at its prior value.
  // Unlike slow coordinate descent, this resolves highly correlated shapes
  // together and converges to the regularized solution within a drag frame.
  const state = Int8Array.from(x, (value, i) => !norms[i] ? 2 : value <= 0 ? -1 : value >= 1 ? 1 : 0);
  let converged = !requested.some(Boolean), iterations = 0;
  function solveFree(free: number[]): Float64Array {
    const n = free.length, lower = new Float64Array(n * n), scaledRhs = new Float64Array(n);
    const diagonal = Float64Array.from(free, i => Math.sqrt(normal[i * columns + i]));
    for (let i = 0; i < n; i++) {
      const channel = free[i];
      let value = rhs[channel];
      for (let j = 0; j < columns; j++) if (state[j] !== 0) value -= normal[channel * columns + j] * x[j];
      scaledRhs[i] = value / diagonal[i];
      for (let j = 0; j <= i; j++) {
        let entry = normal[channel * columns + free[j]] / (diagonal[i] * diagonal[j]);
        for (let k = 0; k < j; k++) entry -= lower[i * n + k] * lower[j * n + k];
        lower[i * n + j] = i === j ? Math.sqrt(Math.max(entry, 1e-14)) : entry / lower[j * n + j];
      }
    }
    const solution = scaledRhs;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < i; j++) solution[i] -= lower[i * n + j] * solution[j];
      solution[i] /= lower[i * n + i];
    }
    for (let i = n - 1; i >= 0; i--) {
      for (let j = i + 1; j < n; j++) solution[i] -= lower[j * n + i] * solution[j];
      solution[i] /= lower[i * n + i];
    }
    return Float64Array.from(solution, (value, i) => value / diagonal[i]);
  }
  while (!converged && iterations < maxIterations) {
    iterations++;
    const free: number[] = [];
    for (let i = 0; i < columns; i++) if (state[i] === 0) free.push(i);
    if (free.length) {
      const solution = solveFree(free);
      let fraction = 1, hit = -1;
      for (let i = 0; i < free.length; i++) {
        const value = solution[i], channel = free[i];
        if (value >= 0 && value <= 1) continue;
        const step = ((value < 0 ? 0 : 1) - x[channel]) / (value - x[channel]);
        if (step < fraction) { fraction = Math.max(0, step); hit = i; }
      }
      for (let i = 0; i < free.length; i++) x[free[i]] = clamp(x[free[i]] + fraction * (solution[i] - x[free[i]]));
      if (hit >= 0) {
        const channel = free[hit];
        state[channel] = solution[hit] < 0 ? -1 : 1;
        x[channel] = state[channel] === -1 ? 0 : 1;
        continue;
      }
    }
    let release = -1, violation = tolerance;
    for (let i = 0; i < columns; i++) if (state[i] === -1 || state[i] === 1) {
      let gradient = -rhs[i];
      for (let j = 0; j < columns; j++) gradient += normal[i * columns + j] * x[j];
      const score = (state[i] === -1 ? -gradient : gradient) / normal[i * columns + i];
      if (score > violation) { violation = score; release = i; }
    }
    if (release < 0) converged = true;
    else state[release] = 0;
  }
  // Report errors from the actual float32 values the renderer will use.
  const weights = Float32Array.from(x), positions = evaluateFaceControls(rig, weights);
  const weightsByName: Record<string, number> = Object.create(null);
  rig.morphNames.forEach((name, i) => { weightsByName[name] = weights[i]; });
  let targetError = 0, sum = 0, totalWeight = 0;
  rig.controls.forEach((control, index) => {
    const target = requested[index] ? targets[control.id] : priorPositions[control.id];
    const point = positions[control.id];
    const delta=point.map((value,k)=>value-target[k]);
    const projection=requested[index]?options.targetProjection?.[control.id]:undefined;
    const distance = projection ? Math.hypot(...projection.map(axis=>axis.reduce((sum,value,k)=>sum+value*delta[k],0))) : Math.hypot(...delta);
    const weight = requested[index] ? 1 : holdWeight;
    if (requested[index]) targetError = Math.max(targetError, distance);
    sum += weight * distance * distance; totalWeight += weight;
  });
  return { weights, weightsByName, positions, targetError, rmsError: totalWeight ? Math.sqrt(sum / totalWeight) : 0,
    converged, reached: targetError <= targetTolerance, iterations };
}
