import {test} from 'node:test';
import assert from 'node:assert/strict';
import {BodyPart,partForBoneName,rigPriorLabels,geometricBodyLabels,inferHeadRegion} from '../app/rig/head-region.ts';

test('Bone-region mapping keeps original anatomy, namespace and forearm guards',()=>{
 assert.equal(partForBoneName('mixamorig:Head'),BodyPart.Head);
 assert.equal(partForBoneName('LeftRig:Spine1'),BodyPart.Torso);
 assert.equal(partForBoneName('DEF-forearm.L'),BodyPart.LeftArm);
 assert.equal(partForBoneName('Ear_R_1'),BodyPart.Head);
 assert.equal(partForBoneName('jaw_joint_L_4'),BodyPart.Head);
 assert.equal(partForBoneName('arm_joint_R_1'),BodyPart.RightArm);
 assert.equal(partForBoneName('joint_123'),BodyPart.Unknown);
});

test('Dominant bone wins and unnamed children inherit nearest anatomical ancestor',()=>{
 const result=rigPriorLabels(3,{boneNames:['Hips','Head','joint_42','LeftArm'],boneParents:[-1,0,1,0],indices:[0,2,3,0,2,0,3,0,3,2,0,0],weights:[.1,.8,.1,0,.2,.1,.7,0,.7,.2,.1,0]});
 assert.deepEqual([...result.labels],[BodyPart.Head,BodyPart.LeftArm,BodyPart.LeftArm]);assert.equal(result.resolved,3);
});

function islandGeometry(){
 const positions:number[]=[],indices:number[]=[];
 for(let island=0;island<2;island++){
  const base=positions.length/3;
  for(let i=0;i<60;i++)positions.push((i%10-5)*.02,island? .86+(i%6)*.02 : (i%10)*.07,(i%3)*.03);
  for(let i=1;i<59;i++)indices.push(base,base+i,base+i+1);
 }
 return {positions,indices};
}

test('Geometric fallback classifies connected islands by centroid rather than individual height',()=>{
 const {positions,indices}=islandGeometry();
 // One head vertex lies below 0.82 but stays Head because its whole island is Head.
 positions[60*3+1]=.7;
 const result=geometricBodyLabels(positions,indices);
 assert.equal(result.components,2);assert.equal(result.labels[60],BodyPart.Head);
 assert.ok([...result.labels.slice(60)].every(x=>x===BodyPart.Head));
 assert.ok([...result.labels.slice(0,60)].every(x=>x!==BodyPart.Head));
});

test('Head ROI retains original 50-vertex and 75% gates and expands AABB by five percent',()=>{
 const positions:number[]=[],indices:number[]=[];
 for(let v=0;v<400;v++)positions.push(v<100?(v%10)*.01:2+(v%10)*.1,v<100?1+(v%7)*.01:(v%7)*.1,v<100?(v%3)*.01:1);
 positions.splice(399*3,3,.04,1.03,.01); // separately skinned eye/tongue inside head AABB
 for(let v=1;v<399;v++)indices.push(0,v,v+1);
 const ids=new Uint16Array(1600),weights=new Float32Array(1600);for(let v=0;v<400;v++){ids[v*4]=v<100?2:0;weights[v*4]=1;}
 const result=inferHeadRegion({positions,indices,skin:{indices:ids,weights,boneNames:['Hips','Head','joint_42'],boneParents:[-1,0,1]}});
 assert.equal(result.method,'rig-prior');assert.equal(result.headCount,101);assert.equal(result.expandedVertices,1);assert.equal(result.mask[399],1);assert.equal(result.mask[200],0);assert.equal(result.needsReview,true);
});

test('Weak rig prior falls back; isolated face does not silently select everything',()=>{
 const {positions,indices}=islandGeometry();
 const unknown=inferHeadRegion({positions,indices,skin:{indices:new Uint16Array(positions.length/3*4),weights:new Float32Array(positions.length/3*4).fill(.25),boneNames:['joint_1'],boneParents:[-1]}});
 assert.equal(unknown.method,'geometric-components');assert.equal(unknown.resolvedVertices,0);assert.ok(unknown.headCount>=50);
 const head=inferHeadRegion({positions,indices,skin:{indices:new Uint16Array(positions.length/3*4),weights:new Float32Array(positions.length/3*4).fill(.25),boneNames:['Head'],boneParents:[-1]}});
 assert.equal(head.method,'manual-required');assert.equal(head.mask.reduce((a,b)=>a+b),0);assert.equal(head.needsReview,true);
});

test('Malformed topology is reported as manual-required without index traversal',()=>{
 const r=inferHeadRegion({positions:[0,0,0,1,0,0,0,1,0],indices:[0,1,999]});
 assert.equal(r.method,'manual-required');assert.equal(r.mask.length,3);
});

test('Unused zero-weight padded slots do not invent dominant bone assignments',()=>{
 const result=rigPriorLabels(2,{indices:new Uint16Array(8),weights:new Float32Array(8),boneNames:['Head'],boneParents:[-1]});
 assert.equal(result.resolved,0);assert.deepEqual([...result.labels],[BodyPart.Unknown,BodyPart.Unknown]);
});
