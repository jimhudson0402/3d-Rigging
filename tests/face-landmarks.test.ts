import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { FACE_MARKER_CATALOG, canonicalTemplateVertex, alignPoints, constellationResidual, buildAutomaticAnchors } from '../app/rig/face-landmarks.ts';
import { prepareLandmarkInput, decodeLandmarkOutputs, landmarkCropCandidates, projectLandmarks, chooseDetectionViews, faceImageDetail, type FaceImage } from '../app/rig/face-detection.ts';

test('Exactly thirteen original MediaPipe/catalog/ICT anchors retain upstream internal IDs', () => {
  assert.deepEqual(FACE_MARKER_CATALOG.map(m => m.mediapipeIndex), [1,152,33,263,133,362,61,291,13,14,105,334,10]);
  assert.deepEqual(FACE_MARKER_CATALOG.map(m => m.templateVertex), [4841,961,2798,557,3585,1370,6156,5651,5829,5945,2590,349,2138]);
  assert.equal(FACE_MARKER_CATALOG.find(m => m.mediapipeIndex === 33)?.id, 'eyeOuterRight');
  assert.equal(canonicalTemplateVertex(468), -1);
});

test('Original Horn/Jacobi similarity keeps a yawed constellation valid', () => {
  const source: [number,number,number][] = [[0,0,.4],[1,0,0],[-1,0,0],[0,2,.1],[.3,.8,.2]];
  const q = new Quaternion().setFromAxisAngle(new Vector3(0,1,0), 2.4);
  const target = source.map(p => new Vector3(...p).applyQuaternion(q).multiplyScalar(3).add(new Vector3(4,-2,8)).toArray() as [number,number,number]);
  const fit = alignPoints(source, target);
  assert.equal(fit.ok, true); assert.ok(fit.residual < 1e-10); assert.ok(Math.abs(fit.scale - 3) < 1e-10);
  assert.ok(Math.abs(q.dot(fit.quaternion)) > .999999);
  assert.equal(constellationResidual(source.slice(0,3),target.slice(0,3)), 1e9);
});

test('RGB normalization keeps NHWC channel order and 256 pixel coordinates', () => {
  const image: FaceImage = { width: 256, height: 256, channels: 3, data: new Uint8Array(256*256*3) };
  for(let i=0;i<image.data.length;i+=3){image.data[i]=255;image.data[i+1]=128;image.data[i+2]=0;}
  const input = prepareLandmarkInput(image,{ox:0,oy:0,side:256});
  assert.equal(input.length,256*256*3);assert.equal(input[0],1);assert.ok(Math.abs(input[1]-128/255)<1e-7);assert.equal(input[2],0);
  const raw = new Float32Array(478*3);raw[0]=128;raw[1]=64;raw[2]=-16;
  const result=decodeLandmarkOutputs([{data:raw},{data:[20]}],{ox:10,oy:30,side:512});
  assert.equal(result.points.length,478);assert.deepEqual(result.points[0],[266,158,-32]);assert.equal(result.presenceLogit,20);assert.ok(result.confidence>.999);
  assert.throws(()=>decodeLandmarkOutputs([{data:[1,2,3]}],{ox:0,oy:0,side:256}),/некорректные/);
});

function patternedImage(): FaceImage {
 const data=new Uint8Array(64*64*3);
 for(let y=8;y<56;y++)for(let x=16;x<48;x++)for(let c=0;c<3;c++)data[(y*64+x)*3+c]=50+((x+y)%8)*20;
 return {width:64,height:64,channels:3,data};
}

test('Crop candidates include centered fallback and flat images are rejected',()=>{
 const image=patternedImage(),crops=landmarkCropCandidates(image);
 assert.ok(crops.length>1);assert.deepEqual(crops.at(-1),{ox:0,oy:0,side:64});
 assert.equal(faceImageDetail(image).usable,true);
 assert.equal(faceImageDetail({...image,data:new Uint8Array(64*64*3).fill(200)}).usable,false);
});

test('All four shaded views are ranked by raw logit even when sigmoid saturates',async()=>{
 const camera=new PerspectiveCamera(45,1,.01,100);camera.position.z=3;camera.lookAt(0,0,0);camera.updateMatrixWorld(true);
 const calls:string[]=[];let current=0;
 const result=await chooseDetectionViews(async(view,mode)=>{calls.push(`${mode}:${view.name}`);current={front:8,back:22,left:4,right:6}[view.name];return {image:patternedImage(),camera:camera.clone()};},async()=>[{data:new Float32Array(478*3).fill(128)},{data:[current]}]);
 assert.deepEqual(calls,['shaded:front','shaded:back','shaded:left','shaded:right']);assert.equal(result.detection.presenceLogit,22);assert.equal(result.shadedLogit,22);
});

