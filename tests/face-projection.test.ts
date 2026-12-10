import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Matrix4,PerspectiveCamera,Quaternion,Vector3} from 'three';
import {facePointerProjection} from '../app/rig/face-projection.ts';

test('pointer constraints preserve the perspective ray through a rotated nonuniformly scaled rig',()=>{
 const camera=new PerspectiveCamera(43,1.4,.01,100);camera.position.set(2,1,7);camera.lookAt(.2,.3,0);camera.updateMatrixWorld(true);
 const transform=new Matrix4().compose(new Vector3(.3,-.2,.7),new Quaternion().setFromAxisAngle(new Vector3(1,2,-1).normalize(),.7),new Vector3(.3,1.7,.8));
 const target=new Vector3(.7,.5,.1),rows=facePointerProjection(transform,camera,target),inverse=transform.clone().invert();
 const targetLocal=target.clone().applyMatrix4(inverse),screen=target.clone().project(camera);
 for(const factor of [.35,1.8,3]){
  const world=camera.position.clone().lerp(target,factor),projected=world.clone().project(camera);
  assert.ok(Math.hypot(projected.x-screen.x,projected.y-screen.y)<1e-12);
  const delta=world.applyMatrix4(inverse).sub(targetLocal);
  for(const row of rows)assert.ok(Math.abs(delta.dot(new Vector3(...row)))<1e-11);
 }
 const moved=target.clone().add(new Vector3(.1,0,0)).applyMatrix4(inverse).sub(targetLocal);
 assert.ok(rows.some(row=>Math.abs(moved.dot(new Vector3(...row)))>.01));
});

test('centimeter and meter root scales produce the same normalized local pointer objective',()=>{
 const camera=new PerspectiveCamera();camera.position.set(0,0,5);camera.lookAt(0,0,0);camera.updateMatrixWorld(true);
 const target=new Vector3(.5,.2,0),a=facePointerProjection(new Matrix4(),camera,target),b=facePointerProjection(new Matrix4().makeScale(.01,.01,.01),camera,target);
 for(let i=0;i<2;i++)for(let j=0;j<3;j++)assert.ok(Math.abs(a[i][j]-b[i][j])<1e-12);
 assert.throws(()=>facePointerProjection(new Matrix4().makeScale(0,0,0),camera,target),/нулевом масштабе/);
 assert.throws(()=>facePointerProjection(new Matrix4(),camera,new Vector3(0,0,6)),/перед камерой/);
});
