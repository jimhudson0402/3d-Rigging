import {Matrix3,Matrix4,PerspectiveCamera,Vector3} from 'three';
import type {FaceControlPoint} from './face-controls';

/** Local covectors for the two planes whose intersection is the pointer ray.
 * A drag constrains image position; movement along that ray remains free.
 * Pull back with A-transpose, including skinning and nonuniform model scale.
 */
export function facePointerProjection(localToWorld:Matrix4,camera:PerspectiveCamera,targetWorld:Vector3):readonly [FaceControlPoint,FaceControlPoint]{
 const orientation=camera.getWorldQuaternion(camera.quaternion.clone());
 const right=new Vector3(1,0,0).applyQuaternion(orientation),up=new Vector3(0,1,0).applyQuaternion(orientation);
 const forward=camera.getWorldDirection(new Vector3()),direction=targetWorld.clone().sub(camera.getWorldPosition(new Vector3()));
 const depth=direction.dot(forward);
 if(!Number.isFinite(depth)||depth<=0)throw new Error('Управляющая точка должна находиться перед камерой.');
 const pullback=new Matrix3().setFromMatrix4(localToWorld).transpose();
 const u=right.clone().addScaledVector(forward,-direction.dot(right)/depth).applyMatrix3(pullback);
 const v=up.clone().addScaledVector(forward,-direction.dot(up)/depth).applyMatrix3(pullback);
 const scale=Math.sqrt((u.lengthSq()+v.lengthSq())/2);
 if(!Number.isFinite(scale)||scale<1e-12)throw new Error('Нельзя переместить точку при нулевом масштабе модели.');
 // A common normalization preserves screen aspect while removing global units.
 return [u.divideScalar(scale).toArray(),v.divideScalar(scale).toArray()];
}