test('478 projections retain MediaPipe indexing and validity, with local-space hits',()=>{
 const camera=new PerspectiveCamera(45,1,.1,100);camera.position.set(0,0,3);camera.lookAt(0,0,0);camera.updateMatrixWorld(true);
 const detection={points:Array.from({length:478},()=>[256,256,0] as [number,number,number]),confidence:1,presenceLogit:15,ok:true};detection.points[17]=[50000,50000,0];
 const mesh=[-1,-1,0,1,-1,0,1,1,0,-1,1,0],idx=[0,1,2,0,2,3];
 const result=projectLandmarks(detection,{image:{width:512,height:512,data:new Uint8Array(512*512*4)},camera},mesh,idx,new Matrix4());
 assert.equal(result.points.length,478);assert.equal(result.valid[17],0);assert.equal(Array.from(result.valid).reduce((a,b)=>a+b),477);assert.equal(result.ok,true);assert.ok(new Vector3(...result.points[0]).length()<1e-6);
});

test('Automatic anchors require twenty real pairs and reject inconsistent layouts',()=>{
 const points:[number,number,number][]=Array.from({length:20},(_,i)=>[i%5,Math.floor(i/5),(i%3)*.2]);
 const template=new Float32Array(points.flat());
 const t={points,valid:new Uint8Array(20).fill(1),ok:true,confidence:1};
 const u={...t,points:points.map(p=>p.map(x=>2*x+3) as [number,number,number])};
 const result=buildAutomaticAnchors(template,t,u);assert.equal(result.anchors.length,20);assert.equal(result.rejected,false);
 const tooFew={...u,valid:new Uint8Array(20).fill(1)};tooFew.valid[0]=0;assert.equal(buildAutomaticAnchors(template,t,tooFew).anchors.length,0);
 const bad={...u,points:u.points.map((p,i)=>i===1?[100,3,3] as [number,number,number]:p)};
 assert.equal(buildAutomaticAnchors(template,t,bad).rejected,true);
});

test('Dense surface correspondences transport vertex-snap offsets through a nonidentity similarity',()=>{
 const vertices:[number,number,number][]=Array.from({length:24},(_,i)=>[i%6,Math.floor(i/6),.2*Math.sin(i)]);
 const hits=vertices.map((p,i)=>[p[0]+.06+(i%3)*.06,p[1]+.04*((i%4)-1.5),p[2]-.03*(i%5)] as [number,number,number]);
 const rotation=new Quaternion().setFromAxisAngle(new Vector3(1,2,-1).normalize(),.63),translation=new Vector3(12,-7,4);
 const transform=(p:[number,number,number])=>new Vector3(...p).applyQuaternion(rotation).multiplyScalar(2.3).add(translation);
 const valid=new Uint8Array(hits.length).fill(1),template={points:hits,valid,ok:true,confidence:1};
 const user={...template,points:hits.map(p=>transform(p).toArray() as [number,number,number])};
 const result=buildAutomaticAnchors(vertices.flat(),template,user);
 assert.equal(result.anchors.length,24);assert.equal(result.calibrationApplied,true);assert.equal(result.rejected,false);
 assert.ok(result.rawResidual>.01&&result.rawResidual<.15,'uncalibrated surface hits impose a measurable false vertex offset');
 assert.ok(result.residual<1e-10);
 result.anchors.forEach((anchor,i)=>{
  assert.equal(anchor.tmplVertex,i,'keep the actual nearest-template correspondence');
  assert.ok(new Vector3(...anchor.target).distanceTo(transform(vertices[i]))<1e-10,'target must correspond to the snapped vertex, not the nearby detected hit');
 });
 const inconsistent={...user,points:user.points.map((p,i)=>i===4?[300,-100,55] as [number,number,number]:p)};
 const rejected=buildAutomaticAnchors(vertices.flat(),template,inconsistent);
 assert.equal(rejected.rejected,true);assert.equal(rejected.anchors.length,0);assert.equal(rejected.calibrationApplied,false,'raw gate must reject before any calibration can hide a bad constellation');
});
