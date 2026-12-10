import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildSurfaceRegionMap } from '../app/rig/mask-regions.ts';
import { recognizeFace } from '../app/rig/anatomical-face.ts';
import { correctExpression, jawDragWeight } from '../app/rig/anatomical-expressions.ts';

test('jaw drag follows the projected hinge and holds the existing pose', () => {
  const axes = [[1,0,0],[0,1,0]];
  assert.equal(jawDragWeight([0,-2,1],[0,-1,3],axes,.125), .625);
  assert.equal(jawDragWeight([0,-2,1],[0,1,0],axes,.125), 0);
  assert.equal(jawDragWeight([0,-2,1],[0,-2,0],axes,.5), 1);
  assert.equal(jawDragWeight([0,0,1],[0,1,0],axes,0), null);
});

test('no anatomical override on arbitrary meshes', () => {
  const pos=[0,0,0,1,0,0,0,1,0],index=[0,1,2];
  assert.equal(recognizeFace(pos,index,buildSurfaceRegionMap(pos,index)),null);
});

const file=process.env.RIG_CYBORG_FILE;
test('private Tripo character: geometric fallback, isolated lids and distinct lip sheets', {skip:!file}, () => {
  const raw=readFileSync(file!), end=20+raw.readUInt32LE(12);
  const doc=JSON.parse(raw.subarray(20,end).toString('utf8'));
  const primitive=doc.meshes[0].primitives[0];
  const offset=(k:number)=>{
    const a=doc.accessors[k],v=doc.bufferViews[a.bufferView];
    return raw.byteOffset+end+8+(v.byteOffset??0)+(a.byteOffset??0);
  };
  const pos=new Float32Array(raw.buffer,offset(primitive.attributes.POSITION),doc.accessors[primitive.attributes.POSITION].count*3);
  const ix=new Uint16Array(raw.buffer,offset(primitive.indices),doc.accessors[primitive.indices].count);
  const copy=pos.slice();
  for(const scale of [1,10]){
    const p=pos.map((v,i)=>v*scale+[.23,-.4,.8][i%3]);
    const regions=buildSurfaceRegionMap(p,ix);
    const f=recognizeFace(p,ix,regions);
    assert.ok(f);
    assert.equal(Object.keys(f.markers).length,13);
    assert.ok(f.markers.nose[1]>f.markers.upperLip[1]&&f.markers.upperLip[1]>f.markers.lowerLip[1]);
    assert.ok(f.markers.eyeOuterRight[0]<f.markers.eyeInnerRight[0]);
    const out=new Float32Array(p.length);
    for(const name of ['eyeBlinkLeft','eyeBlinkRight','jawOpen']){
      assert.ok(correctExpression(f,ix,f.mask,name,out));
      let n=0;
      for(let i=0;i<p.length/3;i++){
        const dx=Math.hypot(out[3*i],out[3*i+1],out[3*i+2]);
        if(!dx)continue;
        n++;assert.ok(f.mask[i]);assert.ok(Number.isFinite(dx));
        if(name.startsWith('eye')){
          assert.equal(regions.vertexComponents[i],f.skin);
          assert.ok(name.endsWith('Left')?f.points[i][0]<0:f.points[i][0]>0);
        }
      }
      assert.ok(n>10);
    }
    const closest=(xyz:number[])=>f.points.reduce((best,_,i)=>{
      const d=(v:number)=>Math.hypot(...xyz.map((a,k)=>a-p[3*v+k]));
      return f.mask[i]&&d(i)<d(best)?i:best;
    },0);
    assert.ok(Math.abs(out[closest(f.markers.upperLip)*3+1])<.005*f.scale);
    assert.ok(out[closest(f.markers.lowerLip)*3+1]<-.25*f.scale);
    assert.ok([...regions.components[f.lower]].every(i=>out[i*3+1]<0));
    assert.ok([...regions.components[f.upper]].every(i=>out[i*3+1]===0));
    const saved=out.slice();
    assert.equal(correctExpression(f,ix,f.mask,'mouthSmileLeft',out),false);
    assert.deepEqual(out,saved);
  }
  assert.deepEqual(pos,copy);
});
