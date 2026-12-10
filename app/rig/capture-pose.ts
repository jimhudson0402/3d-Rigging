export type CaptureQuaternion = readonly [number, number, number, number];

export interface CaptureHeadPose {
  /** Head orientation in the protocol's canonical model axes, x/y/z/w. */
  current: ArrayLike<number>;
  /** Same axes as current; identity before the user captures a neutral frame. */
  neutral?: ArrayLike<number>;
  /** Saved bind/rest LOCAL orientation; never use the previous driven pose here. */
  restLocal: ArrayLike<number>;
  /** Current model root and head parent WORLD rotations; identity if absent. */
  modelWorld?: ArrayLike<number>;
  parentWorld?: ArrayLike<number>;
  /** Select the equivalent quaternion sign nearest the preceding LOCAL pose. */
  previousLocal?: ArrayLike<number>;
}

const IDENTITY: CaptureQuaternion = [0, 0, 0, 1];

function normalized(value: ArrayLike<number>, label: string): CaptureQuaternion {
  if (!value || value.length !== 4) throw new Error(`Некорректный поворот: ${label}.`);
  const q: [number, number, number, number] = [value[0], value[1], value[2], value[3]];
  if (!q.every(Number.isFinite)) throw new Error(`Некорректный поворот: ${label}.`);
  const length = Math.hypot(...q);
  if (!Number.isFinite(length) || length < 1e-8) throw new Error(`Некорректный поворот: ${label}.`);
  return [q[0] / length, q[1] / length, q[2] / length, q[3] / length];
}

function inverse([x, y, z, w]: CaptureQuaternion): CaptureQuaternion { return [-x, -y, -z, w]; }

/** Hamilton product: b is applied first, then a. Inputs are unit quaternions. */
function product(a: CaptureQuaternion, b: CaptureQuaternion): CaptureQuaternion {
  const [ax, ay, az, aw] = a, [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

/**
 * Convert a calibrated capture orientation into a head bone's LOCAL rotation.
 *
 * Capture axes are the model's canonical axes, not imported bone axes. First
 * derive current * inverse(neutral), conjugate it into world space through the
 * model root, then into the head parent's current space. PRE-multiply that
 * parent-space delta onto the saved rest local orientation. This preserves a
 * nonidentity bind orientation and a rotated model/parent without accumulating
 * prior frames. Call updateMatrixWorld before obtaining world rotations.
 *
 * Rotation quaternions do not describe reflected or sheared coordinate bases;
 * such imported transforms need to be resolved by the model adapter first.
 * This function has no scene side effects and never changes the supplied arrays.
 */
export function captureHeadLocalRotation(input: CaptureHeadPose): [number, number, number, number] {
  const current = normalized(input.current, 'голова'),
    neutral = normalized(input.neutral ?? IDENTITY, 'нейтраль головы'),
    rest = normalized(input.restLocal, 'исходная кость головы'),
    model = normalized(input.modelWorld ?? IDENTITY, 'модель'),
    parent = normalized(input.parentWorld ?? IDENTITY, 'родитель головы'),
    reference = input.previousLocal ? normalized(input.previousLocal, 'предыдущая поза головы') : rest;
  const relativeModel = product(current, inverse(neutral));
  const relativeWorld = product(product(model, relativeModel), inverse(model));
  const relativeParent = product(product(inverse(parent), relativeWorld), parent);
  const result = normalized(product(relativeParent, rest), 'результат захвата');
  const dot = result.reduce((sum, component, i) => sum + component * reference[i], 0);
  const sign = dot < 0 ? -1 : 1;
  return [result[0] * sign, result[1] * sign, result[2] * sign, result[3] * sign];
}
