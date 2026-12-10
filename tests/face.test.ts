import test from 'node:test';
import assert from 'node:assert/strict';
import { generateFace, defaultLandmarks, ARKIT_LABELS } from '../app/rig/face.ts';

// A front-facing face patch, followed by separate hood vertices sharing the same
// bounding space. The hood is deliberately close enough to expose ROI leaks.
function fixture() {
  const pts:number[]=[], roi:number[]=[];
  for(let y=0;y<21;y++) for(let x=0;x<21;x++) {pts.push((x-10)/10,y/10,0.5+.15*Math.cos((x-10)/10));roi.push(1);}
  for(let y=0;y<10;y++) {pts.push(.15,y/5,.70);roi.push(0);}
  const p=new Float32Array(pts),m=new Float32Array(roi);
  return {p,m,l:defaultLandmarks(p,m),hoodStart:21*21};
}

test('all 51 named channels are finite, isolated from hood, and inputs remain immutable',()=>{
  const {p,m,l,hoodStart}=fixture(), before=p.slice(),mask=m.slice();
  const result=generateFace(p,m,l);
  assert.equal(Object.keys(result).length,51);
  assert.equal(Object.keys(ARKIT_LABELS).length,51);
  for(const [name,d] of Object.entries(result)) {
    assert.equal(d.length,p.length,name);
    assert.ok(d.every(Number.isFinite),name);
    assert.ok(d.some(v=>Math.abs(v)>1e-8),`nonzero ${name}`);
    assert.ok(d.subarray(hoodStart*3).every(v=>v===0),`hood untouched ${name}`);
  }
  assert.deepEqual(p,before); assert.deepEqual(m,mask);
});

test('jaw opens lower face, smile raises mouth, and left/right blinks differ',()=>{
  const {p,m,l}=fixture();
  const s=generateFace(p,m,l,{names:['jawOpen','mouthSmileLeft','eyeBlinkLeft','eyeBlinkRight']});
  const jawDown=s.jawOpen.filter((_,i)=>i%3===1);
  assert.ok(Math.min(...jawDown)<-.03);
  assert.ok(Math.max(...s.mouthSmileLeft.filter((_,i)=>i%3===1))>.03);
  assert.notDeepEqual(s.eyeBlinkLeft,s.eyeBlinkRight);
  // Blink acts above and below the eye centre toward the centre.
  const e=s.eyeBlinkLeft.filter((_,i)=>i%3===1);
  assert.ok(Math.min(...e)<0 && Math.max(...e)>0);
});

test('partial mask and strength scale deltas, selected recompute returns only names requested',()=>{
  const {p,m,l}=fixture();const half=m.map(v=>v*.5);
  const full=generateFace(p,m,l,{names:['jawOpen']}).jawOpen;
  const fractional=generateFace(p,half,l,{names:['jawOpen'],strength:.4});
  assert.deepEqual(Object.keys(fractional),['jawOpen']);
  for(let i=0;i<full.length;i++) assert.ok(Math.abs(fractional.jawOpen[i]-full[i]*.2)<1e-7);
});

test('empty mask, missing anchors, unknown channels and nonfinite positions reject',()=>{
  const {p,m,l}=fixture();
  assert.throws(()=>generateFace(p,new Float32Array(m.length),l),/Выделите/);
  assert.throws(()=>generateFace(p,m,{}),/ориентир/);
  assert.throws(()=>generateFace(p,m,l,{names:['tongueOut']}),/Неизвестное/);
  const bad=p.slice();bad[0]=NaN;
  assert.throws(()=>generateFace(bad,m,l),/координаты/);
});

test('cancellation interrupts without returning partial morph set',()=>{
  const {p,m,l}=fixture();let calls=0;
  assert.throws(()=>generateFace(p,m,l,{},()=>++calls<5),/отменён/);
});

test('mask-based seeds ignore entire body and faraway hood geometry',()=>{
  const {p,m,l}=fixture();const p2=new Float32Array([...p,400,-100,50]);
  const m2=new Float32Array([...m,0]);
  assert.deepEqual(defaultLandmarks(p2,m2),l);
});

test('morph displacements rotate with facial landmarks',()=>{
  const {p,m,l}=fixture();
  const rotate=(a:number[])=>[a[2],a[1],-a[0]] as [number,number,number];
  const rotated=new Float32Array(p.length);
  for(let i=0;i<p.length;i+=3) rotated.set(rotate(Array.from(p.subarray(i,i+3))),i);
  const lm=Object.fromEntries(Object.entries(l).map(([k,v])=>[k,rotate(v)]));
  const a=generateFace(p,m,l,{names:['jawOpen']}).jawOpen;
  const b=generateFace(rotated,m,lm,{names:['jawOpen']}).jawOpen;
  for(let i=0;i<a.length;i+=3) {const r=rotate(Array.from(a.subarray(i,i+3)));for(let k=0;k<3;k++) assert.ok(Math.abs(r[k]-b[i+k])<1e-6);}
});

test('jaw opens the lower lip without dragging upper lip or nose',()=>{
  const {p,m,l}=fixture();
  const anchors=[l.upperLip,l.lowerLip,l.nose];
  const p2=new Float32Array([...p,...anchors.flat()]),m2=new Float32Array([...m,1,1,1]);
  const d=generateFace(p2,m2,l,{names:['jawOpen']}).jawOpen;
  const upper=Array.from(d.subarray(p.length,p.length+3));
  const lower=Array.from(d.subarray(p.length+3,p.length+6));
  const nose=Array.from(d.subarray(p.length+6,p.length+9));
  assert.ok(Math.hypot(...upper)<1e-8,'upper lip stays fixed');
  assert.ok(Math.hypot(...nose)<1e-8,'nose stays fixed');
  assert.ok(lower[1]<-.01,'lower lip moves down');
});

test('jaw hinge behind the cheek produces downward opening on a realistic face profile',()=>{
  const {p,m}=fixture();
  const l={nose:[0,.42,.405],chin:[0,.265,.325],forehead:[0,.68,.355],eyeLeft:[.092,.53,.302],eyeRight:[-.092,.53,.302],mouthLeft:[.08,.34,.29],mouthRight:[-.08,.34,.28],upperLip:[0,.35,.345],lowerLip:[0,.319,.332],browLeft:[.082,.566,.36],browRight:[-.082,.566,.36]} as Record<string,[number,number,number]>;
  const probes=new Float32Array([...p,...l.lowerLip,...l.upperLip,...l.nose]);
  const d=generateFace(probes,new Float32Array([...m,1,1,1]),l,{names:['jawOpen']}).jawOpen;
  assert.ok(d[p.length+1]<-.03,'lower lip opens downward, not only backwards');
  assert.ok(Math.hypot(...d.subarray(p.length+3))<1e-8,'upper lip and nose remain stationary');
});
